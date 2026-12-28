'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import ResourceTable from '@/components/hr/ResourceTable';
import BulkShiftModal from './BulkShiftModal';
import {
  exportExcel,
  exportCSV,
  buildExportFilename,
  buildFilterSubtitle,
  authHeaders,
} from '@/components/hr/exportUtils';
import { AppIcon } from '@/components/ui/Icons';

const THAI_MONTHS = [
  'มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน',
  'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม',
];
const DOW = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัส', 'ศุกร์', 'เสาร์'];
const SHIFT_LABELS = { morning: 'เช้า', afternoon: 'บ่าย', night: 'ดึก', off: 'หยุด' };

const SHIFT_OPTIONS = Object.entries(SHIFT_LABELS).map(([value, label]) => ({ value, label }));

const TABLE_CONFIG = {
  resource: 'shifts',
  exportName: 'shifts',
  dateField: 'shift_date',
  searchPlaceholder: 'ค้นหารหัสพนักงาน...',
  columns: [
    { key: 'employee_id', label: 'พนักงาน' },
    { key: 'shift_date', label: 'วันที่' },
    {
      key: 'shift_type', label: 'กะ',
      badge: { morning: 'blue', afternoon: 'yellow', night: 'purple', off: 'gray' },
      badgeLabels: SHIFT_LABELS,
    },
    { key: 'start_time', label: 'เริ่ม' },
    { key: 'end_time', label: 'ถึง' },
    { key: 'note', label: 'หมายเหตุ' },
  ],
  fields: [
    { key: 'employee_id', label: 'พนักงาน', type: 'employee', required: true },
    { key: 'shift_date', label: 'วันที่', type: 'date', required: true },
    { key: 'shift_type', label: 'กะ', type: 'select', required: true, options: SHIFT_OPTIONS },
    { key: 'start_time', label: 'เวลาเริ่ม', type: 'time' },
    { key: 'end_time', label: 'เวลาสิ้นสุด', type: 'time' },
    { key: 'note', label: 'หมายเหตุ', type: 'text' },
  ],
};

