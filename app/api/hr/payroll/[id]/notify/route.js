import { NextResponse } from 'next/server';
import { requireMenu } from '@/lib/hr-access';
import { requireTenantContext, TenantContextError } from '@/lib/tenantContext';
import { supabase } from '@/lib/supabase';
import { getLineMappings, findUserByEmployeeId, addAuditEntry } from '@/lib/db';
import { getTenantLineChannel } from '@/lib/line-oa-config';

function fmt(n) {
  return Number(n || 0).toLocaleString('th-TH');
}

/**
 * POST /api/hr/payroll/[id]/notify — ส่งสลิปเงินเดือนให้พนักงานทาง LINE
 */
export async function POST(request, { params }) {
  let ctx;
  try {
    ctx = await requireTenantContext(request);
  } catch (err) {
    if (err instanceof TenantContextError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    throw err;
  }
  const { user, error, status } = await requireMenu(request, 'payroll');
  if (error) return NextResponse.json({ error }, { status });

  const { id } = await params;

  const { data: slip, error: findErr } = await supabase
    .from('payroll_slips')
    .select('*')
    .eq('id', id)
    .maybeSingle();
  if (findErr) return NextResponse.json({ error: findErr.message }, { status: 500 });
  if (!slip) return NextResponse.json({ error: 'ไม่พบสลิปเงินเดือน' }, { status: 404 });

  if (slip.status !== 'paid') return NextResponse.json({ error: 'ส่งได้เฉพาะสลิปที่ยืนยันจ่ายแล้ว สลิปเดิมสถานะ notified ต้องตรวจสอบก่อน' }, { status: 409 });
  const lineChannel = await getTenantLineChannel(ctx.tenantId);
  const lineAccessToken = lineChannel?.channelAccessToken || '';
  if (!lineAccessToken) return NextResponse.json({ error: 'ยังไม่ได้ตั้งค่า LINE จึงยังไม่ได้ส่งสลิป' }, { status: 503 });

  // หา LINE user id ของพนักงานคนนี้
  const mappings = await getLineMappings(ctx.tenantId);
  const lineUserId = Object.keys(mappings).find(
    (key) => mappings[key].employeeId === slip.employee_id
  );
  if (!lineUserId) {
    return NextResponse.json(
      { error: `พนักงาน ${slip.employee_id} ยังไม่ได้ลงทะเบียน LINE — ให้พนักงานขอรหัสในแอปพนักงาน (ข้อมูลส่วนตัว > ผูกบัญชี LINE) แล้วพิมพ์ "ผูก <รหัส>" ใน LINE ก่อน` },
      { status: 400 }
    );
  }

  const emp = await findUserByEmployeeId(slip.employee_id);
  const text =
    `💰 สลิปเงินเดือน งวด ${slip.period}\n` +
    `คุณ${emp?.name || slip.employee_id}\n\n` +
    `เงินเดือนฐาน: ${fmt(slip.base_salary)} บาท\n` +
    `ค่าล่วงเวลา (OT): +${fmt(slip.ot_pay)} บาท\n` +
    `โบนัส: +${fmt(slip.bonus)} บาท\n` +
    `ค่าขับรถ/ค่าเที่ยว (TMS): +${fmt(slip.driving_pay)} บาท\n` +
    `หัก: -${fmt(slip.deduction)} บาท\n` +
    `━━━━━━━━━━━━\n` +
    `รับสุทธิ: ${fmt(slip.net)} บาท`;

  {
    const res = await fetch('https://api.line.me/v2/bot/message/push', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${lineAccessToken}`,
      },
      body: JSON.stringify({ to: lineUserId, messages: [{ type: 'text', text }] }),
    });
    if (!res.ok) {
      const detail = await res.text();
      return NextResponse.json({ error: `ส่ง LINE ไม่สำเร็จ: ${detail}` }, { status: 502 });
    }
  }

  await supabase
    .from('payroll_slips')
    .update({ notification_status: 'sent', notification_error: null, notified_at: new Date().toISOString() })
    .eq('id', id);

  await addAuditEntry({
    user: user.name,
    action: `แจ้งสลิปเงินเดือน ${slip.employee_id} งวด ${slip.period} ทาง LINE`,
    channel: 'HR',
  });

  return NextResponse.json({ success: true });
}
