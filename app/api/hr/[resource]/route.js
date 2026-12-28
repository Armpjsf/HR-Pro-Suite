import { NextResponse } from 'next/server';
import { supabase } from '@/lib/supabase';
import { RESOURCES } from '@/lib/hr-resources';
import { requireMenu, resourceMenuKey } from '@/lib/hr-access';
import { createNotification } from '@/lib/notifications';
import { preparePayrollDraft } from '@/lib/payroll';
import { enrichHalfDayLeaves } from '@/lib/work-calendar';
import { rowProblem, findHolidays, toBranchId } from '@/lib/holiday-rules';

/**
 * GET /api/hr/[resource] — list (รองรับ ?q=, ?eq_<col>=, ?dateCol=&endDateCol=&from=&to=&limit=)
 */
export async function GET(request, { params }) {
  const { resource } = await params;
  const def = RESOURCES[resource];
  if (!def) return NextResponse.json({ error: 'ไม่พบ resource นี้' }, { status: 404 });

  const { error, status } = await requireMenu(request, resourceMenuKey(resource));
  if (error) return NextResponse.json({ error }, { status });

  const url = new URL(request.url);
  let query = supabase.from(def.table).select('*');

  const q = url.searchParams.get('q');
  if (q && def.searchCols.length > 0) {
    query = query.or(def.searchCols.map((c) => `${c}.ilike.%${q}%`).join(','));
  }

  for (const [key, value] of url.searchParams.entries()) {
    if (key.startsWith('eq_')) {
      const col = key.slice(3);
      if (def.columns.includes(col)) query = query.eq(col, value);
    }
  }

  const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
  const dateCol = url.searchParams.get('dateCol');
  const endDateCol = url.searchParams.get('endDateCol');
  const rawFrom = url.searchParams.get('from');
  const rawTo = url.searchParams.get('to');
  const from = rawFrom && DATE_RE.test(rawFrom) ? rawFrom : null;
  const to = rawTo && DATE_RE.test(rawTo) ? rawTo : null;

  if (dateCol && def.columns.includes(dateCol)) {
    const isTs = (col) => col.endsWith('_at') || col.endsWith('_time');
    const fromVal = (col) => (from && isTs(col) ? `${from}T00:00:00+07:00` : from);
    const toVal = (col) => (to && isTs(col) ? `${to}T23:59:59+07:00` : to);
    if (endDateCol && def.columns.includes(endDateCol)) {
      if (to) query = query.lte(dateCol, toVal(dateCol));
      if (from) query = query.gte(endDateCol, fromVal(endDateCol));
    } else {
      if (from) query = query.gte(dateCol, fromVal(dateCol));
      if (to) query = query.lte(dateCol, toVal(dateCol));
    }
  }

  const hasFilter = Boolean(from || to || q || [...url.searchParams.keys()].some((k) => k.startsWith('eq_')));
  const reqLimit = Number(url.searchParams.get('limit')) || (hasFilter ? 5000 : 1000);
  const safeLimit = Math.min(Math.max(reqLimit, 1), 10000);

  query = query.order(def.orderBy.col, { ascending: def.orderBy.asc }).limit(safeLimit);

  const { data, error: dbError } = await query;
  if (dbError) return NextResponse.json({ error: dbError.message }, { status: 500 });

  let items = data || [];
  if (resource === 'time' && items.length > 0) {
    try {
      const empIds = [...new Set(items.map((r) => r.employee_id).filter(Boolean))];
      const dates = items.map((r) => r.work_date).filter(Boolean).sort();
      if (empIds.length > 0 && dates.length > 0) {
        const minDate = dates[0];
        const maxDate = dates[dates.length - 1];
        const { data: halfLeaves, error: leaveErr } = await supabase
          .from('leave_requests')
          .select('employee_id, leave_type, session, start_date, end_date, work_dates')
          .eq('status', 'approved')
          .in('session', ['half_morning', 'half_afternoon'])
          .in('employee_id', empIds)
          .lte('start_date', maxDate)
          .gte('end_date', minDate);
        if (leaveErr) {
          console.warn('Failed to load half-day leaves for /api/hr/time:', leaveErr);
        } else if (halfLeaves?.length) {
          items = enrichHalfDayLeaves(items, halfLeaves);
        }
      }
    } catch (err) {
      console.warn('Half-day leave enrichment failed for /api/hr/time:', err);
    }
  }

  return NextResponse.json({ items });
}

/**
 * POST /api/hr/[resource] — create
 */
