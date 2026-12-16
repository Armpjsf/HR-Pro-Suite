export function isBiweeklyEmploymentType(employmentType) {
  return String(employmentType || '').endsWith(':biweekly');
}

/**
 * Narrow employee records and users by optional single employeeId, employeeIds list, or branchId.
 */
export function scopePayrollTargets(records, users, options = {}) {
  const rawEmployeeId = typeof options?.employeeId === 'string' ? options.employeeId.trim() : '';
  const rawEmployeeIds = Array.isArray(options?.employeeIds)
    ? options.employeeIds.map((id) => String(id || '').trim()).filter(Boolean)
    : [];
  const rawBranchId = options?.branchId !== undefined && options?.branchId !== null
    ? String(options.branchId).trim()
    : '';
  const branchFilter = rawBranchId && rawBranchId !== 'all' ? rawBranchId : '';

  let scopedUsers = Array.isArray(users) ? users : [];
  let scopedRecords = Array.isArray(records) ? records : [];

  if (rawEmployeeId) {
    const exists = scopedUsers.some((u) => u.employee_id === rawEmployeeId)
      || scopedRecords.some((r) => r.employee_id === rawEmployeeId);
    if (!exists) {
      return { users: [], records: [], notFound: true };
    }
    scopedUsers = scopedUsers.filter((u) => u.employee_id === rawEmployeeId);
    scopedRecords = scopedRecords.filter((r) => r.employee_id === rawEmployeeId);
  } else if (rawEmployeeIds.length > 0) {
    const idSet = new Set(rawEmployeeIds);
    scopedUsers = scopedUsers.filter((u) => idSet.has(u.employee_id));
    scopedRecords = scopedRecords.filter((r) => idSet.has(r.employee_id));
  }

  if (branchFilter) {
    const branchEmpIds = new Set(
      scopedUsers
        .filter((u) => u.branch_id !== null && u.branch_id !== undefined && String(u.branch_id) === branchFilter)
        .map((u) => u.employee_id),
    );
    scopedUsers = scopedUsers.filter((u) => branchEmpIds.has(u.employee_id));
    scopedRecords = scopedRecords.filter((r) => branchEmpIds.has(r.employee_id));
  }

  return { users: scopedUsers, records: scopedRecords, notFound: false };
}

/**
 * Compute aggregate summary counters and totals for payroll preview items.
 */
export function summarizePayrollPreview(items) {
  const list = Array.isArray(items) ? items : [];
  let totalGross = 0;
  let totalSso = 0;
  let totalTax = 0;
  let totalNet = 0;
  let willCreate = 0;
  let willOverwrite = 0;
  let willSkip = 0;

  for (const item of list) {
    totalGross += Number(item.gross) || 0;
    totalSso += Number(item.sso) || 0;
    totalTax += Number(item.tax) || 0;
    totalNet += Number(item.net) || 0;
    if (item.action === 'create') willCreate++;
    else if (item.action === 'overwrite') willOverwrite++;
    else willSkip++;
  }

  return {
    count: list.length,
    totalGross,
    totalSso,
    totalTax,
    totalNet,
    willCreate,
    willOverwrite,
    willSkip,
  };
}

// Imported trip pay still needs recalculation when the employee has no base wage.
export function selectPayrollRecords(records, activeUsers, existingSlips, options = {}) {
  const active = new Set((activeUsers || [])
    .filter(user => !user.status || user.status === 'active')
    .map(user => user.employee_id));
  const withTripPay = new Set((existingSlips || [])
    .filter(slip => Number(slip.driving_pay) > 0)
    .map(slip => slip.employee_id));
  const cycle = options?.cycle || 'all';
  return (records || []).filter(record => {
    if (!active.has(record.employee_id)) return false;
    const hasPayableBase = Number(record.salary) > 0 || (Number(record.salary || 0) === 0 && withTripPay.has(record.employee_id));
    if (!hasPayableBase) return false;
    if (cycle === 'biweekly') return isBiweeklyEmploymentType(record.employment_type);
    if (cycle === 'monthly') return !isBiweeklyEmploymentType(record.employment_type);
    return true;
  });
}