export default function ShiftsPage() {
  const [view, setView] = useState('calendar');
  const today = new Date();
  const [year, setYear] = useState(today.getFullYear());
  const [month, setMonth] = useState(today.getMonth()); // 0-11
  const [activeBranch, setActiveBranch] = useState(
    typeof window !== 'undefined' ? localStorage.getItem('hr-active-branch') || 'all' : 'all'
  );
  const [selectedEmployee, setSelectedEmployee] = useState('all');
  const [shifts, setShifts] = useState([]);
  const [employees, setEmployees] = useState([]);
  const [branches, setBranches] = useState([]);
  const [patterns, setPatterns] = useState([]);
  const [modalDate, setModalDate] = useState(null);
  const [showBulk, setShowBulk] = useState(false);
  const [tableVersion, setTableVersion] = useState(0);
  const [form, setForm] = useState({ employee_id: '', pattern_id: '', shift_type: 'morning', start_time: '', end_time: '' });
  const [exporting, setExporting] = useState(false);
  const [toast, setToast] = useState(null);

  const showToast = (message, type = 'success') => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 3000);
  };

  const load = useCallback(async () => {
    const res = await fetch('/api/hr/shifts', { headers: authHeaders() });
    const data = await res.json();
    if (res.ok) setShifts(data.items || []);
  }, []);

  useEffect(() => {
    let cancelled = false;
    Promise.resolve().then(() => {
      if (!cancelled) load();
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
    fetch('/api/hr/shift-patterns', { headers: authHeaders() })
      .then((r) => r.json())
      .then((d) => { if (!cancelled) setPatterns(d.items || []); })
      .catch(() => {});

    return () => {
      cancelled = true;
      window.removeEventListener('hr-branch-change', handleBranchChange);
    };
  }, [load]);

  function nav(delta) {
    let m = month + delta;
    let y = year;
    if (m < 0) { m = 11; y -= 1; }
    if (m > 11) { m = 0; y += 1; }
    setMonth(m);
    setYear(y);
  }

  const empMap = useMemo(() => new Map(employees.map((e) => [e.employeeId, e])), [employees]);

  const branchEmployees = useMemo(() => {
    if (activeBranch === 'all') return employees;
    return employees.filter((e) => String(e.branchId || '') === String(activeBranch));
  }, [employees, activeBranch]);

  const branchEmpSet = useMemo(() => new Set(branchEmployees.map((e) => e.employeeId)), [branchEmployees]);

  const filteredShifts = useMemo(() => {
    return shifts.filter((s) => {
      if (activeBranch !== 'all' && employees.length > 0 && !branchEmpSet.has(s.employee_id)) return false;
      if (selectedEmployee !== 'all' && s.employee_id !== selectedEmployee) return false;
      return true;
    });
  }, [shifts, activeBranch, employees.length, branchEmpSet, selectedEmployee]);

  const empName = (id) => {
    const emp = empMap.get(id);
    return emp ? emp.name.split(' ')[0] : id;
  };

  const selectedEmployeeObj = empMap.get(form.employee_id);
  const availablePatterns = patterns.filter((p) => !p.branch_id || (selectedEmployeeObj?.branchId && Number(p.branch_id) === Number(selectedEmployeeObj.branchId)));

  function applyPattern(patternId) {
    const pattern = patterns.find((p) => String(p.id) === String(patternId));
    setForm((prev) => ({
      ...prev,
      pattern_id: patternId,
      shift_type: pattern?.shift_type || prev.shift_type,
      start_time: pattern?.start_time?.slice(0, 5) || prev.start_time,
      end_time: pattern?.end_time?.slice(0, 5) || prev.end_time,
    }));
  }

  function setEmployee(employeeId) {
    setForm((prev) => ({ ...prev, employee_id: employeeId, pattern_id: '' }));
  }

  async function addShift(e) {
    e.preventDefault();
    const res = await fetch('/api/hr/shifts', {
      method: 'POST',
      headers: authHeaders(true),
      body: JSON.stringify({ ...form, shift_date: modalDate }),
    });
    const data = await res.json();
    if (res.ok) { setModalDate(null); showToast('เพิ่มกะแล้ว'); load(); }
    else showToast(data.error || 'บันทึกไม่สำเร็จ', 'error');
  }

  // สร้าง grid ของเดือน
  const firstDow = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const cells = [];
  for (let i = 0; i < firstDow; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) cells.push(d);

  const dateStr = (d) => `${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const todayStr = new Date().toISOString().slice(0, 10);
  const monthPrefix = `${year}-${String(month + 1).padStart(2, '0')}`;
  const monthShifts = filteredShifts
    .filter((s) => s.shift_date?.startsWith(monthPrefix))
    .sort((a, b) => String(a.shift_date || '').localeCompare(String(b.shift_date || '')));

  const calendarExportCols = useMemo(() => [
    { key: 'shift_date', label: 'วันที่' },
    {
      key: 'employee_id',
      label: 'พนักงาน',
      format: (v) => {
        const emp = empMap.get(v);
        return emp ? `${v} · ${emp.name}` : v || '-';
      },
      exportValue: (row) => {
        const emp = empMap.get(row.employee_id);
        return emp ? `${row.employee_id} · ${emp.name}` : row.employee_id || '';
      },
    },
    {
      key: 'department',
      label: 'แผนก',
      format: (_, row) => empMap.get(row.employee_id)?.department || '-',
      exportValue: (row) => empMap.get(row.employee_id)?.department || '-',
    },
    {
      key: 'shift_type',
      label: 'กะ',
      badgeLabels: SHIFT_LABELS,
      exportValue: (row) => SHIFT_LABELS[row.shift_type] || row.shift_type || '-',
    },
    {
      key: 'time_range',
      label: 'เวลาเข้า-ออก',
      format: (_, row) => {
        const st = row.start_time ? row.start_time.slice(0, 5) : '';
        const en = row.end_time ? row.end_time.slice(0, 5) : '';
        return st || en ? `${st || '-'} - ${en || '-'}` : '-';
      },
      exportValue: (row) => {
        const st = row.start_time ? row.start_time.slice(0, 5) : '';
        const en = row.end_time ? row.end_time.slice(0, 5) : '';
        return st || en ? `${st || '-'} - ${en || '-'}` : '-';
      },
    },
    { key: 'note', label: 'หมายเหตุ' },
  ], [empMap]);

  function getExportMeta() {
    const emp = selectedEmployee !== 'all' ? empMap.get(selectedEmployee) : null;
    const branch = activeBranch !== 'all' ? branches.find((b) => String(b.id) === String(activeBranch)) : null;
    const filterState = {
      period: monthPrefix,
      selectedEmployee,
      employeeName: emp?.name,
      activeBranch,
      branchLabel: branch ? `${branch.code} ${branch.name}` : undefined,
    };
    return {
      filename: buildExportFilename('shifts_calendar', filterState),
      subtitle: buildFilterSubtitle({
        ...filterState,
        period: `${THAI_MONTHS[month]} ${year + 543}`,
      }),
    };
  }

  async function handleExportExcel() {
    if (monthShifts.length === 0 || exporting) return;
    setExporting(true);
    try {
      const { filename, subtitle } = getExportMeta();
      await exportExcel(monthShifts, calendarExportCols, filename, { subtitle });
    } catch {
      showToast('ส่งออก Excel ไม่สำเร็จ', 'error');
    } finally {
      setExporting(false);
    }
  }

  function handleExportCsv() {
    if (monthShifts.length === 0) return;
    const { filename } = getExportMeta();
    exportCSV(monthShifts, calendarExportCols, filename);
  }

  return (
    <div>
      <div className="hr-tabs">
        <button className={`hr-tab${view === 'calendar' ? ' active' : ''}`} onClick={() => setView('calendar')}>🗓️ ปฏิทิน</button>
        <button className={`hr-tab${view === 'list' ? ' active' : ''}`} onClick={() => setView('list')}>📋 รายการ</button>
        <button className="hr-btn hr-btn-primary" onClick={() => setShowBulk(true)} style={{ marginLeft: 'auto' }}>👥 จัดกะกลุ่ม</button>
      </div>

      {view === 'list' ? (
        <ResourceTable key={tableVersion} config={TABLE_CONFIG} />
      ) : (
        <div className="hr-card">
          <div className="hr-cal-head" style={{ flexWrap: 'wrap', gap: 8 }}>
            <button className="hr-btn hr-btn-icon" onClick={() => nav(-1)}>‹</button>
            <div className="hr-cal-month">{THAI_MONTHS[month]} {year + 543}</div>
            <button className="hr-btn hr-btn-icon" onClick={() => nav(1)}>›</button>
            <button className="hr-btn" onClick={() => { setYear(today.getFullYear()); setMonth(today.getMonth()); }}>วันนี้</button>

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

            {selectedEmployee !== 'all' && (
              <button
                type="button"
                className="hr-btn"
                onClick={() => setSelectedEmployee('all')}
                style={{ padding: '5px 10px', fontSize: 12 }}
              >
                <AppIcon name="x" size={13} /> ล้างตัวกรอง
              </button>
            )}

            <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span className="hr-badge hr-badge-purple">{monthShifts.length} กะเดือนนี้</span>
              <button
                type="button"
                className="hr-btn"
                onClick={handleExportExcel}
                disabled={monthShifts.length === 0 || exporting}
              >
                <AppIcon name="download" size={14} /> {exporting ? 'กำลังส่งออก...' : 'ส่งออก Excel'}
              </button>
              <button
                type="button"
                className="hr-btn"
                onClick={handleExportCsv}
                disabled={monthShifts.length === 0}
              >
                <AppIcon name="download" size={14} /> CSV
              </button>
            </div>
          </div>

          <div className="hr-cal-grid">
            {DOW.map((d, i) => (
              <div key={d} className={`hr-cal-dow${i === 0 || i === 6 ? ' weekend' : ''}`}>{d}</div>
            ))}
            {cells.map((d, i) => {
              if (d === null) return <div key={`e${i}`} className="hr-cal-day empty" />;
              const ds = dateStr(d);
              const dayShifts = filteredShifts.filter((s) => s.shift_date === ds);
              const dow = (firstDow + d - 1) % 7;
              return (
                <div
                  key={ds}
                  className={`hr-cal-day${ds === todayStr ? ' today' : ''}`}
                  onClick={() => { setForm({ employee_id: '', pattern_id: '', shift_type: 'morning', start_time: '', end_time: '' }); setModalDate(ds); }}
                >
                  <div className={`hr-cal-date${dow === 0 || dow === 6 ? ' weekend' : ''}`}>{d}</div>
                  {dayShifts.slice(0, 3).map((s) => (
                    <div key={s.id} className={`hr-cal-chip hr-chip-${s.shift_type}`}>
                      {empName(s.employee_id)} · {SHIFT_LABELS[s.shift_type]}
                    </div>
                  ))}
                  {dayShifts.length > 3 && <div className="hr-cal-chip hr-chip-off">+{dayShifts.length - 3} เพิ่มเติม</div>}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {modalDate && (
        <div className="hr-modal-overlay">
          <div className="hr-modal" onClick={(e) => e.stopPropagation()}>
            <div className="hr-modal-header">
              <div className="hr-modal-title">จัดกะ · {modalDate}</div>
              <button className="hr-modal-close" onClick={() => setModalDate(null)}>✕</button>
            </div>
            <form onSubmit={addShift}>
              <div className="hr-field">
                <label>พนักงาน *</label>
                <select value={form.employee_id} onChange={(e) => setEmployee(e.target.value)} required>
                  <option value="">— เลือกพนักงาน —</option>
                  {branchEmployees.map((emp) => (
                    <option key={emp.employeeId} value={emp.employeeId}>{emp.employeeId} · {emp.name}</option>
                  ))}
                </select>
              </div>
              <div className="hr-field">
                <label>รูปแบบกะ</label>
                <select value={form.pattern_id} onChange={(e) => applyPattern(e.target.value)} disabled={!form.employee_id}>
                  <option value="">— เลือกรูปแบบกะ —</option>
                  {availablePatterns.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} · {SHIFT_LABELS[p.shift_type] || p.shift_type} {p.branch_id ? '(สาขาพนักงาน)' : '(กลาง)'}
                    </option>
                  ))}
                </select>
              </div>
              <div className="hr-field">
                <label>กะ *</label>
                <select value={form.shift_type} onChange={(e) => setForm((p) => ({ ...p, shift_type: e.target.value }))}>
                  {SHIFT_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
              </div>
              <div className="hr-field"><label>เวลาเริ่ม</label><input className="hr-input" type="time" value={form.start_time} onChange={(e) => setForm((p) => ({ ...p, start_time: e.target.value }))} /></div>
              <div className="hr-field"><label>เวลาสิ้นสุด</label><input className="hr-input" type="time" value={form.end_time} onChange={(e) => setForm((p) => ({ ...p, end_time: e.target.value }))} /></div>
              <div className="hr-modal-actions">
                <button type="button" className="hr-btn" onClick={() => setModalDate(null)}>ยกเลิก</button>
                <button type="submit" className="hr-btn hr-btn-primary">บันทึก</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {showBulk && (
        <BulkShiftModal
          employees={employees}
          branches={branches}
          patterns={patterns}
          shiftLabels={SHIFT_LABELS}
          activeBranch={activeBranch}
          onClose={() => { setShowBulk(false); load(); setTableVersion((v) => v + 1); }}
          onSaved={(message) => { setShowBulk(false); showToast(message); load(); setTableVersion((v) => v + 1); }}
        />
      )}

      {toast && <div className={`hr-toast ${toast.type}`}>{toast.message}</div>}
    </div>
  );
}
