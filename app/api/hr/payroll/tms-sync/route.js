import { NextResponse } from 'next/server';
import { requireMenu } from '@/lib/hr-access';
import { requireTenantContext, TenantContextError } from '@/lib/tenantContext';
import { requireModule, EntitlementError, isOperationAllowedInState } from '@/lib/entitlements';
import { supabase } from '@/lib/supabase';
import { runIntegrationOutbox } from '@/lib/integration-outbox-worker';

async function authorize(request, operation) {
  try {
    const ctx = await requireTenantContext(request, { allowedRoles: ['admin', 'hr'] });
    const access = await requireMenu(request, 'payroll');
    if (access.error) return { response: NextResponse.json({ error: access.error }, { status: access.status }) };
    const entitlement = await requireModule(ctx, 'hr', operation);
    if (!entitlement.modules.includes('tms') || !isOperationAllowedInState(entitlement.state, 'integration')) {
      return { response: NextResponse.json({ error: 'การเชื่อมต่อ TMS ยังไม่เปิดใช้งาน', code: 'MODULE_NOT_SUBSCRIBED' }, { status: 403 }) };
    }
    return { tenantId: ctx.tenantId };
  } catch (err) {
    if (err instanceof TenantContextError || err instanceof EntitlementError) {
      return { response: NextResponse.json({ error: err.message, code: err.code }, { status: err.status }) };
    }
    throw err;
  }
}

export async function GET(request) {
  const auth = await authorize(request, 'read');
  if (auth.response) return auth.response;
  const period = new URL(request.url).searchParams.get('period');
  const { data, error } = await supabase.from('integration_outbox')
    .select('event_id,status,attempt_count,delivered_at,created_at,payload')
    .eq('tenant_id', auth.tenantId).eq('event_type', 'hr.payroll.paid')
    .order('created_at', { ascending: false }).limit(200);
  if (error) return NextResponse.json({ error: 'อ่านสถานะซิงก์ไม่สำเร็จ' }, { status: 503 });
  return NextResponse.json({ events: (data || []).filter(e => !period || e.payload?.period === period)
    .map(e => ({ id: e.event_id, status: e.status, attempts: e.attempt_count, deliveredAt: e.delivered_at, slipId: e.payload?.slip_id, period: e.payload?.period })) });
}
export async function POST(request) {
  const auth = await authorize(request, 'write');
  if (auth.response) return auth.response;
  const { error } = await supabase.from('integration_outbox').update({ status: 'pending', next_attempt_at: new Date().toISOString(), last_error: null })
    .eq('tenant_id', auth.tenantId).eq('event_type', 'hr.payroll.paid')
    .in('status', ['pending', 'failed_permanent', 'dead_letter']);
  if (error) return NextResponse.json({ error: 'เตรียมส่งซ้ำไม่สำเร็จ' }, { status: 503 });
  try { return NextResponse.json(await runIntegrationOutbox({ tenantId: auth.tenantId })); }
  catch { return NextResponse.json({ error: 'ยังส่งไม่สำเร็จ ระบบจะลองใหม่ตามรอบ' }, { status: 503 }); }
}

export const maxDuration = 60;
