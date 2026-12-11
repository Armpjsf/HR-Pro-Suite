import { NextResponse } from 'next/server';
import { requireMenu } from '@/lib/hr-access';
import { supabase } from '@/lib/supabase';
import { parseLocationInput } from '@/lib/location-input';

/**
 * GET /api/hr/locations — รายการจุดปักหมุด GPS
 */
export async function GET(request) {
  const { user, error, status } = await requireMenu(request, 'locations');
  if (error) return NextResponse.json({ error }, { status });

  const { data, error: dbError } = await supabase
    .from('check_locations')
    .select('*, branches(code, name)')
    .order('created_at', { ascending: false });

  if (dbError) return NextResponse.json({ error: dbError.message }, { status: 500 });
  const items = (data || []).map((item) => ({
    ...item,
    branchName: item.branch_id && item.branches ? `${item.branches.code} · ${item.branches.name}` : null,
  }));
  return NextResponse.json({ items });
}

/**
 * POST /api/hr/locations — เพิ่มจุดปักหมุดใหม่
 */
export async function POST(request) {
  const { user, error, status } = await requireMenu(request, 'locations');
  if (error) return NextResponse.json({ error }, { status });

  const parsed = parseLocationInput(await request.json().catch(() => null));
  if (parsed.error) return NextResponse.json({ error: parsed.error }, { status: 400 });

  const { data, error: dbError } = await supabase
    .from('check_locations')
    .insert(parsed.values)
    .select()
    .single();

  if (dbError) return NextResponse.json({ error: dbError.message }, { status: 500 });
  return NextResponse.json({ item: data });
}

/**
 * PUT /api/hr/locations — อัปเดตจุดปักหมุด
 */
export async function PUT(request) {
  const { user, error, status } = await requireMenu(request, 'locations');
  if (error) return NextResponse.json({ error }, { status });

  const body = await request.json().catch(() => null);
  const id = body?.id;
  if (!id) return NextResponse.json({ error: 'ต้องระบุ id' }, { status: 400 });
  const parsed = parseLocationInput(body, { partial: true });
  if (parsed.error) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const updates = parsed.values;
  if (Object.keys(updates).length === 0) return NextResponse.json({ error: 'ไม่มีข้อมูลให้แก้ไข' }, { status: 400 });

  const { data, error: dbError } = await supabase
    .from('check_locations')
    .update(updates)
    .eq('id', id)
    .select()
    .single();

  if (dbError) return NextResponse.json({ error: dbError.message }, { status: 500 });
  return NextResponse.json({ item: data });
}

/**
 * DELETE /api/hr/locations — ลบจุดปักหมุด
 */
export async function DELETE(request) {
  const { user, error, status } = await requireMenu(request, 'locations');
  if (error) return NextResponse.json({ error }, { status });

  const { searchParams } = new URL(request.url);
  const id = searchParams.get('id');
  if (!id) return NextResponse.json({ error: 'ต้องระบุ id' }, { status: 400 });

  const { error: dbError } = await supabase.from('check_locations').delete().eq('id', id);
  if (dbError) return NextResponse.json({ error: dbError.message }, { status: 500 });
  return NextResponse.json({ success: true });
}
