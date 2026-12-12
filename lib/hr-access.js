// การกั้นสิทธิ์ระดับเมนูฝั่ง server
import { getUserFromRequest } from './auth.js';
import { supabase } from './supabase.js';
import { ALL_MENU_KEYS, RESOURCE_TO_MENU, HR_MENUS } from './hr-menus.js';

/**
 * คืนรายการ key เมนูที่ role เข้าได้ ('__all__' = ทุกเมนู)
 * - admin: ทุกเมนูเสมอ
 * - role อื่น: อ่านจากตาราง role_permissions (ถ้าไม่มีในตาราง = ไม่ได้สิทธิ์)
 */
export async function getAllowedMenus(role) {
  if (role === 'admin') return '__all__';
  const { data, error } = await supabase.from('role_permissions').select('menus').eq('role', role).maybeSingle();
  // Missing permissions and query errors never grant access.
  if (error || !data) return [];
  if ((data.menus || []).includes('__all__')) return '__all__';
  return data.menus || [];
}

export function isAllowed(allowed, menuKey) {
  return allowed === '__all__' || (Array.isArray(allowed) && allowed.includes(menuKey));
}

/**
 * กั้น API ตามสิทธิ์เมนู — ใช้แทน requireRole สำหรับ /api/hr/*
 * คืน { user } หรือ { error, status }
 */
export async function requireMenu(request, menuKey) {
  const user = await getUserFromRequest(request, { allowPasswordChange: true });
  if (!user) return { error: 'กรุณาเข้าสู่ระบบ', status: 401 };
  if (user.mustChangePassword) {
    return { error: 'กรุณาเปลี่ยนรหัสผ่านก่อนใช้งานระบบ', status: 403, code: 'PASSWORD_CHANGE_REQUIRED' };
  }

  // ตรวจสอบ role ล่าสุดจากตาราง users
  let currentRole = user.role;
  if (user.id || user.username) {
    let query = supabase.from('users').select('role, status');
    if (user.id) query = query.eq('id', user.id);
    else query = query.eq('username', user.username);
    const { data: dbUser, error: userError } = await query.maybeSingle();
    if (userError || !dbUser) return { error: 'ไม่สามารถตรวจสอบสิทธิ์ได้ กรุณาลองใหม่', status: 403 };

    if (dbUser?.status && dbUser.status !== 'active') {
      return { error: 'บัญชีถูกระงับการใช้งาน', status: 403 };
    }
    if (dbUser?.role) {
      currentRole = dbUser.role;
    }
  }

  if (HR_MENUS.some((menu) => menu.key === menuKey && menu.adminOnly) && currentRole !== 'admin') {
    return { error: 'เมนูนี้ใช้ได้เฉพาะผู้ดูแลระบบ', status: 403 };
  }
  const allowed = await getAllowedMenus(currentRole);
  if (isAllowed(allowed, menuKey)) return { user: { ...user, role: currentRole } };
  return { error: 'คุณไม่มีสิทธิ์เข้าถึงเมนูนี้', status: 403 };
}

// แปลง resource ของ generic route เป็น key เมนู
export function resourceMenuKey(resource) {
  return RESOURCE_TO_MENU[resource] || resource;
}

// เฉพาะ admin เท่านั้นที่กำหนด/แก้ role admin ได้ (กันผู้ใช้เมนูพนักงานยกระดับสิทธิ์ตัวเองหรือผู้อื่น)
export function canAssignRole(callerRole, targetRole) {
  return String(targetRole || '').toLowerCase() !== 'admin' || callerRole === 'admin';
}

// ตรวจว่าเป็น admin หรือมีสิทธิ์อย่างน้อย 1 เมนู (ใช้กั้นการเข้า /hr ทั้งหมด)
export async function canAccessHr(role) {
  if (role === 'admin') return true;
  const allowed = await getAllowedMenus(role);
  return allowed === '__all__' || (Array.isArray(allowed) && allowed.length > 0);
}

export { ALL_MENU_KEYS };
