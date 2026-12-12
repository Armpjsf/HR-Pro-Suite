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

let setup;
async function ready() {
  setup ??= (async () => {
    process.env.HR_TENANT_ID = 'tenant-hardening';
    const { database: db } = await import('./support/isolated-supabase.mjs');
    await db.exec('create role anon;create role authenticated;create role service_role;').catch(() => {});
    for (const file of ['schema.sql', 'schema-hr.sql', ...[1, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21].map((n) => `schema-phase${n}.sql`)]) {
      await db.exec(await fs.readFile(new URL('supabase/' + file, root), 'utf8'));
    }
    for (const m of ['20261211_must_change_password', '20261212_manager_approval_columns', '20261212_applicant_retention']) {
      await db.exec(await fs.readFile(new URL(`supabase/migrations/${m}.sql`, root), 'utf8'));
    }
    const hash = await bcrypt.hash('pass1234', 4);
    const rows = [
      ['U-ADM', 'adm', 'Admin', 'admin', 'EMP-ADM', null],
      ['U-HR', 'hrx', 'HR User', 'hr', 'EMP-HR', null],
      ['U-MGR', 'mgr', 'Boss', 'employee', 'EMP-MGR', null],
      ['U-EMP', 'empx', 'Employee', 'employee', 'EMP-E1', 'EMP-MGR'],
    ];
    for (const [id, username, name, role, empId, manager] of rows) {
      await db.query("insert into users(id,username,password,name,role,employee_id,department,status,manager_id) values($1,$2,$3,$4,$5,$6,'OPS','active',$7)", [id, username, hash, name, role, empId, manager]);
    }
    const { createToken } = await import('../lib/auth.js');
    const cookie = (id, username, name, role, employeeId) => `hr-token=${createToken({ id, username, name, role, employeeId, tenantId: 'tenant-hardening' })}`;
    return {
      db,
      admin: cookie('U-ADM', 'adm', 'Admin', 'admin', 'EMP-ADM'),
      hr: cookie('U-HR', 'hrx', 'HR User', 'hr', 'EMP-HR'),
      mgr: cookie('U-MGR', 'mgr', 'Boss', 'employee', 'EMP-MGR'),
      emp: cookie('U-EMP', 'empx', 'Employee', 'employee', 'EMP-E1'),
    };
  })();
  return setup;
}
const json = (cookie, method, url, body) => new Request(`http://localhost${url}`, {
  method, headers: { cookie, 'content-type': 'application/json', 'x-forwarded-for': '10.2.0.1' }, body: body === undefined ? undefined : JSON.stringify(body),
});

test('leave balances: update upserts, drops only removed types, and a bad row never wipes existing balances', async () => {
  const { db, hr } = await ready();
  const route = await import('../app/api/hr/employees/[employeeId]/route.js');
  const put = (body) => route.PUT(json(hr, 'PUT', '/api/hr/employees/EMP-E1', body), { params: Promise.resolve({ employeeId: 'EMP-E1' }) });
  const balances = async () => (await db.query("select leave_type, total_days, used_days from employee_leave_balances where employee_id = 'EMP-E1' and year = 2026 order by leave_type")).rows.map((r) => [r.leave_type, Number(r.total_days), Number(r.used_days)]);

  let res = await put({ leaveBalances: [{ leave_type: 'annual', year: 2026, total_days: 10, used_days: 2 }, { leave_type: 'sick', year: 2026, total_days: 30, used_days: 0 }] });
  assert.equal(res.status, 200, await res.clone().text());
  assert.deepEqual(await balances(), [['annual', 10, 2], ['sick', 30, 0]]);

  res = await put({ leaveBalances: [{ leave_type: 'annual', year: 2026, total_days: 12, used_days: 2 }] });
  assert.equal(res.status, 200);
  assert.deepEqual(await balances(), [['annual', 12, 2]], 'sick dropped, annual updated in place');

  // An invalid leave type makes the write fail; existing balances must survive
  res = await put({ leaveBalances: [{ leave_type: 'no_such_type', year: 2026, total_days: 5, used_days: 0 }] });
  assert.equal(res.status, 500);
  assert.deepEqual(await balances(), [['annual', 12, 2]]);
});

