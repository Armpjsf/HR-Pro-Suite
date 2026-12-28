import { NextResponse } from 'next/server';
import { supabase } from '@/lib/supabase';
import { RESOURCES } from '@/lib/hr-resources';
import { requireMenu, resourceMenuKey } from '@/lib/hr-access';
import { HR_MENUS } from '@/lib/hr-menus';
import { createNotification } from '@/lib/notifications';
import { preparePayrollDraft, isFinalPayroll } from '@/lib/payroll';
import { rowProblem, findHolidays, toBranchId } from '@/lib/holiday-rules';

const STATUS_TH = { 
  approved: 'อนุมัติแล้ว', 
  rejected: 'ไม่อนุมัติ', 
  paid: 'จ่ายแล้ว',
  confirmed: 'ยืนยันการจองแล้ว',
  cancelled: 'ยกเลิกการจอง'
};

function resourceLabel(resource) {
  const menu = HR_MENUS.find((m) => m.key === resourceMenuKey(resource));
  return menu?.label || resource;
}

/**
 * GET /api/hr/[resource]/[id]
 */
export async function GET(request, { params }) {
  const { resource, id } = await params;
  const def = RESOURCES[resource];
  if (!def) return NextResponse.json({ error: 'ไม่พบ resource นี้' }, { status: 404 });

  const { user, error, status } = await requireMenu(request, resourceMenuKey(resource));
  if (error) return NextResponse.json({ error }, { status });

  const { data, error: dbError } = await supabase.from(def.table).select('*').eq('id', id).maybeSingle();
  if (dbError) return NextResponse.json({ error: dbError.message }, { status: 500 });
  if (!data) return NextResponse.json({ error: 'ไม่พบข้อมูล' }, { status: 404 });

  return NextResponse.json({ item: data });
}

/**
 * PUT /api/hr/[resource]/[id] — update
 */
