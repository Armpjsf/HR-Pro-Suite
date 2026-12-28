import { NextResponse } from 'next/server';
import { requireMenu } from '@/lib/hr-access';
import { supabase } from '@/lib/supabase';
import { addAuditEntry } from '@/lib/db';
import { rowProblem, saveHoliday, toBranchId } from '@/lib/holiday-rules';

export async function POST(request) {
  const { user, error, status } = await requireMenu(request, 'holidays');
  if (error) return NextResponse.json({ error }, { status });

  try {
    const body = await request.json();
    const { branchId, holidays } = body;

    if (!Array.isArray(holidays) || holidays.length === 0) {
      return NextResponse.json({ error: 'ไม่พบรายการวันหยุดที่ต้องการบันทึก' }, { status: 400 });
    }

    const bId = toBranchId(branchId);

    // ตรวจทุกแถวก่อนเขียน: ถ้ามีแถวผิดจะไม่บันทึกเลย
    const problems = [];
    const byDate = new Map();
    holidays.forEach((h, i) => {
      const problem = rowProblem(h);
      if (problem) { problems.push(`แถว ${i + 1}: ${problem}`); return; }
      const same = byDate.get(h.holiday_date);
      if (same && same.name.trim() !== h.name.trim()) problems.push(`แถว ${i + 1}: วันที่ ${h.holiday_date} ซ้ำกับ "${same.name.trim()}" กรุณาลบให้เหลือแถวเดียว`);
      byDate.set(h.holiday_date, h);
    });
    if (problems.length) {
      return NextResponse.json({ error: `ยังไม่ได้บันทึก · ${problems.join(' · ')}`, errors: problems }, { status: 400 });
    }

    let inserted = 0;
    let updated = 0;
    const errors = [];

    for (const h of byDate.values()) {
      try {
        const outcome = await saveHoliday(supabase, { ...h, branch_id: bId });
        if (outcome === 'created') inserted++;
        else updated++;
      } catch (e) {
        errors.push(`${h.holiday_date} ${h.name.trim()}: ${e.message}`);
      }
    }

    await addAuditEntry({
      user: user.name,
      action: `นำเข้าวันหยุดด้วย AI (${inserted} วันใหม่, ${updated} วันเดิม) ${bId ? `สาขา ID ${bId}` : 'ทุกสาขา'}`,
      channel: 'HR',
    });

    return NextResponse.json({
      success: errors.length === 0,
      inserted,
      updated,
      errors,
      total: inserted + updated,
      message: `บันทึกวันหยุด ${inserted + updated} รายการ (เพิ่มใหม่ ${inserted} · ปรับปรุง ${updated}${errors.length ? ` · ไม่สำเร็จ ${errors.length}` : ''})`,
    });
  } catch (err) {
    console.error('[batch-holidays] error:', err);
    return NextResponse.json({ error: 'เกิดข้อผิดพลาดในการบันทึกข้อมูล: ' + err.message }, { status: 500 });
  }
}
