'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  exportExcel,
  exportCSV,
  buildExportFilename,
  buildFilterSubtitle,
  authHeaders,
} from '@/components/hr/exportUtils';
import { confirmDialog } from '@/components/ui/ConfirmDialog';
import { AppIcon } from '@/components/ui/Icons';

const STATUS = { available: { c: 'green', l: 'ว่าง' }, assigned: { c: 'blue', l: 'มีคนใช้' }, repair: { c: 'yellow', l: 'ส่งซ่อม' }, retired: { c: 'gray', l: 'ปลดระวาง' } };
const REQ_TYPE = { borrow: 'ขอเบิก', return: 'ขอคืน', replace: 'ขอเปลี่ยน' };
const REQ_STATUS = { pending: { c: 'yellow', l: 'รออนุมัติ' }, approved: { c: 'green', l: 'อนุมัติ' }, rejected: { c: 'red', l: 'ปฏิเสธ' }, delivered: { c: 'blue', l: 'จัดส่งแล้ว' } };
const EMPTY = { code: '', name: '', category: '', status: 'available', branch_id: '', assigned_to: '', note: '' };

function imgSrc(file) {
  return `/api/assets/image?file=${encodeURIComponent(file)}`;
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

function fmtDate(value) {
  if (!value) return '-';
  return new Date(value).toLocaleDateString('th-TH', { year: 'numeric', month: 'short', day: 'numeric' });
}

export default function AssetsPage() {
  const [tab, setTab] = useState('list');
  const [activeBranch, setActiveBranch] = useState(
    typeof window !== 'undefined' ? localStorage.getItem('hr-active-branch') || 'all' : 'all'
  );
  const [assets, setAssets] = useState([]);
  const [branches, setBranches] = useState([]);
  const [employees, setEmployees] = useState([]);
  const [requests, setRequests] = useState([]);

  // Filters: list tab
  const [assetSearch, setAssetSearch] = useState('');
  const [assetCategory, setAssetCategory] = useState('all');
  const [assetStatus, setAssetStatus] = useState('all');

  // Filters: req tab
  const [reqSearch, setReqSearch] = useState('');
  const [reqEmployee, setReqEmployee] = useState('all');
  const [reqDateFrom, setReqDateFrom] = useState('');
  const [reqDateTo, setReqDateTo] = useState('');

  const [exporting, setExporting] = useState(false);
  const [editing, setEditing] = useState(null);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(EMPTY);
  const [imageFile, setImageFile] = useState(null);
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState(null);
  const fileRef = useRef(null);

  const showToast = (m, e) => { setToast({ m, e }); setTimeout(() => setToast(null), 3000); };

  const load = useCallback(async () => {
    const [a, b, e, r] = await Promise.all([
      fetch('/api/hr/assets', { headers: authHeaders() }).then((x) => x.json()),
      fetch('/api/hr/branches', { headers: authHeaders() }).then((x) => x.json()),
      fetch('/api/hr/employees', { headers: authHeaders() }).then((x) => x.json()),
      fetch('/api/hr/asset-requests', { headers: authHeaders() }).then((x) => x.json()),
    ]);
    setAssets(a.items || []);
    setBranches(b.items || []);
    setEmployees(e.employees || []);
    setRequests(r.items || []);
  }, []);

  useEffect(() => {
    let cancelled = false;
    Promise.resolve().then(() => {
      if (!cancelled) load();
    });
    const handleBranchChange = (e) => {
      setActiveBranch(e.detail || 'all');
      setReqEmployee('all');
    };
    window.addEventListener('hr-branch-change', handleBranchChange);
    return () => {
      cancelled = true;
      window.removeEventListener('hr-branch-change', handleBranchChange);
    };
  }, [load]);

  const branchName = useCallback((id) => {
    const b = branches.find((x) => String(x.id) === String(id));
    return b ? `${b.code} · ${b.name}` : '-';
  }, [branches]);

  const empMap = useMemo(() => new Map(employees.map((e) => [e.employeeId, e])), [employees]);
  const assetMap = useMemo(() => new Map(assets.map((a) => [a.id, a])), [assets]);

  const branchEmployees = useMemo(() => {
    if (activeBranch === 'all') return employees;
    return employees.filter((e) => String(e.branchId || '') === String(activeBranch));
  }, [employees, activeBranch]);

  const categoryOptions = useMemo(() => {
    return [...new Set(assets.map((a) => a.category).filter(Boolean))].sort((a, b) =>
      a.localeCompare(b, 'th')
    );
  }, [assets]);

  const visibleAssets = useMemo(() => {
    const q = assetSearch.trim().toLowerCase();
    return assets.filter((a) => {
      if (activeBranch !== 'all' && String(a.branch_id || '') !== String(activeBranch)) return false;
      if (assetCategory !== 'all' && (a.category || '') !== assetCategory) return false;
      if (assetStatus !== 'all' && (a.status || '') !== assetStatus) return false;
      if (!q) return true;
      const emp = a.assigned_to ? empMap.get(a.assigned_to) : null;
      return [a.code, a.name, a.category, a.assigned_to, emp?.name, a.note]
        .some((v) => String(v || '').toLowerCase().includes(q));
    });
  }, [assets, activeBranch, assetCategory, assetStatus, assetSearch, empMap]);

  const visibleRequests = useMemo(() => {
    const q = reqSearch.trim().toLowerCase();
    return requests.filter((r) => {
      if (activeBranch !== 'all') {
        const assetBranch = assetMap.get(r.asset_id)?.branch_id;
        const empBranch = empMap.get(r.employee_id)?.branchId;
        const matchesBranch =
          String(r.target_branch_id || '') === String(activeBranch) ||
          String(assetBranch || '') === String(activeBranch) ||
          String(empBranch || '') === String(activeBranch);
        if (!matchesBranch) return false;
      }
      if (reqEmployee !== 'all' && String(r.employee_id || '') !== reqEmployee) return false;
      if (reqDateFrom || reqDateTo) {
        const key = toDateKey(r.created_at);
        if (!key) return false;
        if (reqDateFrom && key < reqDateFrom) return false;
        if (reqDateTo && key > reqDateTo) return false;
      }
      if (!q) return true;
      return [
        r.assetCode,
        r.assetName,
        r.employee_id,
        r.employeeName,
        r.reason,
        r.targetBranchName,
        r.approved_by,
        REQ_TYPE[r.type] || r.type,
      ].some((v) => String(v || '').toLowerCase().includes(q));
    });
  }, [requests, activeBranch, assetMap, empMap, reqEmployee, reqDateFrom, reqDateTo, reqSearch]);

  const hasAssetFilter = Boolean(assetSearch || assetCategory !== 'all' || assetStatus !== 'all');
  const hasReqFilter = Boolean(reqSearch || reqEmployee !== 'all' || reqDateFrom || reqDateTo);

  function clearAssetFilters() {
    setAssetSearch('');
    setAssetCategory('all');
    setAssetStatus('all');
  }

  function clearReqFilters() {
    setReqSearch('');
    setReqEmployee('all');
    setReqDateFrom('');
    setReqDateTo('');
  }

  const assetExportCols = useMemo(() => [
    { key: 'code', label: 'รหัสทรัพย์สิน' },
    { key: 'name', label: 'ชื่อทรัพย์สิน' },
    { key: 'category', label: 'หมวดหมู่' },
    {
      key: 'status',
      label: 'สถานะ',
      format: (v) => STATUS[v]?.l || v || '-',
      exportValue: (row) => STATUS[row.status]?.l || row.status || '-',
    },
    {
      key: 'branch_id',
      label: 'สาขา',
      format: (v) => branchName(v),
      exportValue: (row) => branchName(row.branch_id),
    },
    {
      key: 'assigned_to',
      label: 'ผู้ถือครอง',
      format: (v) => {
        if (!v) return '-';
        const emp = empMap.get(v);
        return emp ? `${v} · ${emp.name}` : v;
      },
      exportValue: (row) => {
        if (!row.assigned_to) return '-';
        const emp = empMap.get(row.assigned_to);
        return emp ? `${row.assigned_to} · ${emp.name}` : row.assigned_to;
      },
    },
    { key: 'assigned_date', label: 'วันที่มอบ' },
    { key: 'note', label: 'หมายเหตุ' },
  ], [branchName, empMap]);

  const reqExportCols = useMemo(() => [
    { key: 'assetCode', label: 'รหัสทรัพย์สิน' },
    { key: 'assetName', label: 'ชื่อทรัพย์สิน' },
    { key: 'employee_id', label: 'รหัสพนักงาน' },
    { key: 'employeeName', label: 'พนักงาน' },
    {
      key: 'type',
      label: 'ประเภทคำขอ',
      badgeLabels: REQ_TYPE,
      exportValue: (row) => REQ_TYPE[row.type] || row.type || '-',
    },
    { key: 'targetBranchName', label: 'ส่งไปสาขา' },
    { key: 'reason', label: 'เหตุผล' },
    {
      key: 'status',
      label: 'สถานะ',
      format: (v) => REQ_STATUS[v]?.l || v || '-',
      exportValue: (row) => REQ_STATUS[row.status]?.l || row.status || '-',
    },
    { key: 'approved_by', label: 'ผู้อนุมัติ' },
    {
      key: 'created_at',
      label: 'วันที่ขอ',
      format: (v) => fmtDate(v),
      exportValue: (row) => fmtDate(row.created_at),
    },
  ], []);

  function getAssetsExportMeta() {
    const branch = activeBranch !== 'all' ? branches.find((b) => String(b.id) === String(activeBranch)) : null;
    const filterState = {
      activeBranch,
      branchLabel: branch ? `${branch.code} ${branch.name}` : undefined,
      status: assetStatus,
      statusLabel: assetStatus !== 'all' ? STATUS[assetStatus]?.l || assetStatus : undefined,
      search: assetSearch,
    };
    const subParts = [];
    const baseSub = buildFilterSubtitle(filterState);
    if (baseSub) subParts.push(baseSub);
    if (assetCategory !== 'all') subParts.push(`หมวดหมู่: ${assetCategory}`);
    return {
      filename: buildExportFilename('assets', filterState),
      subtitle: subParts.join(' | '),
    };
  }

  function getReqsExportMeta() {
    const branch = activeBranch !== 'all' ? branches.find((b) => String(b.id) === String(activeBranch)) : null;
    const emp = reqEmployee !== 'all' ? empMap.get(reqEmployee) : null;
    const filterState = {
      activeBranch,
      branchLabel: branch ? `${branch.code} ${branch.name}` : undefined,
      selectedEmployee: reqEmployee,
      employeeName: emp?.name,
      dateFrom: reqDateFrom,
      dateTo: reqDateTo,
      search: reqSearch,
    };
    return {
      filename: buildExportFilename('asset_requests', filterState),
      subtitle: buildFilterSubtitle(filterState),
    };
  }

  async function handleExportAssetsExcel() {
    if (visibleAssets.length === 0 || exporting) return;
    setExporting(true);
    try {
      const { filename, subtitle } = getAssetsExportMeta();
      await exportExcel(visibleAssets, assetExportCols, filename, { subtitle });
    } catch {
      showToast('ส่งออก Excel ไม่สำเร็จ', true);
    } finally {
      setExporting(false);
    }
  }

  function handleExportAssetsCsv() {
    if (visibleAssets.length === 0) return;
    const { filename } = getAssetsExportMeta();
    exportCSV(visibleAssets, assetExportCols, filename);
  }

  async function handleExportReqsExcel() {
    if (visibleRequests.length === 0 || exporting) return;
    setExporting(true);
    try {
      const { filename, subtitle } = getReqsExportMeta();
      await exportExcel(visibleRequests, reqExportCols, filename, { subtitle });
    } catch {
      showToast('ส่งออก Excel ไม่สำเร็จ', true);
    } finally {
      setExporting(false);
    }
  }

  function handleExportReqsCsv() {
    if (visibleRequests.length === 0) return;
    const { filename } = getReqsExportMeta();
    exportCSV(visibleRequests, reqExportCols, filename);
  }

  function close() { setOpen(false); setEditing(null); setForm(EMPTY); setImageFile(null); }
  function openAdd() { setEditing(null); setForm(EMPTY); setImageFile(null); setOpen(true); }
  function openEdit(a) {
    setEditing(a);
    setForm({ code: a.code || '', name: a.name || '', category: a.category || '', status: a.status || 'available',
      branch_id: a.branch_id ?? '', assigned_to: a.assigned_to || '', note: a.note || '' });
    setImageFile(null);
    setOpen(true);
  }

  async function save(e) {
    e.preventDefault();
    setSaving(true);
    try {
      const payload = { ...form, branch_id: form.branch_id === '' ? null : Number(form.branch_id) };
      const url = editing ? `/api/hr/assets/${editing.id}` : '/api/hr/assets';
      const res = await fetch(url, { method: editing ? 'PUT' : 'POST', headers: { ...authHeaders(), 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      const d = await res.json();
      if (!res.ok) { showToast(d.error || 'บันทึกไม่สำเร็จ', true); setSaving(false); return; }
      const assetId = editing ? editing.id : d.item.id;
      if (imageFile) {
        const fd = new FormData(); fd.append('file', imageFile);
        await fetch(`/api/hr/assets/${assetId}/image`, { method: 'POST', headers: authHeaders(), body: fd });
      }
      showToast('บันทึกแล้ว'); close(); load();
    } catch { showToast('เชื่อมต่อไม่สำเร็จ', true); }
    setSaving(false);
  }

  async function remove(a) {
    const ok = await confirmDialog({
      title: 'ยืนยันการลบทรัพย์สิน?',
      message: `คุณต้องการลบทรัพย์สิน "${a.name}" (${a.code}) ใช่หรือไม่ การดำเนินการนี้ไม่สามารถเรียกคืนได้`,
      confirmLabel: 'ลบทรัพย์สิน',
      destructive: true,
    });
    if (!ok) return;
    const res = await fetch(`/api/hr/assets/${a.id}`, { method: 'DELETE', headers: authHeaders() });
    if (res.ok) { showToast('ลบแล้ว'); load(); } else showToast('ลบไม่สำเร็จ', true);
  }

  async function reqAction(id, action) {
    const res = await fetch(`/api/hr/asset-requests/${id}/action`, { method: 'POST', headers: { ...authHeaders(), 'Content-Type': 'application/json' }, body: JSON.stringify({ action }) });
    if (res.ok) { showToast('ดำเนินการแล้ว'); load(); } else showToast('ไม่สำเร็จ', true);
  }

  const pendingCount = requests.filter((r) => r.status === 'pending').length;

  return (
    <div>
      <div className="hr-tabs">
        <button className={`hr-tab${tab === 'list' ? ' active' : ''}`} onClick={() => setTab('list')}>📦 ทรัพย์สิน</button>
        <button className={`hr-tab${tab === 'req' ? ' active' : ''}`} onClick={() => setTab('req')}>
          📨 คำขอเบิก/คืน {pendingCount > 0 && <span className="hr-badge hr-badge-red">{pendingCount}</span>}
        </button>
      </div>

      {tab === 'list' && (
        <>
          <div className="hr-toolbar">
            <div className="hr-search-box">
              <span className="hr-search-icon" aria-hidden="true" style={{ display: 'inline-flex', alignItems: 'center' }}>
                <AppIcon name="search" size={15} />
              </span>
              <input
                className="hr-search"
                placeholder="ค้นหารหัส/ชื่อทรัพย์สิน/หมวด/ผู้ถือครอง..."
                value={assetSearch}
                onChange={(e) => setAssetSearch(e.target.value)}
              />
              {assetSearch && (
                <button
                  type="button"
                  className="hr-search-clear"
                  onClick={() => setAssetSearch('')}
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
                onClick={handleExportAssetsExcel}
                disabled={visibleAssets.length === 0 || exporting}
              >
                <AppIcon name="download" size={14} /> {exporting ? 'กำลังส่งออก...' : 'ส่งออก Excel'}
              </button>
              <button
                type="button"
                className="hr-btn"
                onClick={handleExportAssetsCsv}
                disabled={visibleAssets.length === 0}
              >
                <AppIcon name="download" size={14} /> CSV
              </button>
              <button className="hr-btn hr-btn-primary" onClick={openAdd}>+ เพิ่มทรัพย์สิน</button>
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
              aria-label="กรองตามหมวดหมู่"
              value={assetCategory}
              onChange={(e) => setAssetCategory(e.target.value)}
              style={{
                padding: '6px 10px',
                borderRadius: 9,
                border: '1px solid var(--hr-border-solid)',
                background: '#F9F9FB',
                fontSize: 12.5,
                fontFamily: 'inherit',
                color: 'var(--hr-text)',
              }}
            >
              <option value="all">ทุกหมวดหมู่</option>
              {categoryOptions.map((cat) => (
                <option key={cat} value={cat}>{cat}</option>
              ))}
            </select>

            <select
              aria-label="กรองตามสถานะทรัพย์สิน"
              value={assetStatus}
              onChange={(e) => setAssetStatus(e.target.value)}
              style={{
                padding: '6px 10px',
                borderRadius: 9,
                border: '1px solid var(--hr-border-solid)',
                background: '#F9F9FB',
                fontSize: 12.5,
                fontFamily: 'inherit',
                color: 'var(--hr-text)',
              }}
            >
              <option value="all">ทุกสถานะ</option>
              {Object.entries(STATUS).map(([k, v]) => (
                <option key={k} value={k}>{v.l}</option>
              ))}
            </select>

            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, marginLeft: 'auto' }}>
              <span className="hr-badge hr-badge-blue">
                แสดง {visibleAssets.length.toLocaleString('th-TH')} / {assets.length.toLocaleString('th-TH')} รายการ
              </span>
              {hasAssetFilter && (
                <button
                  type="button"
                  className="hr-btn"
                  onClick={clearAssetFilters}
                  style={{ padding: '5px 10px', fontSize: 12 }}
                >
                  <AppIcon name="x" size={13} /> ล้างตัวกรอง
                </button>
              )}
            </div>
          </div>

          <div className="hr-emp-grid">
            {visibleAssets.map((a) => (
              <div className="hr-emp-card" key={a.id}>
                {a.image_url
                  ? <img src={imgSrc(a.image_url)} alt={a.name} style={{ width: '100%', height: 120, objectFit: 'cover', borderRadius: 12, marginBottom: 10 }} />
                  : <div style={{ width: '100%', height: 120, borderRadius: 12, marginBottom: 10, background: '#f1f2f8', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 38 }}>📦</div>}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div className="hr-emp-name">{a.name}</div>
                  <span className={`hr-badge hr-badge-${STATUS[a.status]?.c || 'gray'}`}>{STATUS[a.status]?.l || a.status}</span>
                </div>
                <div className="hr-emp-id">{a.code} · {a.category || '-'}</div>
                <div className="hr-emp-row"><span className="k">🏬 สาขา</span><span className="v">{branchName(a.branch_id)}</span></div>
                <div className="hr-emp-row"><span className="k">👤 ผู้ใช้</span><span className="v">{a.assigned_to || '-'}</span></div>
                <div className="hr-emp-actions">
                  <button className="hr-btn" style={{ flex: 1 }} onClick={() => openEdit(a)}>✏️ แก้ไข</button>
                  <button className="hr-btn hr-btn-icon hr-btn-danger" onClick={() => remove(a)}>🗑️</button>
                </div>
              </div>
            ))}
          </div>
          {visibleAssets.length === 0 && <div className="hr-empty">{assets.length === 0 ? 'ยังไม่มีทรัพย์สิน' : 'ไม่พบทรัพย์สินตามตัวกรอง'}</div>}
        </>
      )}

      {tab === 'req' && (
        <>
          <div className="hr-toolbar">
            <div className="hr-search-box">
              <span className="hr-search-icon" aria-hidden="true" style={{ display: 'inline-flex', alignItems: 'center' }}>
                <AppIcon name="search" size={15} />
              </span>
              <input
                className="hr-search"
                placeholder="ค้นหาทรัพย์สิน/พนักงาน/เหตุผล..."
                value={reqSearch}
                onChange={(e) => setReqSearch(e.target.value)}
              />
              {reqSearch && (
                <button
                  type="button"
                  className="hr-search-clear"
                  onClick={() => setReqSearch('')}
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
                onClick={handleExportReqsExcel}
                disabled={visibleRequests.length === 0 || exporting}
              >
                <AppIcon name="download" size={14} /> {exporting ? 'กำลังส่งออก...' : 'ส่งออก Excel'}
              </button>
              <button
                type="button"
                className="hr-btn"
                onClick={handleExportReqsCsv}
                disabled={visibleRequests.length === 0}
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
              value={reqEmployee}
              onChange={(e) => setReqEmployee(e.target.value)}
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
                value={reqDateFrom}
                onChange={(e) => setReqDateFrom(e.target.value)}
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
                value={reqDateTo}
                onChange={(e) => setReqDateTo(e.target.value)}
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
                แสดง {visibleRequests.length.toLocaleString('th-TH')} / {requests.length.toLocaleString('th-TH')} รายการ
              </span>
              {hasReqFilter && (
                <button
                  type="button"
                  className="hr-btn"
                  onClick={clearReqFilters}
                  style={{ padding: '5px 10px', fontSize: 12 }}
                >
                  <AppIcon name="x" size={13} /> ล้างตัวกรอง
                </button>
              )}
            </div>
          </div>

          <div className="hr-table-wrap">
            <table className="hr-table">
              <thead><tr><th>ทรัพย์สิน</th><th>พนักงาน</th><th>ประเภท</th><th>ส่งไปสาขา</th><th>เหตุผล</th><th>สถานะ</th><th>ผู้อนุมัติ</th><th></th></tr></thead>
              <tbody>
                {visibleRequests.map((r) => (
                  <tr key={r.id}>
                    <td>{r.assetCode} · {r.assetName}</td>
                    <td>{r.employeeName}</td>
                    <td><span className="hr-badge hr-badge-purple">{REQ_TYPE[r.type] || r.type}</span></td>
                    <td>{r.targetBranchName}</td>
                    <td>{r.reason || '-'}</td>
                    <td><span className={`hr-badge hr-badge-${REQ_STATUS[r.status]?.c}`}>{REQ_STATUS[r.status]?.l}</span></td>
                    <td>{r.approved_by || '-'}</td>
                    <td style={{ whiteSpace: 'nowrap', textAlign: 'right' }}>
                      {r.status === 'pending' && <>
                        <button className="hr-btn hr-btn-icon hr-btn-success" title="อนุมัติ" onClick={() => reqAction(r.id, 'approve')}>✓</button>
                        <button className="hr-btn hr-btn-icon hr-btn-danger" title="ปฏิเสธ" onClick={() => reqAction(r.id, 'reject')} style={{ marginLeft: 6 }}>✗</button>
                      </>}
                      {r.status === 'approved' && <button className="hr-btn" onClick={() => reqAction(r.id, 'deliver')}>🚚 จัดส่งแล้ว</button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {visibleRequests.length === 0 && <div className="hr-empty">{requests.length === 0 ? 'ยังไม่มีคำขอ' : 'ไม่พบคำขอตามตัวกรอง'}</div>}
          </div>
        </>
      )}

      {open ? (
        <div className="hr-modal-overlay">
          <div className="hr-modal" onClick={(e) => e.stopPropagation()}>
            <div className="hr-modal-header">
              <div className="hr-modal-title">{editing ? 'แก้ไขทรัพย์สิน' : 'เพิ่มทรัพย์สิน'}</div>
              <button className="hr-modal-close" onClick={close}>✕</button>
            </div>
            <form onSubmit={save}>
              <div className="hr-field"><label>รหัส *</label><input className="hr-input" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} required /></div>
              <div className="hr-field"><label>ชื่อทรัพย์สิน *</label><input className="hr-input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required /></div>
              <div className="hr-field"><label>หมวด</label><input className="hr-input" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} placeholder="รถ/โทรศัพท์/อุปกรณ์" /></div>
              <div className="hr-field"><label>สถานะ</label>
                <select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
                  {Object.entries(STATUS).map(([v, o]) => <option key={v} value={v}>{o.l}</option>)}
                </select>
              </div>
              <div className="hr-field"><label>สาขาที่อยู่</label>
                <select value={form.branch_id} onChange={(e) => setForm({ ...form, branch_id: e.target.value })}>
                  <option value="">— ไม่ระบุ —</option>
                  {branches.map((b) => <option key={b.id} value={b.id}>{b.code} · {b.name}</option>)}
                </select>
              </div>
              <div className="hr-field"><label>มอบให้พนักงาน</label>
                <select value={form.assigned_to} onChange={(e) => setForm({ ...form, assigned_to: e.target.value })}>
                  <option value="">— ไม่ระบุ —</option>
                  {employees.map((x) => <option key={x.employeeId} value={x.employeeId}>{x.employeeId} · {x.name}</option>)}
                </select>
              </div>
              <div className="hr-field"><label>รูปภาพ</label>
                <input ref={fileRef} type="file" accept="image/*" onChange={(e) => setImageFile(e.target.files?.[0] || null)} />
                {editing && editing.image_url && !imageFile &&
                  <img src={imgSrc(editing.image_url)} alt="" style={{ width: 100, marginTop: 8, borderRadius: 8 }} />}
              </div>
              <div className="hr-field"><label>หมายเหตุ</label><textarea value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} /></div>
              <div className="hr-modal-actions">
                <button type="button" className="hr-btn" onClick={close}>ยกเลิก</button>
                <button type="submit" className="hr-btn hr-btn-primary" disabled={saving}>{saving ? 'กำลังบันทึก...' : 'บันทึก'}</button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {toast && <div className={`hr-toast ${toast.e ? 'error' : ''}`}>{toast.m}</div>}
    </div>
  );
}
