'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  exportExcel,
  exportCSV,
  buildExportFilename,
  buildFilterSubtitle,
  printPDF,
  authHeaders,
} from '@/components/hr/exportUtils';
import { AppIcon } from '@/components/ui/Icons';

const baht = (v) => Number(v || 0).toLocaleString('th-TH') + ' ฿';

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

const REPORT_EXPORT_COLUMNS = [
  { key: 'section', label: 'หมวดรายงาน' },
  { key: 'item', label: 'รายการ' },
  { key: 'metric', label: 'จำนวน / รายละเอียด' },
  { key: 'value', label: 'ยอดรวม / สรุปผล' },
];

export default function ReportsPage() {
  const [employees, setEmployees] = useState([]);
  const [leaveTypes, setLeaveTypes] = useState([]);
  const [payroll, setPayroll] = useState([]);
  const [expenses, setExpenses] = useState([]);
  const [branches, setBranches] = useState([]);
  const [selectedPeriod, setSelectedPeriod] = useState('all');
  const [selectedDepartment, setSelectedDepartment] = useState('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [exporting, setExporting] = useState(false);
  const [activeBranch, setActiveBranch] = useState(
    typeof window !== 'undefined' ? localStorage.getItem('hr-active-branch') || 'all' : 'all'
  );

  useEffect(() => {
    const handleBranch = (e) => setActiveBranch(e.detail || 'all');
    window.addEventListener('hr-branch-change', handleBranch);
    return () => window.removeEventListener('hr-branch-change', handleBranch);
  }, []);

  useEffect(() => {
    const headers = authHeaders();
    fetch('/api/hr/employees', { headers }).then((r) => r.json()).then((d) => {
      setEmployees(d.employees || []);
      setLeaveTypes(d.leaveTypes || []);
    }).catch(() => {});
    fetch('/api/hr/payroll', { headers }).then((r) => r.json()).then((d) => setPayroll(d.items || [])).catch(() => {});
    fetch('/api/hr/expenses', { headers }).then((r) => r.json()).then((d) => setExpenses(d.items || [])).catch(() => {});
    fetch('/api/hr/branches', { headers }).then((r) => r.json()).then((d) => setBranches(d.items || [])).catch(() => {});
  }, []);

  const periodOptions = useMemo(() => {
    return [...new Set(payroll.map((p) => p.period).filter(Boolean).map(String))].sort((a, b) =>
      b.localeCompare(a)
    );
  }, [payroll]);

  const departmentOptions = useMemo(() => {
    return [...new Set(employees.map((e) => e.department).filter(Boolean))].sort((a, b) =>
      a.localeCompare(b, 'th')
    );
  }, [employees]);

  // กรองตามสาขาและแผนกที่เลือก
  const filteredEmployees = useMemo(() => {
    return employees.filter((e) => {
      if (activeBranch !== 'all' && String(e.branchId || '') !== String(activeBranch)) return false;
      if (selectedDepartment !== 'all' && (e.department || '') !== selectedDepartment) return false;
      return true;
    });
  }, [employees, activeBranch, selectedDepartment]);

  const scopedEmpSet = useMemo(() => new Set(filteredEmployees.map((e) => e.employeeId)), [filteredEmployees]);
  const inScope = (empId) => (activeBranch === 'all' && selectedDepartment === 'all') || scopedEmpSet.has(empId);

  const filteredPayroll = payroll.filter((p) => {
    if (!inScope(p.employee_id)) return false;
    if (selectedPeriod !== 'all' && String(p.period || '') !== selectedPeriod) return false;
    return true;
  });

  const filteredExpenses = expenses.filter((ex) => {
    if (!inScope(ex.employee_id)) return false;
    if (dateFrom || dateTo) {
      const key = toDateKey(ex.claim_date || ex.created_at);
      if (!key) return false;
      if (dateFrom && key < dateFrom) return false;
      if (dateTo && key > dateTo) return false;
    }
    return true;
  });

  // 1. จำนวนพนักงานต่อแผนก
  const byDept = {};
  for (const e of filteredEmployees) {
    const key = e.department || '(ไม่ระบุแผนก)';
    byDept[key] = (byDept[key] || 0) + 1;
  }

  // 2. รวมการใช้วันลาจากตาราง employee_leave_balances จริง
  const leaveTypeNameMap = new Map(leaveTypes.map((lt) => [lt.code, lt.name]));
  const leaveByCode = {};
  for (const e of filteredEmployees) {
    for (const row of e.leaveBalances || []) {
      const code = row.leave_type;
      if (!leaveByCode[code]) {
        leaveByCode[code] = {
          label: leaveTypeNameMap.get(code) || (code === 'annual' ? 'ลาพักร้อน' : code === 'sick' ? 'ลาป่วย' : code === 'personal' ? 'ลากิจ' : code),
          used: 0,
          total: 0,
        };
      }
      leaveByCode[code].used += Number(row.used_days) || 0;
      leaveByCode[code].total += Number(row.total_days) || 0;
    }
  }

  // 3. สรุปเงินเดือนสุทธิ, ภ.ง.ด.1 (ภาษี), และ สปส.1-10 (ประกันสังคม) รายงวด (เฉพาะงวดที่จ่ายแล้ว status === 'paid')
  const byPeriod = {};
  for (const p of filteredPayroll) {
    if (p.status !== 'paid') continue;
    if (!byPeriod[p.period]) {
      byPeriod[p.period] = { net: 0, tax: 0, ssoEmp: 0, count: 0 };
    }
    byPeriod[p.period].net += Number(p.net) || 0;
    byPeriod[p.period].tax += Number(p.tax) || 0;
    byPeriod[p.period].ssoEmp += Number(p.sso) || 0;
    byPeriod[p.period].count += 1;
  }

  // 4. เบิกค่าใช้จ่ายตามสถานะ
  const expenseByStatus = {};
  for (const ex of filteredExpenses) {
    expenseByStatus[ex.status] = (expenseByStatus[ex.status] || 0) + (Number(ex.amount) || 0);
  }
  const EXPENSE_LABELS = { pending: 'รออนุมัติ', approved: 'อนุมัติแล้ว', rejected: 'ปฏิเสธ', paid: 'จ่ายแล้ว' };
  const scopeParts = [];
  if (activeBranch !== 'all') scopeParts.push('เฉพาะสาขาที่เลือก');
  if (selectedDepartment !== 'all') scopeParts.push(`แผนก ${selectedDepartment}`);
  const branchSuffix = scopeParts.length ? ` (${scopeParts.join(' · ')})` : '';

  const hasActiveFilter = Boolean(selectedPeriod !== 'all' || selectedDepartment !== 'all' || dateFrom || dateTo);

  function clearFilters() {
    setSelectedPeriod('all');
    setSelectedDepartment('all');
    setDateFrom('');
    setDateTo('');
  }

  const exportRows = (() => {
    const rows = [];
    for (const [dept, count] of Object.entries(byDept)) {
      rows.push({
        section: 'จำนวนพนักงานต่อแผนก',
        item: dept,
        metric: `${count} คน`,
        value: count,
      });
    }
    rows.push({
      section: 'จำนวนพนักงานต่อแผนก',
      item: 'รวมทั้งหมด',
      metric: `${filteredEmployees.length} คน`,
      value: filteredEmployees.length,
    });

    for (const info of Object.values(leaveByCode)) {
      rows.push({
        section: 'การใช้วันลาสะสม',
        item: info.label,
        metric: `ใช้ไป ${info.used} วัน`,
        value: `โควตารวม ${info.total} วัน`,
      });
    }

    for (const [period, d] of Object.entries(byPeriod).sort((a, b) => b[0].localeCompare(a[0]))) {
      rows.push({
        section: 'เงินเดือนสุทธิรวมรายงวด',
        item: `งวด ${period}`,
        metric: `${d.count} คน`,
        value: baht(d.net),
      });
      rows.push({
        section: 'ภาษี ภ.ง.ด.1 & ประกันสังคม สปส.1-10',
        item: `งวด ${period} — ภาษีหัก ณ ที่จ่าย (ภ.ง.ด.1)`,
        metric: `${d.count} คน`,
        value: baht(d.tax),
      });
      rows.push({
        section: 'ภาษี ภ.ง.ด.1 & ประกันสังคม สปส.1-10',
        item: `งวด ${period} — ประกันสังคม 5%+5% (สปส.1-10)`,
        metric: `พนักงาน ${baht(d.ssoEmp)} + นายจ้าง ${baht(d.ssoEmp)}`,
        value: baht(d.ssoEmp * 2),
      });
    }

    for (const [st, total] of Object.entries(expenseByStatus)) {
      rows.push({
        section: 'เบิกค่าใช้จ่ายตามสถานะ',
        item: EXPENSE_LABELS[st] || st,
        metric: dateFrom || dateTo ? `${dateFrom || '...'} ถึง ${dateTo || '...'}` : 'ทุกช่วงวันที่',
        value: baht(total),
      });
    }
    return rows;
  })();

  function getExportMeta() {
    const branch = activeBranch !== 'all' ? branches.find((b) => String(b.id) === String(activeBranch)) : null;
    const filterState = {
      activeBranch,
      branchLabel: branch ? `${branch.code} ${branch.name}` : undefined,
      selectedPeriod,
      selectedDepartment,
      dateFrom,
      dateTo,
    };
    return {
      filename: buildExportFilename('hr_summary_report', filterState),
      subtitle: buildFilterSubtitle(filterState),
    };
  }

  async function handleExportExcel() {
    if (exportRows.length === 0 || exporting) return;
    setExporting(true);
    try {
      const { filename, subtitle } = getExportMeta();
      await exportExcel(exportRows, REPORT_EXPORT_COLUMNS, filename, {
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
    exportCSV(exportRows, REPORT_EXPORT_COLUMNS, filename);
  }

  return (
    <div>
      <div className="hr-toolbar">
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
          <button type="button" className="hr-btn" onClick={printPDF}>
            <AppIcon name="printer" size={14} /> พิมพ์รายงาน (PDF)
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
          aria-label="กรองตามงวดเงินเดือน"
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
          <option value="all">ทุกงวดเงินเดือน</option>
          {periodOptions.map((p) => (
            <option key={p} value={p}>งวด {p}</option>
          ))}
        </select>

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
          }}
        >
          <option value="all">ทุกแผนก</option>
          {departmentOptions.map((dept) => (
            <option key={dept} value={dept}>{dept}</option>
          ))}
        </select>

        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
          <span style={{ fontSize: 12, color: 'var(--hr-text-3)' }}>เบิกจ่าย:</span>
          <input
            type="date"
            aria-label="เบิกจ่ายตั้งแต่วันที่"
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
            aria-label="เบิกจ่ายถึงวันที่"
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

        {hasActiveFilter && (
          <button
            type="button"
            className="hr-btn"
            onClick={clearFilters}
            style={{ padding: '5px 10px', fontSize: 12, marginLeft: 'auto' }}
          >
            <AppIcon name="x" size={13} /> ล้างตัวกรอง
          </button>
        )}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 16 }}>
        <div className="hr-card">
          <h3 className="hr-section-title">🏢 จำนวนพนักงานต่อแผนก{branchSuffix}</h3>
          {Object.entries(byDept).map(([dept, count]) => (
            <div key={dept} className="hr-emp-row">
              <span className="k">{dept}</span>
              <span className="v">{count} คน</span>
            </div>
          ))}
          <div className="hr-emp-row" style={{ fontWeight: 700 }}>
            <span className="k">รวมทั้งหมด</span><span className="v">{filteredEmployees.length} คน</span>
          </div>
        </div>

        <div className="hr-card">
          <h3 className="hr-section-title">🏖️ การใช้วันลาสะสม{branchSuffix}</h3>
          {Object.keys(leaveByCode).length === 0 && <div className="hr-empty">ยังไม่มีข้อมูลโควตาวันลา</div>}
          {Object.entries(leaveByCode).map(([code, info]) => (
            <div key={code} className="hr-emp-row">
              <span className="k">{info.label}</span>
              <span className="v">ใช้ไป {info.used} / โควตารวม {info.total} วัน</span>
            </div>
          ))}
        </div>

        <div className="hr-card">
          <h3 className="hr-section-title">💰 เงินเดือนสุทธิรวมรายงวด{branchSuffix}</h3>
          {Object.keys(byPeriod).length === 0 && <div className="hr-empty">ยังไม่มีข้อมูลเงินเดือน</div>}
          {Object.entries(byPeriod).sort((a, b) => b[0].localeCompare(a[0])).map(([period, d]) => (
            <div key={period} className="hr-emp-row">
              <span className="k">งวด {period} ({d.count} คน)</span>
              <span className="v" style={{ fontWeight: 700, color: '#16a34a' }}>{baht(d.net)}</span>
            </div>
          ))}
        </div>

        <div className="hr-card">
          <h3 className="hr-section-title">🏛️ สรุปภาษี ภ.ง.ด.1 & ประกันสังคม สปส.1-10{branchSuffix}</h3>
          {Object.keys(byPeriod).length === 0 && <div className="hr-empty">ยังไม่มีข้อมูลนำส่ง</div>}
          {Object.entries(byPeriod).sort((a, b) => b[0].localeCompare(a[0])).map(([period, d]) => (
            <div key={period} style={{ borderBottom: '1px solid #f1f5f9', padding: '8px 0', fontSize: 13 }}>
              <div style={{ fontWeight: 700, color: '#1e293b', marginBottom: 4 }}>ประจำงวด {period}</div>
              <div className="hr-emp-row">
                <span className="k">• ภาษีหัก ณ ที่จ่าย (ภ.ง.ด.1)</span>
                <span className="v">{baht(d.tax)}</span>
              </div>
              <div className="hr-emp-row">
                <span className="k">• ปกส. พนักงาน 5% + นายจ้าง 5% (สปส.1-10)</span>
                <span className="v">{baht(d.ssoEmp * 2)} <small style={{ color: '#64748b' }}>({baht(d.ssoEmp)} x 2)</small></span>
              </div>
            </div>
          ))}
        </div>

        <div className="hr-card">
          <h3 className="hr-section-title">🧾 เบิกค่าใช้จ่ายตามสถานะ{branchSuffix}</h3>
          {Object.keys(expenseByStatus).length === 0 && <div className="hr-empty">ยังไม่มีข้อมูลเบิกจ่าย</div>}
          {Object.entries(expenseByStatus).map(([st, total]) => (
            <div key={st} className="hr-emp-row">
              <span className="k">{EXPENSE_LABELS[st] || st}</span>
              <span className="v">{baht(total)}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
