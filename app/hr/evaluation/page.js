'use client';

import { useEffect, useMemo, useState } from 'react';
import ResourceTable from '@/components/hr/ResourceTable';
import {
  exportExcel,
  exportCSV,
  buildExportFilename,
  buildFilterSubtitle,
  authHeaders,
} from '@/components/hr/exportUtils';
import { AppIcon } from '@/components/ui/Icons';

const HR_EVAL_CONFIG = {
  resource: 'evaluation',
  exportName: 'evaluations',
  periodField: 'period',
  searchPlaceholder: 'ค้นหารหัสพนักงาน/รอบ...',
  columns: [
    { key: 'employee_id', label: 'พนักงาน' },
    { key: 'period', label: 'รอบประเมิน' },
    { key: 'score', label: 'คะแนน' },
    { key: 'grade', label: 'เกรด' },
    { key: 'evaluator', label: 'ผู้ประเมิน' },
    {
      key: 'status', label: 'สถานะ',
      badge: { draft: 'gray', submitted: 'yellow', final: 'green' },
      badgeLabels: { draft: 'ร่าง', submitted: 'ส่งแล้ว', final: 'สรุปผล' },
    },
  ],
  fields: [
    { key: 'employee_id', label: 'พนักงาน', type: 'employee', required: true },
    { key: 'period', label: 'รอบประเมิน (เช่น 2569-H1)', type: 'text', required: true },
    { key: 'score', label: 'คะแนน', type: 'number' },
    { key: 'grade', label: 'เกรด (A/B/C/D)', type: 'text' },
    { key: 'evaluator', label: 'ผู้ประเมิน', type: 'text' },
    { key: 'comments', label: 'ความเห็น', type: 'textarea' },
    {
      key: 'status', label: 'สถานะ', type: 'select', default: 'draft',
      options: [
        { value: 'draft', label: 'ร่าง' },
        { value: 'submitted', label: 'ส่งแล้ว' },
        { value: 'final', label: 'สรุปผล' },
      ],
    },
  ],
};

function gradeColor(v) {
  if (v == null) return 'gray';
  if (v >= 4.5) return 'green';
  if (v >= 3.5) return 'blue';
  if (v >= 2.5) return 'yellow';
  return 'red';
}

