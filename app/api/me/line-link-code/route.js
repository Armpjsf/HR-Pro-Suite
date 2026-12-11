import { NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth';
import { checkRateLimit } from '@/lib/rate-limit';
import { createLineLinkCode, LINK_CODE_TTL_MS } from '@/lib/line-link';
import { getDeploymentTenantId } from '@/lib/deployment-tenant';

export async function POST(request) {
  const { user, error, status } = await requireAuth(request);
  if (error) return NextResponse.json({ error }, { status });
  if (!user.employeeId) {
    return NextResponse.json({ error: 'บัญชีนี้ไม่มีรหัสพนักงาน จึงผูก LINE ไม่ได้' }, { status: 400 });
  }

  const tenantId = getDeploymentTenantId();
  const limit = checkRateLimit(`line-link-code:${tenantId}:${user.employeeId}`, 5, 10 * 60_000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: `ขอรหัสบ่อยเกินไป กรุณารอ ${Math.ceil(limit.retryAfterSec / 60)} นาที` },
      { status: 429, headers: { 'Retry-After': String(limit.retryAfterSec) } },
    );
  }

  try {
    const { display, expiresAt } = await createLineLinkCode({ tenantId, employeeId: user.employeeId });
    return NextResponse.json(
      { code: display, command: `ผูก ${display}`, expiresAt, ttlSeconds: LINK_CODE_TTL_MS / 1000 },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (err) {
    console.error('[line-link-code]', err.message);
    return NextResponse.json({ error: 'สร้างรหัสไม่สำเร็จ กรุณาลองใหม่' }, { status: 500 });
  }
}
