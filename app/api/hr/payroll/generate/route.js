import { NextResponse } from 'next/server';
import { requireMenu } from '@/lib/hr-access';
import { supabase } from '@/lib/supabase';
import { computeSlip, parsePayrollPeriod } from '@/lib/payroll';
import {
  selectPayrollRecords,
  explainPayrollExclusions,
  computeWorkDaysByEmployee,
  isUnpaidLeaveType,
  scopePayrollTargets,
  summarizePayrollPreview,
} from '@/lib/payroll-generation';
import { unpaidDaysByEmployee } from '@/lib/leave-policy';
import { addAuditEntry } from '@/lib/db';
import { getDeploymentTenantId } from '@/lib/tenantContext';
import { requireModule, EntitlementError } from '@/lib/entitlements';
import { isPeriodLocked, PayrollImportError } from '@/lib/payroll-tms-import';

/**
 * POST /api/hr/payroll/generate — สร้างสลิปอัตโนมัติ (ทั้งงวด / รายสาขา / รายบุคคล / Preview)
 * Body: { period, overwrite?, includeAllCycles?, employeeId?, employeeIds?, branchId?, preview? }
 */
export async function POST(request) {
  const { user, error, status } = await requireMenu(request, 'payroll');
  if (error) return NextResponse.json({ error }, { status });

  const tenantId = user?.tenantId || getDeploymentTenantId();
  try {
    await requireModule({ tenantId, userId: user?.id, role: user?.role }, 'hr', 'create');
  } catch (err) {
    if (err instanceof EntitlementError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
    }
    throw err;
  }

  const body = await request.json();
  const {
    period,
    overwrite = false,
    includeAllCycles = false,
    employeeId,
    employeeIds,
    branchId,
    preview = false,
  } = body || {};

  const parsed = parsePayrollPeriod(period);
  if (!parsed) {
    return NextResponse.json({ error: 'กรุณาระบุงวดในรูปแบบ YYYY-MM หรือ YYYY-MM-1 / YYYY-MM-2' }, { status: 400 });
  }

  try {
    if (await isPeriodLocked(tenantId, parsed.month, supabase, { ignoreMissingTable: true })) {
      return NextResponse.json(
        { error: `PERIOD_LOCKED: งวดเงินเดือน ${parsed.month} ถูกล็อก/ปิดงวดแล้ว`, code: 'PERIOD_LOCKED' },
        { status: 409 }
      );
    }
  } catch (err) {
    if (err instanceof PayrollImportError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
    }
    throw err;
  }

  const { yearBE, periodStart, periodEnd, month, half, isBiweekly } = parsed;

  const results = await Promise.all([
    supabase.from('employee_records').select('employee_id, salary, employment_type'),
    supabase.from('users').select('employee_id, name, status, branch_id, department'),
    supabase.from('payroll_slips').select('id, employee_id, period, status, bonus, driving_pay, sso, calculation_version').like('period', `${month}%`),
    supabase.from('tax_allowances').select('employee_id, data').eq('year', yearBE),
    supabase.from('ot_records').select('employee_id, amount').eq('status', 'approved').gte('ot_date', periodStart).lte('ot_date', periodEnd),
    supabase.from('benefits_loans').select('employee_id, amount, start_date, end_date').eq('type', 'loan').eq('status', 'active'),
    supabase.from('time_records').select('employee_id, work_date, status, clock_in').gte('work_date', periodStart).lte('work_date', periodEnd),
    supabase.from('leave_requests').select('employee_id, leave_type, days, start_date, end_date, session, work_dates').eq('status', 'approved').lte('start_date', periodEnd).gte('end_date', periodStart),
    supabase.from('leave_types').select('code, name, paid'),
    supabase.from('expense_claims').select('employee_id, amount').eq('status', 'approved').gte('claim_date', periodStart).lte('claim_date', periodEnd),
    supabase.from('social_security').select('employee_id, status, monthly_contribution'),
  ]);
  if (results.some((r) => r.error)) {
    return NextResponse.json({ error: 'อ่านข้อมูลเงินเดือนไม่ครบ กรุณาตรวจ migration และการเชื่อมต่อก่อนลองใหม่ ไม่มีการคำนวณจากข้อมูลที่ขาดหาย' }, { status: 503 });
  }
  const [
    { data: allRecords },
    { data: activeUsers },
    { data: monthSlips },
    { data: allowances },
    { data: otRows },
    { data: loanRows },
    { data: timeRows },
    { data: leaveRows },
    { data: leaveTypes },
    { data: expenseRows },
    { data: ssoRows },
  ] = results;

  const targetEmployeeId = typeof employeeId === 'string' ? employeeId.trim() : '';
  const hasExplicitEmployees = Boolean(targetEmployeeId) || (Array.isArray(employeeIds) && employeeIds.length > 0);
  const { users: scopedUsers, records: scopedRecords, notFound } = scopePayrollTargets(
    allRecords,
    activeUsers,
    { employeeId: targetEmployeeId, employeeIds, branchId },
  );
  if (notFound) {
    return NextResponse.json({ error: 'ไม่พบพนักงานที่เลือก' }, { status: 404 });
  }

  const userNameMap = new Map((activeUsers || []).map((u) => [u.employee_id, u.name || '']));
  const userDeptMap = new Map((activeUsers || []).map((u) => [u.employee_id, u.department || '']));
  const existing = (monthSlips || []).filter((s) => s.period === parsed.period);
  const priorMonthSsoMap = new Map();
  if (half === 2) {
    for (const s of monthSlips || []) {
      if (s.period === `${month}-1` || s.period === month) {
        priorMonthSsoMap.set(s.employee_id, (priorMonthSsoMap.get(s.employee_id) || 0) + (Number(s.sso) || 0));
      }
    }
  }

  const effectiveIncludeAllCycles = Boolean(includeAllCycles) || hasExplicitEmployees;
  const cycle = effectiveIncludeAllCycles ? 'all' : (isBiweekly ? 'biweekly' : 'monthly');
  // ตัดพนักงานที่พ้นสภาพ/ถูกระงับ และแยกพนักงานตามรอบการจ่ายเงิน
  const records = selectPayrollRecords(scopedRecords, scopedUsers, existing, { cycle });
  const excludedDetails = explainPayrollExclusions(scopedRecords, scopedUsers, existing, { cycle });

  if (targetEmployeeId && records.length === 0) {
    const targetUser = (activeUsers || []).find((u) => u.employee_id === targetEmployeeId);
    if (targetUser && targetUser.status && targetUser.status !== 'active' && !excludedDetails.some((e) => e.employeeId === targetEmployeeId)) {
      excludedDetails.push({
        employeeId: targetEmployeeId,
        name: targetUser.name || '',
        reason: 'พนักงานไม่ได้อยู่ในสถานะปฏิบัติงาน (active)',
      });
    }
  }

  const existMap = new Map((existing || []).map((s) => [s.employee_id, s]));
  const allowMap = new Map((allowances || []).map((a) => [a.employee_id, a.data || {}]));
  const unpaidLeaveTypes = new Set(
    (leaveTypes || []).filter(isUnpaidLeaveType).map((lt) => lt.code),
  );

  // 1. รวม OT อนุมัติแล้วของงวดนี้ รายพนักงาน
  const otMap = new Map();
  for (const ot of otRows || []) {
    otMap.set(ot.employee_id, (otMap.get(ot.employee_id) || 0) + (Number(ot.amount) || 0));
  }

  // 2. รวมยอดเบิกค่าใช้จ่าย/เบี้ยเลี้ยงที่อนุมัติแล้วในงวดนี้
  const expenseMap = new Map();
  for (const ex of expenseRows || []) {
    expenseMap.set(ex.employee_id, (expenseMap.get(ex.employee_id) || 0) + (Number(ex.amount) || 0));
  }

  // 3. นับวันทำงานจริงสำหรับพนักงานรายวัน (daily) และวันขาดงาน (absent)
  const { workDaysMap } = computeWorkDaysByEmployee(timeRows || [], leaveRows || []);

  // 4. นับวันลาไม่รับค่าจ้าง (Leave Without Pay)
  let unpaidMap;
  try { unpaidMap = unpaidDaysByEmployee(timeRows || [], leaveRows || [], unpaidLeaveTypes, periodStart, periodEnd); }
  catch (e) { return NextResponse.json({ error: e.message }, { status: 409 }); }

  // 5. เงินกู้ active ที่คาบเกี่ยวงวดนี้ — คำนวณยอดผ่อนต่อเดือนอัตโนมัติจากระยะเวลาสัญญา
  const loanMap = new Map();
  for (const loan of loanRows || []) {
    const started = !loan.start_date || loan.start_date <= periodEnd;
    const notEnded = !loan.end_date || loan.end_date >= periodStart;
    if (!started || !notEnded) continue;

    let monthlyInstallment = Number(loan.amount) || 0;
    if (loan.start_date && loan.end_date) {
      const sDate = new Date(loan.start_date);
      const eDate = new Date(loan.end_date);
      const diffMonths = Math.max(1, (eDate.getFullYear() - sDate.getFullYear()) * 12 + (eDate.getMonth() - sDate.getMonth()) + 1);
      // หาก amount เป็นยอดกู้รวมเกิน 5,000 บาท ให้แบ่งตามจำนวนเดือนผ่อน
      if (monthlyInstallment > 5000 && diffMonths > 1) {
        monthlyInstallment = Math.round(monthlyInstallment / diffMonths);
      }
    }
    if (isBiweekly) {
      monthlyInstallment = Math.round(monthlyInstallment / 2);
    }
    loanMap.set(loan.employee_id, (loanMap.get(loan.employee_id) || 0) + monthlyInstallment);
  }

  // 6. แผนผังประกันสังคม (กรณี inactive ให้ sso = 0)
  const ssoMap = new Map();
  for (const s of ssoRows || []) {
    if (s.status === 'inactive') {
      ssoMap.set(s.employee_id, 0);
    } else if (s.monthly_contribution !== null && s.monthly_contribution !== undefined) {
      ssoMap.set(s.employee_id, Number(s.monthly_contribution));
    }
  }

  let created = 0, updated = 0, skipped = 0;
  const failed = [];
  const skippedDetails = [];
  const previewItems = [];
  const savedItems = [];

  for (const rec of records || []) {
    const rawSalary = Number(rec.salary) || 0;
    const isDaily = String(rec.employment_type || '').startsWith('daily');
    const workDays = workDaysMap.get(rec.employee_id) || 0;

    // หากเป็นพนักงานรายวัน (Daily): จ่ายเฉพาะวันที่เช็คอินเข้างานจริง (workDays) เท่านั้น
    // หากไม่มีการเช็คอินเข้างาน หรือเป็นวันลาหยุด/ขาดงาน จะไม่จ่ายค่าจ้างวันนั้น (baseSalary = 0)
    let baseSalary = rawSalary;
    let dailyRate = rawSalary / 30;
    if (isDaily) {
      dailyRate = rawSalary <= 3000 ? rawSalary : Math.round(rawSalary / 30);
      // คิดค่าจ้างตามจำนวนวันที่เข้างานจริงเท่านั้น
      baseSalary = Math.round(dailyRate * workDays);
    }

    const unpaidDays = unpaidMap.get(rec.employee_id) || 0;
    const unpaidDeduction = isDaily ? 0 : Math.round(dailyRate * unpaidDays);
    const loanDeduction = loanMap.get(rec.employee_id) || 0;
    const totalDeduction = loanDeduction + unpaidDeduction;
    const approvedExpenses = expenseMap.get(rec.employee_id) || 0;
    const prev = existMap.get(rec.employee_id);
    const prevBonus = prev?.bonus || 0;
    const drivingPay = Number(prev?.driving_pay || 0);
    const isLegacyConflict = Boolean(
      prev && overwrite && prev.status === 'draft' && prev.calculation_version !== 2 && (Number(prevBonus) || approvedExpenses)
    );

    if (!preview && isLegacyConflict) {
      failed.push({ employeeId: rec.employee_id, error: 'สลิปเดิมรวมโบนัสกับเงินเบิก กรุณาตรวจแยกยอดและปรับ calculation_version ก่อนคำนวณทับ' });
      continue;
    }

    const slipData = computeSlip({
      monthlySalary: baseSalary,
      otMonthly: otMap.get(rec.employee_id) || 0,
      bonusMonthly: prevBonus,
      drivingPay,
      reimbursements: approvedExpenses,
      otherDeduction: totalDeduction,
      allowances: allowMap.get(rec.employee_id) || {},
      ssoCustom: ssoMap.has(rec.employee_id) ? ssoMap.get(rec.employee_id) : null,
      period: parsed.period,
      priorMonthSso: priorMonthSsoMap.get(rec.employee_id) || 0,
    });

    const existingStatus = prev?.status || null;
    let action = 'create';
    let skipReason = null;
    if (isLegacyConflict) {
      action = 'skip';
      skipReason = 'สลิปเดิมรวมโบนัสกับเงินเบิก กรุณาตรวจแยกยอดและปรับ calculation_version ก่อนคำนวณทับ';
    } else if (prev) {
      if (prev.status !== 'draft') {
        action = 'skip';
        skipReason = `มีสลิปงวด ${parsed.period} ที่จ่ายแล้ว (${prev.status}) ระบบปกป้องไม่ให้เขียนทับ`;
      } else if (!overwrite) {
        action = 'skip';
        skipReason = 'มีสลิปสถานะร่างอยู่แล้ว (ไม่ได้ติ๊กคำนวณทับสลิปเดิม)';
      } else {
        action = 'overwrite';
      }
    }

    const gross = slipData.base_salary + slipData.ot_pay + slipData.bonus + slipData.driving_pay + slipData.reimbursements;
    const itemSummary = {
      employeeId: rec.employee_id,
      name: userNameMap.get(rec.employee_id) || '',
      department: userDeptMap.get(rec.employee_id) || '',
      employmentType: rec.employment_type || 'monthly',
      isDaily,
      rawSalary,
      baseSalary: slipData.base_salary,
      workDays,
      unpaidDays,
      unpaidDeduction,
      otPay: slipData.ot_pay,
      drivingPay: slipData.driving_pay,
      bonus: slipData.bonus,
      reimbursements: slipData.reimbursements,
      sso: slipData.sso,
      tax: slipData.tax,
      loanDeduction,
      otherDeduction: slipData.deduction,
      gross,
      net: slipData.net,
      existingStatus,
      action,
      skipReason,
    };

    if (preview) {
      previewItems.push(itemSummary);
      continue;
    }

    const row = { employee_id: rec.employee_id, period: parsed.period, status: 'draft', calculation_version: 2, recalculation_required: false, ...slipData };
    const { data: result, error: saveError } = await supabase.rpc('save_payroll_draft', { p_row: row, p_overwrite: !!overwrite });
    if (saveError) {
      failed.push({ employeeId: rec.employee_id, error: 'บันทึกสลิปไม่สำเร็จ กรุณาลองใหม่หลังตรวจสอบข้อมูล' });
    } else if (result === 'created') {
      created++;
      savedItems.push({ ...itemSummary, action: 'create' });
    } else if (result === 'updated') {
      updated++;
      savedItems.push({ ...itemSummary, action: 'overwrite' });
    } else {
      skipped++;
      skippedDetails.push({
        employeeId: rec.employee_id,
        name: userNameMap.get(rec.employee_id) || '',
        reason: prev && prev.status !== 'draft'
          ? `มีสลิปงวด ${parsed.period} ที่จ่ายแล้ว (${prev.status}) ระบบปกป้องไม่ให้เขียนทับ`
          : 'มีสลิปสถานะร่างอยู่แล้ว (ไม่ได้ติ๊กคำนวณทับสลิปเดิม)',
      });
    }
  }

  if (preview) {
    return NextResponse.json({
      preview: true,
      period: parsed.period,
      parsed,
      items: previewItems,
      excludedDetails,
      summary: summarizePayrollPreview(previewItems),
    });
  }

  await addAuditEntry({
    user: user.name,
    action: `คำนวณสลิปอัตโนมัติงวด ${parsed.period} (ใหม่ ${created}, อัปเดต ${updated}, ข้าม ${skipped})`,
    channel: 'HR',
  });

  return NextResponse.json({
    success: failed.length === 0,
    created,
    updated,
    skipped,
    failed,
    skippedDetails,
    excludedDetails,
    items: savedItems,
    period: parsed.period,
    periodStart,
    periodEnd,
    error: failed.length ? `มี ${failed.length} รายการไม่สำเร็จ กรุณาตรวจผลรายพนักงานก่อนดำเนินการต่อ` : undefined,
  }, { status: failed.length ? 409 : 200 });
}