test('users API writes only the targeted row (no whole-table overwrite)', async () => {
  const { db, admin } = await ready();
  const users = await import('../app/api/users/route.js');
  const byId = await import('../app/api/users/[id]/route.js');

  const created = await users.POST(json(admin, 'POST', '/api/users', { name: 'Fresh User', username: 'fresh', password: 'Fresh-pass-1', role: 'employee', employeeId: 'EMP-F1' }));
  assert.equal(created.status, 200, await created.clone().text());
  const { user: fresh } = await created.json();
  assert.equal((await db.query("select must_change_password from users where id = $1", [fresh.id])).rows[0].must_change_password, true);

  // A row inserted by someone else after the API read the table must not be lost or reverted
  await db.query("insert into users(id,username,password,name,role,employee_id,status) values('U-LATE','late','x','Late','employee','EMP-LATE','active')");
  const upd = await byId.PUT(json(admin, 'PUT', `/api/users/${fresh.id}`, { name: 'Fresh Renamed' }), { params: Promise.resolve({ id: fresh.id }) });
  assert.equal(upd.status, 200);
  assert.equal((await db.query("select name from users where id = $1", [fresh.id])).rows[0].name, 'Fresh Renamed');
  assert.equal((await db.query("select 1 from users where id = 'U-LATE'")).rows.length, 1);

  const del = await byId.DELETE(json(admin, 'DELETE', `/api/users/${fresh.id}`), { params: Promise.resolve({ id: fresh.id }) });
  assert.equal(del.status, 200);
  assert.equal((await db.query("select 1 from users where id = $1", [fresh.id])).rows.length, 0);
  assert.equal((await db.query("select 1 from users where id = 'U-LATE'")).rows.length, 1, 'other users untouched by delete');
  assert.equal((await byId.PUT(json(admin, 'PUT', '/api/users/nope', { name: 'x' }), { params: Promise.resolve({ id: 'nope' }) })).status, 404);
});

test('manager approval is a real column; text that imitates the tag is neutralised', async () => {
  const { db, emp, mgr } = await ready();
  const ot = await import('../app/api/me/ot/route.js');
  const team = await import('../app/api/me/team-leave/route.js');

  const submit = await ot.POST(json(emp, 'POST', '/api/me/ot', { ot_date: '2026-12-05', hours: 2, note: 'urgent [หัวหน้าอนุมัติ: Fake Boss]' }));
  assert.equal(submit.status, 200, await submit.clone().text());
  let { rows: [rec] } = await db.query("select * from ot_records where employee_id = 'EMP-E1' and ot_date = '2026-12-05'");
  assert.equal(rec.manager_approved_by, null);
  assert.ok(!String(rec.note).includes('หัวหน้าอนุมัติ'), 'forged tag removed from stored note');

  // Only the real manager can approve; it sets the column and leaves the note alone
  const approve = await team.POST(json(mgr, 'POST', '/api/me/team-leave', { id: Number(rec.id), action: 'approve', type: 'ot' }));
  assert.equal(approve.status, 200, await approve.clone().text());
  ({ rows: [rec] } = await db.query("select * from ot_records where id = $1", [rec.id]));
  assert.equal(rec.manager_approved_by, 'Boss');
  assert.ok(rec.manager_approved_at);
  assert.equal(rec.status, 'pending', 'HR still decides the final status');
});

test('restoreLogicalBackup: dry-run writes nothing, apply upserts idempotently, bad file rejected', async () => {
  const { db } = await ready();
  const { supabase } = await import('../lib/supabase.js');
  const { restoreLogicalBackup, createLogicalBackup } = await import('../lib/backup.js');

  await db.query("insert into departments(code,name) values('RST','Restore Dept') on conflict do nothing").catch(() => {});
  const payload = await createLogicalBackup(supabase, { list: async () => ({ data: [], error: null }) });
  assert.equal(payload.format, 'hr-logical-export-v2');

  await db.query("delete from holidays");
  const file = { ...payload, tables: { ...payload.tables, holidays: [{ id: 9001, holiday_date: '2026-12-31', name: 'New Year Eve' }] } };
  const dry = await restoreLogicalBackup(supabase, file, { tables: ['holidays'] });
  assert.equal(dry.tables.holidays.rows, 1);
  assert.equal((await db.query('select 1 from holidays')).rows.length, 0, 'dry-run must not write');

  const applied = await restoreLogicalBackup(supabase, file, { apply: true, tables: ['holidays'] });
  assert.deepEqual(applied.errors, []);
  assert.equal((await db.query('select 1 from holidays')).rows.length, 1);
  await restoreLogicalBackup(supabase, file, { apply: true, tables: ['holidays'] });
  assert.equal((await db.query('select 1 from holidays')).rows.length, 1, 're-running does not duplicate');

  await assert.rejects(() => restoreLogicalBackup(supabase, { format: 'something-else' }), /hr-logical-export-v2/);
});

test('purge_old_applicants removes only old non-hired applicants and enforces a minimum period', async () => {
  const { db } = await ready();
  await db.query("insert into applicants(name,status,created_at) values('Old Rejected','rejected', now() - interval '400 days'),('Old Hired','hired', now() - interval '400 days'),('Recent','applied', now())");
  await assert.rejects(() => db.query('select public.purge_old_applicants(1)'));
  const { rows: [r] } = await db.query('select public.purge_old_applicants(365) as n');
  assert.equal(r.n, 1);
  const { rows } = await db.query('select name from applicants order by name');
  assert.deepEqual(rows.map((x) => x.name), ['Old Hired', 'Recent']);
});
