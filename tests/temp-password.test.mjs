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
      : specifier.startsWith('.') ? new URL(specifier, context.parentURL).href : null;
    if (target === new URL('lib/supabase.js', root).href) return { url: fixtureURL, shortCircuit: true };
    if (specifier.startsWith('@/')) return { url: target, shortCircuit: true };
    return next(specifier, context);
  },
});
test.after(() => hooks.deregister());

test('password helpers', async () => {
  const { generateTempPassword, validateNewPassword } = await import('../lib/passwords.js');
  const a = generateTempPassword();
  assert.match(a, /^[A-HJ-NP-Za-km-z2-9]{10}$/);
  assert.notEqual(a, generateTempPassword());
  assert.ok(validateNewPassword('short'));
  assert.ok(validateNewPassword('12345678'));
  assert.ok(validateNewPassword('aaaaaaaa'));
  assert.ok(validateNewPassword('Samepass9', { currentPassword: 'Samepass9' }));
  assert.ok(validateNewPassword('somchai01', { username: 'Somchai01' }));
  assert.equal(validateNewPassword('Better-pass-9', { currentPassword: 'old' }), null);
});

test('temporary passwords: generated, forced change, locked until changed', async () => {
  process.env.HR_TENANT_ID = 'tenant-pw';
  const { database: db } = await import('./support/isolated-supabase.mjs');
  await db.exec('create role anon;create role authenticated;create role service_role;').catch(() => {});
  for (const file of ['schema.sql', 'schema-hr.sql', ...[1, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21].map((n) => `schema-phase${n}.sql`)]) {
    await db.exec(await fs.readFile(new URL('supabase/' + file, root), 'utf8'));
  }
  await db.exec(await fs.readFile(new URL('supabase/migrations/20261211_must_change_password.sql', root), 'utf8'));
  const hash = await bcrypt.hash('Admin-pass-1', 4);
  await db.query("insert into users(id,username,password,name,role,employee_id,status) values('U-HR','hrx',$1,'HR','hr','EMP-HR','active')", [hash]);

  const { createToken } = await import('../lib/auth.js');
  const cookieFor = (id, username, role, employeeId) => `hr-token=${createToken({ id, username, name: username, role, employeeId, tenantId: 'tenant-pw' })}`;
  const json = (cookie, method, url, body) => new Request(`http://localhost${url}`, {
    method, headers: { cookie, 'content-type': 'application/json', 'x-forwarded-for': '10.0.0.5' }, body: body === undefined ? undefined : JSON.stringify(body),
  });
  const hrCookie = cookieFor('U-HR', 'hrx', 'hr', 'EMP-HR');
  const employees = await import('../app/api/hr/employees/route.js');
  const importRoute = await import('../app/api/hr/import/route.js');
  const login = await import('../app/api/auth/login/route.js');
  const me = await import('../app/api/auth/me/route.js');
  const changePw = await import('../app/api/me/password/route.js');
  const myOt = await import('../app/api/me/ot/route.js');

  // Create without a password: random temporary password, flagged
  const created = await (await employees.POST(json(hrCookie, 'POST', '/api/hr/employees', { name: 'New Hire', employeeId: 'EMP-N1' }))).json();
  assert.ok(created.temporaryPassword && created.temporaryPassword.length === 10);
  assert.notEqual(created.temporaryPassword, '123456');
  const { rows: [row] } = await db.query("select password, must_change_password from users where employee_id = 'EMP-N1'");
  assert.equal(row.must_change_password, true);
  assert.notEqual(row.password, created.temporaryPassword, 'must be stored hashed');
  assert.ok(await bcrypt.compare(created.temporaryPassword, row.password));

  // HR-chosen weak password is rejected; chosen strong one works but still forces a change and is not echoed
  const weak = await employees.POST(json(hrCookie, 'POST', '/api/hr/employees', { name: 'W', employeeId: 'EMP-N2', password: '123456' }));
  assert.equal(weak.status, 400);
  const chosen = await (await employees.POST(json(hrCookie, 'POST', '/api/hr/employees', { name: 'C', employeeId: 'EMP-N3', password: 'Chosen-pass-1' }))).json();
  assert.equal(chosen.temporaryPassword, undefined);
  assert.equal((await db.query("select must_change_password from users where employee_id = 'EMP-N3'")).rows[0].must_change_password, true);

  // Login reports the flag
  const loginRes = await login.POST(new Request('http://localhost/api/auth/login', {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.0.0.6' },
    body: JSON.stringify({ username: 'emp-n1', password: created.temporaryPassword }),
  }));
  assert.equal(loginRes.status, 200);
  const loginBody = await loginRes.json();
  assert.equal(loginBody.user.mustChangePassword, true);
  const cookie = loginRes.headers.get('set-cookie').split(';')[0];

  // Server-side lock: everything except identity + password change is refused
  const blocked = await myOt.POST(json(cookie, 'POST', '/api/me/ot', { ot_date: '2026-12-01', hours: 2 }));
  assert.equal(blocked.status, 403);
  assert.equal((await db.query("select 1 from ot_records where employee_id = 'EMP-N1'")).rows.length, 0);
  const meRes = await me.GET(json(cookie, 'GET', '/api/auth/me'));
  assert.equal((await meRes.json()).mustChangePassword, true);

  // Change password: wrong current, weak, same, then success
  const attempt = (body) => changePw.POST(json(cookie, 'POST', '/api/me/password', body));
  assert.equal((await attempt({ currentPassword: 'nope', newPassword: 'Brand-new-pass-1' })).status, 400);
  assert.equal((await attempt({ currentPassword: created.temporaryPassword, newPassword: '12345678' })).status, 400);
  assert.equal((await attempt({ currentPassword: created.temporaryPassword, newPassword: created.temporaryPassword })).status, 400);
  assert.equal((await attempt({ currentPassword: created.temporaryPassword, newPassword: 'Brand-new-pass-1' })).status, 200);
  const { rows: [after] } = await db.query("select password, must_change_password, password_changed_at from users where employee_id = 'EMP-N1'");
  assert.equal(after.must_change_password, false);
  assert.ok(after.password_changed_at);
  assert.ok(await bcrypt.compare('Brand-new-pass-1', after.password));

  // Same session now works; old temporary password no longer logs in
  const allowed = await myOt.POST(json(cookie, 'POST', '/api/me/ot', { ot_date: '2026-12-01', hours: 2 }));
  assert.equal(allowed.status, 200, await allowed.clone().text());
  const oldLogin = await login.POST(new Request('http://localhost/api/auth/login', {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.0.0.7' },
    body: JSON.stringify({ username: 'emp-n1', password: created.temporaryPassword }),
  }));
  assert.equal(oldLogin.status, 401);

  // Excel import: temporary passwords generated, existing accounts untouched, weak given password rejected
  const imported = await (await importRoute.POST(json(hrCookie, 'POST', '/api/hr/import', {
    type: 'employees',
    rows: [
      { employee_id: 'EMP-I1', name: 'Imp One' },
      { employee_id: 'EMP-I2', name: 'Imp Two', password: 'emp123' },
      { employee_id: 'EMP-I3', name: 'Imp Three', password: 'Strong-pass-3' },
      { employee_id: 'EMP-N1', name: 'New Hire Renamed' },
    ],
  }))).json();
  assert.equal(imported.created, 2);
  assert.equal(imported.updated, 1);
  assert.equal(imported.errors.length, 1);
  assert.equal(imported.temporaryPasswords.length, 1);
  assert.equal(imported.temporaryPasswords[0].employeeId, 'EMP-I1');
  const { rows: flags } = await db.query("select employee_id, must_change_password from users where employee_id in ('EMP-I1','EMP-I3','EMP-N1') order by employee_id");
  assert.deepEqual(flags.map((r) => [r.employee_id, r.must_change_password]), [['EMP-I1', true], ['EMP-I3', true], ['EMP-N1', false]]);
});
