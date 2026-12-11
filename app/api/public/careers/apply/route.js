import { NextResponse } from 'next/server';
import { submitApplication, MAX_BODY_BYTES } from '@/lib/public-careers';
import { checkRateLimit, getClientIp } from '@/lib/rate-limit';

// Public: accepts a job application. No session, so it is bounded by size, rate limit,
// a honeypot field and server-side validation. It never returns stored data.
export async function POST(request) {
  const ip = getClientIp(request);
  const limit = checkRateLimit(`careers-apply:${ip}`, 5, 60 * 60_000);
  if (!limit.allowed) {
    return NextResponse.json({ error: 'ส่งใบสมัครบ่อยเกินไป กรุณาลองใหม่ภายหลัง' }, { status: 429, headers: { 'Retry-After': String(limit.retryAfterSec) } });
  }

  const text = await request.text();
  if (Buffer.byteLength(text) > MAX_BODY_BYTES) {
    return NextResponse.json({ error: 'ข้อมูลมีขนาดใหญ่เกินไป' }, { status: 413 });
  }
  let body;
  try { body = JSON.parse(text); } catch { return NextResponse.json({ error: 'ข้อมูลไม่ถูกต้อง' }, { status: 400 }); }

  // Honeypot: real users never fill this hidden field. Pretend success so bots learn nothing.
  if (typeof body?.website === 'string' && body.website.trim() !== '') {
    return NextResponse.json({ success: true });
  }

  try {
    const result = await submitApplication(body);
    if (result.error) return NextResponse.json({ error: result.error }, { status: result.status });
    return NextResponse.json({ success: true });
  } catch (err) {
    console.error('[public careers apply]', err.message);
    return NextResponse.json({ error: 'ส่งใบสมัครไม่สำเร็จ กรุณาลองใหม่' }, { status: 500 });
  }
}
