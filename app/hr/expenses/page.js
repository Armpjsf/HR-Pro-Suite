'use client';

import ResourceTable from '@/components/hr/ResourceTable';
import { authHeaders } from '@/components/hr/exportUtils';

const EXPENSE_CATEGORIES = [
  { value: 'travel', label: '🚗 ค่าเดินทาง / ค่าทางด่วน' },
  { value: 'fuel', label: '⛽ ค่าน้ำมันเชื้อเพลิง' },
  { value: 'meal', label: '🍱 ค่าอาหารปฏิบัติงานล่วงเวลา' },
  { value: 'allowance', label: '💵 เบี้ยเลี้ยงปฏิบัติงานนอกสถานที่' },
  { value: 'accommodation', label: '🏨 ค่าที่พัก' },
  { value: 'maintenance', label: '🔧 ค่าซ่อมบำรุงยานพาหนะฉุกเฉิน' },
  { value: 'other', label: '📦 อื่นๆ' },
];

const CAT_MAP = Object.fromEntries(EXPENSE_CATEGORIES.map((c) => [c.value, c.label]));

function parseExpenseDescription(raw) {
  const str = String(raw || '');
  const receiptMatch = str.match(/\[RECEIPT:([^\]]+)\]/);
  const receiptFile = receiptMatch ? receiptMatch[1].trim() : null;
  const cleanText = str.replace(/\[RECEIPT:[^\]]+\]/g, '').trim();
  return { cleanText, receiptFile };
}

function receiptViewerUrl(file) {

  return `/api/assets/image?file=${encodeURIComponent(file)}`;
}

export default function ExpensesPage() {
  return (
    <ResourceTable
      config={{
        resource: 'expenses',
        exportName: 'expense_claims',
        searchPlaceholder: 'ค้นหารหัส/ชื่อพนักงาน/หมวด...',
        dateField: 'claim_date',
        summaryBuilder: (rows) => {
          const totalAmount = rows.reduce((sum, r) => sum + (Number(r.amount) || 0), 0);
          const approvedAmount = rows
            .filter((r) => r.status === 'approved' || r.status === 'paid')
            .reduce((sum, r) => sum + (Number(r.amount) || 0), 0);
          const pending = rows.filter((r) => r.status === 'pending').length;
          return [
            { label: 'จำนวนรายการ', value: `${rows.length.toLocaleString('th-TH')} รายการ` },
            { label: 'ยอดเบิกรวม', value: `฿${totalAmount.toLocaleString('th-TH')}`, tone: 'blue' },
            { label: 'อนุมัติ/จ่ายแล้ว', value: `฿${approvedAmount.toLocaleString('th-TH')}`, tone: 'green' },
            { label: 'รออนุมัติ', value: `${pending.toLocaleString('th-TH')} รายการ`, tone: 'amber' },
          ];
        },
        columns: [
          { key: 'employee_id', label: 'พนักงาน' },
          { key: 'claim_date', label: 'วันที่เบิก' },
          { key: 'category', label: 'หมวดค่าใช้จ่าย', format: (v) => CAT_MAP[v] || v || '-' },
          { key: 'amount', label: 'จำนวนเงิน', format: (v) => Number(v || 0).toLocaleString('th-TH') + ' ฿' },
          {
            key: 'description',
            label: 'รายละเอียด / ใบเสร็จ',
            format: (v) => {
              const { cleanText, receiptFile } = parseExpenseDescription(v);
              return (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <span>{cleanText || '-'}</span>
                  {receiptFile && (
                    <a
                      href={receiptViewerUrl(receiptFile)}
                      target="_blank"
                      rel="noreferrer"
                      style={{ fontSize: 12, color: '#6d5ef5', fontWeight: 600, textDecoration: 'underline' }}
                      onClick={(e) => e.stopPropagation()}
                    >
                      📎 ดูใบเสร็จแนบ
                    </a>
                  )}
                </div>
              );
            },
          },
          {
            key: 'status', label: 'สถานะ',
            badge: { pending: 'yellow', approved: 'green', rejected: 'red', paid: 'purple' },
            badgeLabels: { pending: 'รออนุมัติ', approved: 'อนุมัติ', rejected: 'ปฏิเสธ', paid: 'จ่ายแล้ว' },
          },
          { key: 'approved_by', label: 'ผู้อนุมัติ' },
        ],
        fields: [
          { key: 'employee_id', label: 'พนักงานผู้ขอเบิก', type: 'employee', required: true },
          { key: 'claim_date', label: 'วันที่เกิดค่าใช้จ่าย', type: 'date', required: true },
          {
            key: 'category', label: 'หมวดหมู่ค่าใช้จ่าย', type: 'select', required: true,
            options: EXPENSE_CATEGORIES,
          },
          { key: 'amount', label: 'จำนวนเงิน (บาท)', type: 'number', required: true },
          { key: 'description', label: 'รายละเอียดและเหตุผลการเบิก', type: 'textarea' },
          {
            key: 'status', label: 'สถานะการพิจารณา', type: 'select', default: 'pending',
            options: [
              { value: 'pending', label: 'รออนุมัติ' },
              { value: 'approved', label: 'อนุมัติ' },
              { value: 'rejected', label: 'ปฏิเสธ' },
              { value: 'paid', label: 'จ่ายเงินเรียบร้อยแล้ว' },
            ],
          },
          { key: 'approved_by', label: 'ผู้อนุมัติ (HR/หัวหน้า)', type: 'employee' },
        ],
        renderActions: (row, reload, showToast) =>
          row.status === 'pending' ? (
            <div style={{ display: 'inline-flex', gap: 4, marginLeft: 4 }}>
              <button
                className="hr-btn hr-btn-icon hr-btn-success"
                title="อนุมัติการเบิกจ่าย"
                onClick={async () => {
                  try {
                    const stored = typeof window !== 'undefined' ? localStorage.getItem('hr-user') : null;
                    const u = stored ? JSON.parse(stored) : {};
                    const res = await fetch(`/api/hr/expenses/${row.id}`, {
                      method: 'PUT',
                      headers: authHeaders(true),
                      body: JSON.stringify({ status: 'approved', approved_by: u.name || u.employeeId || 'HR' }),
                    });
                    if (res.ok) {
                      showToast('อนุมัติการเบิกจ่ายแล้ว');
                      reload();
                    } else {
                      showToast('ดำเนินการไม่สำเร็จ', 'error');
                    }
                  } catch {
                    showToast('เชื่อมต่อล้มเหลว', 'error');
                  }
                }}
              >
                ✓
              </button>
              <button
                className="hr-btn hr-btn-icon hr-btn-danger"
                title="ปฏิเสธการเบิกจ่าย"
                onClick={async () => {
                  try {
                    const stored = typeof window !== 'undefined' ? localStorage.getItem('hr-user') : null;
                    const u = stored ? JSON.parse(stored) : {};
                    const res = await fetch(`/api/hr/expenses/${row.id}`, {
                      method: 'PUT',
                      headers: authHeaders(true),
                      body: JSON.stringify({ status: 'rejected', approved_by: u.name || u.employeeId || 'HR' }),
                    });
                    if (res.ok) {
                      showToast('ปฏิเสธการเบิกจ่ายแล้ว');
                      reload();
                    } else {
                      showToast('ดำเนินการไม่สำเร็จ', 'error');
                    }
                  } catch {
                    showToast('เชื่อมต่อล้มเหลว', 'error');
                  }
                }}
              >
                ✗
              </button>
            </div>
          ) : null,
      }}
    />
  );
}
