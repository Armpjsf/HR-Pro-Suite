'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  exportExcel,
  exportCSV,
  buildExportFilename,
  buildFilterSubtitle,
  printPDF,
  authHeaders,
} from './exportUtils';
import { AppIcon } from '@/components/ui/Icons';
import { confirmDialog } from '@/components/ui/ConfirmDialog';
import useDialogFocus from '@/components/ui/useDialogFocus';

const WEEKDAY_OPTIONS = [
  { value: '1', label: 'จันทร์' },
  { value: '2', label: 'อังคาร' },
  { value: '3', label: 'พุธ' },
  { value: '4', label: 'พฤหัส' },
  { value: '5', label: 'ศุกร์' },
  { value: '6', label: 'เสาร์' },
  { value: '0', label: 'อาทิตย์' },
];

function formatWeekdays(value) {
  const days = String(value || '').split(',').filter(Boolean);
  if (days.length === 0) return '-';
  const byValue = new Map(WEEKDAY_OPTIONS.map((d) => [d.value, d.label]));
  return days.map((day) => byValue.get(day) || day).join(', ');
}

function getBangkokTodayYmd() {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Bangkok',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  } catch {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
}

function getQuickDatePresets() {
  const todayStr = getBangkokTodayYmd();
  const [y, m, d] = todayStr.split('-').map(Number);
  const utcToday = new Date(Date.UTC(y, m - 1, d));
  const iso = (dt) => dt.toISOString().slice(0, 10);

  const dow = utcToday.getUTCDay(); // 0=Sun..6=Sat
  const diffToMon = dow === 0 ? -6 : 1 - dow;
  const mon = new Date(utcToday);
  mon.setUTCDate(utcToday.getUTCDate() + diffToMon);
  const sun = new Date(mon);
  sun.setUTCDate(mon.getUTCDate() + 6);

  const monthEnd = new Date(Date.UTC(y, m, 0));
  const prevM = m === 1 ? 12 : m - 1;
  const prevY = m === 1 ? y - 1 : y;
  const prevMonthEnd = new Date(Date.UTC(prevY, prevM, 0));

  return [
    { key: 'today', label: 'วันนี้', from: todayStr, to: todayStr },
    { key: 'week', label: 'สัปดาห์นี้', from: iso(mon), to: iso(sun) },
    { key: 'month', label: 'เดือนนี้', from: `${y}-${String(m).padStart(2, '0')}-01`, to: iso(monthEnd) },
    { key: 'prev_month', label: 'เดือนก่อน', from: `${prevY}-${String(prevM).padStart(2, '0')}-01`, to: iso(prevMonthEnd) },
    { key: 'year', label: 'ปีนี้', from: `${y}-01-01`, to: `${y}-12-31` },
  ];
}

