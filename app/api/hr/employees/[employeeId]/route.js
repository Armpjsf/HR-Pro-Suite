import { NextResponse } from 'next/server';
import { requireMenu } from '@/lib/hr-access';
import { supabase } from '@/lib/supabase';
import { currentLeaveYear, legacyTotalsFromBalanceRows } from '@/lib/leave-balances';

const EMPLOYMENT_TYPES = ['monthly', 'daily', 'contract', 'parttime', 'daily:end_month', 'daily:biweekly', 'daily:daily'];
const USER_STATUSES = ['active', 'resigned', 'suspended'];

/**
 * GET /api/hr/employees/[employeeId] — ประวัติการเปลี่ยนแปลง (เงินเดือน/ตำแหน่ง/สถานะ)
 */
export async function GET(request, { params }) {
  const { error, status } = await requireMenu(request, 'employees');
  if (error) return NextResponse.json({ error }, { status });

  const { employeeId } = await params;
  const { data, error: dbErr } = await supabase
    .from('employee_history')
    .select('*')
    .eq('employee_id', employeeId)
    .order('created_at', { ascending: false })
    .limit(50);
  if (dbErr) return NextResponse.json({ error: dbErr.message }, { status: 500 });

  return NextResponse.json({ history: data || [] });
}

/**
 * PUT /api/hr/employees/[employeeId] — แก้ไขข้อมูลพนักงาน
 * เขียนทั้ง users (name, name_en, email, department, status) และ
 * employee_records (position, start_date, salary, contact, leave totals)
 * การเปลี่ยนเงินเดือน/ตำแหน่ง/สถานะ ถูกบันทึกลง employee_history
 * ไม่แตะ username/password/role — ไปจัดการที่ /hr/users
 */
