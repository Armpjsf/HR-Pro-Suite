import { NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import { requireRole } from '@/lib/auth';
import { getUsers, updateUserById, deleteUserById, addAuditEntry } from '@/lib/db';
import { supabase } from '@/lib/supabase';
import { validateNewPassword } from '@/lib/passwords';

function sanitize(user) {
  const { password, passwordPlain, ...safe } = user;
  return safe;
}

/**
 * PUT /api/users/[id] — แก้ไขผู้ใช้ (admin)
 */
export async function PUT(request, { params }) {
  const { user: admin, error, status } = await requireRole(request, ['admin']);
  if (error) return NextResponse.json({ error }, { status });

  try {
    const { id } = await params;
    const body = await request.json();
    const users = await getUsers();
    const index = users.findIndex((u) => u.id === id);

    if (index === -1) {
      return NextResponse.json({ error: 'ไม่พบผู้ใช้' }, { status: 404 });
    }

    const { name, username, password, role, department, email, branchId } = body;

    if (username && users.some((u) => u.username === username && u.id !== id)) {
      return NextResponse.json({ error: 'Username นี้ถูกใช้แล้ว' }, { status: 409 });
    }

    if (role && !/^[a-z0-9_-]{2,20}$/i.test(role)) {
      return NextResponse.json({ error: 'บทบาทไม่ถูกต้อง' }, { status: 400 });
    }

    const updated = { ...users[index] };
    let resetPassword = false;
    if (name) updated.name = name;
    if (username) updated.username = username;
    if (role) {
      updated.role = role;
      updated.avatar = role === 'admin' ? '👑' : role === 'hr' ? '👩‍💼' : '👤';
    }
    if (department !== undefined) updated.department = department;
    if (email !== undefined) updated.email = email;
    if (branchId !== undefined) updated.branchId = branchId ? Number(branchId) : null;
    if (password) {
      const passwordError = validateNewPassword(password, { username: updated.username, employeeId: updated.employeeId });
      if (passwordError) return NextResponse.json({ error: passwordError }, { status: 400 });
      resetPassword = true;
      updated.password = bcrypt.hashSync(password, 10);
    }

    if (!(await updateUserById(id, updated))) {
      return NextResponse.json({ error: 'ไม่พบผู้ใช้' }, { status: 404 });
    }
    // A password set by an admin is temporary — except when admins edit their own account.
    if (resetPassword && updated.id !== admin.id) {
      await supabase.from('users').update({ must_change_password: true }).eq('id', updated.id);
    }
    await addAuditEntry({ user: admin.name, action: `แก้ไขผู้ใช้ "${updated.name}"`, channel: 'PWA' });

    return NextResponse.json({ success: true, user: sanitize(updated) });
  } catch (err) {
    console.error('Update user error:', err);
    return NextResponse.json({ error: 'เกิดข้อผิดพลาดในระบบ' }, { status: 500 });
  }
}

/**
 * DELETE /api/users/[id] — ลบผู้ใช้ (admin)
 */
export async function DELETE(request, { params }) {
  const { user: admin, error, status } = await requireRole(request, ['admin']);
  if (error) return NextResponse.json({ error }, { status });

  const { id } = await params;

  if (id === admin.id) {
    return NextResponse.json({ error: 'ไม่สามารถลบบัญชีของตัวเองได้' }, { status: 400 });
  }

  const users = await getUsers();
  const target = users.find((u) => u.id === id);

  if (!target) {
    return NextResponse.json({ error: 'ไม่พบผู้ใช้' }, { status: 404 });
  }

  await deleteUserById(id);
  await addAuditEntry({ user: admin.name, action: `ลบผู้ใช้ "${target.name}"`, channel: 'PWA' });

  return NextResponse.json({ success: true });
}
