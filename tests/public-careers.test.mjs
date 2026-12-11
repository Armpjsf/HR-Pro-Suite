import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { registerHooks } from 'node:module';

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

test('lib: validateApplication rules', async () => {
  const { validateApplication } = await import('../lib/public-careers.js');
  const base = { name: 'สมชาย ใจดี', phone: '081-234-5678', email: 'a@b.co', note: 'ขับรถ 5 ปี', openingId: 1, consent: true };
  assert.deepEqual(validateApplication(base).value, { name: 'สมชาย ใจดี', phone: '0812345678', email: 'a@b.co', note: 'ขับรถ 5 ปี', openingId: 1 });
  assert.ok(validateApplication({ ...base, consent: false }).error, 'consent is mandatory');
  assert.ok(validateApplication({ ...base, consent: 'true' }).error, 'consent must be boolean true');
  assert.ok(validateApplication({ ...base, name: 'A' }).error);
  assert.ok(validateApplication({ ...base, phone: 'abc' }).error);
  assert.ok(validateApplication({ ...base, email: 'not-an-email' }).error);
  assert.ok(validateApplication({ ...base, openingId: 'x' }).error);
  assert.ok(validateApplication({ ...base, note: 'x'.repeat(2001) }).error);
  assert.equal(validateApplication({ ...base, email: '' }).value.email, null);
  assert.ok(validateApplication(null).error);
});

test('public careers API: lists only open jobs with safe fields and accepts bounded, deduplicated applications', async () => {
  process.env.HR_TENANT_ID = 'tenant-careers';
  const { database: db } = await import('./support/isolated-supabase.mjs');
  await db.exec('create role anon;create role authenticated;create role service_role;').catch(() => {});
  for (const file of ['schema.sql', 'schema-hr.sql', ...[1, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21].map((n) => `schema-phase${n}.sql`)]) {
    await db.exec(await fs.readFile(new URL('supabase/' + file, root), 'utf8'));
  }
  const listRoute = await import('../app/api/public/careers/route.js');
  const applyRoute = await import('../app/api/public/careers/apply/route.js');

  const { rows: [open] } = await db.query("insert into job_openings(title,department_code,headcount,status,description,posted_date) values('พนักงานขับรถ','OPS',2,'open','ขับรถบรรทุก','2026-12-01') returning id");
  const { rows: [closed] } = await db.query("insert into job_openings(title,status) values('ตำแหน่งปิดแล้ว','closed') returning id");

  const listed = await (await listRoute.GET(new Request('http://localhost/api/public/careers', { headers: { 'x-forwarded-for': '10.0.0.1' } }))).json();
  assert.equal(listed.items.length, 1);
  assert.deepEqual(Object.keys(listed.items[0]).sort(), ['department_code', 'description', 'headcount', 'id', 'posted_date', 'title']);

  let n = 0;
  const post = (body, { ip = `10.1.0.${++n}`, raw } = {}) => applyRoute.POST(new Request('http://localhost/api/public/careers/apply', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
    body: raw ?? JSON.stringify(body),
  }));
  const good = { name: 'สมหญิง รักงาน', phone: '0899999999', email: 'som@example.com', note: 'มีใบขับขี่ ท.2', openingId: Number(open.id), consent: true };
  const rows = async () => (await db.query('select * from applicants order by id')).rows;

  assert.equal((await post({ ...good, consent: false })).status, 400);
  assert.equal((await post({ ...good, phone: 'abc' })).status, 400);
  assert.equal((await post({ ...good, openingId: Number(closed.id) })).status, 404);
  assert.equal((await post({ ...good, openingId: 99999 })).status, 404);
  assert.equal((await post(null, { raw: '{not json' })).status, 400);
  assert.equal((await post(null, { raw: JSON.stringify({ ...good, note: 'x'.repeat(20_000) }) })).status, 413);
  assert.equal((await rows()).length, 0, 'rejected requests must not insert');

  // Caller cannot choose status, position, or date
  const okRes = await post({ ...good, status: 'hired', position_applied: 'CEO', applied_date: '1999-01-01', id: 1 });
  assert.equal(okRes.status, 200);
  assert.deepEqual(await okRes.json(), { success: true }, 'response must not echo stored data');
  let stored = await rows();
  assert.equal(stored.length, 1);
  assert.equal(stored[0].status, 'applied');
  assert.equal(stored[0].position_applied, 'พนักงานขับรถ');
  assert.equal(Number(stored[0].opening_id), Number(open.id));
  assert.notEqual(String(stored[0].applied_date).slice(0, 4), '1999');
  assert.match(stored[0].note, /PDPA/);
  assert.match(stored[0].note, /มีใบขับขี่ ท\.2/);

  // Same phone + opening: acknowledged, but no duplicate row
  assert.equal((await post(good)).status, 200);
  assert.equal((await rows()).length, 1);

  // Honeypot: looks successful, stores nothing
  const bot = await post({ ...good, phone: '0877777777', website: 'http://spam.example' });
  assert.equal(bot.status, 200);
  assert.equal((await rows()).length, 1);

  // Per-IP rate limit: 5 requests per hour
  const ip = '10.9.9.9';
  const statuses = [];
  for (let i = 0; i < 7; i += 1) statuses.push((await post({ ...good, phone: `08000000${i}0` }, { ip })).status);
  assert.equal(statuses.filter((s) => s === 429).length, 2, statuses.join(','));
});
