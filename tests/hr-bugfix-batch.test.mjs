import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { registerHooks } from 'node:module';
import bcrypt from 'bcryptjs';

const root = new URL('../', import.meta.url);
const fixtureURL = new URL('./support/isolated-supabase.mjs', import.meta.url).href;

const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === 'next/server') return next('next/server.js', context);
    const target = specifier.startsWith('@/')
      ? new URL(specifier.slice(2) + (specifier.endsWith('.js') ? '' : '.js'), root).href
      : specifier.startsWith('.')
        ? new URL(specifier, context.parentURL).href
        : null;
    if (target === new URL('lib/supabase.js', root).href) return { url: fixtureURL, shortCircuit: true };
    if (specifier.startsWith('@/')) return { url: target, shortCircuit: true };
    return next(specifier, context);
  },
});
test.after(() => hooks.deregister());

const tenantId = 'tenant-bugfix';
let setup;
async function ready() {
  setup ??= (async () => {
    process.env.HR_TENANT_ID = tenantId;
    const { database: db } = await import('./support/isolated-supabase.mjs');
    await db.exec('create role anon;create role authenticated;create role service_role;').catch(() => {});
    for (const file of ['schema.sql', 'schema-hr.sql', ...[1, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21].map((n) => `schema-phase${n}.sql`)]) {
      await db.exec(await fs.readFile(new URL('supabase/' + file, root), 'utf8'));
    }
    await db.exec(await fs.readFile(new URL('supabase/migrations/20261211_must_change_password.sql', root), 'utf8'));
    const hash = await bcrypt.hash('pass1234', 4);
    const users = [
      ['U-ADM', 'adm', 'Admin', 'admin', 'EMP-ADM'],
      ['U-HR', 'hrx', 'HR User', 'hr', 'EMP-HR'],
      ['U-EMP', 'empx', 'Employee', 'employee', 'EMP-E1'],
    ];
    for (const [id, username, name, role, empId] of users) {
      await db.query(
        "insert into users(id,username,password,name,role,employee_id,department,status) values($1,$2,$3,$4,$5,$6,'OPS','active')",
        [id, username, hash, name, role, empId],
      );
    }
    const { createToken } = await import('../lib/auth.js');
    const token = (id, username, name, role, employeeId) => createToken({ id, username, name, role, employeeId, tenantId });
    return {
      db,
      adminCookie: `hr-token=${token('U-ADM', 'adm', 'Admin', 'admin', 'EMP-ADM')}`,
      hrCookie: `hr-token=${token('U-HR', 'hrx', 'HR User', 'hr', 'EMP-HR')}`,
      empCookie: `hr-token=${token('U-EMP', 'empx', 'Employee', 'employee', 'EMP-E1')}`,
    };
  })();
  return setup;
}
const json = (cookie, method, url, body) => new Request(`http://localhost${url}`, {
  method,
  headers: { cookie, 'content-type': 'application/json' },
  body: body === undefined ? undefined : JSON.stringify(body),
});

test('canAssignRole: only admin may assign the admin role', async () => {
  const { canAssignRole } = await import('../lib/hr-access.js');
  assert.equal(canAssignRole('hr', 'admin'), false);
  assert.equal(canAssignRole('hr', 'ADMIN'), false);
  assert.equal(canAssignRole('admin', 'admin'), true);
  assert.equal(canAssignRole('hr', 'employee'), true);
  assert.equal(canAssignRole('hr', undefined), true);
});

