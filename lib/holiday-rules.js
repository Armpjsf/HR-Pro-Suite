// กติกาวันหยุดที่ใช้ร่วมกันทุกทางเข้า: "ซ้ำ" คือวันที่และสาขาเดียวกัน
import { validDate } from './leave-policy.js';

export { validDate };

export const toBranchId = (v) => (v === undefined || v === null || v === '' ? null : Number(v));

/** รายการที่มีอยู่แล้วในวันที่+สาขานี้ (อาจมีมากกว่าหนึ่งถ้าเคยซ้ำมาก่อน) */
export async function findHolidays(client, date, branchId) {
  let query = client.from('holidays').select('id, name').eq('holiday_date', date);
  query = branchId === null ? query.is('branch_id', null) : query.eq('branch_id', branchId);
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return data || [];
}

export function rowProblem(row) {
  if (!String(row?.name || '').trim()) return 'ต้องมีชื่อวันหยุด';
  if (!validDate(row?.holiday_date)) return `วันที่ "${row?.holiday_date ?? ''}" ไม่ถูกต้อง (ต้องเป็น YYYY-MM-DD)`;
  return null;
}

/** เพิ่มหรืออัปเดตหนึ่งรายการ คืน 'created' | 'updated' และ throw เมื่อฐานข้อมูลปฏิเสธ */
export async function saveHoliday(client, { holiday_date, name, note, branch_id }) {
  const existing = await findHolidays(client, holiday_date, branch_id);
  const fields = { name: String(name).trim(), ...(String(note || '').trim() ? { note: String(note).trim() } : {}) };
  if (existing.length) {
    const { error } = await client.from('holidays').update(fields).in('id', existing.map((h) => h.id));
    if (error) throw new Error(error.message);
    return 'updated';
  }
  const { error } = await client.from('holidays').insert({ holiday_date, branch_id, note: null, ...fields });
  if (error) throw new Error(error.message);
  return 'created';
}

/** คำเตือนรายแถวของผลสแกน AI (จับได้เฉพาะจุดที่ตรวจด้วยกติกาได้ ไม่แทนการเทียบกับประกาศ) */
export function scanWarnings(rows, { existing = [], branchId = null } = {}) {
  const target = toBranchId(branchId);
  const dateCount = new Map();
  const yearCount = new Map();
  for (const r of rows) {
    dateCount.set(r.holiday_date, (dateCount.get(r.holiday_date) || 0) + 1);
    const year = String(r.holiday_date || '').slice(0, 4);
    yearCount.set(year, (yearCount.get(year) || 0) + 1);
  }
  const mainYear = [...yearCount].sort((a, b) => b[1] - a[1])[0]?.[0];

  return rows.map((r) => {
    const out = [];
    if (!validDate(r.holiday_date)) return ['วันที่ไม่ถูกต้อง'];
    if (dateCount.get(r.holiday_date) > 1) out.push('วันซ้ำในผลสแกน');
    const dow = new Date(r.holiday_date).getUTCDay();
    if (dow === 0) out.push('ตรงวันอาทิตย์');
    if (dow === 6) out.push('ตรงวันเสาร์');
    if (r.holiday_date.slice(0, 4) !== mainYear) out.push('คนละปีกับรายการอื่น');
    if (r.kind === 'company_leave' || /พักร้อน|พักผ่อน/.test(`${r.name} ${r.note || ''}`)) out.push('อาจเป็นวันพักร้อนที่บริษัทกำหนด ไม่ใช่วันหยุดประเพณี');
    if (r.applies_to === 'daily') out.push('ประกาศระบุว่าเฉพาะรายวัน');
    if (r.applies_to === 'monthly') out.push('ประกาศระบุว่าเฉพาะรายเดือน');
    for (const h of existing) {
      if (h.holiday_date !== r.holiday_date) continue;
      const branch = toBranchId(h.branch_id);
      if (branch === target) out.push(`มีอยู่แล้ว: ${h.name} (บันทึกจะอัปเดตทับ)`);
      else if (branch === null) out.push(`มีวันหยุดทุกสาขาแล้ว: ${h.name}`);
    }
    return out;
  });
}
