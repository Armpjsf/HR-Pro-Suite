import { NextResponse } from 'next/server';
import { requireMenu } from '@/lib/hr-access';
import { supabase } from '@/lib/supabase';

/**
 * GET /api/hr/settings — ตั้งค่าเวลาทำงานบริษัท (แถวเดียว id=1)
 */
export async function GET(request) {
  const { error, status } = await requireMenu(request, 'settings');
  if (error) return NextResponse.json({ error }, { status });

  const { data, error: dbError } = await supabase.from('work_settings').select('*').eq('id', 1).maybeSingle();
  // Never answer with defaults on a read failure: the UI would show them and a save would overwrite the real values.
  if (dbError) return NextResponse.json({ error: 'อ่านตั้งค่าเวลาทำงานไม่สำเร็จ กรุณาลองใหม่' }, { status: 500 });
  return NextResponse.json({
    settings: data || {
      standard_in: '08:00',
      standard_out: '17:00',
      late_grace_min: 15,
      work_days: '1,2,3,4,5',
      tax_cert_signature_asset_id: null,
      tax_cert_stamp_asset_id: null,
    },
  });
}

/**
 * PUT /api/hr/settings — บันทึกตั้งค่าเวลาทำงาน
 */
export async function PUT(request) {
  const { error, status } = await requireMenu(request, 'settings');
  if (error) return NextResponse.json({ error }, { status });

  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object') return NextResponse.json({ error: 'ข้อมูลไม่ถูกต้อง' }, { status: 400 });
  const time = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/;
  const standardIn = body.standard_in || '08:00';
  const standardOut = body.standard_out || '17:00';
  if (!time.test(String(standardIn)) || !time.test(String(standardOut))) {
    return NextResponse.json({ error: 'รูปแบบเวลาต้องเป็น HH:MM' }, { status: 400 });
  }
  const grace = body.late_grace_min === '' || body.late_grace_min == null ? 0 : Number(body.late_grace_min);
  if (!Number.isInteger(grace) || grace < 0 || grace > 240) {
    return NextResponse.json({ error: 'เวลาผ่อนผันต้องเป็นจำนวนเต็ม 0-240 นาที' }, { status: 400 });
  }
  const workDays = body.work_days === undefined ? '1,2,3,4,5' : String(body.work_days);
  if (!/^[0-6](,[0-6])*$/.test(workDays)) {
    return NextResponse.json({ error: 'ต้องเลือกวันทำงานอย่างน้อย 1 วัน' }, { status: 400 });
  }
  const row = {
    id: 1,
    standard_in: standardIn,
    standard_out: standardOut,
    late_grace_min: grace,
    work_days: workDays,
    tax_cert_signature_asset_id: body.tax_cert_signature_asset_id ? Number(body.tax_cert_signature_asset_id) : null,
    tax_cert_stamp_asset_id: body.tax_cert_stamp_asset_id ? Number(body.tax_cert_stamp_asset_id) : null,
    updated_at: new Date().toISOString(),
  };
  const { error: e } = await supabase.from('work_settings').upsert(row);
  if (e) return NextResponse.json({ error: e.message }, { status: 500 });

  return NextResponse.json({ success: true });
}
