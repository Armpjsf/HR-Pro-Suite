'use client';

import TmsPayrollPanel from '@/components/hr/TmsPayrollPanel';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import ResourceTable from '@/components/hr/ResourceTable';
import { authHeaders } from '@/components/hr/exportUtils';
import { confirmDialog } from '@/components/ui/ConfirmDialog';
import useDialogFocus from '@/components/ui/useDialogFocus';
import { formatPayrollPeriodLabel, parsePayrollPeriod, ssoWageCap } from '@/lib/payroll';
import BrandedDocHeader, {
  BrandedDocFooter,
  BrandedPayslipBreakdown,
  formatDocNumber,
  resolveDocColors,
  thaiBahtText,
} from '@/components/hr/BrandedDocHeader';

const baht = (v) => Number(v || 0).toLocaleString('th-TH') + ' ฿';
const num = (v) => Number(v || 0).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export default function PayrollPage() {
  const [viewSlip, setViewSlip] = useState(null);
  const [showGenModal, setShowGenModal] = useState(false);
  const [genPeriod, setGenPeriod] = useState(new Date().toISOString().slice(0, 7));
  const [genCycle, setGenCycle] = useState('');
  const [genOverwrite, setGenOverwrite] = useState(false);
  const [genLoading, setGenLoading] = useState(false);
  const [genFailures, setGenFailures] = useState([]);
  const [genSummary, setGenSummary] = useState(null);

  const [showBatchModal, setShowBatchModal] = useState(false);
  const [batchPeriod, setBatchPeriod] = useState(new Date().toISOString().slice(0, 7));
  const [batchCycle, setBatchCycle] = useState('');
  const [batchLoading, setBatchLoading] = useState(false);

  const [payrollRevision, setPayrollRevision] = useState(0);
  const [toast, setToast] = useState(null);
  const [filteredItems, setFilteredItems] = useState([]);
  const [activeFilters, setActiveFilters] = useState({
    selectedPeriod: 'all',
    selectedEmployee: 'all',
    activeBranch: 'all',
    selectedDepartment: 'all',
    statusTab: 'all',
    search: '',
  });
  const payrollStats = useMemo(() => {
    const list = Array.isArray(filteredItems) ? filteredItems : [];
    const totalNet = list.reduce((acc, curr) => acc + (Number(curr.net) || 0), 0);
    const totalTax = list.reduce((acc, curr) => acc + (Number(curr.tax) || 0), 0);
    const totalSso = list.reduce((acc, curr) => acc + (Number(curr.sso) || 0), 0);
    const paidCount = list.filter((x) => x.status === 'paid' || x.status === 'notified').length;
    return { totalNet, totalTax, totalSso, count: list.length, paidCount };
  }, [filteredItems]);
  const [exportingFormat, setExportingFormat] = useState(null);

  // Single-Employee Payroll Calculator state
  const [showSingleModal, setShowSingleModal] = useState(false);
  const [employees, setEmployees] = useState([]);
  const [employeesLoading, setEmployeesLoading] = useState(false);
  const [singleEmpSearch, setSingleEmpSearch] = useState('');
  const [singleEmployeeId, setSingleEmployeeId] = useState('');
  const [singlePeriod, setSinglePeriod] = useState(new Date().toISOString().slice(0, 7));
  const [singleCycle, setSingleCycle] = useState('');
  const [singleOverwrite, setSingleOverwrite] = useState(false);
  const [singlePreview, setSinglePreview] = useState(null);
  const [singlePreviewing, setSinglePreviewing] = useState(false);
  const [singleSaving, setSingleSaving] = useState(false);
  const [singleError, setSingleError] = useState('');
  const singleModalRef = useRef(null);

  const closeSingleModal = useCallback(() => {
    if (singlePreviewing || singleSaving) return;
    setShowSingleModal(false);
  }, [singlePreviewing, singleSaving]);
  useDialogFocus(singleModalRef, showSingleModal, closeSingleModal);

  const showToast = useCallback((message, type = 'success') => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 3500);
  }, []);

  const handleFilterChange = useCallback((items, filters) => {
    setFilteredItems(Array.isArray(items) ? items : []);
    if (filters) {
      setActiveFilters(filters);
    }
  }, []);

  const activeEmployees = useMemo(() => {
    return (employees || []).filter((e) => !e.status || e.status === 'active');
  }, [employees]);

  const filteredSingleEmployees = useMemo(() => {
    const q = singleEmpSearch.trim().toLowerCase();
    if (!q) return activeEmployees;
    return activeEmployees.filter((e) => {
      const id = String(e.employeeId || '').toLowerCase();
      const name = String(e.name || '').toLowerCase();
      const dept = String(e.department || '').toLowerCase();
      return id.includes(q) || name.includes(q) || dept.includes(q);
    });
  }, [activeEmployees, singleEmpSearch]);

  const selectedSingleEmployee = useMemo(
    () => activeEmployees.find((e) => e.employeeId === singleEmployeeId) || null,
    [activeEmployees, singleEmployeeId],
  );

  async function openSingleModal() {
    setSinglePreview(null);
    setSingleError('');
    setSingleEmpSearch('');
    setSingleOverwrite(false);

    const filterPeriod = activeFilters.selectedPeriod && activeFilters.selectedPeriod !== 'all'
      ? parsePayrollPeriod(activeFilters.selectedPeriod)
      : null;
    if (filterPeriod) {
      setSinglePeriod(filterPeriod.month);
      setSingleCycle(filterPeriod.half === 1 ? '-1' : filterPeriod.half === 2 ? '-2' : '');
    } else {
      setSinglePeriod(new Date().toISOString().slice(0, 7));
      setSingleCycle('');
    }
    if (activeFilters.selectedEmployee && activeFilters.selectedEmployee !== 'all') {
      setSingleEmployeeId(activeFilters.selectedEmployee);
    }

    setShowSingleModal(true);
    setEmployeesLoading(true);
    try {
      const res = await fetch('/api/hr/employees', { headers: authHeaders() });
      const data = await res.json();
      if (res.ok) {
        setEmployees(data.employees || []);
      } else {
        setSingleError(data.error || 'โหลดรายชื่อพนักงานไม่สำเร็จ');
      }
    } catch {
      setSingleError('ไม่สามารถโหลดรายชื่อพนักงานได้');
    } finally {
      setEmployeesLoading(false);
    }
  }

  async function handlePreviewSinglePayroll() {
    if (!singleEmployeeId) {
      setSingleError('กรุณาเลือกพนักงานก่อนคำนวณตัวอย่าง');
      return;
    }
    setSingleError('');
    setSinglePreview(null);
    setSinglePreviewing(true);
    const targetPeriod = `${singlePeriod}${singleCycle}`;
    try {
      const res = await fetch('/api/hr/payroll/generate', {
        method: 'POST',
        headers: authHeaders(true),
        body: JSON.stringify({
          period: targetPeriod,
          employeeId: singleEmployeeId,
          overwrite: singleOverwrite,
          preview: true,
        }),
      });
      const d = await res.json();
      if (!res.ok) {
        setSingleError(d.error || 'คำนวณตัวอย่างไม่สำเร็จ');
        showToast(d.error || 'คำนวณตัวอย่างไม่สำเร็จ', 'error');
        return;
      }
      setSinglePreview(d);
    } catch {
      setSingleError('เกิดข้อผิดพลาดในการเชื่อมต่อเซิร์ฟเวอร์');
    } finally {
      setSinglePreviewing(false);
    }
  }

  async function handleSaveSinglePayroll() {
    const previewItem = singlePreview?.items?.[0];
    if (!previewItem || previewItem.action === 'skip') return;
    setSingleError('');
    setSingleSaving(true);
    const targetPeriod = `${singlePeriod}${singleCycle}`;
    try {
      const res = await fetch('/api/hr/payroll/generate', {
        method: 'POST',
        headers: authHeaders(true),
        body: JSON.stringify({
          period: targetPeriod,
          employeeId: singleEmployeeId,
          overwrite: singleOverwrite,
          preview: false,
        }),
      });
      const d = await res.json();
      if (res.ok && (d.created > 0 || d.updated > 0)) {
        const label = d.updated > 0 ? 'อัปเดตสลิป Draft' : 'สร้างสลิป Draft';
        showToast(`${label} ของ ${singleEmployeeId} งวด ${formatPayrollPeriodLabel(d.period)} สำเร็จ`);
        setPayrollRevision((v) => v + 1);
        setShowSingleModal(false);
      } else {
        const msg = d.failed?.[0]?.error || d.skippedDetails?.[0]?.reason || d.error || 'บันทึกสลิปไม่สำเร็จ';
        setSingleError(msg);
        showToast(msg, 'error');
      }
    } catch {
      setSingleError('เกิดข้อผิดพลาดในการเชื่อมต่อเซิร์ฟเวอร์');
    } finally {
      setSingleSaving(false);
    }
  }

  const exportPeriod = activeFilters.selectedPeriod && activeFilters.selectedPeriod !== 'all'
    ? activeFilters.selectedPeriod
    : batchPeriod;

  async function handlePayrollExport(format) {
    if (exportingFormat) return;
    setExportingFormat(format);
    try {
      const params = new URLSearchParams({
        period: exportPeriod,
        format,
      });
      if (activeFilters.selectedEmployee && activeFilters.selectedEmployee !== 'all') {
        params.set('employeeId', activeFilters.selectedEmployee);
      }
      if (activeFilters.activeBranch && activeFilters.activeBranch !== 'all') {
        params.set('branchId', String(activeFilters.activeBranch));
      }
      const res = await fetch(`/api/hr/payroll/export?${params.toString()}`, {
        headers: authHeaders(),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        showToast(d.error || 'ส่งออกไฟล์ไม่สำเร็จ', 'error');
        return;
      }
      const blob = await res.blob();
      const disposition = res.headers.get('Content-Disposition') || '';
      const match = disposition.match(/filename\*?=(?:UTF-8'')?"?([^";\n]+)"?/i);
      const filename = match ? decodeURIComponent(match[1]) : `payroll-${format}-${exportPeriod}.csv`;

      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      link.style.display = 'none';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      showToast(`ดาวน์โหลด ${filename} เรียบร้อย`);
    } catch {
      showToast('เกิดข้อผิดพลาดในการส่งออกไฟล์', 'error');
    } finally {
      setExportingFormat(null);
    }
  }

  async function handleGeneratePayroll(e) {
    e.preventDefault();
    setGenFailures([]);
    setGenSummary(null);
    setGenLoading(true);
    const targetPeriod = `${genPeriod}${genCycle}`;
    try {
      const res = await fetch('/api/hr/payroll/generate', {
        method: 'POST',
        headers: authHeaders(true),
        body: JSON.stringify({ period: targetPeriod, overwrite: genOverwrite }),
      });
      const d = await res.json();
      setGenFailures(d.failed || []);
      if (res.ok) {
        setGenSummary(d);
        const hasIssues = (d.skippedDetails?.length || 0) > 0 || (d.excludedDetails?.length || 0) > 0;
        if (d.created > 0 || d.updated > 0) {
          showToast(`คำนวณสลิปงวด ${d.period} สำเร็จ (ใหม่ ${d.created} · อัปเดต ${d.updated} · ข้าม ${d.skipped})`);
          setPayrollRevision((v) => v + 1);
          if (!hasIssues) setShowGenModal(false);
        } else {
          showToast(`งวด ${d.period}: ไม่มีรายการใหม่หรืออัปเดต (ข้าม ${d.skipped} รายการ)`, 'error');
        }
      } else {
        showToast(d.error || 'สร้างไม่สำเร็จ', 'error');
      }
    } catch {
      showToast('เกิดข้อผิดพลาดในการเชื่อมต่อเซิร์ฟเวอร์', 'error');
    } finally {
      setGenLoading(false);
    }
  }

  async function handleConfirmBatchPay(e) {
    e.preventDefault();
    setBatchLoading(true);
    const targetPeriod = `${batchPeriod}${batchCycle}`;
    try {
      const res = await fetch('/api/hr/payroll/confirm-pay', {
        method: 'POST',
        headers: authHeaders(true),
        body: JSON.stringify({ period: targetPeriod }),
      });
      const d = await res.json();
      if (res.ok) {
        showToast(`✅ ยืนยันจ่ายงวด ${targetPeriod} สำเร็จ (${d.count} คน | In-App: ${d.inAppSentCount} | LINE: ${d.lineSentCount})`);
        setShowBatchModal(false);
        setPayrollRevision((v) => v + 1);
      } else {
        showToast(d.error || 'ยืนยันการจ่ายไม่สำเร็จ', 'error');
      }
    } catch {
      showToast('เกิดข้อผิดพลาดในการเชื่อมต่อเซิร์ฟเวอร์', 'error');
    } finally {
      setBatchLoading(false);
    }
  }

  async function confirmIndividualPay(row, reload, showToast) {
    const ok = await confirmDialog({
      title: `ยืนยันจ่ายเงินเดือนงวด ${row.period}?`,
      message: `พนักงาน: ${row.employee_id}\nยอดสุทธิ: ${baht(row.net)}\n\nระบบจะออกสลิปเงินเดือนทางการและส่งแจ้งเตือนให้พนักงานทันที`,
      confirmLabel: 'ยืนยันการจ่าย',
    });
    if (!ok) return;
    try {
      const res = await fetch('/api/hr/payroll/confirm-pay', {
        method: 'POST',
        headers: authHeaders(true),
        body: JSON.stringify({ slipId: row.id }),
      });
      const d = await res.json();
      if (res.ok) {
        showToast(`ยืนยันจ่ายเงินเดือนและออกสลิปของ ${row.employee_id} แล้ว`);
        reload();
      } else {
        showToast(d.error || 'ดำเนินการไม่สำเร็จ', 'error');
      }
    } catch {
      showToast('เชื่อมต่อเซิร์ฟเวอร์ล้มเหลว', 'error');
    }
  }

  async function notifyLine(row, reload, showToast) {
    const ok = await confirmDialog({
      title: 'ส่งสลิปเงินเดือนทาง LINE?',
      message: `ต้องการส่งสลิปงวด ${row.period} ของ ${row.employee_id} ให้พนักงานทาง LINE ใช่หรือไม่?`,
      confirmLabel: 'ส่งสลิป',
    });
    if (!ok) return;
    const res = await fetch(`/api/hr/payroll/${row.id}/notify`, {
      method: 'POST',
      headers: authHeaders(true),
    });
    const data = await res.json();
    if (res.ok) { showToast('ส่งสลิปทาง LINE แล้ว'); reload(); }
    else showToast(data.error || 'ส่งไม่สำเร็จ', 'error');
  }

  return (
    <>
      {/* iOS Widget Stats for Payroll */}
      <div className="hr-stat-row" style={{ marginBottom: 16 }}>
        <div className="hr-stat-card">
          <div className="hr-stat-icon" style={{ '--sq': '#34C759' }}>💰</div>
          <div>
            <div className="hr-stat-value">{baht(payrollStats.totalNet)}</div>
            <div className="hr-stat-label">ยอดเงินเดือนสุทธิรวม</div>
          </div>
        </div>
        <div className="hr-stat-card">
          <div className="hr-stat-icon" style={{ '--sq': '#007AFF' }}>📑</div>
          <div>
            <div className="hr-stat-value">{payrollStats.paidCount} / {payrollStats.count} <small style={{ fontSize: 13, fontWeight: 500, color: 'var(--hr-text-3)' }}>คน</small></div>
            <div className="hr-stat-label">จ่ายเงินเดือนสำเร็จแล้ว</div>
          </div>
        </div>
        <div className="hr-stat-card">
          <div className="hr-stat-icon" style={{ '--sq': '#FF9500' }}>🏥</div>
          <div>
            <div className="hr-stat-value">{baht(payrollStats.totalSso)}</div>
            <div className="hr-stat-label">เงินสมทบประกันสังคมรวม</div>
          </div>
        </div>
        <div className="hr-stat-card">
          <div className="hr-stat-icon" style={{ '--sq': '#5856D6' }}>🏛️</div>
          <div>
            <div className="hr-stat-value">{baht(payrollStats.totalTax)}</div>
            <div className="hr-stat-label">ภาษีหัก ณ ที่จ่ายรวม</div>
          </div>
        </div>
      </div>

      <TmsPayrollPanel onPayrollChange={() => setPayrollRevision(value => value + 1)} />
      <ResourceTable
        config={{
          resource: 'payroll',
          canDelete: false,
          exportName: 'payroll_slips',
          searchPlaceholder: 'ค้นหารหัส/ชื่อพนักงาน/งวด...',
          periodField: 'period',
          employeeFilter: true,
          departmentFilter: true,
          refreshTrigger: payrollRevision,
          onFilterChange: handleFilterChange,
          headerExtra: (
            <div className="hr-toolbar" style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center', marginBottom: 12 }}>
              <button className="hr-btn" onClick={() => { setGenSummary(null); setGenFailures([]); setShowGenModal(true); }}>
                <span>⚙️</span> คำนวณเงินเดือนอัตโนมัติ
              </button>
              <button type="button" className="hr-btn" onClick={openSingleModal}>
                <span>🧮</span> คำนวณรายคน
              </button>
              <button
                className="hr-btn hr-btn-primary"
                style={{ background: 'var(--hr-green)', borderColor: 'transparent' }}
                onClick={() => setShowBatchModal(true)}
              >
                <span>💳</span> ยืนยันจ่ายเงินเดือนทั้งงวด (ออกสลิป & แจ้งเตือน Auto)
              </button>
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', padding: '4px 10px', borderRadius: 10, background: '#F8FAFC', border: '1px solid var(--hr-border)' }}>
                <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--hr-text-2)' }}>
                  งวดส่งออก: <strong style={{ color: 'var(--hr-text)' }}>{formatPayrollPeriodLabel(exportPeriod)}</strong>
                  {activeFilters.selectedEmployee && activeFilters.selectedEmployee !== 'all' ? ` · ${activeFilters.selectedEmployee}` : ''}
                  {activeFilters.activeBranch && activeFilters.activeBranch !== 'all' ? ` · สาขา ${activeFilters.activeBranch}` : ''}
                </span>
                <button
                  type="button"
                  className="hr-btn"
                  disabled={!!exportingFormat}
                  onClick={() => handlePayrollExport('bank')}
                  title={`ส่งออกไฟล์ CSV สำหรับโอนผ่านธนาคาร (งวด ${exportPeriod})`}
                >
                  <span>🏦</span> {exportingFormat === 'bank' ? 'กำลังส่งออก...' : 'Export ธนาคาร (CSV)'}
                </button>
                <button
                  type="button"
                  className="hr-btn"
                  disabled={!!exportingFormat}
                  onClick={() => handlePayrollExport('pnd1')}
                  title={`ส่งออกไฟล์ยื่น ภ.ง.ด.1 (งวด ${exportPeriod})`}
                >
                  <span>📑</span> {exportingFormat === 'pnd1' ? 'กำลังส่งออก...' : 'Export ภ.ง.ด.1'}
                </button>
                <button
                  type="button"
                  className="hr-btn"
                  disabled={!!exportingFormat}
                  onClick={() => handlePayrollExport('sso')}
                  title={`ส่งออกไฟล์ สปส.1-10 (งวด ${exportPeriod})`}
                >
                  <span>🏥</span> {exportingFormat === 'sso' ? 'กำลังส่งออก...' : 'Export สปส.1-10'}
                </button>
              </div>
            </div>
          ),
          columns: [
            { key: 'id', label: 'SLIP ID', format: (v) => `PR${String(v).padStart(4, '0')}` },
            { key: 'period', label: 'งวด', format: formatPayrollPeriodLabel },
            { key: 'employee_id', label: 'พนักงาน' },
            { key: 'base_salary', label: 'ฐาน', format: baht },
            { key: 'ot_pay', label: 'OT', format: (v) => '+' + baht(v) },
            { key: 'driving_pay', label: 'ค่าเที่ยว TMS', format: (v) => '+' + baht(v) },
            { key: 'recalculation_required', label: 'การคำนวณ', format: (v) => v ? 'ต้องคำนวณใหม่ก่อนจ่าย' : 'พร้อมตรวจ' },
            { key: 'bonus', label: 'โบนัส', format: (v) => '+' + baht(v) },
            { key: 'reimbursements', label: 'คืนค่าใช้จ่าย', format: (v) => '+' + baht(v) },
            { key: 'tax', label: 'ภาษี', format: (v) => '-' + baht(v) },
            { key: 'sso', label: 'ปกส.', format: (v) => '-' + baht(v) },
            { key: 'deduction', label: 'หักอื่นๆ', format: (v) => '-' + baht(v) },
            {
              key: 'net', label: 'สุทธิ',
              format: (v) => <strong style={{ color: 'var(--hr-green)' }}>{baht(v)}</strong>,
            },
            {
              key: 'status', label: 'สถานะ',
              badge: { draft: 'gray', paid: 'green', notified: 'blue' },
              badgeLabels: { draft: 'ร่าง', paid: 'จ่ายแล้ว (ออกสลิปแล้ว)', notified: 'แจ้งสลิปแล้ว' },
            },
          ],
          fields: [
            { key: 'employee_id', label: 'พนักงาน', type: 'employee', required: true },
            {
              key: 'period',
              label: 'งวด (YYYY-MM หรือ YYYY-MM-1 / YYYY-MM-2)',
              type: 'text',
              required: true,
              default: new Date().toISOString().slice(0, 7),
            },
            { key: 'base_salary', label: 'เงินเดือนฐาน (บาท)', type: 'number', default: 0 },
            { key: 'ot_pay', label: 'ค่าล่วงเวลา OT (บาท)', type: 'number', default: 0 },
            { key: 'bonus', label: 'โบนัส (บาท)', type: 'number', default: 0 },
            { key: 'driving_pay', label: 'ค่าขับรถ/ค่าเที่ยว TMS (แก้ผ่านชุดนำเข้า)', default: 0, render: ({ value }) => <input className="hr-input" value={num(value)} readOnly aria-label="ค่าเที่ยวจาก TMS" /> },
            { key: 'reimbursements', label: 'คืนค่าใช้จ่าย (บาท)', type: 'number', default: 0 },
            {
              key: 'tax',
              label: 'หักภาษี ณ ที่จ่าย (เลือก % หรือระบุยอดบาท)',
              render: ({ value, set, form }) => (
                <TaxWithholdingField value={value} set={set} form={form} />
              ),
            },
            { key: 'sso', label: 'หักประกันสังคม (บาท)', type: 'number', default: 0 },
            { key: 'deduction', label: 'หักอื่นๆ (บาท)', type: 'number', default: 0 },
            {
              key: 'status', label: 'สถานะ', type: 'select', default: 'draft',
              options: [
                { value: 'draft', label: 'ร่าง' },
                { value: 'paid', label: 'จ่ายแล้ว' },
              ],
            },
          ],
          transformBeforeSave: (form) => ({
            ...form,
            net:
              (Number(form.base_salary) || 0) +
              (Number(form.ot_pay) || 0) +
              (Number(form.bonus) || 0) + (Number(form.driving_pay) || 0) + (Number(form.reimbursements) || 0) -
              (Number(form.tax) || 0) -
              (Number(form.sso) || 0) -
              (Number(form.deduction) || 0),
          }),
          renderActions: (row, reload, showToast) => (
            <div style={{ display: 'inline-flex', gap: '4px' }}>
              <button
                className="hr-btn hr-btn-icon"
                title="ดูสลิปเงินเดือนฉบับทางการ"
                onClick={() => setViewSlip(row)}
              >
                📄
              </button>
              {row.status === 'draft' && (
                <button
                  className="hr-btn hr-btn-icon"
                  title="ยืนยันจ่ายเงินเดือน (ออกสลิป & แจ้งเตือน Auto)"
                  style={{ color: 'var(--hr-green)', fontWeight: 'bold' }}
                  onClick={() => confirmIndividualPay(row, reload, showToast)}
                >
                  ✅
                </button>
              )}
              <button
                className="hr-btn hr-btn-icon"
                title="แจ้งสลิป LINE"
                onClick={() => notifyLine(row, reload, showToast)}
              >
                🔔
              </button>
            </div>
          ),
        }}
      />

      {/* Modal คำนวณเงินเดือนอัตโนมัติ */}
      {showGenModal && (
        <div className="hr-modal-overlay">
          <div className="hr-modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 540 }}>
            <div className="hr-modal-header">
              <div className="hr-modal-title">⚙️ คำนวณเงินเดือนอัตโนมัติ</div>
              <button className="hr-modal-close" onClick={() => setShowGenModal(false)}>✕</button>
            </div>
            <form onSubmit={handleGeneratePayroll}>
              {genFailures.length > 0 && (
                <div role="alert" style={{ background: '#FEF2F2', border: '1px solid #FECACA', color: '#991B1B', padding: 12, borderRadius: 12, marginBottom: 12, fontSize: 13 }}>
                  <p style={{ fontWeight: 700, margin: '0 0 6px' }}>รายการต่อไปนี้ยังคำนวณไม่สำเร็จ</p>
                  <ul style={{ margin: 0, paddingLeft: 18 }}>
                    {genFailures.map((f) => <li key={f.employeeId}>{f.employeeId}: {f.error}</li>)}
                  </ul>
                </div>
              )}
              {genSummary && (
                <div
                  role="status"
                  style={{
                    background: (genSummary.created > 0 || genSummary.updated > 0) ? '#F0FDF4' : '#FFFBEB',
                    border: `1px solid ${(genSummary.created > 0 || genSummary.updated > 0) ? '#BBF7D0' : '#FDE68A'}`,
                    color: (genSummary.created > 0 || genSummary.updated > 0) ? '#166534' : '#92400E',
                    padding: 12,
                    borderRadius: 12,
                    marginBottom: 12,
                    fontSize: 13,
                    lineHeight: 1.55,
                  }}
                >
                  <div style={{ fontWeight: 700, marginBottom: 4 }}>
                    ผลการคำนวณงวด {formatPayrollPeriodLabel(genSummary.period)} ({genSummary.periodStart} ถึง {genSummary.periodEnd})
                  </div>
                  <div>ใหม่ {genSummary.created} · อัปเดต {genSummary.updated} · ข้าม {genSummary.skipped}</div>
                  {genSummary.skippedDetails?.length > 0 && (
                    <div style={{ marginTop: 8 }}>
                      <div style={{ fontWeight: 600 }}>รายการที่ข้าม:</div>
                      <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
                        {genSummary.skippedDetails.map((item) => (
                          <li key={`skip-${item.employeeId}`}>
                            <strong>{item.employeeId}</strong>{item.name ? ` (${item.name})` : ''}: {item.reason}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {genSummary.excludedDetails?.length > 0 && (
                    <div style={{ marginTop: 8 }}>
                      <div style={{ fontWeight: 600 }}>พนักงานที่ไม่ได้อยู่ในรอบนี้:</div>
                      <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
                        {genSummary.excludedDetails.map((item) => (
                          <li key={`excl-${item.employeeId}`}>
                            <strong>{item.employeeId}</strong>{item.name ? ` (${item.name})` : ''}: {item.reason}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}
              <div className="hr-field">
                <label>ประจำงวด (เดือน/ปี) *</label>
                <input
                  type="month"
                  className="hr-input"
                  value={genPeriod}
                  onChange={(e) => { setGenPeriod(e.target.value); setGenSummary(null); }}
                  required
                />
              </div>

              <div className="hr-field" style={{ marginTop: 10 }}>
                <label>รอบการจ่ายเงิน *</label>
                <select
                  className="hr-input"
                  value={genCycle}
                  onChange={(e) => { setGenCycle(e.target.value); setGenSummary(null); }}
                >
                  <option value="">เต็มเดือน (1–สิ้นเดือน · รายเดือน / รวบจ่ายสิ้นเดือน)</option>
                  <option value="-1">ครึ่งเดือนแรก (งวด 1: วันที่ 1–15 · รอบทุก 15 วัน)</option>
                  <option value="-2">ครึ่งเดือนหลัง (งวด 2: วันที่ 16–สิ้นเดือน · รอบทุก 15 วัน)</option>
                </select>
              </div>

              <div style={{ background: '#F8F9FE', padding: 14, borderRadius: 14, margin: '14px 0', border: '1px solid rgba(60,60,67,0.1)', fontSize: 13, lineHeight: 1.6, color: 'var(--hr-text-2)' }}>
                <div>⚡ <b>การคำนวณอัตโนมัติประกอบด้วย:</b></div>
                <div>• ฐานเงินเดือน/ค่าแรงรายวันตามวันเข้างานจริงในช่วงงวด</div>
                <div>• รวมยอด OT และค่าใช้จ่ายที่อนุมัติแล้วในช่วงงวด</div>
                <div>• หักเงินสมทบประกันสังคม (SSO) สูงสุด {Math.round(ssoWageCap(genPeriod) * 0.05).toLocaleString('th-TH')} บ./เดือน</div>
                <div>• หักภาษี ณ ที่จ่ายตามเกณฑ์ ลย.01</div>
                <div>• หักค่างวดเงินกู้สวัสดิการที่ยังผ่อนชำระ</div>
              </div>

              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, margin: '10px 0', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={genOverwrite}
                  onChange={(e) => setGenOverwrite(e.target.checked)}
                />
                <span>คำนวณทับสลิปเดิมที่เป็นสถานะร่าง (สลิปที่จ่ายแล้วจะถูกปกป้องไว้เสมอ)</span>
              </label>

              <div className="hr-modal-actions" style={{ marginTop: 14 }}>
                <button type="button" className="hr-btn" onClick={() => setShowGenModal(false)}>ปิด</button>
                <button type="submit" className="hr-btn hr-btn-primary" disabled={genLoading}>
                  {genLoading ? '⏳ กำลังประมวลผล...' : 'เริ่มคำนวณสลิป'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal ยืนยันจ่ายเงินเดือนทั้งงวด */}
      {showBatchModal && (
        <div className="hr-modal-overlay">
          <div className="hr-modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 500 }}>
            <div className="hr-modal-header">
              <div className="hr-modal-title">💳 ยืนยันจ่ายเงินเดือนทั้งงวด</div>
              <button className="hr-modal-close" onClick={() => setShowBatchModal(false)}>✕</button>
            </div>
            <form onSubmit={handleConfirmBatchPay}>
              <div className="hr-field">
                <label>ประจำงวดที่ต้องการยืนยันจ่าย *</label>
                <input
                  type="month"
                  className="hr-input"
                  value={batchPeriod}
                  onChange={(e) => setBatchPeriod(e.target.value)}
                  required
                />
              </div>
              <div className="hr-field" style={{ marginTop: 10 }}>
                <label>รอบการจ่ายเงิน *</label>
                <select
                  className="hr-input"
                  value={batchCycle}
                  onChange={(e) => setBatchCycle(e.target.value)}
                >
                  <option value="">เต็มเดือน (1–สิ้นเดือน)</option>
                  <option value="-1">ครึ่งเดือนแรก (งวด 1: วันที่ 1–15)</option>
                  <option value="-2">ครึ่งเดือนหลัง (งวด 2: วันที่ 16–สิ้นเดือน)</option>
                </select>
              </div>

              <div style={{ background: 'rgba(52, 199, 89, 0.08)', padding: 14, borderRadius: 14, margin: '14px 0', border: '1px solid rgba(52, 199, 89, 0.22)', fontSize: 13, lineHeight: 1.6, color: '#15803d' }}>
                <div style={{ fontWeight: 700, marginBottom: 4 }}>🚀 ดำเนินการอัตโนมัติทันทีหลังยืนยัน:</div>
                <div>1. ปรับสถานะสลิปของทุกคนในงวดเป็น <b>&quot;จ่ายแล้ว&quot;</b></div>
                <div>2. ออกสลิปเงินเดือนฉบับสมบูรณ์ & อัปเดตสะสม 50 ทวิ</div>
                <div>3. ส่งแจ้งเตือนยอดสุทธิเข้ามือถือพนักงาน (In-App)</div>
                <div>4. ส่งข้อความสลิปเงินเดือนผ่าน LINE อัตโนมัติ</div>
              </div>

              <div className="hr-modal-actions" style={{ marginTop: 14 }}>
                <button type="button" className="hr-btn" onClick={() => setShowBatchModal(false)}>ยกเลิก</button>
                <button
                  type="submit"
                  className="hr-btn hr-btn-primary"
                  style={{ backgroundColor: '#16a34a', borderColor: '#16a34a' }}
                  disabled={batchLoading}
                >
                  {batchLoading ? '⏳ กำลังดำเนินการ...' : 'ยืนยันการจ่ายเงินเดือน'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal คำนวณเงินเดือนรายคน + Preview */}
      {showSingleModal && (
        <div className="hr-modal-overlay" onClick={closeSingleModal}>
          <div
            ref={singleModalRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="single-payroll-modal-title"
            className="hr-modal"
            onClick={(e) => e.stopPropagation()}
            style={{ maxWidth: 620 }}
          >
            <div className="hr-modal-header">
              <div id="single-payroll-modal-title" className="hr-modal-title">🧮 คำนวณเงินเดือนรายคน (พร้อมตัวอย่างก่อนบันทึก)</div>
              <button type="button" className="hr-modal-close" onClick={closeSingleModal} aria-label="ปิดหน้าต่าง">✕</button>
            </div>

            {singleError && (
              <div role="alert" style={{ background: '#FEF2F2', border: '1px solid #FECACA', color: '#991B1B', padding: 12, borderRadius: 12, marginBottom: 12, fontSize: 13 }}>
                {singleError}
              </div>
            )}

            <div className="hr-field">
              <label htmlFor="single-emp-search">ค้นหาและเลือกพนักงาน *</label>
              <input
                id="single-emp-search"
                type="text"
                className="hr-input"
                placeholder="พิมพ์รหัสพนักงาน ชื่อ หรือแผนกเพื่อกรอง..."
                value={singleEmpSearch}
                onChange={(e) => setSingleEmpSearch(e.target.value)}
                style={{ marginBottom: 6 }}
              />
              <select
                aria-label="เลือกพนักงาน"
                className="hr-input"
                value={singleEmployeeId}
                disabled={employeesLoading}
                onChange={(e) => {
                  setSingleEmployeeId(e.target.value);
                  setSinglePreview(null);
                  setSingleError('');
                }}
              >
                <option value="">{employeesLoading ? 'กำลังโหลดรายชื่อพนักงาน...' : '— เลือกพนักงาน —'}</option>
                {filteredSingleEmployees.map((emp) => (
                  <option key={emp.employeeId} value={emp.employeeId}>
                    {emp.employeeId} — {emp.name}{emp.department ? ` (${emp.department})` : ''}
                  </option>
                ))}
                {!employeesLoading && filteredSingleEmployees.length === 0 && (
                  <option value="" disabled>ไม่พบพนักงานที่ตรงกับคำค้นหา</option>
                )}
              </select>
              {selectedSingleEmployee && (
                <div style={{ fontSize: 12, color: 'var(--hr-text-3)', marginTop: 4 }}>
                  ประเภทการจ้าง: {selectedSingleEmployee.employmentType === 'daily'
                    ? (selectedSingleEmployee.payCycle === 'biweekly' ? 'รายวัน (รอบทุก 15 วัน)' : 'รายวัน (รวบจ่ายสิ้นเดือน)')
                    : 'รายเดือน'}
                  {selectedSingleEmployee.salary ? ` · ฐาน ${baht(selectedSingleEmployee.salary)}` : ''}
                </div>
              )}
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 10, marginTop: 10 }}>
              <div className="hr-field">
                <label htmlFor="single-period-input">ประจำงวด (YYYY-MM) *</label>
                <input
                  id="single-period-input"
                  type="month"
                  className="hr-input"
                  value={singlePeriod}
                  onChange={(e) => {
                    setSinglePeriod(e.target.value);
                    setSinglePreview(null);
                    setSingleError('');
                  }}
                  required
                />
              </div>
              <div className="hr-field">
                <label htmlFor="single-cycle-select">รอบการจ่ายเงิน *</label>
                <select
                  id="single-cycle-select"
                  className="hr-input"
                  value={singleCycle}
                  onChange={(e) => {
                    setSingleCycle(e.target.value);
                    setSinglePreview(null);
                    setSingleError('');
                  }}
                >
                  <option value="">ทั้งเดือน (1–สิ้นเดือน)</option>
                  <option value="-1">ครึ่งเดือนแรก (-1)</option>
                  <option value="-2">ครึ่งเดือนหลัง (-2)</option>
                </select>
              </div>
            </div>

            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, margin: '12px 0', cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={singleOverwrite}
                onChange={(e) => {
                  setSingleOverwrite(e.target.checked);
                  setSinglePreview(null);
                  setSingleError('');
                }}
              />
              <span>คำนวณทับสลิป Draft เดิม</span>
            </label>

            {singlePreview && singlePreview.items?.length === 0 && (
              <div role="status" style={{ background: '#FFFBEB', border: '1px solid #FDE68A', color: '#92400E', padding: 12, borderRadius: 12, marginBottom: 12, fontSize: 13 }}>
                <div style={{ fontWeight: 700, marginBottom: 4 }}>ไม่สามารถสร้างตัวอย่างสลิปได้</div>
                <div>{singlePreview.excludedDetails?.[0]?.reason || 'ไม่พบข้อมูลที่เข้าเกณฑ์คำนวณสำหรับพนักงานคนนี้ในงวดที่เลือก'}</div>
              </div>
            )}

            {singlePreview?.items?.[0] && (() => {
              const item = singlePreview.items[0];
              const actionBadge = item.action === 'create'
                ? { bg: '#DCFCE7', color: '#166534', text: 'จะสร้างสลิป Draft ใหม่' }
                : item.action === 'overwrite'
                  ? { bg: '#FEF3C7', color: '#92400E', text: 'จะคำนวณทับสลิป Draft เดิม' }
                  : { bg: '#FEE2E2', color: '#991B1B', text: `ข้าม: ${item.skipReason || 'ไม่สามารถเขียนทับได้'}` };
              return (
                <div
                  role="status"
                  style={{
                    background: '#F8FAFC',
                    border: '1px solid #CBD5E1',
                    borderRadius: 14,
                    padding: 14,
                    marginBottom: 14,
                    fontSize: 13,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 10, paddingBottom: 8, borderBottom: '1px solid #E2E8F0' }}>
                    <div>
                      <strong>{item.employeeId}</strong>{item.name ? ` · ${item.name}` : ''}
                      <div style={{ fontSize: 12, color: '#64748B' }}>งวด {formatPayrollPeriodLabel(singlePreview.period)}</div>
                    </div>
                    <span style={{ padding: '4px 10px', borderRadius: 999, fontSize: 12, fontWeight: 700, background: actionBadge.bg, color: actionBadge.color }}>
                      {actionBadge.text}
                    </span>
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
                    <div style={{ background: '#FFFFFF', border: '1px solid #BBF7D0', borderRadius: 10, padding: 10 }}>
                      <div style={{ fontWeight: 700, color: '#166534', marginBottom: 6 }}>รายรับ (Earnings)</div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
                        <span>เงินเดือนฐาน ({item.workDays} วันทำงาน)</span>
                        <strong>{baht(item.baseSalary)}</strong>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
                        <span>ค่าล่วงเวลา OT</span>
                        <span>+{baht(item.otPay)}</span>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
                        <span>ค่าเที่ยว TMS</span>
                        <span>+{baht(item.drivingPay)}</span>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
                        <span>โบนัส</span>
                        <span>+{baht(item.bonus)}</span>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}>
                        <span>ค่าเบิก (ไม่หักภาษี)</span>
                        <span>+{baht(item.reimbursements)}</span>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', borderTop: '1px solid #E2E8F0', paddingTop: 6, fontWeight: 700, color: '#047857' }}>
                        <span>รวมรายรับ</span>
                        <span>{baht(item.gross)}</span>
                      </div>
                    </div>

                    <div style={{ background: '#FFFFFF', border: '1px solid #FECDD3', borderRadius: 10, padding: 10 }}>
                      <div style={{ fontWeight: 700, color: '#991B1B', marginBottom: 6 }}>รายการหัก (Deductions)</div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
                        <span>หักลาไม่รับค่าจ้าง ({item.unpaidDays} วัน)</span>
                        <span>-{baht(item.unpaidDeduction)}</span>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
                        <span>หักประกันสังคม (SSO)</span>
                        <span>-{baht(item.sso)}</span>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
                        <span>หักภาษี ณ ที่จ่าย</span>
                        <span>-{baht(item.tax)}</span>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}>
                        <span>หักกู้ยืม</span>
                        <span>-{baht(item.loanDeduction)}</span>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', borderTop: '1px solid #E2E8F0', paddingTop: 6, fontWeight: 700, color: '#B91C1C' }}>
                        <span>รวมรายการหัก</span>
                        <span>-{baht(item.unpaidDeduction + item.sso + item.tax + item.loanDeduction)}</span>
                      </div>
                    </div>
                  </div>

                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 12, padding: '10px 14px', borderRadius: 10, background: '#ECFDF5', border: '1px solid #86EFAC' }}>
                    <span style={{ fontWeight: 700, color: '#065F46', fontSize: 14 }}>ยอดรับสุทธิ (Net Pay)</span>
                    <strong style={{ fontSize: 20, color: '#15803D', fontVariantNumeric: 'tabular-nums' }}>{baht(item.net)}</strong>
                  </div>
                </div>
              );
            })()}

            <div className="hr-modal-actions" style={{ marginTop: 14 }}>
              <button type="button" className="hr-btn" onClick={closeSingleModal} disabled={singlePreviewing || singleSaving}>ปิด</button>
              <button
                type="button"
                className="hr-btn"
                onClick={handlePreviewSinglePayroll}
                disabled={singlePreviewing || singleSaving || !singleEmployeeId}
              >
                {singlePreviewing ? '⏳ กำลังคำนวณตัวอย่าง...' : '🔍 คำนวณตัวอย่าง (Preview)'}
              </button>
              <button
                type="button"
                className="hr-btn hr-btn-primary"
                onClick={handleSaveSinglePayroll}
                disabled={singleSaving || singlePreviewing || !singlePreview?.items?.[0] || singlePreview.items[0].action === 'skip'}
              >
                {singleSaving ? '⏳ กำลังบันทึก...' : '💾 บันทึกเป็นสลิป Draft'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Official Pay Slip Modal */}
      {viewSlip && (
        <SlipViewModal slip={viewSlip} onClose={() => setViewSlip(null)} />
      )}

      {toast && <div className={`hr-toast ${toast.type}`}>{toast.message}</div>}
    </>
  );
}

function SlipViewModal({ slip, onClose }) {
  const [company, setCompany] = useState(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/hr/company-profile', { headers: authHeaders(), cache: 'no-store' });
        if (res.ok) {
          const d = await res.json();
          if (!cancelled && d?.profile) { setCompany(d.profile); return; }
        }
      } catch { /* fallback below */ }
      try {
        const meRes = await fetch('/api/me', { headers: authHeaders(), cache: 'no-store' });
        if (meRes.ok) {
          const d = await meRes.json();
          if (!cancelled && d?.companyProfile) { setCompany(d.companyProfile); return; }
        }
      } catch { /* fallback below */ }
      try {
        const pubRes = await fetch('/api/company/public', { cache: 'no-store' });
        if (pubRes.ok) {
          const d = await pubRes.json();
          if (!cancelled && d) setCompany(d);
        }
      } catch { /* ignore */ }
    })();
    return () => { cancelled = true; };
  }, []);

  const companyObj = company || {};
  const companyLegal = companyObj.legalName || companyObj.displayName || companyObj.name || 'HR Pro Suite';
  const { primaryColor } = resolveDocColors(companyObj);
  const docNo = formatDocNumber(companyObj.docPrefixPayslip, slip.id, 'SLIP-', 5);
  const periodLabel = formatPayrollPeriodLabel(slip.period);
  const issuedDate = slip.paid_at
    ? new Date(slip.paid_at).toLocaleDateString('th-TH', { year: 'numeric', month: 'short', day: 'numeric' })
    : periodLabel;

  return (
    <div className="hr-modal-overlay" onClick={onClose}>
      <div className="hr-modal hr-modal-branded" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 720, padding: '20px 26px 26px' }}>
        <div className="hr-modal-header hr-no-print" style={{ paddingBottom: 12, borderBottom: '1px solid var(--hr-border)', marginBottom: 14 }}>
          <div>
            <div className="hr-modal-title">สลิปเงินเดือนงวด {periodLabel}</div>
            <div style={{ fontSize: 12, color: 'var(--hr-text-3)', marginTop: 2 }}>{slip.employee_id} · เลขที่เอกสาร {docNo}</div>
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <button className="hr-btn" onClick={() => window.print()}>🖨️ พิมพ์ / PDF</button>
            <button className="hr-modal-close" onClick={onClose}>✕</button>
          </div>
        </div>

        <div className="branded-doc-shell" style={{ color: '#0F172A' }}>
          <BrandedDocHeader
            company={companyObj}
            docTitle="ใบจ่ายเงินเดือน / PAY SLIP"
            docSubtitle="OFFICIAL PAYROLL STATEMENT"
            docNo={docNo}
            issuedDate={issuedDate}
            statusBadge={
              <span
                className={`hr-badge hr-badge-${slip.status === 'paid' || slip.status === 'notified' ? 'green' : 'gray'}`}
                style={{ fontSize: 11 }}
              >
                {slip.status === 'paid' || slip.status === 'notified' ? '● จ่ายแล้ว (สมบูรณ์)' : '○ ร่าง (รออนุมัติ)'}
              </span>
            }
          />

          {/* Employee & Period Summary Card */}
          <div
            className="branded-doc-info-card"
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
              gap: '8px 18px',
              background: '#F8FAFC',
              padding: '12px 16px',
              borderRadius: 12,
              fontSize: 12.5,
              marginBottom: 16,
              border: '1px solid #E2E8F0',
              borderLeft: `4px solid ${primaryColor}`,
              WebkitPrintColorAdjust: 'exact',
              printColorAdjust: 'exact',
            }}
          >
            <div>
              <span style={{ color: '#64748B' }}>รหัสพนักงาน: </span>
              <strong style={{ color: '#0F172A', fontVariantNumeric: 'tabular-nums' }}>{slip.employee_id}</strong>
            </div>
            <div>
              <span style={{ color: '#64748B' }}>ประจำงวด: </span>
              <strong style={{ color: '#0F172A' }}>{periodLabel}</strong>
            </div>
            {slip.employee_name && (
              <div>
                <span style={{ color: '#64748B' }}>ชื่อ-สกุล: </span>
                <strong style={{ color: '#0F172A' }}>{slip.employee_name}</strong>
              </div>
            )}
            <div>
              <span style={{ color: '#64748B' }}>เลขที่เอกสาร: </span>
              <strong style={{ color: '#0F172A', fontVariantNumeric: 'tabular-nums' }}>{docNo}</strong>
            </div>
            {slip.paid_at && (
              <div style={{ gridColumn: '1 / -1', color: '#475569', fontSize: 12 }}>
                วันที่ยืนยันจ่าย: <strong>{new Date(slip.paid_at).toLocaleString('th-TH')}</strong>
              </div>
            )}
          </div>

          <BrandedPayslipBreakdown
            company={companyObj}
            slip={slip}
            netPayWords={thaiBahtText(slip.net)}
          />

          <BrandedDocFooter
            company={companyObj}
            showEmployeeSign
            employeeLabel={slip.employee_name || slip.employee_id || 'พนักงาน'}
            issuedDate={issuedDate}
            fallbackFooterNote={`เอกสารนี้สร้างจากระบบ HR Pro Suite — ถือเป็นเอกสารรับรองทางบัญชีและการจ่ายเงินเดือนของ ${companyLegal}`}
          />
        </div>
      </div>
    </div>
  );
}

function TaxWithholdingField({ value, set, form }) {
  const [activePct, setActivePct] = useState(null);
  const [customPct, setCustomPct] = useState('');

  // เงินได้รวม = ฐานเงินเดือน + OT + โบนัส
  const grossIncome = (Number(form.base_salary) || 0) + (Number(form.ot_pay) || 0) + (Number(form.bonus) || 0) + (Number(form.driving_pay) || 0);

  const applyPercent = (pct) => {
    setActivePct(pct);
    setCustomPct('');
    const amt = Math.round(grossIncome * (pct / 100) * 100) / 100;
    set(amt);
  };

  const applyCustom = (val) => {
    setCustomPct(val);
    setActivePct('custom');
    const p = parseFloat(val);
    if (!isNaN(p) && p >= 0) {
      const amt = Math.round(grossIncome * (p / 100) * 100) / 100;
      set(amt);
    }
  };

  return (
    <div style={{ background: '#F8F9FE', padding: '12px', borderRadius: '12px', border: '1px solid rgba(60,60,67,0.1)' }}>
      {/* Quick % buttons */}
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
        {[
          { label: '0% ไม่หัก', pct: 0 },
          { label: '1% ขนส่ง', pct: 1 },
          { label: '3% จ้างทำของ/บริการ', pct: 3 },
          { label: '5% ค่าเช่า', pct: 5 },
        ].map((item) => (
          <button
            key={item.pct}
            type="button"
            className={`hr-tab${activePct === item.pct ? ' active' : ''}`}
            style={{
              padding: '5px 10px',
              fontSize: 12,
              borderRadius: 8,
              cursor: 'pointer',
              border: activePct === item.pct ? '1.5px solid #007AFF' : '1px solid rgba(60,60,67,0.15)',
              background: activePct === item.pct ? '#007AFF' : '#FFFFFF',
              color: activePct === item.pct ? '#FFFFFF' : 'var(--hr-text)',
              fontWeight: 600,
              transition: 'all 0.15s ease',
            }}
            onClick={() => applyPercent(item.pct)}
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* Input row: Baht amount + Custom % */}
      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <div style={{ flex: 1, position: 'relative' }}>
          <input
            className="hr-input"
            type="number"
            step="any"
            value={value ?? 0}
            onChange={(e) => {
              setActivePct(null);
              set(e.target.value === '' ? '' : Number(e.target.value));
            }}
            placeholder="จำนวนเงินบาทที่หัก"
            style={{ paddingRight: 40 }}
          />
          <span style={{ position: 'absolute', right: 12, top: '50%', transform: 'translateY(-50%)', fontSize: 13, color: '#8E8E93', pointerEvents: 'none' }}>
            บาท
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 4, minWidth: 100 }}>
          <span style={{ fontSize: 12, color: 'var(--hr-text-3)' }}>หรือ</span>
          <input
            className="hr-input"
            type="number"
            step="0.1"
            placeholder="%"
            value={customPct}
            onChange={(e) => applyCustom(e.target.value)}
            style={{ width: 62, textAlign: 'center', padding: '7px 4px' }}
          />
          <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--hr-text)' }}>%</span>
        </div>
      </div>

      {/* Realtime calculation summary */}
      <div style={{ marginTop: 8, fontSize: 12, color: '#3C3C43', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 4 }}>
        <span>
          เงินได้รวม (ฐาน + OT + โบนัส + ค่าเที่ยว): <strong>{grossIncome.toLocaleString()} ฿</strong>
        </span>
        {grossIncome > 0 && Number(value) > 0 && (
          <span style={{ color: '#007AFF', fontWeight: 600 }}>
            หัก {((Number(value) / grossIncome) * 100).toFixed(1)}% = {Number(value).toLocaleString()} ฿
          </span>
        )}
      </div>
    </div>
  );
}
