import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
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

test('line link code helpers: alphabet, formatting and normalization', async () => {
  const { generateLinkCode, formatLinkCode, normalizeLinkCode, LINK_CODE_LENGTH } = await import('../lib/line-link.js');
  for (let i = 0; i < 200; i += 1) {
    const code = generateLinkCode();
    assert.equal(code.length, LINK_CODE_LENGTH);
    assert.match(code, /^[ABCDEFGHJKMNPQRSTUVWXYZ2-9]+$/);
  }
  assert.equal(formatLinkCode('ABCD2345'), 'ABCD-2345');
  assert.equal(normalizeLinkCode('abcd-2345'), 'ABCD2345');
  assert.equal(normalizeLinkCode(' abcd 2345 '), 'ABCD2345');
  assert.equal(normalizeLinkCode('ABCD-234'), null);
  assert.equal(normalizeLinkCode('ABCD-2340'), null, '0 is not in the alphabet');
  assert.equal(normalizeLinkCode(''), null);
  assert.equal(normalizeLinkCode(undefined), null);
});

test('LINE one-time link code: issue via API, redeem once via webhook, legacy password path closed', async () => {
  const { database: db } = await import('./support/isolated-supabase.mjs');
  const { createToken } = await import('../lib/auth.js');
  const { createLineLinkCode, consumeLineLinkCode } = await import('../lib/line-link.js');
  const { handleLineWebhookRequest } = await import('../lib/line-webhook-handler.js');
  const codeRoute = await import('../app/api/me/line-link-code/route.js');

  const prevTenant = process.env.HR_TENANT_ID;
  const prevLegacy = process.env.LINE_LEGACY_PASSWORD_REGISTER;
  const prevFetch = globalThis.fetch;
  const tenantId = 'tenant-link-a';

  try {
    process.env.HR_TENANT_ID = tenantId;
    delete process.env.LINE_LEGACY_PASSWORD_REGISTER;

    await db.exec('create role anon;create role authenticated;create role service_role;').catch(() => {});
    for (const file of ['schema.sql', 'schema-hr.sql', ...[1, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21].map((n) => `schema-phase${n}.sql`)]) {
      await db.exec(await fs.readFile(new URL('supabase/' + file, root), 'utf8'));
    }
    await db.exec(await fs.readFile(new URL('supabase/migrations/20261204_line_oa_channels.sql', root), 'utf8'));
    await db.exec(await fs.readFile(new URL('supabase/migrations/20261211_line_link_codes.sql', root), 'utf8'));
    const { rows: [rls] } = await db.query("select relrowsecurity from pg_class where relname = 'line_link_codes'");
    assert.equal(rls.relrowsecurity, true);

    const hash = await bcrypt.hash('pass1234', 4);
    await db.query(
      "insert into users(id,username,password,name,role,employee_id,department,status) values('U-LK1','lk1',$1,'Link One','employee','EMP-LK1','OPS','active')",
      [hash],
    );
    await db.query(
      "insert into users(id,username,password,name,role,employee_id,department,status) values('U-LK2','lk2',$1,'Link Two','employee','EMP-LK2','OPS','inactive')",
      [hash],
    );
    const token1 = createToken({ id: 'U-LK1', username: 'lk1', name: 'Link One', role: 'employee', employeeId: 'EMP-LK1', tenantId });

    // Unauthenticated callers cannot request a code
    const denied = await codeRoute.POST(new Request('http://localhost/api/me/line-link-code', { method: 'POST' }));
    assert.equal(denied.status, 401);

    const replies = [];
    globalThis.fetch = async (url, init = {}) => {
      if (url === 'https://api.line.me/v2/bot/message/reply') {
        replies.push(JSON.parse(init.body).messages[0].text || '');
        return new Response('{}', { status: 200 });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    };
    const channelSecret = 'link-test-secret';
    let seq = 0;
    async function say(lineUserId, text) {
      const body = JSON.stringify({ events: [{ type: 'message', replyToken: `rt-${++seq}`, source: { userId: lineUserId }, message: { type: 'text', text } }] });
      const signature = crypto.createHmac('sha256', channelSecret).update(body).digest('base64');
      const res = await handleLineWebhookRequest(
        new Request('http://localhost/api/line/webhook', { method: 'POST', headers: { 'x-line-signature': signature, 'content-type': 'application/json' }, body }),
        { tenantId, channelSecret, channelAccessToken: 'tok' },
      );
      assert.equal(res.status, 200);
      return replies.at(-1);
    }
    const mapping = async (lineUserId) => (await db.query('select * from line_mappings where line_user_id = $1', [lineUserId])).rows[0];

    // Issue a code through the authenticated API; only a hash is stored
    const issued = await codeRoute.POST(new Request('http://localhost/api/me/line-link-code', { method: 'POST', headers: { cookie: `hr-token=${token1}` } }));
    assert.equal(issued.status, 200);
    assert.equal(issued.headers.get('cache-control'), 'no-store');
    const { code, command } = await issued.json();
    assert.match(code, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    assert.equal(command, `ผูก ${code}`);
    const { rows: stored } = await db.query('select * from line_link_codes where employee_id = $1', ['EMP-LK1']);
    assert.equal(stored.length, 1);
    assert.ok(!JSON.stringify(stored).includes(code.replace('-', '')), 'raw code must never be stored');
    assert.equal(stored[0].used_at, null);

    // Wrong code does not link
    assert.match(await say('U_LINE_1', 'ผูก ZZZZ-ZZZZ'), /รหัสไม่ถูกต้อง/);
    assert.equal(await mapping('U_LINE_1'), undefined);

    // Correct code links once; lowercase / spacing is tolerated
    assert.match(await say('U_LINE_1', `ผูก ${code.toLowerCase()}`), /ผูกบัญชีสำเร็จ/);
    const linked = await mapping('U_LINE_1');
    assert.equal(linked.employee_id, 'EMP-LK1');
    assert.equal(linked.tenant_id, tenantId);

    // Replaying the same code from another LINE account fails (single use)
    assert.match(await say('U_LINE_2', `ผูก ${code}`), /รหัสไม่ถูกต้อง/);
    assert.equal(await mapping('U_LINE_2'), undefined);

    // A new code invalidates the previous unused one
    const first = await createLineLinkCode({ tenantId, employeeId: 'EMP-LK1' });
    const second = await createLineLinkCode({ tenantId, employeeId: 'EMP-LK1' });
    assert.equal(await consumeLineLinkCode({ tenantId, code: first.code }), null);
    assert.equal(await consumeLineLinkCode({ tenantId, code: second.code }), 'EMP-LK1');

    // Expired codes are rejected
    const expired = await createLineLinkCode({ tenantId, employeeId: 'EMP-LK1', now: Date.now() - 11 * 60_000 });
    assert.equal(await consumeLineLinkCode({ tenantId, code: expired.code }), null);

    // Codes are scoped to the tenant that issued them
    const scoped = await createLineLinkCode({ tenantId, employeeId: 'EMP-LK1' });
    assert.equal(await consumeLineLinkCode({ tenantId: 'tenant-other', code: scoped.code }), null);
    assert.equal(await consumeLineLinkCode({ tenantId, code: scoped.code }), 'EMP-LK1');

    // Inactive employees cannot link even with a valid code
    const inactiveCode = await createLineLinkCode({ tenantId, employeeId: 'EMP-LK2' });
    assert.match(await say('U_LINE_3', `ผูก ${inactiveCode.code}`), /รหัสไม่ถูกต้อง/);
    assert.equal(await mapping('U_LINE_3'), undefined);

    // Legacy password registration is closed by default and tells the user why
    assert.match(await say('U_LINE_4', 'ลงทะเบียน EMP-LK1 pass1234'), /ไม่รับรหัสผ่านทางแชท/);
    assert.equal(await mapping('U_LINE_4'), undefined);

    // ...and can be re-enabled explicitly for migration windows
    process.env.LINE_LEGACY_PASSWORD_REGISTER = '1';
    assert.match(await say('U_LINE_4', 'ลงทะเบียน EMP-LK1 pass1234'), /ลงทะเบียนสำเร็จ/);
    assert.equal((await mapping('U_LINE_4')).employee_id, 'EMP-LK1');
  } finally {
    globalThis.fetch = prevFetch;
    if (prevTenant === undefined) delete process.env.HR_TENANT_ID; else process.env.HR_TENANT_ID = prevTenant;
    if (prevLegacy === undefined) delete process.env.LINE_LEGACY_PASSWORD_REGISTER; else process.env.LINE_LEGACY_PASSWORD_REGISTER = prevLegacy;
  }
});
