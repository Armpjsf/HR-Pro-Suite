import { NextResponse } from 'next/server';
import { listOpenOpenings } from '@/lib/public-careers';
import { checkRateLimit, getClientIp } from '@/lib/rate-limit';

// Public: open positions only, whitelisted fields only.
export async function GET(request) {
  const limit = checkRateLimit(`careers-list:${getClientIp(request)}`, 60, 60_000);
  if (!limit.allowed) {
    return NextResponse.json({ error: 'คำขอถี่เกินไป กรุณาลองใหม่ภายหลัง' }, { status: 429, headers: { 'Retry-After': String(limit.retryAfterSec) } });
  }
  try {
    return NextResponse.json({ items: await listOpenOpenings() });
  } catch (err) {
    console.error('[public careers]', err.message);
    return NextResponse.json({ error: 'โหลดตำแหน่งงานไม่สำเร็จ' }, { status: 500 });
  }
}
