import { NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import { requireRole } from '@/lib/auth';
import { getUsers, saveUsers, addAuditEntry } from '@/lib/db';
import { supabase } from '@/lib/supabase';
import { validateNewPassword } from '@/lib/passwords';

function sanitize(user) {
  const { password, passwordPlain, ...safe } = user;
  return safe;
}

/**
 * GET /api/users — รายชื่อผู้ใช้ (admin/hr)
 */
export async function GET(request) {
  const { error, status } = await requireRole(request, ['admin', 'hr']);
  if (error) return NextResponse.json({ error }, { status });

  const users = await getUsers();
  return NextResponse.json({ users: users.map(sanitize) });
}

/**
 * POST /api/users — เพิ่มผู้ใช้ใหม่ (admin)
 */
export async function POST(request) {
  const { user: admin, error, status } = await requireRole(request, ['admin']);
  if (error) return NextResponse.json({ error }, { status });

  try {
    const body = await request.json();
    const { name, username, password, role, department, email, employeeId, branchId } = body;

    if (!name || !username || !password) {
      return NextResponse.json(
        { error: 'กรุณากรอกชื่อ, username และรหัสผ่าน' },
        { status: 400 }
      );
    }

    const passwordError = validateNewPassword(password, { username });
    if (passwordError) return NextResponse.json({ error: passwordError }, { status: 400 });

    // อนุญาต role กำหนดเองได้ (เช่น accounting, manager) — สิทธิ์คุมที่หน้าตั้งค่าสิทธิ์
    if (!role || typeof role !== 'string' || !/^[a-z0-9_-]{2,20}$/i.test(role)) {
      return NextResponse.json({ error: 'บทบาทไม่ถูกต้อง (ใช้ a-z, 0-9, -, _ 2-20 ตัว)' }, { status: 400 });
    }

    const users = await getUsers();

    if (users.some((u) => u.username === username)) {
      return NextResponse.json({ error: 'Username นี้ถูกใช้แล้ว' }, { status: 409 });
    }

    const empId =
      employeeId ||
      `EMP${String(
        users.filter((u) => u.employeeId?.startsWith('EMP')).length + 1
      ).padStart(3, '0')}`;

    if (users.some((u) => u.employeeId === empId)) {
      return NextResponse.json({ error: 'รหัสพนักงานนี้ถูกใช้แล้ว' }, { status: 409 });
    }

    const newUser = {
      id: `user-${Date.now()}`,
      username,
      password: bcrypt.hashSync(password, 10),
      name,
      email: email || '',
      role,
      employeeId: empId,
      department: department || '',
      branchId: branchId ? Number(branchId) : null,
      avatar: role === 'admin' ? '👑' : role === 'hr' ? '👩‍💼' : '👤',
    };

    users.push(newUser);
    await saveUsers(users);
    await supabase.from('users').update({ must_change_password: true }).eq('id', newUser.id);
    await addAuditEntry({ user: admin.name, action: `เพิ่มผู้ใช้ "${name}"`, channel: 'PWA' });

    return NextResponse.json({ success: true, user: sanitize(newUser) });
  } catch (err) {
    console.error('Create user error:', err);
    return NextResponse.json({ error: 'เกิดข้อผิดพลาดในระบบ' }, { status: 500 });
  }
}
