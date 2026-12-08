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
    if (target === new URL('lib/supabase.js', root).href) {
      return { url: fixtureURL, shortCircuit: true };
    }
    if (specifier.startsWith('@/')) return { url: target, shortCircuit: true };
    return next(specifier, context);
  },
});

test.after(() => {
  hooks.deregister();
});

test('Wave 4 unit: encrypt/decrypt roundtrip, maskSecret, generateWebhookToken, env fallback, and testLineChannelConnection mock', async () => {
  const {
    encryptSecret,
    decryptSecret,
    maskSecret,
    generateWebhookToken,
    getTenantLineChannel,
    testLineChannelConnection,
  } = await import('../lib/line-oa-config.js');

  const prevEncKey = process.env.LINE_CREDENTIALS_ENCRYPTION_KEY;
  const prevLineToken = process.env.LINE_CHANNEL_ACCESS_TOKEN;
  const prevLineSecret = process.env.LINE_CHANNEL_SECRET;

  try {
    process.env.LINE_CREDENTIALS_ENCRYPTION_KEY = 'wave4-super-secret-master-key';

    // 1. Encrypt / decrypt roundtrip
    const rawSecret = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
    const rawToken = 'LINE_LONG_LIVED_ACCESS_TOKEN_SAMPLE_XYZ9876';
    const encSecret = encryptSecret(rawSecret);
    const encToken = encryptSecret(rawToken);

    assert.ok(encSecret.startsWith('v1:'));
    assert.notEqual(encSecret, rawSecret);
    assert.ok(!encSecret.includes(rawSecret));
    assert.equal(decryptSecret(encSecret), rawSecret);
    assert.equal(decryptSecret(encToken), rawToken);

    // Tampered ciphertext must throw
    const parts = encSecret.split(':');
    const tampered = `${parts[0]}:${parts[1]}:${parts[2]}:AAAA`;
    assert.throws(() => decryptSecret(tampered));

    // 2. maskSecret keeps only last 4 characters
    assert.equal(maskSecret(''), '');
    assert.equal(maskSecret('abc'), '****');
    assert.equal(maskSecret('1234'), '****');
    const masked = maskSecret('my-secret-token-9876');
    assert.ok(masked.endsWith('9876'));
    assert.ok(!masked.includes('my-secret'));

    // 3. generateWebhookToken produces unique URL-safe tokens
    const tok1 = generateWebhookToken();
    const tok2 = generateWebhookToken();
    assert.notEqual(tok1, tok2);
    assert.match(tok1, /^[A-Za-z0-9_-]{24,}$/);

    // 4. Env fallback when DB has no row (or mock missing table)
    process.env.LINE_CHANNEL_ACCESS_TOKEN = 'env-fallback-token-5555';
    process.env.LINE_CHANNEL_SECRET = 'env-fallback-secret-1111';
    const fallbackChannel = await getTenantLineChannel('tenant-no-db', 1, null);
    assert.ok(fallbackChannel);
    assert.equal(fallbackChannel.source, 'env');
    assert.equal(fallbackChannel.channelAccessToken, 'env-fallback-token-5555');
    assert.equal(fallbackChannel.channelSecret, 'env-fallback-secret-1111');
    assert.ok(fallbackChannel.tokenHint.endsWith('5555'));

    // Slot 2 does not fall back to env
    const slot2 = await getTenantLineChannel('tenant-no-db', 2, null);
    assert.equal(slot2, null);

    // 5. testLineChannelConnection mock (GET /v2/bot/info + POST /v2/bot/message/push)
    const calls = [];
    const mockFetch = async (url, init = {}) => {
      calls.push({ url, method: init.method, headers: init.headers, body: init.body });
      if (url === 'https://api.line.me/v2/bot/info') {
        return new Response(
          JSON.stringify({
            userId: 'Ubot123',
            basicId: '@hrbot999',
            displayName: 'Horizon HR Bot',
            pictureUrl: 'https://profile.line-scdn.net/bot.png',
            chatMode: 'bot',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url === 'https://api.line.me/v2/bot/message/push') {
        return new Response(JSON.stringify({}), { status: 200 });
      }
      return new Response('Not found', { status: 404 });
    };

    const testOk = await testLineChannelConnection({
      accessToken: rawToken,
      targetId: 'Cgroup123456',
      brandName: 'Horizon Logistics',
      fetchImpl: mockFetch,
    });
    assert.equal(testOk.ok, true);
    assert.equal(testOk.botInfo.displayName, 'Horizon HR Bot');
    assert.equal(testOk.botInfo.basicId, '@hrbot999');
    assert.equal(testOk.botInfo.pictureUrl, 'https://profile.line-scdn.net/bot.png');
    assert.equal(testOk.pushSent, true);
    assert.equal(calls.length, 2);
    assert.equal(calls[0].headers.Authorization, `Bearer ${rawToken}`);
    assert.ok(JSON.parse(calls[1].body).messages[0].text.includes('Horizon Logistics'));

    // Error handling when /v2/bot/info returns 401
    const failFetch = async () => new Response(JSON.stringify({ message: 'Invalid channel access token' }), { status: 401 });
    const testFail = await testLineChannelConnection({
      accessToken: 'bad-token',
      fetchImpl: failFetch,
    });
    assert.equal(testFail.ok, false);
    assert.equal(testFail.status, 401);
    assert.match(testFail.error, /Invalid channel access token/);
  } finally {
    if (prevEncKey === undefined) delete process.env.LINE_CREDENTIALS_ENCRYPTION_KEY;
    else process.env.LINE_CREDENTIALS_ENCRYPTION_KEY = prevEncKey;
    if (prevLineToken === undefined) delete process.env.LINE_CHANNEL_ACCESS_TOKEN;
    else process.env.LINE_CHANNEL_ACCESS_TOKEN = prevLineToken;
    if (prevLineSecret === undefined) delete process.env.LINE_CHANNEL_SECRET;
    else process.env.LINE_CHANNEL_SECRET = prevLineSecret;
  }
});

test('Wave 4 integration: DB migration, Admin API masking, per-tenant webhook HMAC timingSafeEqual, and payroll notify', async () => {
  const { database: db } = await import('./support/isolated-supabase.mjs');
  const { createToken } = await import('../lib/auth.js');
  const { getTenantLineChannel, getLineChannelByWebhookToken } = await import('../lib/line-oa-config.js');
  const lineOaRoute = await import('../app/api/hr/line-oa/route.js');
  const legacyWebhookRoute = await import('../app/api/line/webhook/route.js');
  const tenantWebhookRoute = await import('../app/api/line/webhook/[webhookToken]/route.js');
  const confirmPayRoute = await import('../app/api/hr/payroll/confirm-pay/route.js');
  const notifyRoute = await import('../app/api/hr/payroll/[id]/notify/route.js');

  const prevTenant = process.env.HR_TENANT_ID;
  const prevEncKey = process.env.LINE_CREDENTIALS_ENCRYPTION_KEY;
  const prevLineToken = process.env.LINE_CHANNEL_ACCESS_TOKEN;
  const prevLineSecret = process.env.LINE_CHANNEL_SECRET;
  const prevFetch = globalThis.fetch;

  try {
    process.env.HR_TENANT_ID = 'tenant-line-a';
    process.env.LINE_CREDENTIALS_ENCRYPTION_KEY = 'wave4-integration-key';
    process.env.LINE_CHANNEL_ACCESS_TOKEN = '';
    process.env.LINE_CHANNEL_SECRET = '';

    await db.exec('create role anon;create role authenticated;create role service_role;').catch(() => {});
    for (const file of ['schema.sql', 'schema-hr.sql', ...[1, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21].map((n) => `schema-phase${n}.sql`)]) {
      await db.exec(await fs.readFile(new URL('supabase/' + file, root), 'utf8'));
    }
    await db.exec(await fs.readFile(new URL('supabase/migrations/20261204_line_oa_channels.sql', root), 'utf8'));

    // Verify RLS enabled on line_oa_channels and tenant_id column added to line_mappings
    const { rows: [rlsRow] } = await db.query(
      "select relrowsecurity from pg_class where relname = 'line_oa_channels'",
    );
    assert.equal(rlsRow.relrowsecurity, true);
    const { rows: colRows } = await db.query(
      "select column_name from information_schema.columns where table_name = 'line_mappings' and column_name = 'tenant_id'",
    );
    assert.equal(colRows.length, 1);

    const hash = await bcrypt.hash('pass1234', 4);
    await db.query(
      "insert into users(id,username,password,name,role,employee_id,department,status) values('ADM-L1','adminl1',$1,'Admin Line','admin','EMP-L01','HR','active')",
      [hash],
    );
    await db.query(
      "insert into users(id,username,password,name,role,employee_id,department,status) values('HR-L1','hrl1',$1,'HR Line','hr','EMP-L02','HR','active')",
      [hash],
    );

    const adminToken = createToken({ id: 'ADM-L1', username: 'adminl1', name: 'Admin Line', role: 'admin', employeeId: 'EMP-L01', tenantId: 'tenant-line-a' });
    const hrToken = createToken({ id: 'HR-L1', username: 'hrl1', name: 'HR Line', role: 'hr', employeeId: 'EMP-L02', tenantId: 'tenant-line-a' });

    // Non-admin HR user is rejected from /api/hr/line-oa
    const hrDenied = await lineOaRoute.GET(new Request('http://localhost/api/hr/line-oa', {
      headers: { cookie: `hr-token=${hrToken}` },
    }));
    assert.equal(hrDenied.status, 403);

    const rawSecret = 'secret_tenant_a_0123456789abcdef';
    const rawAccessToken = 'token_tenant_a_very_long_secret_WXYZ';

    // Admin saves credentials via PUT
    const putRes = await lineOaRoute.PUT(new Request('http://localhost/api/hr/line-oa', {
      method: 'PUT',
      headers: { cookie: `hr-token=${adminToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        botSlot: 1,
        channelSecret: rawSecret,
        channelAccessToken: rawAccessToken,
        defaultTargetId: 'C_ADMIN_GROUP_01',
        isActive: true,
      }),
    }));
    assert.equal(putRes.status, 200);
    const putBodyText = await putRes.text();
    assert.ok(!putBodyText.includes(rawSecret), 'API response must never contain raw secret');
    assert.ok(!putBodyText.includes(rawAccessToken), 'API response must never contain raw access token');
    const putJson = JSON.parse(putBodyText);
    assert.equal(putJson.success, true);
    assert.ok(putJson.channel.secretHint.endsWith('cdef'));
    assert.ok(putJson.channel.tokenHint.endsWith('WXYZ'));
    assert.match(putJson.webhookPath, /^\/api\/line\/webhook\/[A-Za-z0-9_-]+$/);

    // Check raw DB row stores encrypted values, not plaintext
    const { rows: [dbRow] } = await db.query("select * from line_oa_channels where tenant_id = 'tenant-line-a'");
    assert.notEqual(dbRow.channel_secret_enc, rawSecret);
    assert.notEqual(dbRow.channel_access_token_enc, rawAccessToken);
    assert.equal(dbRow.default_target_id, 'C_ADMIN_GROUP_01');

    // GET returns masked DTO only
    const getRes = await lineOaRoute.GET(new Request('http://localhost/api/hr/line-oa', {
      headers: { cookie: `hr-token=${adminToken}` },
    }));
    assert.equal(getRes.status, 200);
    const getBodyText = await getRes.text();
    assert.ok(!getBodyText.includes(rawSecret));
    assert.ok(!getBodyText.includes(rawAccessToken));
    const getJson = JSON.parse(getBodyText);
    assert.equal(getJson.configured, true);
    assert.equal(getJson.webhookPath, `/api/line/webhook/${dbRow.webhook_token}`);

    // Partial PUT preserves existing encrypted credentials & webhook_token
    const partialPutRes = await lineOaRoute.PUT(new Request('http://localhost/api/hr/line-oa', {
      method: 'PUT',
      headers: { cookie: `hr-token=${adminToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        botSlot: 1,
        defaultTargetId: 'C_ADMIN_GROUP_02',
      }),
    }));
    assert.equal(partialPutRes.status, 200);
    const partialJson = await partialPutRes.json();
    assert.equal(partialJson.channel.webhookToken, dbRow.webhook_token);
    assert.equal(partialJson.channel.defaultTargetId, 'C_ADMIN_GROUP_02');
    const decryptedAfterPartial = await getTenantLineChannel('tenant-line-a', 1);
    assert.equal(decryptedAfterPartial.channelSecret, rawSecret);
    assert.equal(decryptedAfterPartial.channelAccessToken, rawAccessToken);

    // POST /api/hr/line-oa tests connection against mocked LINE API
    globalThis.fetch = async (url, init = {}) => {
      if (url === 'https://api.line.me/v2/bot/info') {
        assert.equal(init.headers.Authorization, `Bearer ${rawAccessToken}`);
        return new Response(
          JSON.stringify({
            displayName: 'Alpha HR Bot',
            basicId: '@alphabot',
            pictureUrl: 'https://cdn.example.com/alpha.png',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url === 'https://api.line.me/v2/bot/message/push') {
        return new Response(JSON.stringify({}), { status: 200 });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    };

    const testPostRes = await lineOaRoute.POST(new Request('http://localhost/api/hr/line-oa', {
      method: 'POST',
      headers: { cookie: `hr-token=${adminToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ botSlot: 1, sendTestMessage: true }),
    }));
    assert.equal(testPostRes.status, 200);
    const testPostText = await testPostRes.text();
    assert.ok(!testPostText.includes(rawAccessToken));
    const testPostJson = JSON.parse(testPostText);
    assert.equal(testPostJson.ok, true);
    assert.equal(testPostJson.pushSent, true);
    assert.equal(testPostJson.botInfo.displayName, 'Alpha HR Bot');
    assert.equal(testPostJson.channel.botName, 'Alpha HR Bot');
    assert.equal(testPostJson.channel.lastTestStatus, 'ok');

    // Tenant B has no channel (isolated from Tenant A)
    const tenantBChannel = await getTenantLineChannel('tenant-line-b', 1);
    assert.equal(tenantBChannel, null);

    // Per-tenant webhook: unknown token -> 404
    const unknownWebhookRes = await tenantWebhookRoute.POST(
      new Request('http://localhost/api/line/webhook/unknown-token', { method: 'POST', body: '{}' }),
      { params: Promise.resolve({ webhookToken: 'unknown-token' }) },
    );
    assert.equal(unknownWebhookRes.status, 404);

    // Per-tenant webhook: invalid signature -> 401
    const resolvedByToken = await getLineChannelByWebhookToken(dbRow.webhook_token);
    assert.equal(resolvedByToken.tenantId, 'tenant-line-a');
    const webhookPayload = JSON.stringify({ events: [] });
    const badSigRes = await tenantWebhookRoute.POST(
      new Request(`http://localhost/api/line/webhook/${dbRow.webhook_token}`, {
        method: 'POST',
        headers: { 'x-line-signature': 'invalid-signature', 'content-type': 'application/json' },
        body: webhookPayload,
      }),
      { params: Promise.resolve({ webhookToken: dbRow.webhook_token }) },
    );
    assert.equal(badSigRes.status, 401);

    // Per-tenant webhook: valid HMAC signature -> 200
    const validSig = crypto.createHmac('sha256', rawSecret).update(webhookPayload).digest('base64');
    const goodSigRes = await tenantWebhookRoute.POST(
      new Request(`http://localhost/api/line/webhook/${dbRow.webhook_token}`, {
        method: 'POST',
        headers: { 'x-line-signature': validSig, 'content-type': 'application/json' },
        body: webhookPayload,
      }),
      { params: Promise.resolve({ webhookToken: dbRow.webhook_token }) },
    );
    assert.equal(goodSigRes.status, 200);
    assert.deepEqual(await goodSigRes.json(), { success: true });

    // Legacy /api/line/webhook uses tenant-line-a DB channel when HR_TENANT_ID='tenant-line-a'
    const legacyBadSig = await legacyWebhookRoute.POST(
      new Request('http://localhost/api/line/webhook', {
        method: 'POST',
        headers: { 'x-line-signature': 'bad', 'content-type': 'application/json' },
        body: webhookPayload,
      }),
    );
    assert.equal(legacyBadSig.status, 401);
    const legacyGoodSig = await legacyWebhookRoute.POST(
      new Request('http://localhost/api/line/webhook', {
        method: 'POST',
        headers: { 'x-line-signature': validSig, 'content-type': 'application/json' },
        body: webhookPayload,
      }),
    );
    assert.equal(legacyGoodSig.status, 200);

    // Payroll notify & confirm-pay use DB channelAccessToken even when process.env.LINE_CHANNEL_ACCESS_TOKEN is empty
    await db.query(
      "insert into line_mappings(line_user_id,employee_id,name,role,tenant_id) values('U_EMP_L02','EMP-L02','HR Line','hr','tenant-line-a')",
    );
    const { rows: [slip] } = await db.query(
      "insert into payroll_slips(employee_id,period,base_salary,ot_pay,bonus,deduction,net,status) values('EMP-L02','2026-12',30000,0,0,0,30000,'paid') returning id",
    );
    const { rows: [draftSlip] } = await db.query(
      "insert into payroll_slips(employee_id,period,base_salary,ot_pay,bonus,deduction,net,status,calculation_version) values('EMP-L02','2026-11',30000,0,0,0,30000,'draft',2) returning id",
    );

    const pushedCalls = [];
    globalThis.fetch = async (url, init = {}) => {
      if (url === 'https://api.line.me/v2/bot/message/push') {
        pushedCalls.push({ auth: init.headers.Authorization, body: JSON.parse(init.body) });
        return new Response(JSON.stringify({}), { status: 200 });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    };

    const notifyRes = await notifyRoute.POST(
      new Request(`http://localhost/api/hr/payroll/${slip.id}/notify`, {
        method: 'POST',
        headers: { cookie: `hr-token=${adminToken}`, 'content-type': 'application/json' },
        body: '{}',
      }),
      { params: Promise.resolve({ id: String(slip.id) }) },
    );
    assert.equal(notifyRes.status, 200);
    assert.equal(pushedCalls[0].auth, `Bearer ${rawAccessToken}`);
    assert.equal(pushedCalls[0].body.to, 'U_EMP_L02');

    const confirmRes = await confirmPayRoute.POST(
      new Request('http://localhost/api/hr/payroll/confirm-pay', {
        method: 'POST',
        headers: { cookie: `hr-token=${adminToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ slipId: draftSlip.id }),
      }),
    );
    assert.equal(confirmRes.status, 200);
    const confirmJson = await confirmRes.json();
    assert.equal(confirmJson.lineSentCount, 1);
    assert.equal(pushedCalls[1].auth, `Bearer ${rawAccessToken}`);
    assert.equal(pushedCalls[1].body.to, 'U_EMP_L02');

    // Disabling channel (isActive: false) blocks webhook and does not fall back to env
    process.env.LINE_CHANNEL_ACCESS_TOKEN = 'env-should-not-leak';
    await lineOaRoute.PUT(new Request('http://localhost/api/hr/line-oa', {
      method: 'PUT',
      headers: { cookie: `hr-token=${adminToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ botSlot: 1, isActive: false }),
    }));
    const inactiveWebhook = await tenantWebhookRoute.POST(
      new Request(`http://localhost/api/line/webhook/${dbRow.webhook_token}`, {
        method: 'POST',
        headers: { 'x-line-signature': validSig, 'content-type': 'application/json' },
        body: webhookPayload,
      }),
      { params: Promise.resolve({ webhookToken: dbRow.webhook_token }) },
    );
    assert.equal(inactiveWebhook.status, 404);
    const inactiveChannel = await getTenantLineChannel('tenant-line-a', 1);
    assert.equal(inactiveChannel.isActive, false);
    assert.equal(inactiveChannel.channelAccessToken, '');
  } finally {
    globalThis.fetch = prevFetch;
    if (prevTenant === undefined) delete process.env.HR_TENANT_ID;
    else process.env.HR_TENANT_ID = prevTenant;
    if (prevEncKey === undefined) delete process.env.LINE_CREDENTIALS_ENCRYPTION_KEY;
    else process.env.LINE_CREDENTIALS_ENCRYPTION_KEY = prevEncKey;
    if (prevLineToken === undefined) delete process.env.LINE_CHANNEL_ACCESS_TOKEN;
    else process.env.LINE_CHANNEL_ACCESS_TOKEN = prevLineToken;
    if (prevLineSecret === undefined) delete process.env.LINE_CHANNEL_SECRET;
    else process.env.LINE_CHANNEL_SECRET = prevLineSecret;
    await db.close();
  }
});
