import { NextResponse } from 'next/server';
import { requireMenu } from '@/lib/hr-access';
import { supabase } from '@/lib/supabase';
import { isValidPayrollPeriod, parsePayrollPeriod } from '@/lib/payroll';

const csvCell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;

function sanitizeFilenameSuffix(value) {
  return String(value ?? '')
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

/**
 * GET /api/hr/payroll/export?period=YYYY-MM&format=bank|pnd1|sso&employeeId=...&branchId=...
 * ส่งออกไฟล์สำหรับยื่นธนาคาร (โอนเงินเดือน), ภ.ง.ด.1, หรือ สปส.1-10
 */
export async function GET(request) {
  const { error, status } = await requireMenu(request, 'payroll');
  if (error) return NextResponse.json({ error }, { status });

  const url = new URL(request.url);
  const period = url.searchParams.get('period') || new Date().toISOString().slice(0, 7);
  const format = url.searchParams.get('format') || 'bank';
  const rawEmployeeId = (url.searchParams.get('employeeId') || '').trim();
  const employeeId = rawEmployeeId && rawEmployeeId !== 'all' ? rawEmployeeId : '';
  const rawBranchId = (url.searchParams.get('branchId') || '').trim();
  const branchId = rawBranchId && rawBranchId !== 'all' ? rawBranchId : '';

  const parsed = parsePayrollPeriod(period);
  if (!isValidPayrollPeriod(period) || !parsed || !['bank', 'pnd1', 'sso'].includes(format)) {
    return NextResponse.json({ error: 'กรุณาระบุงวด YYYY-MM (หรือ YYYY-MM-1 / YYYY-MM-2) และรูปแบบไฟล์ให้ถูกต้อง' }, { status: 400 });
  }

  let slipQuery = supabase.from('payroll_slips').select('*');
  if (format === 'bank') {
    slipQuery = slipQuery.eq('period', parsed.period);
  } else if (!parsed.isBiweekly) {
    slipQuery = slipQuery.in('period', [parsed.month, `${parsed.month}-1`, `${parsed.month}-2`]).eq('status', 'paid');
  } else {
    slipQuery = slipQuery.eq('period', parsed.period).eq('status', 'paid');
  }
  if (employeeId) {
    slipQuery = slipQuery.eq('employee_id', employeeId);
  }

  const [
    { data: slips, error: slipsError },
    { data: emps, error: employeesError },
    { data: users, error: usersError },
  ] = await Promise.all([
    slipQuery,
    supabase.from('employee_records').select('employee_id, national_id, bank_name, bank_account'),
    supabase.from('users').select('employee_id, branch_id'),
  ]);
  if (slipsError || employeesError || usersError) {
    return NextResponse.json({ error: 'อ่านข้อมูลส่งออกไม่ครบ กรุณาลองใหม่ ไม่มีการสร้างไฟล์จากข้อมูลที่ขาดหาย' }, { status: 503 });
  }

  const empMap = new Map((emps || []).map((e) => [e.employee_id, e]));
  let rows = slips || [];
  if (branchId) {
    const branchEmpIds = new Set(
      (users || [])
        .filter((u) => u.branch_id !== null && u.branch_id !== undefined && String(u.branch_id) === String(branchId))
        .map((u) => u.employee_id),
    );
    rows = rows.filter((s) => branchEmpIds.has(s.employee_id));
  }

  if (format !== 'bank' && !parsed.isBiweekly) {
    const aggMap = new Map();
    for (const s of rows) {
      const cur = aggMap.get(s.employee_id) || {
        employee_id: s.employee_id,
        period: parsed.month,
        base_salary: 0,
        ot_pay: 0,
        bonus: 0,
        driving_pay: 0,
        tax: 0,
        sso: 0,
      };
      cur.base_salary += Number(s.base_salary) || 0;
      cur.ot_pay += Number(s.ot_pay) || 0;
      cur.bonus += Number(s.bonus) || 0;
      cur.driving_pay += Number(s.driving_pay) || 0;
      cur.tax += Number(s.tax) || 0;
      cur.sso += Number(s.sso) || 0;
      aggMap.set(s.employee_id, cur);
    }
    rows = [...aggMap.values()];
  }

  if (rows.length === 0) {
    return NextResponse.json({ error: 'ไม่พบข้อมูลเงินเดือนตามเงื่อนไขที่เลือก' }, { status: 404 });
  }

  const safeEmp = employeeId ? sanitizeFilenameSuffix(employeeId) : '';
  const empSuffix = safeEmp ? `-${safeEmp}` : '';
  const safeBranch = branchId ? sanitizeFilenameSuffix(branchId) : '';
  const branchSuffix = !empSuffix && safeBranch ? `-branch-${safeBranch}` : '';
  const filenameSuffix = `${empSuffix}${branchSuffix}`;

  if (format === 'bank') {
    const header = ['EmployeeID', 'BankAccount', 'BankName', 'NetSalary', 'Period'].map(csvCell).join(',');
    const body = rows.map((s) => {
      const e = empMap.get(s.employee_id);
      return [s.employee_id, e?.bank_account || '', e?.bank_name || '', s.net, s.period].map(csvCell).join(',');
    });

    return new NextResponse('\uFEFF' + [header, ...body].join('\n'), {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="payroll-bank-${period}${filenameSuffix}.csv"`,
      },
    });
  }

  if (format === 'pnd1') {
    const header = ['ลำดับ', 'รหัสพนักงาน', 'เลขประจำตัวประชาชน', 'เงินได้พึงประเมิน', 'ภาษีที่หักและนำส่ง'].map(csvCell).join(',');
    const body = rows.map((s, idx) => {
      const e = empMap.get(s.employee_id);
      const income = (Number(s.base_salary) || 0) + (Number(s.ot_pay) || 0) + (Number(s.bonus) || 0) + (Number(s.driving_pay) || 0);
      return [idx + 1, s.employee_id, e?.national_id || '', income, s.tax].map(csvCell).join(',');
    });

    return new NextResponse('\uFEFF' + [header, ...body].join('\n'), {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="pnd1-${period}${filenameSuffix}.csv"`,
      },
    });
  }

  if (format === 'sso') {
    const header = ['ลำดับ', 'รหัสพนักงาน', 'เลขประจำตัวประชาชน', 'ค่าจ้างจริง', 'เงินสมทบผู้ประกันตน'].map(csvCell).join(',');
    const body = rows.map((s, idx) => {
      const e = empMap.get(s.employee_id);
      return [idx + 1, s.employee_id, e?.national_id || '', s.base_salary, s.sso].map(csvCell).join(',');
    });

    return new NextResponse('\uFEFF' + [header, ...body].join('\n'), {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="sso-1-10-${period}${filenameSuffix}.csv"`,
      },
    });
  }

  return NextResponse.json({ error: 'รูปแบบไฟล์ไม่ถูกต้อง (bank, pnd1, sso)' }, { status: 400 });
}
