'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  exportExcel,
  exportCSV,
  buildExportFilename,
  buildFilterSubtitle,
  authHeaders,
} from '@/components/hr/exportUtils';
import { AppIcon } from '@/components/ui/Icons';

const STATUS = {
  pending: { c: 'yellow', l: 'รออนุมัติ' },
  approved: { c: 'green', l: 'อนุมัติแล้ว' },
  rejected: { c: 'red', l: 'ปฏิเสธ' },
};

const DOC_TYPES = {
  salary_certificate: 'หนังสือรับรองเงินเดือน',
  employment_certificate: 'หนังสือรับรองการทำงาน',
};

function fmtDate(value) {
  if (!value) return '-';
  return new Date(value).toLocaleDateString('th-TH', { year: 'numeric', month: 'short', day: 'numeric' });
}

function toDateKey(val) {
  if (!val) return '';
  const str = String(val).trim();
  if (!str) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;
  if (str.includes('T')) {
    const dt = new Date(str);
    if (!Number.isNaN(dt.getTime())) {
      try {
        return new Intl.DateTimeFormat('en-CA', {
          timeZone: 'Asia/Bangkok',
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
        }).format(dt);
      } catch {
        return str.slice(0, 10);
      }
    }
  }
  return str.slice(0, 10);
}

