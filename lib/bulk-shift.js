// กติกาของหน้าจอจัดกะกลุ่ม ใช้ร่วมกันระหว่างหน้าจอ API และเทส
export const BULK_SHIFT_TYPES = ['morning', 'afternoon', 'night', 'off'];
export const BULK_MAX_DAYS = 92;
export const BULK_MAX_EMPLOYEES = 500;
export const BULK_MAX_ROWS = 20000;

const DAY = 86400000;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function matchesEmploymentGroup(employmentType, group) {
  if (group === 'all') return true;
  return String(employmentType || 'monthly').split(':')[0] === group;
}

/** วันที่ทั้งหมดที่จะถูกเขียน (โหมดช่วงวันที่รวมวันหยุดประจำสัปดาห์ด้วย เพราะบันทึกเป็นกะ "หยุด") */
export function planDates({ mode, from, to, dates = [] }) {
  if (mode === 'dates') return [...new Set(dates.filter((d) => ISO_DATE.test(d)))].sort();
  if (!ISO_DATE.test(from || '') || !ISO_DATE.test(to || '') || from > to) return [];
  const out = [];
  // เกินเพดาน 1 วันเพื่อให้ validatePlan ตรวจพบ โดยไม่วนยาวตามช่วงที่กรอกผิด
  for (let t = Date.parse(from); t <= Date.parse(to) && out.length <= BULK_MAX_DAYS; t += DAY) {
    out.push(new Date(t).toISOString().slice(0, 10));
  }
  return out;
}

export function validatePlan(plan) {
  const dates = planDates(plan);
  const count = plan.employeeIds?.length || 0;
  if (!count) return 'กรุณาเลือกพนักงานอย่างน้อย 1 คน';
  if (!dates.length) return plan.mode === 'dates' ? 'กรุณาเพิ่มวันที่อย่างน้อย 1 วัน' : 'กรุณาระบุช่วงวันที่ให้ถูกต้อง';
  if (dates.length > BULK_MAX_DAYS) return `จัดกะได้ไม่เกิน ${BULK_MAX_DAYS} วันต่อครั้ง`;
  if (count > BULK_MAX_EMPLOYEES) return `เลือกพนักงานได้ไม่เกิน ${BULK_MAX_EMPLOYEES} คนต่อครั้ง`;
  if (count * dates.length > BULK_MAX_ROWS) return `รวมได้ไม่เกิน ${BULK_MAX_ROWS.toLocaleString()} กะต่อครั้ง`;
  if (plan.shiftType !== 'off' && (!plan.startTime || !plan.endTime)) return 'กรุณาระบุเวลาเริ่มและเวลาสิ้นสุด';
  return null;
}

/** Body ที่จะส่งให้ /api/hr/shifts/bulk: โหมดเลือกหลายวันส่งวันละคำขอ */
export function buildRequests(plan) {
  const base = {
    employee_ids: plan.employeeIds,
    shift_type: plan.shiftType,
    start_time: plan.shiftType === 'off' ? null : plan.startTime,
    end_time: plan.shiftType === 'off' ? null : plan.endTime,
  };
  if (plan.mode === 'dates') {
    return planDates(plan).map((date) => ({ ...base, start_date: date, end_date: date, off_days: [] }));
  }
  return [{ ...base, start_date: plan.from, end_date: plan.to, off_days: plan.offDays || [] }];
}

export function findOverwrites(existing, employeeIds, dates) {
  const people = new Set(employeeIds);
  const days = new Set(dates);
  return existing.filter((s) => people.has(s.employee_id) && days.has(s.shift_date));
}