test('parseLocationInput validates ranges and ignores unknown columns', async () => {
  const { parseLocationInput } = await import('../lib/location-input.js');
  assert.deepEqual(
    parseLocationInput({ name: ' HQ ', latitude: '13.7', longitude: '100.5', radius_meters: '150', evil: 'x', id: 9 }).values,
    { name: 'HQ', latitude: 13.7, longitude: 100.5, radius_meters: 150 },
  );
  assert.ok(parseLocationInput({ name: 'A', latitude: 'abc', longitude: 1 }).error);
  assert.ok(parseLocationInput({ name: 'A', latitude: 91, longitude: 1 }).error);
  assert.ok(parseLocationInput({ name: 'A', latitude: 1, longitude: 181 }).error);
  assert.ok(parseLocationInput({ name: 'A', latitude: 1, longitude: 1, radius_meters: -5 }).error);
  assert.ok(parseLocationInput({ name: '', latitude: 1, longitude: 1 }).error);
  assert.deepEqual(parseLocationInput({ is_active: false }, { partial: true }).values, { is_active: false });
  assert.ok(parseLocationInput({ latitude: 200 }, { partial: true }).error);
  assert.ok(parseLocationInput({ is_active: 'no' }, { partial: true }).error);
});

test('non-admin cannot create or promote admin via employees API or Excel import', async () => {
  const { db, adminCookie, hrCookie } = await ready();
  const employees = await import('../app/api/hr/employees/route.js');
  const importRoute = await import('../app/api/hr/import/route.js');

  const denied = await employees.POST(json(hrCookie, 'POST', '/api/hr/employees', { name: 'Sneaky', role: 'admin', employeeId: 'EMP-S1' }));
  assert.equal(denied.status, 403);
  const { rows: none } = await db.query("select 1 from users where employee_id = 'EMP-S1'");
  assert.equal(none.length, 0);

  // HR importing an admin row, or touching the existing admin, is rejected row by row
  const hrImport = await importRoute.POST(json(hrCookie, 'POST', '/api/hr/import', {
    type: 'employees',
    rows: [
      { employee_id: 'EMP-S2', name: 'Sneaky Two', role: 'admin' },
      { employee_id: 'EMP-ADM', name: 'Admin', role: 'employee' },
      { employee_id: 'EMP-OK', name: 'Normal Person', role: 'employee' },
    ],
  }));
  const hrResult = await hrImport.json();
  assert.equal(hrResult.created, 1);
  assert.equal(hrResult.updated, 0);
  assert.equal(hrResult.errors.length, 2);
  const { rows: [adm] } = await db.query("select role from users where employee_id = 'EMP-ADM'");
  assert.equal(adm.role, 'admin', 'existing admin must not be downgraded by HR import');
  const { rows: s2 } = await db.query("select 1 from users where employee_id = 'EMP-S2'");
  assert.equal(s2.length, 0);

  // Admin may still import an admin row
  const adminImport = await importRoute.POST(json(adminCookie, 'POST', '/api/hr/import', {
    type: 'employees',
    rows: [{ employee_id: 'EMP-A2', name: 'Second Admin', role: 'admin' }],
  }));
  assert.equal((await adminImport.json()).created, 1);
});

test('employee OT and expense requests succeed (and notify the manager) when the employee has a manager', async () => {
  const { db, empCookie } = await ready();
  await db.query("update users set manager_id = 'EMP-HR' where employee_id = 'EMP-E1'");
  const ot = await import('../app/api/me/ot/route.js');
  const expenses = await import('../app/api/me/expenses/route.js');

  const otRes = await ot.POST(json(empCookie, 'POST', '/api/me/ot', { ot_date: '2026-12-01', hours: 2, note: 'x' }));
  assert.equal(otRes.status, 200, await otRes.clone().text());
  const expRes = await expenses.POST(json(empCookie, 'POST', '/api/me/expenses', { amount: 100, description: 'taxi', category: 'travel', claim_date: '2026-12-01' }));
  assert.equal(expRes.status, 200, await expRes.clone().text());

  const { rows: ots } = await db.query("select 1 from ot_records where employee_id = 'EMP-E1'");
  const { rows: exps } = await db.query("select 1 from expense_claims where employee_id = 'EMP-E1'");
  assert.equal(ots.length, 1);
  assert.equal(exps.length, 1);
  const { rows: notes } = await db.query("select type from notifications where recipient_employee_id = 'EMP-HR' and type like 'team_%'");
  assert.equal(notes.length, 2, 'manager should be notified of both the OT and the expense request');
});