function toRowDateKey(val) {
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

const SUMMARY_TONE_STYLES = {
  blue: { bg: 'rgba(0, 122, 255, 0.08)', border: 'rgba(0, 122, 255, 0.22)', text: '#0062CC' },
  green: { bg: 'rgba(52, 199, 89, 0.10)', border: 'rgba(52, 199, 89, 0.28)', text: '#15803D' },
  yellow: { bg: 'rgba(255, 149, 0, 0.10)', border: 'rgba(255, 149, 0, 0.28)', text: '#B45309' },
  amber: { bg: 'rgba(255, 149, 0, 0.10)', border: 'rgba(255, 149, 0, 0.28)', text: '#B45309' },
  orange: { bg: 'rgba(255, 149, 0, 0.10)', border: 'rgba(255, 149, 0, 0.28)', text: '#B45309' },
  red: { bg: 'rgba(255, 59, 48, 0.09)', border: 'rgba(255, 59, 48, 0.25)', text: '#C81E1E' },
  purple: { bg: 'rgba(88, 86, 214, 0.09)', border: 'rgba(88, 86, 214, 0.24)', text: '#4F46E5' },
  gray: { bg: '#F8FAFC', border: 'rgba(60, 60, 67, 0.12)', text: '#0F172A' },
};

/**
 * ตาราง CRUD อเนกประสงค์สำหรับทุกหน้า /hr — Apple iOS / iPadOS Design System
 * พร้อมระบบ Multi-Select Bulk Actions & SVG Icons
 */
export default function ResourceTable({ config }) {
  const {
    resource, columns, fields,
    searchPlaceholder = 'ค้นหา...',
    canEdit = true, canDelete = true,
    exportName = resource,
    renderActions, headerExtra, transformBeforeSave,
    rowFilter, onItemsChange,
    statusFilter = true,
    emptyHint,
    dateField,
    endDateField,
    periodField,
    employeeFilter,
    departmentFilter,
    summaryBuilder,
    onFilterChange,
    refreshTrigger,
    showCsvExport = true,
  } = config;

  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusTab, setStatusTab] = useState('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [selectedEmployee, setSelectedEmployee] = useState('all');
  const [selectedDepartment, setSelectedDepartment] = useState('all');
  const [selectedPeriod, setSelectedPeriod] = useState('all');
  const [exporting, setExporting] = useState(false);
  const [showModal, setShowModal] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState({});
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState(null);
  const [employees, setEmployees] = useState([]);
  const [selectedIds, setSelectedIds] = useState(new Set());
  const [bulkProcessing, setBulkProcessing] = useState(false);
  const [bulkFailures, setBulkFailures] = useState([]);
  const searchTimer = useRef(null);
  const searchRef = useRef('');
  const modalRef = useRef(null);
  const initialForm = useRef('');
  const requestClose = useCallback(async () => {
    if (saving) return;
    if (JSON.stringify(form) !== initialForm.current && !(await confirmDialog({ title: 'ยังไม่ได้บันทึกข้อมูล', message: 'ต้องการปิดและทิ้งการแก้ไขหรือไม่?', confirmLabel: 'ทิ้งการแก้ไข', destructive: true }))) return;
    setShowModal(false);
  }, [saving, form]);
  useDialogFocus(modalRef, showModal, requestClose);

  const showToast = useCallback((message, type = 'success') => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 3200);
  }, []);

  const load = useCallback(async (q = '', preserveSelection = false) => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (q) params.set('q', q);
      if (dateField && (dateFrom || dateTo)) {
        params.set('dateCol', dateField);
        if (endDateField) params.set('endDateCol', endDateField);
        if (dateFrom) params.set('from', dateFrom);
        if (dateTo) params.set('to', dateTo);
      }
      const qs = params.toString();
      const url = `/api/hr/${resource}${qs ? `?${qs}` : ''}`;
      const res = await fetch(url, { headers: authHeaders() });
      const data = await res.json();
      if (res.ok) {
        setItems(data.items || []);
        if (!preserveSelection) setSelectedIds(new Set());
      }
      else showToast(data.error || 'โหลดข้อมูลไม่สำเร็จ', 'error');
    } catch {
      showToast('เชื่อมต่อไม่สำเร็จ', 'error');
    }
    setLoading(false);
  }, [resource, showToast, dateField, endDateField, dateFrom, dateTo]);

  useEffect(() => { load(searchRef.current); }, [load]);

  const loadRef = useRef(load);
  useEffect(() => {
    loadRef.current = load;
  }, [load]);

  useEffect(() => {
    if (refreshTrigger > 0) {
      loadRef.current(searchRef.current);
    }
  }, [refreshTrigger]);

  // ติดตาม active branch สำหรับกรองข้อมูลทุกตาราง
  const [activeBranch, setActiveBranch] = useState(
    typeof window !== 'undefined' ? localStorage.getItem('hr-active-branch') || 'all' : 'all'
  );
  useEffect(() => {
    const handleBranch = (e) => setActiveBranch(e.detail || 'all');
    window.addEventListener('hr-branch-change', handleBranch);
    return () => window.removeEventListener('hr-branch-change', handleBranch);
  }, []);

  // โหลดรายชื่อพนักงานเมื่อมี field หรือ column ที่เกี่ยวกับ employee หรือเปิดใช้ตัวกรองพนักงาน/แผนก
  const needEmployees =
    fields?.some((f) => f.type === 'employee') ||
    columns?.some((c) => c.key === 'employee_id' || c.employeeLookup);
  const showEmployeeFilter = employeeFilter !== undefined ? Boolean(employeeFilter) : Boolean(needEmployees);
  const showDepartmentFilter = departmentFilter !== undefined ? Boolean(departmentFilter) : Boolean(needEmployees);
  useEffect(() => {
    if (!needEmployees && !showEmployeeFilter && !showDepartmentFilter) return;
    fetch('/api/hr/employees', { headers: authHeaders() })
      .then((r) => r.json())
      .then((d) => setEmployees(d.employees || []))
      .catch(() => {});
  }, [needEmployees, showEmployeeFilter, showDepartmentFilter]);

  // โหลดรายชื่อสาขาเมื่อมี field type 'branch'
  const [branches, setBranches] = useState([]);
  const needBranches = fields?.some((f) => f.type === 'branch') || columns?.some((c) => c.branchLookup);
  useEffect(() => {
    if (!needBranches) return;
    fetch('/api/hr/branches', { headers: authHeaders() })
      .then((r) => r.json())
      .then((d) => setBranches(d.items || []))
      .catch(() => {});
  }, [needBranches]);

  // โหลดรายชื่อแผนกเมื่อมี field type 'department'
  const [departments, setDepartments] = useState([]);
  const needDepartments = fields?.some((f) => f.type === 'department');
  useEffect(() => {
    if (!needDepartments) return;
    fetch('/api/hr/departments', { headers: authHeaders() })
      .then((r) => r.json())
      .then((d) => setDepartments(d.items || []))
      .catch(() => {});
  }, [needDepartments]);

  // โหลดรายชื่อตำแหน่งเมื่อมี field type 'position'
  const [positions, setPositions] = useState([]);
  const needPositions = fields?.some((f) => f.type === 'position');
  useEffect(() => {
    if (!needPositions) return;
    fetch('/api/hr/positions', { headers: authHeaders() })
      .then((r) => r.json())
      .then((d) => setPositions(d.items || []))
      .catch(() => {});
  }, [needPositions]);

  function onSearch(value) {
    setSearch(value);
    searchRef.current = value;
    clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(() => load(value), 300);
  }

  function clearFilters() {
    const hadSearch = Boolean(search);
    const hadDates = Boolean(dateFrom || dateTo);
    clearTimeout(searchTimer.current);
    searchRef.current = '';
    setSearch('');
    setStatusTab('all');
    setDateFrom('');
    setDateTo('');
    setSelectedEmployee('all');
    setSelectedDepartment('all');
    setSelectedPeriod('all');
    setSelectedIds(new Set());
    if (hadSearch && !hadDates) {
      load('');
    }
  }

  function openAdd() {
    setEditing(null);
    const initial = {};
    for (const f of fields || []) initial[f.key] = f.default ?? (f.type === 'checkbox' ? false : '');
    setForm(initial);
    initialForm.current = JSON.stringify(initial);
    setShowModal(true);
  }

  function openEdit(row) {
    setEditing(row);
    const initial = {};
    for (const f of fields || []) initial[f.key] = row[f.key] ?? (f.type === 'checkbox' ? false : '');
    setForm(initial);
    initialForm.current = JSON.stringify(initial);
    setShowModal(true);
  }

  async function save(e) {
    e.preventDefault();
    setSaving(true);
    try {
      const url = editing ? `/api/hr/${resource}/${editing.id}` : `/api/hr/${resource}`;
      const payload = transformBeforeSave ? transformBeforeSave(form) : form;
      const res = await fetch(url, {
        method: editing ? 'PUT' : 'POST',
        headers: authHeaders(true),
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (res.ok) {
        setShowModal(false);
        showToast(editing ? 'บันทึกการแก้ไขเรียบร้อย' : 'เพิ่มรายการใหม่เรียบร้อย');
        load(search);
      } else {
        showToast(data.error || 'บันทึกไม่สำเร็จ', 'error');
      }
    } catch {
      showToast('เชื่อมต่อไม่สำเร็จ', 'error');
    }
    setSaving(false);
  }

  async function handleDeleteRow(row) {
    const ok = await confirmDialog({
      title: 'ยืนยันการลบรายการ?',
      message: 'คุณต้องการลบข้อมูลนี้ใช่หรือไม่ การดำเนินการนี้ไม่สามารถเรียกคืนได้',
      confirmLabel: 'ลบรายการ',
      destructive: true,
    });
    if (!ok) return;

    try {
      const res = await fetch(`/api/hr/${resource}/${row.id}`, {
        method: 'DELETE',
        headers: authHeaders(),
      });
      if (res.ok) {
        showToast('ลบรายการเรียบร้อยแล้ว');
        load(search);
      } else {
        const d = await res.json().catch(() => ({}));
        showToast(d.error || 'ลบไม่สำเร็จ', 'error');
      }
    } catch {
      showToast('เกิดข้อผิดพลาดในการลบ', 'error');
    }
  }

  function renderCell(col, row) {
    const value = row[col.key];
    if (col.key === 'employee_id' || col.employeeLookup) {
      const emp = employees.find((e) => e.employeeId === value);
      if (emp) {
        return (
          <span title={`${emp.name} (${emp.department || '-'})`}>
            <strong style={{ color: '#0F172A' }}>{value}</strong>{' '}
            <span style={{ color: '#475569', fontSize: 13 }}>· {emp.name}</span>
          </span>
        );
      }
      return value || '-';
    }
    if (col.branchLookup) {
      if (value === null || value === undefined || value === '') return 'ทุกสาขา';
      const b = branches.find((x) => x.id === value);
      return b ? `${b.code} · ${b.name}` : value;
    }
    if (col.type === 'weekdays') return formatWeekdays(value);
    if (col.badge) {
      const color = col.badge[value] || 'gray';
      return <span className={`hr-badge hr-badge-${color}`}>{col.badgeLabels?.[value] || value || '-'}</span>;
    }
    if (col.format) return col.format(value, row);
    return value === null || value === undefined || value === '' ? '-' : String(value);
  }

  function renderField(f) {
    const value = form[f.key];
    const set = (v) => setForm((prev) => ({ ...prev, [f.key]: v }));

    if (typeof f.render === 'function') {
      return f.render({ value, set, form, setForm });
    }

    if (f.type === 'select') {
      return (
        <select aria-labelledby={`field-label-${f.key}`} value={value} onChange={(e) => set(e.target.value)} required={f.required}>
          <option value="">— เลือก —</option>
          {f.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      );
    }
    if (f.type === 'employee') {
      return (
        <select aria-labelledby={`field-label-${f.key}`} value={value} onChange={(e) => set(e.target.value)} required={f.required}>
          <option value="">— เลือกพนักงาน —</option>
          {employees.map((emp) => (
            <option key={emp.employeeId} value={emp.employeeId}>
              {emp.employeeId} · {emp.name}
            </option>
          ))}
        </select>
      );
    }
    if (f.type === 'department') {
      return (
        <select aria-labelledby={`field-label-${f.key}`} value={value || ''} onChange={(e) => set(e.target.value)} required={f.required}>
          <option value="">— เลือกแผนก —</option>
          {departments.map((d) => (
            <option key={d.code || d.name} value={d.name}>{d.name} {d.code ? `(${d.code})` : ''}</option>
          ))}
          {value && !departments.some((d) => d.name === value || d.code === value) && (
            <option value={value}>{value} (เดิม)</option>
          )}
        </select>
      );
    }
    if (f.type === 'position') {
      const isKnown = positions.some((p) => p.title === value);
      const isCustomMode = value !== undefined && value !== null && value !== '' && !isKnown;
      return (
        <div>
          <select aria-labelledby={`field-label-${f.key}`}
            value={isCustomMode ? '__custom__' : (value || '')}
            onChange={(e) => {
              if (e.target.value === '__custom__') {
                set(value && !isKnown ? value : ' ');
              } else {
                set(e.target.value);
              }
            }}
            required={f.required && !isCustomMode}
          >
            <option value="">— เลือกตำแหน่ง —</option>
            {positions.map((p) => (
              <option key={p.id || p.title} value={p.title}>{p.title} {p.level ? `(${p.level})` : ''}</option>
            ))}
            <option value="__custom__">ระบุตำแหน่งอื่น (พิมพ์ชื่อเอง)...</option>
          </select>
          {(isCustomMode || value === ' ') && (
            <input aria-labelledby={`field-label-${f.key}`}
              type="text"
              className="hr-input"
              style={{ marginTop: 6 }}
              placeholder="พิมพ์ชื่อตำแหน่งงานที่ต้องการ..."
              value={value === ' ' ? '' : (value || '')}
              onChange={(e) => set(e.target.value)}
              required={f.required}
              autoFocus
            />
          )}
        </div>
      );
    }
    if (f.type === 'branch') {
      return (
        <select aria-labelledby={`field-label-${f.key}`} value={value ?? ''} onChange={(e) => set(e.target.value === '' ? '' : Number(e.target.value))} required={f.required}>
          <option value="">{f.allLabel || '— ทุกสาขา —'}</option>
          {branches.map((b) => (
            <option key={b.id} value={b.id}>{b.code} · {b.name}</option>
          ))}
        </select>
      );
    }
    if (f.type === 'textarea') {
      return <textarea aria-labelledby={`field-label-${f.key}`} value={value} onChange={(e) => set(e.target.value)} required={f.required} />;
    }
    if (f.type === 'checkbox') {
      return (
        <input aria-labelledby={`field-label-${f.key}`}
          type="checkbox"
          checked={!!value}
          onChange={(e) => set(e.target.checked)}
          style={{ width: 20, height: 20, accentColor: '#0284C7', cursor: 'pointer' }}
        />
      );
    }
    if (f.type === 'weekdays') {
      const selected = new Set(String(value || '').split(',').filter(Boolean));
      const toggle = (day) => {
        const next = new Set(selected);
        next.has(day) ? next.delete(day) : next.add(day);
        const ordered = WEEKDAY_OPTIONS.map((d) => d.value).filter((d) => next.has(d));
        set(ordered.join(','));
      };
      return (
        <div>
          <div className="hr-weekday-picker">
            {WEEKDAY_OPTIONS.map((day) => (
              <button
                key={day.value}
                type="button"
                className={`hr-tab${selected.has(day.value) ? ' active' : ''}`}
                onClick={() => toggle(day.value)}
              >
                {day.label}
              </button>
            ))}
          </div>
          <div className="hr-help-text">{f.help || 'เว้นว่าง = ใช้วันทำงานค่ากลางของบริษัท'}</div>
        </div>
      );
    }
    return (
      <input aria-labelledby={`field-label-${f.key}`}
        className="hr-input"
        type={f.type || 'text'}
        value={value}
        onChange={(e) => set(f.type === 'number' ? (e.target.value === '' ? '' : Number(e.target.value)) : e.target.value)}
        required={f.required}
        step={f.type === 'number' ? 'any' : undefined}
      />
    );
  }

  const hasRowActions = canEdit || canDelete || renderActions;
  const empMap = useMemo(
    () => new Map((employees || []).map((e) => [e.employeeId || e.employee_id, e])),
    [employees]
  );
  const statusCol = statusFilter ? columns.find((c) => c.key === 'status' && c.badge) : null;
  const canSelect = Boolean(statusCol || canDelete);

  // กรองตามสาขา + งวด + พนักงาน + แผนก + ช่วงวันที่ + rowFilter ภายนอก
  const scopedItems = useMemo(() => {
    return items.filter((row) => {
      if (activeBranch !== 'all') {
        if (row.branch_id !== undefined && row.branch_id !== null && row.branch_id !== '') {
          if (String(row.branch_id) !== String(activeBranch)) return false;
        } else if (row.employee_id) {
          const emp = empMap.get(row.employee_id);
          if (emp && emp.branchId && String(emp.branchId) !== String(activeBranch)) return false;
        }
      }
      if (periodField && selectedPeriod !== 'all') {
        if (String(row[periodField] || '') !== selectedPeriod) return false;
      }
      if (selectedEmployee !== 'all') {
        if (String(row.employee_id || '') !== selectedEmployee) return false;
      }
      if (selectedDepartment !== 'all') {
        const dept = row.department || empMap.get(row.employee_id)?.department || '';
        if (dept !== selectedDepartment) return false;
      }
      if (dateField && (dateFrom || dateTo)) {
        const startKey = toRowDateKey(row[dateField]);
        if (!startKey) return false;
        if (endDateField) {
          const endKey = toRowDateKey(row[endDateField]) || startKey;
          if (dateTo && startKey > dateTo) return false;
          if (dateFrom && endKey < dateFrom) return false;
        } else {
          if (dateFrom && startKey < dateFrom) return false;
          if (dateTo && startKey > dateTo) return false;
        }
      }
      if (rowFilter && !rowFilter(row)) return false;
      return true;
    });
  }, [
    items,
    activeBranch,
    empMap,
    periodField,
    selectedPeriod,
    selectedEmployee,
    selectedDepartment,
    dateField,
    endDateField,
    dateFrom,
    dateTo,
    rowFilter,
  ]);

  const filteredItems = useMemo(() => {
    return scopedItems.filter((row) => {
      if (statusCol && statusTab !== 'all' && String(row.status) !== statusTab) return false;
      if (!search) return true;
      const q = search.toLowerCase();
      for (const c of columns) {
        const v = row[c.key];
        if (v !== undefined && v !== null && String(v).toLowerCase().includes(q)) return true;
      }
      if (row.employee_id) {
        const emp = empMap.get(row.employee_id);
        if (emp && ((emp.name && emp.name.toLowerCase().includes(q)) || (emp.department && emp.department.toLowerCase().includes(q)))) {
          return true;
        }
      }
      return false;
    });
  }, [scopedItems, statusCol, statusTab, search, columns, empMap]);

  // แจ้งรายการทั้งหมด (หลังกรองสาขา) ให้หน้าแม่ใช้ทำสรุป
  const onItemsRef = useRef(onItemsChange);
  useEffect(() => {
    onItemsRef.current = onItemsChange;
  }, [onItemsChange]);

  useEffect(() => {
    if (onItemsRef.current) onItemsRef.current(items, { loading, activeBranch, empMap });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, loading, activeBranch, employees]);

  const onFilterChangeRef = useRef(onFilterChange);
  useEffect(() => {
    onFilterChangeRef.current = onFilterChange;
  }, [onFilterChange]);

  useEffect(() => {
    if (onFilterChangeRef.current) {
      onFilterChangeRef.current(filteredItems, {
        search,
        statusTab,
        activeBranch,
        dateFrom,
        dateTo,
        selectedEmployee,
        selectedDepartment,
        selectedPeriod,
      });
    }
  }, [
    filteredItems,
    search,
    statusTab,
    activeBranch,
    dateFrom,
    dateTo,
    selectedEmployee,
    selectedDepartment,
    selectedPeriod,
  ]);

  const periodOptions = useMemo(() => {
    if (!periodField) return [];
    return [...new Set(items.map((r) => r[periodField]).filter(Boolean).map(String))].sort((a, b) =>
      b.localeCompare(a)
    );
  }, [items, periodField]);

  const branchEmployees = useMemo(() => {
    if (activeBranch === 'all') return employees;
    return employees.filter((e) => !e.branchId || String(e.branchId) === String(activeBranch));
  }, [employees, activeBranch]);

  const departmentOptions = useMemo(() => {
    return [...new Set((employees || []).map((e) => e.department).filter(Boolean))].sort((a, b) =>
      a.localeCompare(b, 'th')
    );
  }, [employees]);

  const datePresets = useMemo(() => getQuickDatePresets(), []);

  const hasActiveFilter = Boolean(
    search ||
      statusTab !== 'all' ||
      dateFrom ||
      dateTo ||
      selectedEmployee !== 'all' ||
      selectedDepartment !== 'all' ||
      selectedPeriod !== 'all'
  );
  const showFilterBar = Boolean(dateField || periodField || showEmployeeFilter || showDepartmentFilter);

  const summaryCards = useMemo(() => {
    if (typeof summaryBuilder !== 'function') return [];
    const res = summaryBuilder(filteredItems, { employees, empMap });
    return Array.isArray(res) ? res : [];
  }, [summaryBuilder, filteredItems, employees, empMap]);

  const exportCols = useMemo(() => {
    return columns.map((c) => {
      if (c.exportValue) return c;
      if (c.key === 'employee_id' || c.employeeLookup) {
        return {
          ...c,
          format:
            c.format ||
            ((val) => {
              if (!val) return '-';
              const emp = empMap.get(val);
              return emp ? `${val} · ${emp.name}` : val;
            }),
          exportValue: (row) => {
            const val = row[c.key];
            if (!val) return '';
            const emp = empMap.get(val);
            return emp ? `${val} · ${emp.name}` : val;
          },
        };
      }
      if (c.branchLookup) {
        return {
          ...c,
          format:
            c.format ||
            ((val) => {
              if (val === null || val === undefined || val === '') return 'ทุกสาขา';
              const b = branches.find((x) => String(x.id) === String(val));
              return b ? `${b.code} · ${b.name}` : val;
            }),
          exportValue: (row) => {
            const val = row[c.key];
            if (val === null || val === undefined || val === '') return 'ทุกสาขา';
            const b = branches.find((x) => String(x.id) === String(val));
            return b ? `${b.code} · ${b.name}` : val;
          },
        };
      }
      if (c.badgeLabels) {
        return {
          ...c,
          exportValue: (row) => {
            const val = row[c.key];
            return c.badgeLabels[val] ?? val ?? '';
          },
        };
      }
      if (c.type === 'weekdays') {
        return {
          ...c,
          exportValue: (row) => formatWeekdays(row[c.key]),
        };
      }
      return c;
    });
  }, [columns, empMap, branches]);

  function getExportFilterContext() {
    const emp = selectedEmployee !== 'all' ? empMap.get(selectedEmployee) : null;
    const branch = activeBranch !== 'all' ? branches.find((b) => String(b.id) === String(activeBranch)) : null;
    return {
      search,
      statusTab,
      statusLabel: statusCol && statusTab !== 'all' ? statusCol.badgeLabels?.[statusTab] || statusTab : undefined,
      activeBranch,
      branchLabel: branch ? `${branch.code} ${branch.name}` : activeBranch !== 'all' ? activeBranch : undefined,
      dateFrom,
      dateTo,
      selectedEmployee,
      employeeName: emp?.name,
      selectedDepartment,
      selectedPeriod,
    };
  }

  async function handleExportExcel() {
    if (filteredItems.length === 0 || exporting) return;
    setExporting(true);
    try {
      const filterState = getExportFilterContext();
      const dynamicFilename = buildExportFilename(exportName, filterState);
      const subtitle = buildFilterSubtitle(filterState);
      await exportExcel(filteredItems, exportCols, dynamicFilename, { subtitle });
    } catch {
      showToast('ส่งออก Excel ไม่สำเร็จ', 'error');
    } finally {
      setExporting(false);
    }
  }

  function handleExportCsv() {
    if (filteredItems.length === 0) return;
    const filterState = getExportFilterContext();
    const dynamicFilename = buildExportFilename(exportName, filterState);
    exportCSV(filteredItems, exportCols, dynamicFilename);
  }

  const statusCounts = {};
  if (statusCol) {
    for (const row of scopedItems) statusCounts[row.status] = (statusCounts[row.status] || 0) + 1;
  }
  const statusOptions = statusCol
    ? Object.keys({ ...(statusCol.badgeLabels || statusCol.badge), ...statusCounts })
    : [];

  // Multi-select helpers
  const allSelected = filteredItems.length > 0 && filteredItems.every((row) => selectedIds.has(row.id));
  const someSelected = filteredItems.some((row) => selectedIds.has(row.id));

  function toggleAll() {
    if (allSelected) {
      const next = new Set(selectedIds);
      filteredItems.forEach((r) => next.delete(r.id));
      setSelectedIds(next);
    } else {
      const next = new Set(selectedIds);
      filteredItems.forEach((r) => next.add(r.id));
      setSelectedIds(next);
    }
  }

  function toggleRow(id) {
    const next = new Set(selectedIds);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelectedIds(next);
  }

  async function runBulk(method, newStatus) {
    const failed = [];
    setBulkProcessing(true);
    for (const id of selectedIds) {
      try {
        const approval = resource === 'leave' && method === 'PUT';
        const res = await fetch(approval ? `/api/hr/leave/${id}/approve` : `/api/hr/${resource}/${id}`, {
          method: approval ? 'POST' : method, headers: authHeaders(true),
          ...(method === 'PUT' ? { body: JSON.stringify(approval ? { action: newStatus === 'approved' ? 'approve' : 'reject' } : { status: newStatus }) } : {}),
        });
        if (!res.ok) { const d = await res.json().catch(() => ({})); failed.push({ id, error: d.error || 'ดำเนินการไม่สำเร็จ' }); }
      } catch { failed.push({ id, error: 'เชื่อมต่อไม่สำเร็จ' }); }
    }
    const done = selectedIds.size - failed.length;
    setBulkFailures(failed);
    await load(search, true);
    setSelectedIds(new Set(failed.map((f) => f.id)));
    showToast(`สำเร็จ ${done} รายการ · ไม่สำเร็จ ${failed.length} รายการ${failed.length ? ' — เลือกรายการที่ผิดไว้ให้แล้ว: ' + failed.map((f) => '#' + f.id + ' ' + f.error).join('; ') : ''}`, failed.length ? 'error' : 'success');
    setBulkProcessing(false);
  }
  async function handleBulkStatus(newStatus) {
    if (await confirmDialog({ title: 'เปลี่ยนสถานะรายการที่เลือก?', message: `จำนวน ${selectedIds.size} รายการ`, confirmLabel: 'ยืนยัน' })) await runBulk('PUT', newStatus);
  }
  async function handleBulkDelete() {
    if (await confirmDialog({ title: 'ลบรายการที่เลือก?', message: `จำนวน ${selectedIds.size} รายการ การลบไม่สามารถเรียกคืนได้`, confirmLabel: 'ลบรายการ', destructive: true })) await runBulk('DELETE');
  }

  return (
    <div>
      {bulkFailures.length > 0 && <div className="hr-card" role="alert"><p>มี {bulkFailures.length} รายการไม่สำเร็จ เลือกรายการเหล่านี้ไว้ให้แล้วเพื่อให้ลองใหม่ได้</p><ul>{bulkFailures.map((f) => <li key={f.id}>#{f.id}: {f.error}</li>)}</ul></div>}
      {/* Branch filtering subtle alert banner */}
      {activeBranch !== 'all' && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            padding: '8px 14px',
            marginBottom: 12,
            borderRadius: 10,
            background: '#EFF6FF',
            border: '1px solid #BFDBFE',
            color: '#1D4ED8',
            fontSize: 13,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <AppIcon name="branches" size={16} />
            <span>กำลังแสดงข้อมูลเฉพาะสาขาที่เลือก (ข้อมูลอาจไม่ครบถ้วนทั้งองค์กร)</span>
          </div>
          <button
            type="button"
            onClick={() => {
              localStorage.setItem('hr-active-branch', 'all');
              window.dispatchEvent(new CustomEvent('hr-branch-change', { detail: 'all' }));
            }}
            style={{
              border: 'none',
              background: '#DBEAFE',
              color: '#1E40AF',
              padding: '3px 10px',
              borderRadius: 6,
              fontSize: 12,
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            แสดงทุกสาขา ✕
          </button>
        </div>
      )}

      {headerExtra}

      {statusCol && statusOptions.length > 0 && (
        <div className="hr-segmented-wrap" style={{ marginBottom: 12 }}>
          <div className="hr-segmented-control" role="tablist">
            <button
              type="button"
              className={`hr-segmented-item${statusTab === 'all' ? ' active' : ''}`}
              onClick={() => { setStatusTab('all'); setSelectedIds(new Set()); }}
            >
              ทั้งหมด ({scopedItems.length})
            </button>
            {statusOptions.map((opt) => (
              <button
                key={opt}
                type="button"
                className={`hr-segmented-item${statusTab === opt ? ' active' : ''}`}
                onClick={() => { setStatusTab(opt); setSelectedIds(new Set()); }}
              >
                {statusCol.badgeLabels?.[opt] || opt} ({statusCounts[opt] || 0})
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Bulk Action Bar */}
      {canSelect && selectedIds.size > 0 && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            padding: '10px 16px',
            marginBottom: 12,
            borderRadius: 12,
            background: '#0F2942',
            color: '#FFFFFF',
            boxShadow: '0 4px 16px rgba(15, 41, 66, 0.25)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 13, fontWeight: 600 }}>
            <span style={{ background: '#0284C7', color: '#FFF', padding: '2px 8px', borderRadius: 999, fontSize: 12 }}>
              {selectedIds.size}
            </span>
            <span>เลือกแล้ว {selectedIds.size} รายการ</span>
            <button
              type="button"
              onClick={() => setSelectedIds(new Set())}
              style={{
                background: 'transparent',
                border: 'none',
                color: '#94A3B8',
                cursor: 'pointer',
                fontSize: 12,
                textDecoration: 'underline',
              }}
            >
              ยกเลิกการเลือก
            </button>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            {statusOptions.includes('approved') && (
              <button
                type="button"
                className="hr-btn"
                style={{ background: '#10B981', color: '#FFF', borderColor: 'transparent', fontSize: 12, padding: '6px 12px', display: 'inline-flex', alignItems: 'center', gap: 6 }}
                onClick={() => handleBulkStatus('approved')}
                disabled={bulkProcessing}
              >
                <AppIcon name="check" size={14} /> อนุมัติที่เลือกทั้งหมด ({selectedIds.size})
              </button>
            )}
            {statusOptions.includes('rejected') && (
              <button
                type="button"
                className="hr-btn"
                style={{ background: '#EF4444', color: '#FFF', borderColor: 'transparent', fontSize: 12, padding: '6px 12px', display: 'inline-flex', alignItems: 'center', gap: 6 }}
                onClick={() => handleBulkStatus('rejected')}
                disabled={bulkProcessing}
              >
                <AppIcon name="x" size={14} /> ไม่อนุมัติที่เลือก ({selectedIds.size})
              </button>
            )}
            {canDelete && (
              <button
                type="button"
                className="hr-btn hr-btn-danger"
                style={{ fontSize: 12, padding: '6px 12px', display: 'inline-flex', alignItems: 'center', gap: 6 }}
                onClick={handleBulkDelete}
                disabled={bulkProcessing}
              >
                <AppIcon name="trash" size={14} /> ลบที่เลือก ({selectedIds.size})
              </button>
            )}
          </div>
        </div>
      )}

      <div className="hr-toolbar">
        <div className="hr-search-box">
          <span className="hr-search-icon" aria-hidden="true" style={{ display: 'inline-flex', alignItems: 'center' }}>
            <AppIcon name="search" size={15} />
          </span>
          <input
            className="hr-search"
            placeholder={searchPlaceholder}
            value={search}
            onChange={(e) => onSearch(e.target.value)}
          />
          {search && (
            <button
              type="button"
              className="hr-search-clear"
              onClick={() => onSearch('')}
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
            disabled={filteredItems.length === 0 || exporting}
          >
            <AppIcon name="download" size={14} /> {exporting ? 'กำลังส่งออก...' : 'ส่งออก Excel'}
          </button>
          {showCsvExport !== false && (
            <button
              type="button"
              className="hr-btn"
              onClick={handleExportCsv}
              disabled={filteredItems.length === 0}
            >
              <AppIcon name="download" size={14} /> CSV
            </button>
          )}
          <button type="button" className="hr-btn" onClick={printPDF}>
            <AppIcon name="printer" size={14} /> พิมพ์ PDF
          </button>
          {fields && fields.length > 0 && (
            <button type="button" className="hr-btn hr-btn-primary" onClick={openAdd}>
              <AppIcon name="plus" size={14} /> เพิ่มรายการ
            </button>
          )}
        </div>
      </div>

      {(showFilterBar || hasActiveFilter) && (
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
          {periodField && (
            <select
              aria-label="กรองตามงวด"
              value={selectedPeriod}
              onChange={(e) => setSelectedPeriod(e.target.value)}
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
              <option value="all">ทุกงวด</option>
              {periodOptions.map((p) => (
                <option key={p} value={p}>{p}</option>
              ))}
            </select>
          )}

          {dateField && (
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
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
                {datePresets.map((preset) => {
                  const isActive = dateFrom === preset.from && dateTo === preset.to;
                  return (
                    <button
                      key={preset.key}
                      type="button"
                      onClick={() => {
                        setDateFrom(preset.from);
                        setDateTo(preset.to);
                      }}
                      style={{
                        padding: '5px 10px',
                        borderRadius: 999,
                        border: `1px solid ${isActive ? 'var(--hr-accent)' : 'var(--hr-border-solid)'}`,
                        background: isActive ? 'var(--hr-accent)' : '#F8FAFC',
                        color: isActive ? '#FFFFFF' : 'var(--hr-text-2)',
                        fontSize: 12,
                        fontWeight: 600,
                        fontFamily: 'inherit',
                        cursor: 'pointer',
                      }}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {showEmployeeFilter && (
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
              {branchEmployees.map((emp) => {
                const eid = emp.employeeId || emp.employee_id;
                return (
                  <option key={eid} value={eid}>
                    {eid} — {emp.name}
                  </option>
                );
              })}
            </select>
          )}

          {showDepartmentFilter && (
            <select
              aria-label="กรองตามแผนก"
              value={selectedDepartment}
              onChange={(e) => setSelectedDepartment(e.target.value)}
              style={{
                padding: '6px 10px',
                borderRadius: 9,
                border: '1px solid var(--hr-border-solid)',
                background: '#F9F9FB',
                fontSize: 12.5,
                fontFamily: 'inherit',
                color: 'var(--hr-text)',
                maxWidth: 180,
              }}
            >
              <option value="all">ทุกแผนก</option>
              {departmentOptions.map((dept) => (
                <option key={dept} value={dept}>{dept}</option>
              ))}
            </select>
          )}

          {hasActiveFilter && (
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, marginLeft: 'auto' }}>
              <span className="hr-badge hr-badge-blue">
                แสดง {filteredItems.length.toLocaleString('th-TH')} / {items.length.toLocaleString('th-TH')} รายการ
              </span>
              <button
                type="button"
                className="hr-btn"
                onClick={clearFilters}
                style={{ padding: '5px 10px', fontSize: 12 }}
              >
                <AppIcon name="x" size={13} /> ล้างตัวกรอง
              </button>
            </div>
          )}
        </div>
      )}

      {summaryCards.length > 0 && (
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: 10,
            marginBottom: 14,
          }}
        >
          {summaryCards.map((card, idx) => {
            const style = SUMMARY_TONE_STYLES[card.tone] || SUMMARY_TONE_STYLES.gray;
            return (
              <div
                key={`${card.label}-${idx}`}
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 2,
                  padding: '9px 14px',
                  borderRadius: 12,
                  background: style.bg,
                  border: `1px solid ${style.border}`,
                  minWidth: 130,
                }}
              >
                <span style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--hr-text-2)' }}>{card.label}</span>
                <span style={{ fontSize: 17, fontWeight: 800, color: style.text, fontVariantNumeric: 'tabular-nums' }}>
                  {card.value}
                </span>
              </div>
            );
          })}
        </div>
      )}

      <div className="hr-table-wrap hr-responsive-cards">
        <table className="hr-table">
          <thead>
            <tr>
              {canSelect && (
                <th style={{ width: 40, textAlign: 'center' }}>
                  <input
                    type="checkbox"
                    checked={allSelected}
                    ref={(el) => { if (el) el.indeterminate = someSelected && !allSelected; }}
                    onChange={toggleAll}
                    style={{ width: 16, height: 16, accentColor: '#0284C7', cursor: 'pointer' }}
                    aria-label="เลือกทั้งหมด"
                  />
                </th>
              )}
              {columns.map((c) => <th key={c.key}>{c.label}</th>)}
              {hasRowActions && <th style={{ textAlign: 'right' }}>จัดการ</th>}
            </tr>
          </thead>
          <tbody>
            {loading && Array.from({ length: 5 }).map((_, idx) => (
              <tr key={`sk-${idx}`}>
                {canSelect && (
                  <td style={{ textAlign: 'center' }}>
                    <div className="ios-skeleton" style={{ height: 16, width: 16, margin: '0 auto' }} />
                  </td>
                )}
                {columns.map((c) => (
                  <td key={c.key}>
                    <div className="ios-skeleton" style={{ height: 16, width: '75%' }} />
                  </td>
                ))}
                {hasRowActions && (
                  <td style={{ textAlign: 'right' }}>
                    <div className="ios-skeleton" style={{ height: 24, width: 64, marginLeft: 'auto' }} />
                  </td>
                )}
              </tr>
            ))}

            {!loading && filteredItems.map((row) => (
              <tr key={row.id} className={selectedIds.has(row.id) ? 'hr-row-selected' : ''}>
                {canSelect && (
                  <td style={{ textAlign: 'center' }}>
                    <input
                      type="checkbox"
                      checked={selectedIds.has(row.id)}
                      onChange={() => toggleRow(row.id)}
                      style={{ width: 16, height: 16, accentColor: '#0284C7', cursor: 'pointer' }}
                      aria-label={`เลือกแถว ${row.id}`}
                    />
                  </td>
                )}
                {columns.map((c) => <td key={c.key}>{renderCell(c, row)}</td>)}
                {hasRowActions && (
                  <td style={{ whiteSpace: 'nowrap', textAlign: 'right' }}>
                    {renderActions && renderActions(row, () => load(search), showToast)}
                    {canEdit && (
                      <button className="hr-btn hr-btn-icon" title="แก้ไข" onClick={() => openEdit(row)} style={{ marginLeft: 6 }}>
                        <AppIcon name="edit" size={14} />
                      </button>
                    )}
                    {canDelete && (
                      <button className="hr-btn hr-btn-icon hr-btn-danger" title="ลบ" onClick={() => handleDeleteRow(row)} style={{ marginLeft: 6 }}>
                        <AppIcon name="trash" size={14} />
                      </button>
                    )}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>

        {!loading && filteredItems.length === 0 && (
          <div className="hr-empty">
            <AppIcon name="folder" size={36} style={{ color: '#94A3B8', marginBottom: 8 }} />
            <div style={{ fontWeight: 600, color: '#0F172A', fontSize: 15, marginBottom: 4 }}>
              {activeBranch !== 'all' && items.length > 0
                ? 'ไม่พบข้อมูลในสาขาที่เลือก'
                : hasActiveFilter
                  ? 'ไม่พบข้อมูลที่ตรงกับตัวกรอง'
                  : 'ยังไม่มีรายการข้อมูล'}
            </div>
            <div style={{ fontSize: 13, color: '#64748B' }}>
              {activeBranch !== 'all' && items.length > 0
                ? `มีทั้งหมด ${items.length} รายการในสาขาอื่น — ลองสลับตัวกรองเป็น "ทุกสาขา" ที่แถบด้านบน`
                : hasActiveFilter
                  ? 'ลองปรับเงื่อนไขตัวกรองหรือกด "ล้างตัวกรอง"'
                  : (emptyHint || 'คลิกปุ่ม "+ เพิ่มรายการ" ด้านบนเพื่อสร้างข้อมูลใหม่')}
            </div>
          </div>
        )}

        <div className="hr-mobile-cards">
          {!loading && filteredItems.map((row) => {
            const titleCol = columns[0];
            const subCol = columns[1];
            return (
              <div className="hr-mobile-row-card" key={row.id}>
                <div className="hr-mobile-row-head">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    {canSelect && (
                      <input
                        type="checkbox"
                        checked={selectedIds.has(row.id)}
                        onChange={() => toggleRow(row.id)}
                        style={{ width: 18, height: 18, accentColor: '#0284C7' }}
                      />
                    )}
                    <div>
                      <div className="hr-mobile-row-title">{renderCell(titleCol, row)}</div>
                      {subCol && <div className="hr-mobile-row-sub">{subCol.label}: {renderCell(subCol, row)}</div>}
                    </div>
                  </div>
                  {columns.find((c) => c.key === 'status') && renderCell(columns.find((c) => c.key === 'status'), row)}
                </div>
                {columns.slice(1).filter((c) => c.key !== 'status').map((c) => (
                  <div className="hr-mobile-row-field" key={c.key}>
                    <span className="k">{c.label}</span>
                    <span className="v">{renderCell(c, row)}</span>
                  </div>
                ))}
                {hasRowActions && (
                  <div className="hr-mobile-row-actions">
                    {renderActions && renderActions(row, () => load(search), showToast)}
                    {canEdit && (
                      <button className="hr-btn" title="แก้ไข" onClick={() => openEdit(row)}>
                        <AppIcon name="edit" size={13} /> แก้ไข
                      </button>
                    )}
                    {canDelete && (
                      <button className="hr-btn hr-btn-danger" title="ลบ" onClick={() => handleDeleteRow(row)}>
                        <AppIcon name="trash" size={13} /> ลบ
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Form Sheet Modal */}
      {showModal && (
        <div className="hr-modal-overlay" onClick={requestClose}>
          <div className="hr-modal" ref={modalRef} role="dialog" aria-modal="true" aria-labelledby="resource-dialog-title" tabIndex={-1} onClick={(e) => e.stopPropagation()}>
            <div className="hr-modal-header">
              <div className="hr-modal-title" id="resource-dialog-title">{editing ? 'แก้ไขข้อมูล' : 'เพิ่มข้อมูลใหม่'}</div>
              <button className="hr-modal-close" disabled={saving} onClick={requestClose} aria-label="ปิดหน้าต่าง">✕</button>
            </div>
            <form onSubmit={save}>
              {(fields || []).map((f) => (
                <div className="hr-field" key={f.key}>
                  <label id={`field-label-${f.key}`}>{f.label}{f.required ? ' *' : ''}</label>
                  {renderField(f)}
                </div>
              ))}
              <div className="hr-modal-actions">
                <button type="button" className="hr-btn" disabled={saving} onClick={requestClose}>ยกเลิก</button>
                <button type="submit" className="hr-btn hr-btn-primary" disabled={saving}>
                  {saving ? 'กำลังบันทึก...' : 'บันทึกข้อมูล'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {toast && <div role="status" className={`hr-toast ${toast.type}`}>{toast.message}</div>}
    </div>
  );
}
