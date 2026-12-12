import { randomInt } from 'node:crypto';

// No 0/O/1/I/l so a temporary password can be read out or typed from a printout.
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
export const MIN_PASSWORD_LENGTH = 8;
const COMMON = new Set([
  '12345678', '123456789', '1234567890', '11111111', '00000000', 'password', 'password1',
  'qwertyui', 'qwerty123', 'iloveyou', 'abc12345', 'emp123456', '12341234',
]);

export function generateTempPassword(length = 10) {
  let out = '';
  for (let i = 0; i < length; i += 1) out += ALPHABET[randomInt(ALPHABET.length)];
  return out;
}

/** @returns {string|null} error message, or null when acceptable */
export function validateNewPassword(newPassword, { currentPassword, username, employeeId } = {}) {
  const pw = typeof newPassword === 'string' ? newPassword : '';
  if (pw.length < MIN_PASSWORD_LENGTH) return `รหัสผ่านใหม่ต้องยาวอย่างน้อย ${MIN_PASSWORD_LENGTH} ตัวอักษร`;
  if (pw.length > 72) return 'รหัสผ่านยาวเกินไป (สูงสุด 72 ตัวอักษร)';
  if (currentPassword !== undefined && pw === currentPassword) return 'รหัสผ่านใหม่ต้องไม่ซ้ำกับรหัสผ่านเดิม';
  const lower = pw.toLowerCase();
  if (COMMON.has(lower)) return 'รหัสผ่านนี้คาดเดาง่ายเกินไป';
  if (username && lower === String(username).toLowerCase()) return 'รหัสผ่านต้องไม่เหมือน username';
  if (employeeId && lower === String(employeeId).toLowerCase()) return 'รหัสผ่านต้องไม่เหมือนรหัสพนักงาน';
  if (/^(.)\1+$/.test(pw)) return 'รหัสผ่านนี้คาดเดาง่ายเกินไป';
  return null;
}