export async function PUT(request, { params }) {
  const { resource, id } = await params;
  const def = RESOURCES[resource];
  if (!def) return NextResponse.json({ error: 'ไม่พบ resource นี้' }, { status: 404 });

  const { user, error, status } = await requireMenu(request, resourceMenuKey(resource));
  if (error) return NextResponse.json({ error }, { status });

  const body = await request.json();
  if (['leave', 'document-requests'].includes(resource)) {
    return NextResponse.json({ error: 'รายการนี้ต้องดำเนินการผ่านขั้นตอนอนุมัติ ไม่สามารถแก้ไขโดยตรงได้' }, { status: 409 });
  }
  if (resource === 'payroll') {
    const { data: old, error: readError } = await supabase.from('payroll_slips').select('*').eq('id', id).maybeSingle();
    if (readError || !old) return NextResponse.json({ error: 'ไม่พบสลิปหรืออ่านข้อมูลไม่สำเร็จ' }, { status: 404 });
    if (isFinalPayroll(old.status) || old.calculation_version !== 2) return NextResponse.json({ error: 'สลิปนี้ล็อกแล้วหรือยังต้องตรวจแยกยอดเดิมก่อนแก้ไข' }, { status: 409 });
    if ((body.status && body.status !== 'draft') || (body.employee_id && body.employee_id !== old.employee_id) || (body.period && body.period !== old.period)) return NextResponse.json({ error: 'ไม่สามารถเปลี่ยนพนักงาน งวด หรือสถานะผ่านการแก้ไขสลิป' }, { status: 409 });
    try {
      const row = { ...preparePayrollDraft({ ...old, ...body, driving_pay: old.driving_pay }), recalculation_required: old.recalculation_required };
      const { data: result, error: saveError } = await supabase.rpc('save_payroll_draft', { p_row: row, p_overwrite: true });
      if (saveError || result !== 'updated') return NextResponse.json({ error: 'สลิปถูกล็อกหรือเปลี่ยนสถานะแล้ว กรุณาโหลดใหม่' }, { status: 409 });
      return NextResponse.json({ item: { ...old, ...row } });
    } catch (e) { return NextResponse.json({ error: e.message }, { status: 400 }); }
  }
  const updates = {};
  for (const col of def.columns) {
    if (body[col] !== undefined) updates[col] = body[col] === '' ? null : body[col];
  }
  if (
    def.columns.includes('approved_by') &&
    updates.status &&
    ['approved', 'rejected', 'paid'].includes(updates.status) &&
    !updates.approved_by
  ) {
    updates.approved_by = user.name;
  }
  if (Object.keys(updates).length === 0) {
    return NextResponse.json({ error: 'ไม่มีข้อมูลให้แก้ไข' }, { status: 400 });
  }

  if (def.table === 'holidays') {
    const { data: old, error: readError } = await supabase.from('holidays').select('*').eq('id', id).maybeSingle();
    if (readError) return NextResponse.json({ error: readError.message }, { status: 500 });
    if (!old) return NextResponse.json({ error: 'ไม่พบข้อมูล' }, { status: 404 });
    const next = { ...old, ...updates };
    const problem = rowProblem(next);
    if (problem) return NextResponse.json({ error: problem }, { status: 400 });
    // ตรวจซ้ำเฉพาะตอนย้ายวันหรือสาขา เพื่อให้ยังแก้ชื่อรายการที่เคยซ้ำอยู่ได้
    if (next.holiday_date !== String(old.holiday_date).slice(0, 10) || toBranchId(next.branch_id) !== toBranchId(old.branch_id)) {
      try {
        const same = (await findHolidays(supabase, next.holiday_date, toBranchId(next.branch_id))).find((h) => String(h.id) !== String(id));
        if (same) return NextResponse.json({ error: `วันที่ ${next.holiday_date} ของสาขานี้มีวันหยุด "${same.name}" อยู่แล้ว` }, { status: 409 });
      } catch (e) { return NextResponse.json({ error: e.message }, { status: 500 }); }
    }
  }

  const { data, error: dbError } = await supabase
    .from(def.table)
    .update(updates)
    .eq('id', id)
    .select()
    .maybeSingle();
  if (dbError) return NextResponse.json({ error: dbError.message }, { status: 500 });
  if (!data) return NextResponse.json({ error: 'ไม่พบข้อมูล' }, { status: 404 });

  // แจ้งพนักงานเจ้าของรายการเมื่อสถานะถูกเปลี่ยนเป็น อนุมัติ/ไม่อนุมัติ/จ่ายแล้ว
  if (STATUS_TH[updates.status] && data.employee_id) {
    await createNotification({
      employeeId: data.employee_id,
      title: `${resourceLabel(resource)}: ${STATUS_TH[updates.status]}`,
      body: `รายการ${resourceLabel(resource)}ของคุณ สถานะ: ${STATUS_TH[updates.status]}`,
      url: '/me',
      type: `${resource}_${updates.status}`,
    });
  }

  return NextResponse.json({ item: data });
}

/**
 * DELETE /api/hr/[resource]/[id]
 */
export async function DELETE(request, { params }) {
  const { resource, id } = await params;
  const def = RESOURCES[resource];
  if (!def) return NextResponse.json({ error: 'ไม่พบ resource นี้' }, { status: 404 });

  const { error, status } = await requireMenu(request, resourceMenuKey(resource));
  if (error) return NextResponse.json({ error }, { status });

  if (['leave', 'payroll', 'document-requests'].includes(resource)) {
    return NextResponse.json({ error: 'ไม่ลบประวัติธุรกรรม กรุณาใช้ขั้นตอนปฏิเสธหรือยกเลิกพร้อมบันทึกเหตุผล' }, { status: 409 });
  }
  const { error: dbError } = await supabase.from(def.table).delete().eq('id', id);
  if (dbError) return NextResponse.json({ error: dbError.message }, { status: 500 });

  return NextResponse.json({ success: true });
}