export async function POST(request, { params }) {
  const { resource } = await params;
  const def = RESOURCES[resource];
  if (!def) return NextResponse.json({ error: 'ไม่พบ resource นี้' }, { status: 404 });

  const { error, status } = await requireMenu(request, resourceMenuKey(resource));
  if (error) return NextResponse.json({ error }, { status });

  const body = await request.json();
  if (resource === 'document-requests') return NextResponse.json({ error: 'กรุณาใช้ขั้นตอนยื่นคำขอเอกสาร' }, { status: 409 });
  if (resource === 'leave') {
    const { data, error: leaveError } = await supabase.rpc('submit_leave_request', {
      p_employee: body.employee_id, p_type: body.leave_type, p_start: body.start_date, p_end: body.end_date,
      p_session: body.session || 'full', p_reason: String(body.reason || ''),
    }).single();
    if (leaveError) return NextResponse.json({ error: leaveError.code === 'P0001' ? leaveError.message : 'ยื่นใบลาไม่สำเร็จ กรุณาตรวจ migration' }, { status: 409 });
    return NextResponse.json({ item: data });
  }
  if (resource === 'payroll') {
    try {
      const row = preparePayrollDraft({ ...body, driving_pay: 0 });
      const { data, error: saveError } = await supabase.rpc('save_payroll_draft', { p_row: row, p_overwrite: false });
      if (saveError || data !== 'created') return NextResponse.json({ error: 'มีสลิปงวดนี้แล้ว หรือบันทึกไม่สำเร็จ กรุณาตรวจข้อมูล' }, { status: 409 });
      return NextResponse.json({ item: row });
    } catch (e) { return NextResponse.json({ error: e.message }, { status: 400 }); }
  }
  const row = {};
  for (const col of def.columns) {
    if (body[col] !== undefined && body[col] !== '') row[col] = body[col];
  }

  for (const col of def.required) {
    if (row[col] === undefined || row[col] === null || row[col] === '') {
      return NextResponse.json({ error: `กรุณากรอกข้อมูล: ${col}` }, { status: 400 });
    }
  }

  // ป้องกันการจองห้องประชุมชนกันกรณี resource === 'bookings'
  if (def.table === 'room_bookings' && row.room_id && row.book_date && row.start_time && row.end_time) {
    if (row.end_time <= row.start_time) {
      return NextResponse.json({ error: 'เวลาสิ้นสุดต้องอยู่หลังเวลาเริ่ม' }, { status: 400 });
    }
    const { data: conflict } = await supabase
      .from('room_bookings')
      .select('id, title, start_time, end_time')
      .eq('room_id', row.room_id)
      .eq('book_date', row.book_date)
      .neq('status', 'cancelled')
      .lt('start_time', row.end_time)
      .gt('end_time', row.start_time)
      .limit(1);

    if (conflict && conflict.length > 0) {
      const c = conflict[0];
      return NextResponse.json({
        error: `ห้องนี้ถูกจองแล้วในช่วงเวลาดังกล่าว (${c.start_time.slice(0, 5)} - ${c.end_time.slice(0, 5)}: ${c.title || 'ไม่มีชื่อ'})`,
      }, { status: 409 });
    }
  }

  if (def.table === 'holidays') {
    const problem = rowProblem(row);
    if (problem) return NextResponse.json({ error: problem }, { status: 400 });
    try {
      const [same] = await findHolidays(supabase, row.holiday_date, toBranchId(row.branch_id));
      if (same) return NextResponse.json({ error: `วันที่ ${row.holiday_date} ของสาขานี้มีวันหยุด "${same.name}" อยู่แล้ว` }, { status: 409 });
    } catch (e) { return NextResponse.json({ error: e.message }, { status: 500 }); }
  }

  const { data, error: dbError } = await supabase.from(def.table).insert(row).select().single();
  if (dbError) return NextResponse.json({ error: dbError.message }, { status: 500 });

  // กรณีโพสต์ประกาศใหม่ (announcements) ให้ส่งแจ้งเตือน In-App ให้พนักงานทุกคนอัตโนมัติ
  if (def.table === 'announcements' && data?.title) {
    try {
      const { data: allUsers } = await supabase.from('users').select('employee_id').eq('status', 'active');
      for (const u of allUsers || []) {
        await createNotification({
          employeeId: u.employee_id,
          title: `📢 ประกาศบริษัทใหม่: ${data.title}`,
          body: data.body ? data.body.slice(0, 100) : 'มีประกาศใหม่จากฝ่ายบริหาร/HR กรุณาตรวจสอบในระบบ',
          url: '/me',
          type: 'announcement',
          audience: 'all',
        }).catch(() => {});
      }
    } catch (err) {
      console.warn('Auto notification for announcement failed:', err);
    }
  }

  return NextResponse.json({ item: data });
}
