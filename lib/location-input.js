// Validates GPS check-in point input. Coordinates are the basis of attendance
// checks, so only known columns with sane ranges may be written.

const num = (v) => (v === '' || v === null || v === undefined ? NaN : Number(v));

/**
 * @param {object} input raw request body
 * @param {{ partial?: boolean }} options partial=true for updates (only provided fields are checked)
 * @returns {{ values: object } | { error: string }}
 */
export function parseLocationInput(input, { partial = false } = {}) {
  const body = input && typeof input === 'object' ? input : {};
  const values = {};
  const has = (key) => Object.prototype.hasOwnProperty.call(body, key);

  if (!partial || has('name')) {
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!name || name.length > 200) return { error: 'กรุณาระบุชื่อจุด (ไม่เกิน 200 ตัวอักษร)' };
    values.name = name;
  }
  if (!partial || has('latitude')) {
    const lat = num(body.latitude);
    if (!Number.isFinite(lat) || lat < -90 || lat > 90) return { error: 'ละติจูดต้องเป็นตัวเลขระหว่าง -90 ถึง 90' };
    values.latitude = lat;
  }
  if (!partial || has('longitude')) {
    const lng = num(body.longitude);
    if (!Number.isFinite(lng) || lng < -180 || lng > 180) return { error: 'ลองจิจูดต้องเป็นตัวเลขระหว่าง -180 ถึง 180' };
    values.longitude = lng;
  }
  if (has('radius_meters') || !partial) {
    const radius = has('radius_meters') ? num(body.radius_meters) : 200;
    if (!Number.isInteger(radius) || radius < 10 || radius > 50000) return { error: 'รัศมีต้องเป็นจำนวนเต็มระหว่าง 10 ถึง 50,000 เมตร' };
    values.radius_meters = radius;
  }
  if (has('branch_id')) {
    if (body.branch_id === '' || body.branch_id == null) values.branch_id = null;
    else {
      const branchId = num(body.branch_id);
      if (!Number.isInteger(branchId) || branchId <= 0) return { error: 'สาขาไม่ถูกต้อง' };
      values.branch_id = branchId;
    }
  }
  if (has('is_active')) {
    if (typeof body.is_active !== 'boolean') return { error: 'สถานะการใช้งานต้องเป็น true หรือ false' };
    values.is_active = body.is_active;
  }
  return { values };
}
