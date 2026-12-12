import { NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import { requireAuth } from '@/lib/auth';
import { supabase } from '@/lib/supabase';
import { addAuditEntry } from '@/lib/db';
import { validateNewPassword } from '@/lib/passwords';
import { checkRateLimit } from '@/lib/rate-limit';

/**
 * POST /api/me/password — เปลี่ยนรหัสผ่านของตัวเอง (ใช้ได้แม้บัญชีถูกบังคับเปลี่ยนรหัสผ่าน)
 * Body: { currentPassword, newPassword }
 */
export async function POST(request) {
  const { user, error, status } = await requireAuth(request, { allowPasswordChange: true });
  if (error) return NextResponse.json({ error }, { status });

  const limit = checkRateLimit(`change-password:${user.id}`, 5, 15 * 60_000);
  if (!limit.allowed) {
    return NextResponse.json({ error: `ลองบ่อยเกินไป กรุณารอ ${limit.retryAfterSec} วินาที` }, { status: 429, headers: { 'Cache-Control': 'no-store' } });
  }

  let body;
  try { body = await request.json(); } catch { return NextResponse.json({ error: 'ข้อมูลไม่ถูกต้อง' }, { status: 400 }); }
  const { currentPassword, newPassword } = body || {};
  if (typeof currentPassword !== 'string' || !currentPassword) {
    return NextResponse.json({ error: 'กรุณากรอกรหัสผ่านปัจจุบัน' }, { status: 400 });
  }

  const { data: row, error: readError } = await supabase.from('users').select('password').eq('id', user.id).maybeSingle();
  if (readError || !row) return NextResponse.json({ error: 'ไม่สามารถตรวจสอบบัญชีได้' }, { status: 500 });
  if (!(await bcrypt.compare(currentPassword, row.password || ''))) {
    return NextResponse.json({ error: 'รหัสผ่านปัจจุบันไม่ถูกต้อง' }, { status: 400 });
  }

  const invalid = validateNewPassword(newPassword, { currentPassword, username: user.username, employeeId: user.employeeId });
  if (invalid) return NextResponse.json({ error: invalid }, { status: 400 });

  const { error: updateError } = await supabase
    .from('users')
    .update({ password: await bcrypt.hash(newPassword, 10), must_change_password: false, password_changed_at: new Date().toISOString() })
    .eq('id', user.id);
  if (updateError) return NextResponse.json({ error: 'เปลี่ยนรหัสผ่านไม่สำเร็จ' }, { status: 500 });

  await addAuditEntry({ user: user.name, action: 'เปลี่ยนรหัสผ่านของตนเอง', channel: 'ME' });
  return NextResponse.json({ success: true }, { headers: { 'Cache-Control': 'no-store' } });
}