export default function DocumentRequestsPage() {
  const [items, setItems] = useState([]);
  const [assets, setAssets] = useState([]);
  const [employees, setEmployees] = useState([]);
  const [branches, setBranches] = useState([]);
  const [activeBranch, setActiveBranch] = useState(
    typeof window !== 'undefined' ? localStorage.getItem('hr-active-branch') || 'all' : 'all'
  );
  const [status, setStatus] = useState('pending');
  const [search, setSearch] = useState('');
  const [selectedEmployee, setSelectedEmployee] = useState('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [exporting, setExporting] = useState(false);
  const [modal, setModal] = useState(null);
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState(null);

  const showToast = (message, isError = false) => {
    setToast({ message, isError });
    setTimeout(() => setToast(null), 3000);
  };

  const load = useCallback(async () => {
    const res = await fetch('/api/hr/document-requests', { headers: authHeaders() });
    const data = await res.json();
    setItems(data.items || []);
    setAssets(data.assets || []);
  }, []);

  useEffect(() => {
    let cancelled = false;
    Promise.resolve().then(() => {
      if (!cancelled) load().catch(() => {});
    });
    const handleBranchChange = (e) => {
      setActiveBranch(e.detail || 'all');
      setSelectedEmployee('all');
    };
    window.addEventListener('hr-branch-change', handleBranchChange);

    fetch('/api/hr/employees', { headers: authHeaders() })
      .then((r) => r.json())
      .then((d) => { if (!cancelled) setEmployees(d.employees || []); })
      .catch(() => {});
    fetch('/api/hr/branches', { headers: authHeaders() })
      .then((r) => r.json())
      .then((d) => { if (!cancelled) setBranches(d.items || []); })
      .catch(() => {});

    return () => {
      cancelled = true;
      window.removeEventListener('hr-branch-change', handleBranchChange);
    };
  }, [load]);

  const signatures = useMemo(() => assets.filter((a) => a.asset_type === 'signature'), [assets]);
  const stamps = useMemo(() => assets.filter((a) => a.asset_type === 'company_stamp'), [assets]);
  const logos = useMemo(() => assets.filter((a) => a.asset_type === 'company_logo'), [assets]);

  const branchEmployees = useMemo(() => {
    if (activeBranch === 'all') return employees;
    return employees.filter((e) => String(e.branchId || '') === String(activeBranch));
  }, [employees, activeBranch]);

  const scopedItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      if (activeBranch !== 'all' && String(item.employeeBranchId || '') !== String(activeBranch)) return false;
      if (selectedEmployee !== 'all' && String(item.employee_id || '') !== selectedEmployee) return false;
      if (dateFrom || dateTo) {
        const key = toDateKey(item.created_at || item.requested_at);
        if (!key) return false;
        if (dateFrom && key < dateFrom) return false;
        if (dateTo && key > dateTo) return false;
      }
      if (q) {
        const docLabel = DOC_TYPES[item.document_type] || item.documentLabel || item.document_type;
        const matched = [
          item.employeeName,
          item.employee_id,
          item.employeeDepartment,
          item.employeeProfile?.position,
          docLabel,
          item.purpose,
          item.approved_by,
          item.rejected_by,
        ].some((v) => String(v || '').toLowerCase().includes(q));
        if (!matched) return false;
      }
      return true;
    });
  }, [items, activeBranch, selectedEmployee, dateFrom, dateTo, search]);

  const filtered = useMemo(
    () => (status === 'all' ? scopedItems : scopedItems.filter((item) => item.status === status)),
    [scopedItems, status]
  );

  const counts = {
    all: scopedItems.length,
    pending: scopedItems.filter((item) => item.status === 'pending').length,
    approved: scopedItems.filter((item) => item.status === 'approved').length,
    rejected: scopedItems.filter((item) => item.status === 'rejected').length,
  };

  const hasActiveFilter = Boolean(search || selectedEmployee !== 'all' || dateFrom || dateTo || status !== 'pending');

  function clearFilters() {
    setSearch('');
    setSelectedEmployee('all');
    setDateFrom('');
    setDateTo('');
    setStatus('all');
  }

  const exportCols = useMemo(() => [
    { key: 'employee_id', label: 'รหัสพนักงาน' },
    { key: 'employeeName', label: 'พนักงาน' },
    { key: 'employeeDepartment', label: 'แผนก' },
    {
      key: 'position',
      label: 'ตำแหน่ง',
      format: (_, row) => row.employeeProfile?.position || '-',
      exportValue: (row) => row.employeeProfile?.position || '-',
    },
    {
      key: 'document_type',
      label: 'เอกสาร',
      badgeLabels: DOC_TYPES,
      exportValue: (row) => DOC_TYPES[row.document_type] || row.documentLabel || row.document_type || '-',
    },
    { key: 'purpose', label: 'วัตถุประสงค์' },
    {
      key: 'created_at',
      label: 'วันที่ขอ',
      format: (_, row) => fmtDate(row.created_at || row.requested_at),
      exportValue: (row) => fmtDate(row.created_at || row.requested_at),
    },
    {
      key: 'status',
      label: 'สถานะ',
      format: (v) => STATUS[v]?.l || v || '-',
      exportValue: (row) => STATUS[row.status]?.l || row.status || '-',
    },
    {
      key: 'actor',
      label: 'ผู้ดำเนินการ',
      format: (_, row) => (row.status === 'approved' ? row.approved_by || '-' : row.status === 'rejected' ? row.rejected_by || '-' : '-'),
      exportValue: (row) => (row.status === 'approved' ? row.approved_by || '-' : row.status === 'rejected' ? row.rejected_by || '-' : '-'),
    },
    { key: 'review_note', label: 'หมายเหตุ' },
  ], []);

  function getExportMeta() {
    const emp = selectedEmployee !== 'all' ? employees.find((e) => e.employeeId === selectedEmployee) : null;
    const branch = activeBranch !== 'all' ? branches.find((b) => String(b.id) === String(activeBranch)) : null;
    const filterState = {
      search,
      statusTab: status,
      statusLabel: status !== 'all' ? STATUS[status]?.l || status : undefined,
      activeBranch,
      branchLabel: branch ? `${branch.code} ${branch.name}` : undefined,
      selectedEmployee,
      employeeName: emp?.name,
      dateFrom,
      dateTo,
    };
    return {
      filename: buildExportFilename('document_requests', filterState),
      subtitle: buildFilterSubtitle(filterState),
    };
  }

  async function handleExportExcel() {
    if (filtered.length === 0 || exporting) return;
    setExporting(true);
    try {
      const { filename, subtitle } = getExportMeta();
      await exportExcel(filtered, exportCols, filename, { subtitle });
    } catch {
      showToast('ส่งออก Excel ไม่สำเร็จ', true);
    } finally {
      setExporting(false);
    }
  }

  function handleExportCsv() {
    if (filtered.length === 0) return;
    const { filename } = getExportMeta();
    exportCSV(filtered, exportCols, filename);
  }

  function openApprove(item) {
    setModal({
      mode: 'approve',
      item,
      signature_asset_id: signatures[0]?.id || '',
      stamp_asset_id: stamps[0]?.id || '',
      logo_asset_id: logos[0]?.id || '',
      review_note: '',
    });
  }

  function openReject(item) {
    setModal({ mode: 'reject', item, signature_asset_id: '', stamp_asset_id: '', logo_asset_id: '', review_note: '' });
  }

  async function submitAction(e) {
    e.preventDefault();
    if (!modal) return;
    setSaving(true);
    try {
      const res = await fetch(`/api/hr/document-requests/${modal.item.id}/action`, {
        method: 'POST',
        headers: authHeaders(true),
        body: JSON.stringify({
          action: modal.mode === 'approve' ? 'approve' : 'reject',
          review_note: modal.review_note,
          signature_asset_id: modal.mode === 'approve' ? modal.signature_asset_id || null : null,
          stamp_asset_id: modal.mode === 'approve' ? modal.stamp_asset_id || null : null,
          logo_asset_id: modal.mode === 'approve' ? modal.logo_asset_id || null : null,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast(data.error || 'ดำเนินการไม่สำเร็จ', true);
        return;
      }
      showToast(modal.mode === 'approve' ? 'อนุมัติคำขอแล้ว' : 'ปฏิเสธคำขอแล้ว');
      setModal(null);
      await load();
    } catch {
      showToast('เชื่อมต่อไม่สำเร็จ', true);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div>
      <div className="hr-card" style={{ marginBottom: 14 }}>
        <div className="hr-section-title">📄 คำขอเอกสารรับรอง</div>
        <div style={{ color: '#5b6478', fontSize: 13, lineHeight: 1.6 }}>
          อนุมัติหนังสือรับรองเงินเดือนและหนังสือรับรองการทำงาน แล้วเลือกโลโก ลายเซ็น และตราปั๊มที่จะวางบนเอกสารได้แบบยืดหยุ่น
        </div>
      </div>

      <div className="hr-tabs">
        {[
          ['pending', 'รออนุมัติ'],
          ['approved', 'อนุมัติแล้ว'],
          ['rejected', 'ปฏิเสธ'],
          ['all', 'ทั้งหมด'],
        ].map(([key, label]) => (
          <button key={key} className={`hr-tab${status === key ? ' active' : ''}`} onClick={() => setStatus(key)}>
            {label} {counts[key] > 0 && <span className="hr-badge hr-badge-gray">{counts[key]}</span>}
          </button>
        ))}
      </div>

      <div className="hr-toolbar">
        <div className="hr-search-box">
          <span className="hr-search-icon" aria-hidden="true" style={{ display: 'inline-flex', alignItems: 'center' }}>
            <AppIcon name="search" size={15} />
          </span>
          <input
            className="hr-search"
            placeholder="ค้นหาชื่อพนักงาน/รหัส/เอกสาร/วัตถุประสงค์..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          {search && (
            <button
              type="button"
              className="hr-search-clear"
              onClick={() => setSearch('')}
              aria-label="ล้างคำค้นหา"
            >
              ✕
            </button>
          )}
        </div>
        <div style={{ display: 'flex', gap: 8, marginLeft: 'auto', flexWrap: 'wrap' }}>
          <button
            type="button"
            className="hr-btn"
            onClick={handleExportExcel}
            disabled={filtered.length === 0 || exporting}
          >
            <AppIcon name="download" size={14} /> {exporting ? 'กำลังส่งออก...' : 'ส่งออก Excel'}
          </button>
          <button
            type="button"
            className="hr-btn"
            onClick={handleExportCsv}
            disabled={filtered.length === 0}
          >
            <AppIcon name="download" size={14} /> CSV
          </button>
        </div>
      </div>

      <div
        className="hr-no-print"
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          gap: 8,
          padding: '10px 14px',
          marginBottom: 14,
          background: '#FFFFFF',
          border: '1px solid var(--hr-border)',
          borderRadius: 14,
          boxShadow: 'var(--hr-shadow)',
        }}
      >
        <select
          aria-label="กรองตามพนักงาน"
          value={selectedEmployee}
          onChange={(e) => setSelectedEmployee(e.target.value)}
          style={{
            padding: '6px 10px',
            borderRadius: 9,
            border: '1px solid var(--hr-border-solid)',
            background: '#F9F9FB',
            fontSize: 12.5,
            fontFamily: 'inherit',
            color: 'var(--hr-text)',
            maxWidth: 230,
          }}
        >
          <option value="all">พนักงานทั้งหมด</option>
          {branchEmployees.map((emp) => (
            <option key={emp.employeeId} value={emp.employeeId}>
              {emp.employeeId} — {emp.name}
            </option>
          ))}
        </select>

        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
          <input
            type="date"
            aria-label="ตั้งแต่วันที่"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            style={{
              padding: '5px 9px',
              borderRadius: 9,
              border: '1px solid var(--hr-border-solid)',
              background: '#F9F9FB',
              fontSize: 12.5,
              fontFamily: 'inherit',
              color: 'var(--hr-text)',
            }}
          />
          <span style={{ fontSize: 12, color: 'var(--hr-text-3)' }}>ถึง</span>
          <input
            type="date"
            aria-label="ถึงวันที่"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            style={{
              padding: '5px 9px',
              borderRadius: 9,
              border: '1px solid var(--hr-border-solid)',
              background: '#F9F9FB',
              fontSize: 12.5,
              fontFamily: 'inherit',
              color: 'var(--hr-text)',
            }}
          />
        </div>

        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, marginLeft: 'auto' }}>
          <span className="hr-badge hr-badge-blue">
            แสดง {filtered.length.toLocaleString('th-TH')} / {items.length.toLocaleString('th-TH')} รายการ
          </span>
          {hasActiveFilter && (
            <button
              type="button"
              className="hr-btn"
              onClick={clearFilters}
              style={{ padding: '5px 10px', fontSize: 12 }}
            >
              <AppIcon name="x" size={13} /> ล้างตัวกรอง
            </button>
          )}
        </div>
      </div>

      <div className="hr-table-wrap">
        <table className="hr-table">
          <thead>
            <tr>
              <th>พนักงาน</th>
              <th>เอกสาร</th>
              <th>วัตถุประสงค์</th>
              <th>วันที่ขอ</th>
              <th>สถานะ</th>
              <th>ผู้ดำเนินการ</th>
              <th>ลายเซ็น/ตรา</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((item) => {
              const badge = STATUS[item.status] || STATUS.pending;
              return (
                <tr key={item.id}>
                  <td>
                    <div style={{ fontWeight: 700 }}>{item.employeeName}</div>
                    <div style={{ color: '#9aa1b5', fontSize: 12 }}>{item.employee_id} · {item.employeeProfile?.position || '-'}</div>
                  </td>
                  <td>{DOC_TYPES[item.document_type] || item.document_type}</td>
                  <td>{item.purpose || '-'}</td>
                  <td>{fmtDate(item.requested_at || item.created_at)}</td>
                  <td><span className={`hr-badge hr-badge-${badge.c}`}>{badge.l}</span></td>
                  <td>
                    <div style={{ fontSize: 12, color: '#5b6478' }}>
                      {item.status === 'approved' ? (item.approved_by || '-') : item.status === 'rejected' ? (item.rejected_by || '-') : '-'}
                    </div>
                    <div style={{ fontSize: 12, color: '#9aa1b5' }}>
                      {item.status === 'approved' ? fmtDate(item.approved_at) : item.status === 'rejected' ? fmtDate(item.rejected_at) : ''}
                    </div>
                  </td>
                  <td>
                    <div style={{ fontSize: 12, color: '#5b6478' }}>โลโก: {item.logoAsset?.name || '-'}</div>
                    <div style={{ fontSize: 12, color: '#5b6478' }}>เซ็น: {item.signatureAsset?.name || '-'}</div>
                    <div style={{ fontSize: 12, color: '#5b6478' }}>ตรา: {item.stampAsset?.name || '-'}</div>
                  </td>
                  <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                    {item.status === 'pending' && (
                      <>
                        <button className="hr-btn hr-btn-success" onClick={() => openApprove(item)}>อนุมัติ</button>
                        <button className="hr-btn hr-btn-danger" style={{ marginLeft: 6 }} onClick={() => openReject(item)}>ปฏิเสธ</button>
                      </>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {filtered.length === 0 && <div className="hr-empty">ยังไม่มีคำขอในสถานะนี้</div>}
      </div>

      {modal && (
        <div className="hr-modal-overlay">
          <div className="hr-modal" onClick={(e) => e.stopPropagation()}>
            <div className="hr-modal-header">
              <div className="hr-modal-title">{modal.mode === 'approve' ? 'อนุมัติเอกสาร' : 'ปฏิเสธเอกสาร'}</div>
              <button className="hr-modal-close" onClick={() => setModal(null)}>×</button>
            </div>
            <form onSubmit={submitAction}>
              <div className="hr-field">
                <label>พนักงาน</label>
                <input className="hr-input" value={`${modal.item.employee_id} · ${modal.item.employeeName}`} disabled />
              </div>
              <div className="hr-field">
                <label>ประเภทเอกสาร</label>
                <input className="hr-input" value={DOC_TYPES[modal.item.document_type] || modal.item.document_type} disabled />
              </div>
              {modal.mode === 'approve' && (
                <>
                  <div className="hr-field">
                    <label>โลโกบริษัทบนหัวเอกสาร</label>
                    <select value={modal.logo_asset_id} onChange={(e) => setModal((p) => ({ ...p, logo_asset_id: e.target.value }))}>
                      <option value="">ใช้โลโกมาตรฐานของระบบ</option>
                      {logos.map((asset) => <option key={asset.id} value={asset.id}>{asset.name}</option>)}
                    </select>
                  </div>
                  <div className="hr-field">
                    <label>ลายเซ็นบนเอกสาร</label>
                    <select value={modal.signature_asset_id} onChange={(e) => setModal((p) => ({ ...p, signature_asset_id: e.target.value }))}>
                      <option value="">ไม่ใส่ลายเซ็น</option>
                      {signatures.map((asset) => <option key={asset.id} value={asset.id}>{asset.name} {asset.signer_name ? `· ${asset.signer_name}` : ''}</option>)}
                    </select>
                  </div>
                  <div className="hr-field">
                    <label>ตราปั๊มบริษัทบนเอกสาร</label>
                    <select value={modal.stamp_asset_id} onChange={(e) => setModal((p) => ({ ...p, stamp_asset_id: e.target.value }))}>
                      <option value="">ไม่ใส่ตราปั๊ม</option>
                      {stamps.map((asset) => <option key={asset.id} value={asset.id}>{asset.name}</option>)}
                    </select>
                  </div>
                </>
              )}
              <div className="hr-field">
                <label>{modal.mode === 'approve' ? 'หมายเหตุถึงพนักงาน' : 'เหตุผลที่ปฏิเสธ'}</label>
                <textarea value={modal.review_note} onChange={(e) => setModal((p) => ({ ...p, review_note: e.target.value }))} />
              </div>
              <div className="hr-modal-actions">
                <button type="button" className="hr-btn" onClick={() => setModal(null)}>ยกเลิก</button>
                <button type="submit" className={`hr-btn ${modal.mode === 'approve' ? 'hr-btn-primary' : 'hr-btn-danger'}`} disabled={saving}>
                  {saving ? 'กำลังบันทึก...' : modal.mode === 'approve' ? 'อนุมัติ' : 'ปฏิเสธ'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {toast && <div className={`hr-toast ${toast.isError ? 'error' : ''}`}>{toast.message}</div>}
    </div>
  );
}