export async function PUT(request, { params }) {
  const { user: editor, error, status } = await requireMenu(request, 'employees');
  if (error) return NextResponse.json({ error }, { status });

  const { employeeId } = await params;
  const body = await request.json();

  if (body.nationalId && !/^\d{13}$/.test(body.nationalId)) {
    return NextResponse.json({ error: 'เลขบัตรประชาชนต้องเป็นตัวเลข 13 หลัก' }, { status: 400 });
  }
  if (body.employmentType && !EMPLOYMENT_TYPES.includes(body.employmentType)) {
    return NextResponse.json({ error: `ประเภทการจ้างไม่ถูกต้อง (${EMPLOYMENT_TYPES.join('/')})` }, { status: 400 });
  }
  if (body.status && !USER_STATUSES.includes(body.status)) {
    return NextResponse.json({ error: `สถานะไม่ถูกต้อง (${USER_STATUSES.join('/')})` }, { status: 400 });
  }

  if (body.salary !== undefined && (!Number.isFinite(Number(body.salary)) || Number(body.salary) < 0)) {
    return NextResponse.json({ error: 'เงินเดือนต้องเป็นตัวเลขตั้งแต่ศูนย์ขึ้นไป' }, { status: 400 });
  }

  const [{ data: existing, error: findErr }, { data: prevRec }] = await Promise.all([
    supabase.from('users').select('employee_id, status').eq('employee_id', employeeId).maybeSingle(),
    supabase.from('employee_records').select('*').eq('employee_id', employeeId).maybeSingle(),
  ]);
  if (findErr) return NextResponse.json({ error: findErr.message }, { status: 500 });
  if (!existing) return NextResponse.json({ error: 'ไม่พบพนักงาน' }, { status: 404 });

  const userUpdates = {};
  if (body.name !== undefined) userUpdates.name = body.name;
  if (body.nameEn !== undefined) userUpdates.name_en = body.nameEn || null;
  if (body.email !== undefined) userUpdates.email = body.email || null;
  if (body.department !== undefined) userUpdates.department = body.department || null;
  if (body.branchId !== undefined) userUpdates.branch_id = body.branchId === '' ? null : Number(body.branchId);
  if (body.managerId !== undefined) userUpdates.manager_id = body.managerId || null;
  if (body.status !== undefined) userUpdates.status = body.status || 'active';
  if (body.resignDate !== undefined) userUpdates.resign_date = body.resignDate || null;

  if (Object.keys(userUpdates).length > 0) {
    const { error: uErr } = await supabase
      .from('users')
      .update(userUpdates)
      .eq('employee_id', employeeId);
    if (uErr) return NextResponse.json({ error: uErr.message }, { status: 500 });

    // ซิงค์ manager_id ไปยัง org_chart_nodes
    if (userUpdates.manager_id !== undefined) {
      await supabase
        .from('org_chart_nodes')
        .upsert({
          employee_id: employeeId,
          parent_employee_id: userUpdates.manager_id || null,
          updated_at: new Date().toISOString(),
        });
    }
  }

  const balanceRows = Array.isArray(body.leaveBalances)
    ? body.leaveBalances
        .filter((row) => row.leave_type || row.leaveType)
        .map((row) => ({
          employee_id: employeeId,
          leave_type: row.leave_type || row.leaveType,
          year: Number(row.year) || currentLeaveYear(),
          total_days: Number(row.total_days ?? row.totalDays) || 0,
          used_days: Number(row.used_days ?? row.usedDays) || 0,
          note: row.note || null,
          updated_at: new Date().toISOString(),
        }))
    : null;

  const legacyFromBalances = balanceRows ? legacyTotalsFromBalanceRows(balanceRows) : {};

  // Partial update: a field the client did not send keeps its stored value.
  // (Previously every missing field was overwritten with null/0, wiping salary and bank data.)
  const text = (v) => v || null;
  const textFields = [
    ['position', 'position'], ['startDate', 'start_date'], ['nationalId', 'national_id'],
    ['bankName', 'bank_name'], ['bankAccount', 'bank_account'], ['taxId', 'tax_id'],
    ['phone', 'phone'], ['address', 'address'], ['emergencyName', 'emergency_name'],
    ['emergencyPhone', 'emergency_phone'], ['emergencyRelation', 'emergency_relation'],
    ['birthDate', 'birth_date'], ['probationEnd', 'probation_end'], ['contractEnd', 'contract_end'],
    ['licenseExpiry', 'license_expiry'],
  ];
  const leaveFields = [
    ['leaveAnnualTotal', 'leave_annual_total'], ['leaveAnnualUsed', 'leave_annual_used'],
    ['leaveSickTotal', 'leave_sick_total'], ['leaveSickUsed', 'leave_sick_used'],
    ['leavePersonalTotal', 'leave_personal_total'], ['leavePersonalUsed', 'leave_personal_used'],
  ];

  const recRow = { employee_id: employeeId, updated_at: new Date().toISOString() };
  for (const [key, column] of textFields) {
    recRow[column] = body[key] !== undefined ? text(body[key]) : (prevRec?.[column] ?? null);
  }
  recRow.salary = body.salary !== undefined ? Number(body.salary) : (Number(prevRec?.salary) || 0);
  if (body.employmentType !== undefined) {
    recRow.employment_type = body.employmentType === 'daily'
      ? `daily:${body.payCycle || 'end_month'}`
      : (body.employmentType || 'monthly');
  } else {
    recRow.employment_type = prevRec?.employment_type || 'monthly';
  }
  for (const [key, column] of leaveFields) {
    if (legacyFromBalances[column] !== undefined) recRow[column] = legacyFromBalances[column];
    else if (body[key] !== undefined) recRow[column] = Number(body[key]) || 0;
    else recRow[column] = Number(prevRec?.[column]) || 0;
  }
  const { error: rErr } = await supabase.from('employee_records').upsert(recRow, { onConflict: 'employee_id' });
  if (rErr) return NextResponse.json({ error: rErr.message }, { status: 500 });

  if (balanceRows) {
    // Upsert first, then remove only the types that were dropped. The old delete-then-insert
    // sequence could leave an employee with no balances for the year if the insert failed.
    const year = balanceRows[0]?.year || currentLeaveYear();
    if (balanceRows.length > 0) {
      const { error: bErr } = await supabase
        .from('employee_leave_balances')
        .upsert(balanceRows, { onConflict: 'employee_id,leave_type,year' });
      if (bErr) return NextResponse.json({ error: bErr.message }, { status: 500 });
    }
    const keepTypes = new Set(balanceRows.filter((row) => Number(row.year) === Number(year)).map((row) => row.leave_type));
    const { data: yearRows, error: listErr } = await supabase
      .from('employee_leave_balances')
      .select('id, leave_type')
      .eq('employee_id', employeeId)
      .eq('year', year);
    if (listErr) return NextResponse.json({ error: listErr.message }, { status: 500 });
    const removeIds = (yearRows || []).filter((row) => !keepTypes.has(row.leave_type)).map((row) => row.id);
    if (removeIds.length > 0) {
      const { error: delErr } = await supabase.from('employee_leave_balances').delete().in('id', removeIds);
      if (delErr) return NextResponse.json({ error: delErr.message }, { status: 500 });
    }
  }

  // บันทึกประวัติการเปลี่ยนแปลง เงินเดือน/ตำแหน่ง/สถานะ
  const historyRows = [];
  const oldSalary = Number(prevRec?.salary) || 0;
  const newSalary = Number(body.salary) || 0;
  if (body.salary !== undefined && newSalary !== oldSalary) {
    historyRows.push({ employee_id: employeeId, change_type: 'salary', old_value: String(oldSalary), new_value: String(newSalary), changed_by: editor.name });
  }
  if (body.position !== undefined && (body.position || '') !== (prevRec?.position || '')) {
    historyRows.push({ employee_id: employeeId, change_type: 'position', old_value: prevRec?.position || '', new_value: body.position || '', changed_by: editor.name });
  }
  if (body.status !== undefined && body.status !== (existing.status || 'active')) {
    historyRows.push({ employee_id: employeeId, change_type: 'status', old_value: existing.status || 'active', new_value: body.status, changed_by: editor.name });
  }
  if (historyRows.length > 0) {
    await supabase.from('employee_history').insert(historyRows);
  }

  return NextResponse.json({ success: true });
}
