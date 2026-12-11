import { supabase } from './supabase.js';

// Public job-board helpers. Only whitelisted opening fields leave the server and
// applicants can only insert a fixed set of fields; everything else (status,
// position, applied date) is decided here, never by the caller.

export const OPENING_FIELDS = 'id, title, department_code, headcount, description, posted_date';
export const MAX_BODY_BYTES = 10_000;

const PHONE = /^\+?[0-9][0-9\s-]{7,18}[0-9]$/;
const EMAIL = /^[^\s@]{1,100}@[^\s@]{1,100}\.[^\s@]{2,}$/;

export async function listOpenOpenings(db = supabase) {
  const { data, error } = await db
    .from('job_openings')
    .select(OPENING_FIELDS)
    .eq('status', 'open')
    .order('posted_date', { ascending: false })
    .limit(100);
  if (error) throw new Error(`listOpenOpenings: ${error.message}`);
  // Pick fields again in code so the guarantee does not depend on the query projection alone.
  return (data || []).map(({ id, title, department_code, headcount, description, posted_date }) => (
    { id, title, department_code, headcount, description, posted_date }
  ));
}

/** @returns {{ value: object } | { error: string }} */
export function validateApplication(body) {
  const b = body && typeof body === 'object' ? body : {};
  const name = typeof b.name === 'string' ? b.name.trim() : '';
  const phone = typeof b.phone === 'string' ? b.phone.trim() : '';
  const email = typeof b.email === 'string' ? b.email.trim() : '';
  const note = typeof b.note === 'string' ? b.note.trim() : '';
  const openingId = Number(b.openingId);

  if (b.consent !== true) return { error: 'กรุณายินยอมให้เก็บและใช้ข้อมูลส่วนบุคคลเพื่อการสรรหา' };
  if (!Number.isInteger(openingId) || openingId <= 0) return { error: 'ตำแหน่งงานไม่ถูกต้อง' };
  if (name.length < 2 || name.length > 100) return { error: 'กรุณาระบุชื่อ-นามสกุล (2-100 ตัวอักษร)' };
  if (!PHONE.test(phone)) return { error: 'เบอร์โทรศัพท์ไม่ถูกต้อง' };
  if (email && !EMAIL.test(email)) return { error: 'อีเมลไม่ถูกต้อง' };
  if (note.length > 2000) return { error: 'ประวัติการทำงานยาวเกิน 2,000 ตัวอักษร' };
  return { value: { name, phone: phone.replace(/[\s-]/g, ''), email: email || null, note, openingId } };
}

function bangkokDate(now) {
  return new Date(now + 7 * 3_600_000).toISOString().slice(0, 10);
}

/**
 * Stores an application. A repeat submission for the same opening from the same phone
 * is acknowledged without creating a duplicate, so callers cannot probe for existing applicants.
 */
export async function submitApplication(input, { db = supabase, now = Date.now() } = {}) {
  const parsed = validateApplication(input);
  if (parsed.error) return { status: 400, error: parsed.error };
  const { name, phone, email, note, openingId } = parsed.value;

  const { data: opening, error: openingError } = await db
    .from('job_openings')
    .select('id, title, status')
    .eq('id', openingId)
    .maybeSingle();
  if (openingError) throw new Error(`submitApplication (opening): ${openingError.message}`);
  if (!opening || opening.status !== 'open') return { status: 404, error: 'ตำแหน่งนี้ปิดรับสมัครแล้ว' };

  const { data: duplicate, error: dupError } = await db
    .from('applicants')
    .select('id')
    .eq('opening_id', opening.id)
    .eq('phone', phone)
    .limit(1);
  if (dupError) throw new Error(`submitApplication (duplicate): ${dupError.message}`);
  if (duplicate?.length) return { status: 200, ok: true, duplicate: true };

  const consentLine = `[PDPA: ยินยอมเมื่อ ${new Date(now).toISOString()}]`;
  const { error } = await db.from('applicants').insert({
    name,
    phone,
    email,
    position_applied: opening.title,
    opening_id: opening.id,
    status: 'applied',
    applied_date: bangkokDate(now),
    note: [`[สมัครผ่านเว็บ /careers]`, consentLine, note].filter(Boolean).join('\n'),
  });
  if (error) throw new Error(`submitApplication: ${error.message}`);
  return { status: 200, ok: true };
}