export function explainPayrollExclusions(records, activeUsers, existingSlips, options = {}) {
  const recordMap = new Map((records || []).map(r => [r.employee_id, r]));
  const withTripPay = new Set((existingSlips || [])
    .filter(slip => Number(slip.driving_pay) > 0)
    .map(slip => slip.employee_id));
  const cycle = options?.cycle || 'all';
  const exclusions = [];

  for (const user of activeUsers || []) {
    if (user.status && user.status !== 'active') continue;
    const empId = user.employee_id;
    const name = user.name || '';
    const rec = recordMap.get(empId);
    if (!rec) {
      exclusions.push({
        employeeId: empId,
        name,
        reason: 'ยังไม่มีข้อมูลเงินเดือน (กรุณากรอกฐานเงินเดือนในหน้าข้อมูลพนักงาน)',
      });
      continue;
    }
    const hasPayableBase = Number(rec.salary) > 0 || (Number(rec.salary || 0) === 0 && withTripPay.has(empId));
    if (!hasPayableBase) {
      exclusions.push({
        employeeId: empId,
        name,
        reason: 'ฐานเงินเดือนเป็น 0 บาท และไม่มีค่าเที่ยว TMS ในงวดนี้',
      });
      continue;
    }
    const biweekly = isBiweeklyEmploymentType(rec.employment_type);
    if (cycle === 'biweekly' && !biweekly) {
      exclusions.push({
        employeeId: empId,
        name,
        reason: 'ไม่ได้ตั้งค่าเป็นรอบจ่ายทุก 15 วัน (biweekly)',
      });
      continue;
    }
    if (cycle === 'monthly' && biweekly) {
      exclusions.push({
        employeeId: empId,
        name,
        reason: 'ตั้งค่าเป็นรอบจ่ายทุก 15 วัน (กรุณาเลือกคำนวณงวดที่ 1 หรือ งวดที่ 2)',
      });
    }
  }

  return exclusions;
}

const HALF_LEAVE_SESSIONS = new Set(['half_morning', 'half_afternoon']);
const WORKED_STATUSES = new Set(['normal', 'present', 'late']);

/**
 * Determine whether a leave type should be treated as unpaid leave.
 */
export function isUnpaidLeaveType(leaveType) {
  if (!leaveType) return false;
  return leaveType.paid === false || String(leaveType.name || '').includes('ไม่รับค่าจ้าง');
}

/**
 * Compute worked days (counting half-day leaves as 0.5) and absent days per employee.
 */
export function computeWorkDaysByEmployee(timeRows, leaveRows) {
  const halfLeaveKeys = new Set();
  for (const leave of leaveRows || []) {
    if (leave.status && leave.status !== 'approved') continue;
    if (!HALF_LEAVE_SESSIONS.has(leave.session)) continue;
    const dates = Array.isArray(leave.work_dates)
      ? leave.work_dates
      : (leave.start_date ? [leave.start_date] : []);
    for (const workDate of dates) {
      if (workDate) halfLeaveKeys.add(`${leave.employee_id}::${workDate}`);
    }
  }

  const workDaysMap = new Map();
  const absentDaysMap = new Map();
  const seenHalfLeaveKeys = new Set();

  for (const tr of timeRows || []) {
    if (tr.status === 'absent') {
      absentDaysMap.set(tr.employee_id, (absentDaysMap.get(tr.employee_id) || 0) + 1);
      continue;
    }
    if (tr.status === 'leave') {
      continue;
    }

    const key = `${tr.employee_id}::${tr.work_date}`;
    const hasHalfLeave = halfLeaveKeys.has(key);

    if (tr.status === 'half_leave' || (hasHalfLeave && (WORKED_STATUSES.has(tr.status) || tr.clock_in))) {
      if (tr.work_date && seenHalfLeaveKeys.has(key)) continue;
      if (tr.work_date) seenHalfLeaveKeys.add(key);
      workDaysMap.set(tr.employee_id, (workDaysMap.get(tr.employee_id) || 0) + 0.5);
    } else if (WORKED_STATUSES.has(tr.status) || tr.clock_in) {
      workDaysMap.set(tr.employee_id, (workDaysMap.get(tr.employee_id) || 0) + 1);
    }
  }

  return { workDaysMap, absentDaysMap };
}