test('locations API rejects bad coordinates and ignores unknown columns on update', async () => {
  const { db, hrCookie } = await ready();
  const locations = await import('../app/api/hr/locations/route.js');

  const bad = await locations.POST(json(hrCookie, 'POST', '/api/hr/locations', { name: 'Bad', latitude: 'abc', longitude: 100 }));
  assert.equal(bad.status, 400);
  const created = await locations.POST(json(hrCookie, 'POST', '/api/hr/locations', { name: 'Depot', latitude: 13.7, longitude: 100.5, radius_meters: 200 }));
  assert.equal(created.status, 200);
  const { item } = await created.json();

  const badUpdate = await locations.PUT(json(hrCookie, 'PUT', '/api/hr/locations', { id: item.id, latitude: 999 }));
  assert.equal(badUpdate.status, 400);
  const negativeRadius = await locations.PUT(json(hrCookie, 'PUT', '/api/hr/locations', { id: item.id, radius_meters: -1 }));
  assert.equal(negativeRadius.status, 400);
  const unknown = await locations.PUT(json(hrCookie, 'PUT', '/api/hr/locations', { id: item.id, created_at: '2000-01-01', nonsense: 1, name: 'Depot 2' }));
  assert.equal(unknown.status, 200);
  const { rows: [row] } = await db.query('select * from check_locations where id = $1', [item.id]);
  assert.equal(row.name, 'Depot 2');
  assert.notEqual(new Date(row.created_at).getFullYear(), 2000, 'created_at must not be writable');
  assert.equal(Number(row.latitude), 13.7);
});

test('shifts: duplicates are removed by the migration, unique per day, bulk upserts idempotently and bounds input', async () => {
  const { db, hrCookie } = await ready();
  const bulk = await import('../app/api/hr/shifts/bulk/route.js');

  await db.query("insert into shifts(employee_id,shift_date,shift_type,start_time,end_time) values('EMP-E1','2026-12-02','morning','08:00','17:00'),('EMP-E1','2026-12-02','night','20:00','05:00')");
  await db.exec(await fs.readFile(new URL('supabase/migrations/20261211_shifts_unique_employee_date.sql', root), 'utf8'));
  const { rows: kept } = await db.query("select shift_type from shifts where employee_id='EMP-E1' and shift_date='2026-12-02'");
  assert.deepEqual(kept.map((r) => r.shift_type), ['night'], 'newest duplicate is kept');
  await assert.rejects(() => db.query("insert into shifts(employee_id,shift_date,shift_type) values('EMP-E1','2026-12-02','morning')"));
  await db.exec(await fs.readFile(new URL('supabase/migrations/20261211_shifts_unique_employee_date.sql', root), 'utf8'));

  const body = { employee_ids: ['EMP-E1'], start_date: '2026-12-01', end_date: '2026-12-07', off_days: [0] };
  for (let i = 0; i < 2; i += 1) {
    const res = await bulk.POST(json(hrCookie, 'POST', '/api/hr/shifts/bulk', body));
    assert.equal(res.status, 200, await res.clone().text());
  }
  const { rows: [count] } = await db.query("select count(*)::int as n from shifts where employee_id='EMP-E1' and shift_date between '2026-12-01' and '2026-12-07'");
  assert.equal(count.n, 7, 'running bulk twice must not duplicate rows');

  const off = await bulk.POST(json(hrCookie, 'POST', '/api/hr/shifts/bulk', { ...body, end_date: '2026-12-01', shift_type: 'off', off_days: [] }));
  assert.equal(off.status, 200, await off.clone().text());
  const { rows: [offRow] } = await db.query("select shift_type, start_time, end_time from shifts where employee_id='EMP-E1' and shift_date='2026-12-01'");
  assert.deepEqual(offRow, { shift_type: 'off', start_time: null, end_time: null }, 'a day off overwrites the old shift and carries no hours');

  for (const bad of [
    { ...body, shift_type: 'nonsense' },
    { ...body, end_date: '2026-11-01' },
    { ...body, start_date: 'abc' },
    { ...body, start_date: '2020-01-01', end_date: '2026-12-31' },
  ]) {
    const res = await bulk.POST(json(hrCookie, 'POST', '/api/hr/shifts/bulk', bad));
    assert.equal(res.status, 400);
  }
});

