// ข้อความแจ้งหลังเช็คเอาท์: เฉพาะช่วงหยุด/ลาที่เริ่ม "พรุ่งนี้"
const DAY = 86400000;
const OFF_SHIFTS = ['off', 'holiday', 'rest'];
export const NOTICE_LOOKAHEAD_DAYS = 31;

export function addDays(date, n) {
  return new Date(Date.parse(date) + n * DAY).toISOString().slice(0, 10);
}

const thaiDate = (date) => new Date(date).toLocaleDateString('th-TH', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const thaiRange = (from, to) => (from === to ? thaiDate(from) : `${thaiDate(from)} – ${thaiDate(to)}`);

const leaveDates = (leave) => (Array.isArray(leave.work_dates) && leave.work_dates.length
  ? leave.work_dates
  : null);
const coversDate = (leave, date) => (leaveDates(leave)
  ? leaveDates(leave).includes(date)
  : leave.start_date <= date && leave.end_date >= date);

export function buildUpcomingNotice({ today, workDays = [1, 2, 3, 4, 5], holidays = [], shifts = [], leaves = [], leaveTypeNames = {} }) {
  const holidayMap = new Map(holidays.map((h) => [h.holiday_date, h.name]));
  const shiftMap = new Map(shifts.map((s) => [s.shift_date, s]));
  const info = (date) => {
    const shift = shiftMap.get(date);
    const holiday = holidayMap.get(date);
    // ตารางกะรายคนมาก่อนปฏิทินสาขา
    const off = shift
      ? OFF_SHIFTS.includes(shift.shift_type)
      : !workDays.includes(new Date(date).getUTCDay()) || !!holiday;
    return { date, holiday, off, leave: leaves.find((l) => coversDate(l, date)) };
  };
  const leaveName = (l) => leaveTypeNames[l.leave_type] || 'ลา';
  const pendingNote = 'หากใบลาไม่ได้รับอนุมัติ ต้องมาทำงานตามปกติ';

  const tomorrow = info(addDays(today, 1));
  const block = [];
  for (let i = 1; i <= NOTICE_LOOKAHEAD_DAYS; i++) {
    const day = info(addDays(today, i));
    if (!day.off && day.leave?.session !== 'full') break;
    block.push(day);
  }

  // พรุ่งนี้ยังต้องมาทำงาน: แจ้งเฉพาะลาครึ่งวัน หรือวันหยุดที่มีกะทำงาน
  if (!block.length) {
    const { leave, holiday } = tomorrow;
    if (leave) {
      const half = leave.session === 'half_morning' ? 'ครึ่งเช้า' : 'ครึ่งบ่าย';
      const pending = leave.status === 'pending';
      return {
        title: pending ? `ใบ${leaveName(leave)}${half}ของพรุ่งนี้ยังรออนุมัติ` : `พรุ่งนี้คุณ${leaveName(leave)}${half}`,
        lines: pending ? [pendingNote] : [],
      };
    }
    if (holiday) return { title: `พรุ่งนี้เป็นวันหยุด: ${holiday}`, lines: ['แต่ตามตารางกะ คุณต้องมาทำงาน'] };
    return null;
  }

  // เสาร์-อาทิตย์ธรรมดาไม่ต้องแจ้ง
  if (!block.some((d) => d.holiday || d.leave)) return null;

  let title;
  if (tomorrow.leave) {
    title = tomorrow.leave.status === 'pending'
      ? `ใบ${leaveName(tomorrow.leave)}ของพรุ่งนี้ยังรออนุมัติ`
      : `พรุ่งนี้คุณ${leaveName(tomorrow.leave)}`;
  } else {
    title = tomorrow.holiday ? 'พรุ่งนี้วันหยุด' : 'พรุ่งนี้เริ่มช่วงหยุด';
  }

  const lines = [];
  if (block.length > 1) lines.push(`ช่วงหยุด ${thaiRange(block[0].date, block.at(-1).date)}`);

  const groups = [];
  for (const d of block) {
    if (!d.holiday) continue;
    const last = groups.at(-1);
    if (last && last.name === d.holiday && addDays(last.to, 1) === d.date) last.to = d.date;
    else groups.push({ name: d.holiday, from: d.date, to: d.date });
  }
  for (const g of groups) lines.push(`${thaiRange(g.from, g.to)} ${g.name}`);

  const blockLeaves = [...new Set(block.map((d) => d.leave).filter(Boolean))];
  for (const l of blockLeaves) {
    const dates = leaveDates(l);
    const range = thaiRange(dates ? dates[0] : l.start_date, dates ? dates.at(-1) : l.end_date);
    lines.push(`${leaveName(l)} ${range}${l.status === 'pending' ? ' (รออนุมัติ)' : ''}`);
  }
  if (blockLeaves.some((l) => l.status === 'pending')) lines.push(pendingNote);

  return { title, lines };
}
