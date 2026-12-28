import { NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth';
import { supabase } from '@/lib/supabase';
import { addAuditEntry } from '@/lib/db';
import { getWorkSettingsForEmployee } from '@/lib/work-calendar';
import { validateClockInput } from '@/lib/clock-policy';
import { buildUpcomingNotice, addDays, NOTICE_LOOKAHEAD_DAYS } from '@/lib/upcoming-notice';

async function loadUpcomingNotice(employeeId, today) {
  const from = addDays(today, 1);
  const to = addDays(today, NOTICE_LOOKAHEAD_DAYS);

  const { data: me, error: meError } = await supabase.from('users').select('branch_id').eq('employee_id', employeeId).maybeSingle();
  if (meError) throw meError;

  let holidayQuery = supabase.from('holidays').select('holiday_date, name').gte('holiday_date', from).lte('holiday_date', to);
  holidayQuery = me?.branch_id
    ? holidayQuery.or(`branch_id.is.null,branch_id.eq.${me.branch_id}`)
    : holidayQuery.is('branch_id', null);

  const [ws, holidays, shifts, leaves, leaveTypes] = await Promise.all([
    getWorkSettingsForEmployee(employeeId),
    holidayQuery,
    supabase.from('shifts').select('shift_date, shift_type').eq('employee_id', employeeId).gte('shift_date', from).lte('shift_date', to),
    supabase.from('leave_requests').select('leave_type, start_date, end_date, work_dates, session, status')
      .eq('employee_id', employeeId).in('status', ['approved', 'pending']).gte('end_date', from).lte('start_date', to),
    supabase.from('leave_types').select('code, name'),
  ]);
  const failed = [holidays, shifts, leaves, leaveTypes].find((r) => r.error);
  if (failed) throw failed.error;

  return buildUpcomingNotice({
    today,
    workDays: ws.work_days.split(',').map(Number),
    holidays: holidays.data,
    shifts: shifts.data,
    leaves: leaves.data,
    leaveTypeNames: Object.fromEntries(leaveTypes.data.map((t) => [t.code, t.name])),
  });
}

/**
 * Haversine formula — คำนวณระยะทางระหว่างพิกัด 2 จุด (เมตร)
 */
function haversineDistance(lat1, lng1, lat2, lng2) {
  const R = 6371000; // Earth radius in meters
  const toRad = (x) => (x * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/**
 * GET /api/me/clock — สถานะเข้างานวันนี้
 */
export async function GET(request) {
  const { user, error, status } = await requireAuth(request);
  if (error) return NextResponse.json({ error }, { status });

  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' });

  // ?notice=1 : ข้อความหลังเช็คเอาท์ ถ้าอ่านไม่สำเร็จให้เงียบไว้ ไม่กระทบการลงเวลา
  if (new URL(request.url).searchParams.get('notice') === '1') {
    try {
      return NextResponse.json({ notice: await loadUpcomingNotice(user.employeeId, today) });
    } catch (err) {
      console.error('[upcoming-notice] error:', err.message);
      return NextResponse.json({ notice: null });
    }
  }

  const { data } = await supabase
    .from('time_records')
    .select('*')
    .eq('employee_id', user.employeeId)
    .eq('work_date', today)
    .maybeSingle();

  const { data: me } = await supabase
    .from('users')
    .select('branch_id')
    .eq('employee_id', user.employeeId)
    .maybeSingle();

  // ดึงรายชื่อจุดปักหมุดที่พนักงานใช้ได้: จุดกลาง + จุดของสาขาตัวเอง
  let locationQuery = supabase
    .from('check_locations')
    .select('*')
    .eq('is_active', true);
  locationQuery = me?.branch_id
    ? locationQuery.or(`branch_id.is.null,branch_id.eq.${me.branch_id}`)
    : locationQuery.is('branch_id', null);
  const { data: locations } = await locationQuery;

  return NextResponse.json({
    today: data || null,
    clockedIn: !!data?.clock_in,
    clockedOut: !!data?.clock_out,
    locations: locations || [],
  });
}

/**
 * POST /api/me/clock — เข้างาน / ออกงาน
 * Body: { action: 'in'|'out', latitude, longitude, check_type: 'office'|'offsite'|'wfh' }
 */
export async function POST(request) {
  const { user, error, status } = await requireAuth(request);
  if (error) return NextResponse.json({ error }, { status });

  const body = await request.json();
  const { action, latitude, longitude, check_type = 'office' } = body;
  const inputError = validateClockInput({ action, latitude, longitude, check_type });
  if (inputError) return NextResponse.json({ error: inputError }, { status: 400 });

  if (!['in', 'out'].includes(action)) {
    return NextResponse.json({ error: 'action ต้องเป็น in หรือ out' }, { status: 400 });
  }

  // ใช้เวลาไทย (Asia/Bangkok) เสมอ — ไม่อิงเวลาเซิร์ฟเวอร์ (Vercel เป็น UTC)
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' });
  const nowTime = new Date().toLocaleTimeString('en-GB', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });

  // ตรวจสอบพิกัด GPS สำหรับทุกโหมด (offsite บังคับเปิด GPS เพื่อบันทึกพิกัดจริง)
  if (check_type === 'offsite' && (latitude == null || longitude == null)) {
    return NextResponse.json({ error: 'การลงเวลานอกสถานที่ จำเป็นต้องเปิด GPS เพื่อบันทึกพิกัดจริงหน้างาน' }, { status: 400 });
  }

  // Geofencing สำหรับ office check-in
  let locationName = check_type === 'wfh' ? 'Work From Home' : check_type === 'offsite' ? `นอกสถานที่ (${Number(latitude).toFixed(4)}, ${Number(longitude).toFixed(4)})` : '';
  let locationBranchId = null;

  if (check_type === 'office') {
    if (latitude == null || longitude == null) {
      return NextResponse.json({ error: 'กรุณาเปิด GPS เพื่อเช็คอิน' }, { status: 400 });
    }

    const { data: me } = await supabase
      .from('users')
      .select('branch_id, branches(code, name)')
      .eq('employee_id', user.employeeId)
      .maybeSingle();

    const { data: locations } = await supabase
      .from('check_locations')
      .select('*, branches(code, name)')
      .eq('is_active', true);

    if (!locations || locations.length === 0) {
      return NextResponse.json({ error: 'ยังไม่มีจุดปักหมุดในระบบ กรุณาแจ้ง HR' }, { status: 400 });
    }

    let nearest = null;
    let nearestDist = Infinity;
    let nearestAllowed = null;
    let nearestAllowedDist = Infinity;
    const userBranchId = me?.branch_id ?? null;

    for (const loc of locations) {
      const dist = haversineDistance(latitude, longitude, Number(loc.latitude), Number(loc.longitude));
      if (dist < nearestDist) {
        nearestDist = dist;
        nearest = loc;
      }
      const isAllowedLocation = loc.branch_id == null || (userBranchId != null && Number(loc.branch_id) === Number(userBranchId));
      if (isAllowedLocation && dist < nearestAllowedDist) {
        nearestAllowedDist = dist;
        nearestAllowed = loc;
      }
    }

    if (nearest && nearestDist <= nearest.radius_meters && nearest.branch_id != null && Number(nearest.branch_id) !== Number(userBranchId)) {
      const locBranch = nearest.branches ? `${nearest.branches.code} · ${nearest.branches.name}` : `สาขา ${nearest.branch_id}`;
      const myBranch = me?.branches ? `${me.branches.code} · ${me.branches.name}` : 'สาขาที่ผูกกับพนักงาน';
      return NextResponse.json({
        error: `คุณอยู่ที่จุดปักหมุด "${nearest.name}" ของ ${locBranch} แต่บัญชีของคุณผูกกับ ${myBranch} กรุณาเลือก "นอกสถานที่" หรือแจ้ง HR หากมาปฏิบัติงานข้ามสาขา`,
        location: nearest.name,
        locationBranch: locBranch,
      }, { status: 403 });
    }

    nearest = nearestAllowed;
    nearestDist = nearestAllowedDist;

    if (!nearest) {
      return NextResponse.json({ error: 'ไม่มีจุดปักหมุดที่ใช้ได้สำหรับสาขาของคุณ กรุณาแจ้ง HR' }, { status: 400 });
    }

    if (nearestDist > nearest.radius_meters) {
      return NextResponse.json({
        error: `ตำแหน่งของคุณอยู่ห่างจาก "${nearest.name}" ${Math.round(nearestDist)} เมตร (รัศมีที่อนุญาต ${nearest.radius_meters} เมตร)`,
        distance: Math.round(nearestDist),
        allowed: nearest.radius_meters,
      }, { status: 403 });
    }

    locationName = nearest.name;
    locationBranchId = nearest.branch_id ?? null;
  }

  // ดึง record วันนี้ (และตรวจเช็คกรณีเข้ากะข้ามคืนจากเมื่อวานที่ยังไม่ออกงาน)
  let { data: existing } = await supabase
    .from('time_records')
    .select('*')
    .eq('employee_id', user.employeeId)
    .eq('work_date', today)
    .maybeSingle();

  // กรณี action === 'out' ถ้ายังไม่พบ record ของวันนี้ ให้ตรวจหา record ของเมื่อวานที่ clock_in แล้วแต่ยังไม่ clock_out (กะข้ามคืน)
  if (action === 'out' && (!existing || !existing.clock_in)) {
    const yesterday = new Date(Date.now() - 86400000).toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' });
    const { data: yRecord } = await supabase
      .from('time_records')
      .select('*')
      .eq('employee_id', user.employeeId)
      .eq('work_date', yesterday)
      .not('clock_in', 'is', null)
      .is('clock_out', null)
      .maybeSingle();
    if (yRecord) {
      existing = yRecord;
    }
  }

  if (action === 'in') {
    if (existing?.clock_in) {
      return NextResponse.json({ error: 'คุณเข้างานวันนี้แล้ว' }, { status: 400 });
    }

    // ตรวจสาย: ตรวจสอบจากกะการทำงาน (shifts) ของพนักงานในวันนี้ก่อน หากไม่มีจึงใช้ WorkSettings ของบริษัท/สาขา
    let clockStatus = 'normal';
    const { data: todayShift } = await supabase
      .from('shifts')
      .select('start_time, end_time, shift_type')
      .eq('employee_id', user.employeeId)
      .eq('shift_date', today)
      .order('id', { ascending: false })
      .limit(1)
      .maybeSingle();

    const ws = await getWorkSettingsForEmployee(user.employeeId);
    const graceMin = Number(ws?.late_grace_min) || 0;
    const targetStartTime = todayShift?.start_time || ws?.standard_in;

    if (targetStartTime) {
      const [sh, sm] = targetStartTime.split(':').map(Number);
      const [nh, nm] = nowTime.split(':').map(Number);
      const limit = sh * 60 + sm + graceMin;
      if (nh * 60 + nm > limit) clockStatus = 'late';
    }

    const insertData = {
      employee_id: user.employeeId,
      work_date: today,
      clock_in: nowTime,
      clock_in_lat: latitude || null,
      clock_in_lng: longitude || null,
      check_type,
      location_name: locationName,
      location_branch_id: locationBranchId,
      status: clockStatus,
    };

    const { data: record, error: dbError } = await supabase
      .from('time_records')
      .insert(insertData)
      .select()
      .single();

    if (dbError) return NextResponse.json({ error: dbError.message }, { status: 500 });

    await addAuditEntry({
      user: user.name,
      action: `เข้างาน ${nowTime} (${check_type}) ${locationName}`,
      channel: 'ME',
    });

    return NextResponse.json({ message: clockStatus === 'late' ? 'บันทึกเข้างานเรียบร้อย (มาสาย)' : 'บันทึกเข้างานเรียบร้อย', record });
  }

  // action === 'out'
  if (!existing?.clock_in) {
    return NextResponse.json({ error: 'คุณยังไม่ได้เข้างานวันนี้' }, { status: 400 });
  }
  if (existing.clock_out) {
    return NextResponse.json({ error: 'คุณออกงานวันนี้แล้ว' }, { status: 400 });
  }

  const { data: record, error: dbError } = await supabase
    .from('time_records')
    .update({
      clock_out: nowTime,
      clock_out_lat: latitude || null,
      clock_out_lng: longitude || null,
    })
    .eq('id', existing.id)
    .select()
    .single();

  if (dbError) return NextResponse.json({ error: dbError.message }, { status: 500 });

  await addAuditEntry({
    user: user.name,
    action: `ออกงาน ${nowTime}`,
    channel: 'ME',
  });

  return NextResponse.json({ message: 'บันทึกออกงานเรียบร้อย', record });
}