test('work settings: validates input and never answers a failed read with defaults', async () => {
  const { db, hrCookie } = await ready();
  const settings = await import('../app/api/hr/settings/route.js');

  const bad = [
    { standard_in: '25:99' },
    { late_grace_min: -1 },
    { late_grace_min: 9999 },
    { work_days: '' },
    { work_days: '1,9' },
  ];
  for (const patch of bad) {
    const res = await settings.PUT(json(hrCookie, 'PUT', '/api/hr/settings', { standard_in: '08:00', standard_out: '17:00', late_grace_min: 15, work_days: '1,2,3,4,5', ...patch }));
    assert.equal(res.status, 400, JSON.stringify(patch));
  }
  const ok = await settings.PUT(json(hrCookie, 'PUT', '/api/hr/settings', { standard_in: '09:00', standard_out: '18:00', late_grace_min: 10, work_days: '1,2,3,4,5,6' }));
  assert.equal(ok.status, 200);
  const got = await (await settings.GET(json(hrCookie, 'GET', '/api/hr/settings'))).json();
  assert.equal(got.settings.standard_in.slice(0, 5), '09:00');

  // A read failure must surface as an error, not as default values
  await db.exec('alter table work_settings rename to work_settings_tmp');
  try {
    const failed = await settings.GET(json(hrCookie, 'GET', '/api/hr/settings'));
    assert.equal(failed.status, 500);
    assert.equal((await failed.json()).settings, undefined);
  } finally {
    await db.exec('alter table work_settings_tmp rename to work_settings');
  }
});

test('employee PUT is a partial update: fields the client omits keep their stored values', async () => {
  const { db, hrCookie } = await ready();
  const route = await import('../app/api/hr/employees/[employeeId]/route.js');
  await db.query(
    "insert into employee_records(employee_id, position, salary, bank_name, bank_account, phone, national_id, employment_type, leave_annual_total) values('EMP-E1','Driver',25000,'KBANK','1234567890','0812345678','1234567890123','monthly',10) on conflict (employee_id) do update set position='Driver', salary=25000, bank_name='KBANK', bank_account='1234567890', phone='0812345678', national_id='1234567890123', employment_type='monthly', leave_annual_total=10",
  );
  const put = (body) => route.PUT(json(hrCookie, 'PUT', '/api/hr/employees/EMP-E1', body), { params: Promise.resolve({ employeeId: 'EMP-E1' }) });
  const record = async () => (await db.query("select * from employee_records where employee_id = 'EMP-E1'")).rows[0];

  // Renaming alone must not wipe pay or bank details
  { const r = await put({ name: 'Renamed Employee' }); assert.equal(r.status, 200, await r.clone().text()); }
  let rec = await record();
  assert.equal(Number(rec.salary), 25000);
  assert.equal(rec.bank_account, '1234567890');
  assert.equal(rec.position, 'Driver');
  assert.equal(rec.employment_type, 'monthly');
  assert.equal(Number(rec.leave_annual_total), 10);

  // Changing salary alone keeps the rest, and is recorded in history
  assert.equal((await put({ salary: 27000 })).status, 200);
  rec = await record();
  assert.equal(Number(rec.salary), 27000);
  assert.equal(rec.bank_name, 'KBANK');
  assert.equal(rec.phone, '0812345678');
  const { rows: history } = await db.query("select * from employee_history where employee_id = 'EMP-E1' and change_type = 'salary'");
  assert.equal(history.length, 1);

  // Explicitly sending an empty value still clears that field
  assert.equal((await put({ phone: '' })).status, 200);
  rec = await record();
  assert.equal(rec.phone, null);
  assert.equal(rec.bank_account, '1234567890');

  // Invalid salary is rejected and nothing changes
  assert.equal((await put({ salary: -5 })).status, 400);
  assert.equal((await put({ salary: 'abc' })).status, 400);
  assert.equal(Number((await record()).salary), 27000);

  // Daily employees keep the pay cycle format
  assert.equal((await put({ employmentType: 'daily', payCycle: 'biweekly' })).status, 200);
  assert.equal((await record()).employment_type, 'daily:biweekly');
});