function PeerSummary() {
  const [data, setData] = useState(null);
  const [period, setPeriod] = useState('');
  const [allPeriods, setAllPeriods] = useState([]);
  const [employees, setEmployees] = useState([]);
  const [branches, setBranches] = useState([]);
  const [activeBranch, setActiveBranch] = useState(
    typeof window !== 'undefined' ? localStorage.getItem('hr-active-branch') || 'all' : 'all'
  );
  const [search, setSearch] = useState('');
  const [selectedEmployee, setSelectedEmployee] = useState('all');
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    const handleBranchChange = (e) => {
      setActiveBranch(e.detail || 'all');
      setSelectedEmployee('all');
    };
    window.addEventListener('hr-branch-change', handleBranchChange);
    fetch('/api/hr/employees', { headers: authHeaders() })
      .then((r) => r.json())
      .then((d) => setEmployees(d.employees || []))
      .catch(() => {});
    fetch('/api/hr/branches', { headers: authHeaders() })
      .then((r) => r.json())
      .then((d) => setBranches(d.items || []))
      .catch(() => {});
    return () => window.removeEventListener('hr-branch-change', handleBranchChange);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const q = period ? `?period=${encodeURIComponent(period)}` : '';
    fetch(`/api/hr/peer-evaluations${q}`, { headers: authHeaders() })
      .then((r) => r.json())
      .then((d) => {
        if (cancelled) return;
        setData(d);
        if (Array.isArray(d?.periods) && d.periods.length > 0) {
          setAllPeriods((prev) => [...new Set([...prev, ...d.periods])].sort().reverse());
        }
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [period]);

  const empMap = useMemo(() => new Map(employees.map((e) => [e.employeeId, e])), [employees]);

  const branchEmployees = useMemo(() => {
    if (activeBranch === 'all') return employees;
    return employees.filter((e) => String(e.branchId || '') === String(activeBranch));
  }, [employees, activeBranch]);

  const summaryList = useMemo(() => data?.summary || [], [data]);
  const criteriaList = useMemo(() => data?.criteria || [], [data]);

  const filteredSummary = useMemo(() => {
    const q = search.trim().toLowerCase();
    return summaryList.filter((s) => {
      if (activeBranch !== 'all' && employees.length > 0) {
        const emp = empMap.get(s.targetId);
        if (!emp || String(emp.branchId || '') !== String(activeBranch)) return false;
      }
      if (selectedEmployee !== 'all' && s.targetId !== selectedEmployee) return false;
      if (!q) return true;
      return [s.targetId, s.name, s.department]
        .some((v) => String(v || '').toLowerCase().includes(q));
    });
  }, [summaryList, activeBranch, employees.length, empMap, selectedEmployee, search]);

  const exportRows = useMemo(() => {
    return filteredSummary.map((s) => {
      const flat = {
        targetId: s.targetId,
        name: s.name,
        department: s.department || '-',
        overall: s.overall != null ? s.overall : '-',
        count: s.count,
      };
      for (const c of criteriaList) {
        flat[c.key] = s.scores?.[c.key] != null ? s.scores[c.key] : '-';
      }
      return flat;
    });
  }, [filteredSummary, criteriaList]);

  const exportCols = useMemo(() => [
    { key: 'targetId', label: 'รหัสพนักงาน' },
    { key: 'name', label: 'พนักงาน' },
    { key: 'department', label: 'แผนก' },
    ...criteriaList.map((c) => ({ key: c.key, label: c.label })),
    { key: 'overall', label: 'เฉลี่ยรวม' },
    { key: 'count', label: 'จำนวนผู้ประเมิน' },
  ], [criteriaList]);

  function getExportMeta() {
    const emp = selectedEmployee !== 'all' ? empMap.get(selectedEmployee) : null;
    const branch = activeBranch !== 'all' ? branches.find((b) => String(b.id) === String(activeBranch)) : null;
    const filterState = {
      period: period || 'all',
      selectedEmployee,
      employeeName: emp?.name,
      activeBranch,
      branchLabel: branch ? `${branch.code} ${branch.name}` : undefined,
      search,
    };
    return {
      filename: buildExportFilename('peer_evaluations', filterState),
      subtitle: buildFilterSubtitle(filterState),
    };
  }

  async function handleExportExcel() {
    if (exportRows.length === 0 || exporting) return;
    setExporting(true);
    try {
      const { filename, subtitle } = getExportMeta();
      await exportExcel(exportRows, exportCols, filename, {
        subtitle,
        sumColumns: [],
      });
    } finally {
      setExporting(false);
    }
  }

  function handleExportCsv() {
    if (exportRows.length === 0) return;
    const { filename } = getExportMeta();
    exportCSV(exportRows, exportCols, filename);
  }

  const hasActiveFilter = Boolean(period || search || selectedEmployee !== 'all');

  if (!data) return <div className="hr-empty">กำลังโหลด...</div>;

  return (
    <div>
      <div className="hr-toolbar">
        <div className="hr-search-box">
          <span className="hr-search-icon" aria-hidden="true" style={{ display: 'inline-flex', alignItems: 'center' }}>
            <AppIcon name="search" size={15} />
          </span>
          <input
            className="hr-search"
            placeholder="ค้นหาชื่อ/รหัสพนักงาน/แผนก..."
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
            disabled={exportRows.length === 0 || exporting}
          >
            <AppIcon name="download" size={14} /> {exporting ? 'กำลังส่งออก...' : 'ส่งออก Excel'}
          </button>
          <button
            type="button"
            className="hr-btn"
            onClick={handleExportCsv}
            disabled={exportRows.length === 0}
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
          aria-label="กรองตามรอบประเมิน"
          value={period}
          onChange={(e) => setPeriod(e.target.value)}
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
          <option value="">ทุกรอบ</option>
          {(allPeriods.length > 0 ? allPeriods : data.periods || []).map((p) => (
            <option key={p} value={p}>{p}</option>
          ))}
        </select>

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

        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, marginLeft: 'auto' }}>
          <span className="hr-badge hr-badge-blue">
            แสดง {filteredSummary.length.toLocaleString('th-TH')} / {summaryList.length.toLocaleString('th-TH')} คน
          </span>
          {hasActiveFilter && (
            <button
              type="button"
              className="hr-btn"
              onClick={() => { setPeriod(''); setSearch(''); setSelectedEmployee('all'); }}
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
              <th>พนักงาน</th><th>แผนก</th>
              {criteriaList.map((c) => <th key={c.key}>{c.label}</th>)}
              <th>เฉลี่ยรวม</th><th>จำนวนผู้ประเมิน</th>
            </tr>
          </thead>
          <tbody>
            {filteredSummary.map((s) => (
              <tr key={s.targetId}>
                <td>{s.name}</td>
                <td>{s.department || '-'}</td>
                {criteriaList.map((c) => (
                  <td key={c.key}>{s.scores[c.key] != null ? s.scores[c.key] : '-'}</td>
                ))}
                <td><span className={`hr-badge hr-badge-${gradeColor(s.overall)}`}>{s.overall != null ? `${s.overall} / 5` : '-'}</span></td>
                <td>{s.count}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {filteredSummary.length === 0 && <div className="hr-empty">{summaryList.length === 0 ? 'ยังไม่มีผลประเมิน 360°' : 'ไม่พบผลประเมินตามตัวกรอง'}</div>}
      </div>
    </div>
  );
}

export default function EvaluationPage() {
  const [tab, setTab] = useState('hr');
  return (
    <div>
      <div className="hr-tabs">
        <button className={`hr-tab${tab === 'hr' ? ' active' : ''}`} onClick={() => setTab('hr')}>🎯 ประเมินผล (HR)</button>
        <button className={`hr-tab${tab === 'peer' ? ' active' : ''}`} onClick={() => setTab('peer')}>👥 ประเมิน 360° (เพื่อนร่วมงาน)</button>
      </div>
      {tab === 'hr' ? <ResourceTable config={HR_EVAL_CONFIG} /> : <PeerSummary />}
    </div>
  );
}