test('holidays: import and AI batch never duplicate a date per branch and report failures', async () => {
  const { db, hrCookie } = await ready();
  const importer = await import('../app/api/hr/import/route.js');
  const batch = await import('../app/api/hr/holidays/batch/route.js');
  const list = await import('../app/api/hr/[resource]/route.js');
  const count = async () => (await db.query("select count(*)::int as n from holidays where holiday_date in ('2027-05-03','2027-05-04')")).rows[0].n;

  const rows = [
    { holiday_date: '2027-05-03', name: 'ชดเชยวันแรงงาน' },
    { holiday_date: '2027-05-03', name: 'ซ้ำในไฟล์' },
    { holiday_date: '2027-02-30', name: 'วันไม่มีจริง' },
  ];
  const first = await (await importer.POST(json(hrCookie, 'POST', '/api/hr/import', { type: 'holidays', rows }))).json();
  assert.deepEqual([first.created, first.updated, first.errors.length], [1, 0, 2]);
  const second = await (await importer.POST(json(hrCookie, 'POST', '/api/hr/import', { type: 'holidays', rows: rows.slice(0, 1) }))).json();
  assert.deepEqual([second.created, second.updated], [0, 1]);
  assert.equal(await count(), 1);

  const conflict = await batch.POST(json(hrCookie, 'POST', '/api/hr/holidays/batch', { holidays: [
    { holiday_date: '2027-05-04', name: 'ก' }, { holiday_date: '2027-05-04', name: 'ข' },
  ] }));
  assert.equal(conflict.status, 400);
  assert.equal(await count(), 1, 'a rejected batch writes nothing');

  const saved = await (await batch.POST(json(hrCookie, 'POST', '/api/hr/holidays/batch', { holidays: [
    { holiday_date: '2027-05-03', name: 'ชดเชยวันแรงงาน' }, { holiday_date: '2027-05-04', name: 'ก' },
  ] }))).json();
  assert.deepEqual([saved.success, saved.inserted, saved.updated], [true, 1, 1]);

  const manual = await list.POST(json(hrCookie, 'POST', '/api/hr/holidays', { holiday_date: '2027-05-04', name: 'ซ้ำ' }), { params: Promise.resolve({ resource: 'holidays' }) });
  assert.equal(manual.status, 409);
  assert.equal(await count(), 2);
});

test('holidays: scan warnings flag the mistakes a rule can see', async () => {
  const { scanWarnings } = await import('../lib/holiday-rules.js');
  const rows = [
    { holiday_date: '2027-02-21', name: 'ชดเชยมาฆบูชา' },
    { holiday_date: '2027-12-06', name: 'ชดเชย', applies_to: 'monthly' },
    { holiday_date: '2027-12-06', name: 'ชดเชย' },
    { holiday_date: '2027-04-17', name: 'วันหยุดพักผ่อนประจำปี' },
    { holiday_date: '2027-05-20', name: 'วันวิสาขบูชา' },
  ];
  const w = scanWarnings(rows, { branchId: '1', existing: [{ holiday_date: '2027-05-20', name: 'เดิม', branch_id: 1 }] });
  assert.match(w[0].join(), /อาทิตย์/);
  assert.match(w[1].join(), /ซ้ำ.*รายเดือน/);
  assert.match(w[3].join(), /เสาร์.*พักร้อน/);
  assert.match(w[4].join(), /มีอยู่แล้ว: เดิม/);
});
