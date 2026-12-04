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
    if (target === new URL('lib/supabase.js', root).href) {
      return { url: fixtureURL, shortCircuit: true };
    }
    if (specifier.startsWith('@/')) return { url: target, shortCircuit: true };
    return next(specifier, context);
  },
});

test('runIntegrationOutbox scopes to tenantId when provided and processes all tenants when omitted (in-memory store)', async () => {
  const {
    createInMemoryOutboxInboxStoreForTests,
    enqueueOutboxEvent,
    getOutboxEventsForTenant,
  } = await import('../lib/integration-outbox-inbox.js');
  const { runIntegrationOutbox } = await import('../lib/integration-outbox-worker.js');

  const store = createInMemoryOutboxInboxStoreForTests();
  const nowMs = Date.now() - 1000;

  enqueueOutboxEvent(
    {
      eventId: 'evt-a-1',
      tenantId: 'tenant-a',
      connectionId: 'conn-a',
      aggregateId: 'SLIP-1',
      eventType: 'hr.payroll.paid',
      payload: { slip_id: '1', period: '2026-11' },
      nowMs,
    },
    store
  );
  enqueueOutboxEvent(
    {
      eventId: 'evt-b-1',
      tenantId: 'tenant-b',
      connectionId: 'conn-b',
      aggregateId: 'SLIP-2',
      eventType: 'hr.payroll.paid',
      payload: { slip_id: '2', period: '2026-11' },
      nowMs,
    },
    store
  );

  const deliveredIds = [];
  const deliverFn = async (event) => {
    deliveredIds.push(`${event.tenantId}:${event.eventId}`);
    return { ok: true, httpStatus: 200 };
  };

  // 1. Scoped to tenant-a -> must only deliver tenant-a and leave tenant-b untouched
  const scopedRes = await runIntegrationOutbox({
    tenantId: 'tenant-a',
    store,
    deliverFn,
    nowMs: nowMs + 100,
  });
  assert.equal(scopedRes.claimedCount, 1);
  assert.deepEqual(deliveredIds, ['tenant-a:evt-a-1']);

  const tenantAEvents = getOutboxEventsForTenant('tenant-a', store);
  const tenantBEvents = getOutboxEventsForTenant('tenant-b', store);
  assert.equal(tenantAEvents[0].status, 'delivered');
  assert.equal(tenantBEvents[0].status, 'pending');
  assert.equal(tenantBEvents[0].attemptCount, 0);
  assert.equal(tenantBEvents[0].leaseOwner, null);

  // 2. Unscoped (cron mode) -> processes remaining tenant-b and any new tenant-a events
  enqueueOutboxEvent(
    {
      eventId: 'evt-a-2',
      tenantId: 'tenant-a',
      connectionId: 'conn-a',
      aggregateId: 'SLIP-3',
      eventType: 'hr.payroll.paid',
      payload: { slip_id: '3', period: '2026-11' },
      nowMs,
    },
    store
  );

  const unscopedRes = await runIntegrationOutbox({
    store,
    deliverFn,
    nowMs: nowMs + 200,
  });
  assert.equal(unscopedRes.claimedCount, 2);
  assert.deepEqual(deliveredIds, ['tenant-a:evt-a-1', 'tenant-b:evt-b-1', 'tenant-a:evt-a-2']);
  assert.equal(getOutboxEventsForTenant('tenant-b', store)[0].status, 'delivered');
});

test('runIntegrationOutbox DB path & payroll routes isolate tenantId while cron drains all tenants', async () => {
  const { database: db, supabase } = await import('./support/isolated-supabase.mjs');
  const keys = [
    'HR_TENANT_ID',
    'HR_PACKAGE',
    'NEXUS_TMS_URL',
    'NEXUS_TMS_WEBHOOK_URL',
    'NEXUS_TMS_API_KEY',
    'NEXUS_SIGNING_SECRET',
    'CRON_SECRET',
    'LINE_CHANNEL_ACCESS_TOKEN',
  ];
  const oldEnv = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  const originalFetch = globalThis.fetch;

  try {
    process.env.HR_TENANT_ID = 'tenant-a';
    process.env.HR_PACKAGE = 'FULL_SUITE';
    process.env.NEXUS_TMS_URL = 'https://tms.example.test';
    process.env.NEXUS_TMS_API_KEY = 'test-tms-key';
    process.env.NEXUS_SIGNING_SECRET = 'test-signing-secret';
    process.env.CRON_SECRET = 'test-cron-secret';
    process.env.LINE_CHANNEL_ACCESS_TOKEN = '';

    await db.exec('create role anon;create role authenticated;create role service_role;');
    for (const file of [
      'schema.sql',
      'schema-hr.sql',
      ...[1, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21].map(
        (n) => `schema-phase${n}.sql`
      ),
      'migrations/006_entitlements_and_quotas.sql',
      'migrations/007_integration_links_outbox_inbox.sql',
      'migrations/008_payroll_import_batches.sql',
      'migrations/009_inbox_leases_and_quota_accounting_fix.sql',
      'migrations/010_driving_income.sql',
      'migrations/012_hr_payroll_paid_outbox.sql',
      'migrations/013_biweekly_payroll_periods.sql',
    ]) {
      await db.exec(await fs.readFile(new URL('supabase/' + file, root), 'utf8'));
    }

    await db.exec(`
      insert into users(id,username,password,name,role,employee_id,department,status) values
        ('HR-A','hra','unused','HR A','admin','HR-A','HR','active'),
        ('EMP-A','empa','unused','Emp A','employee','EMP-A','Fleet','active');
      insert into employee_records(employee_id,salary,employment_type) values ('EMP-A',30000,'monthly');
    `);

    const { SupabaseOutboxInboxRepository } = await import('../lib/integration-outbox-inbox.js');
    const { runIntegrationOutbox } = await import('../lib/integration-outbox-worker.js');
    const { createToken } = await import('../lib/auth.js');
    const tmsSyncRoute = await import('../app/api/hr/payroll/tms-sync/route.js');
    const confirmPayRoute = await import('../app/api/hr/payroll/confirm-pay/route.js');
    const cronOutboxRoute = await import('../app/api/cron/integration-outbox/route.js');

    const repo = new SupabaseOutboxInboxRepository(supabase);
    const pastMs = Date.now() - 10_000;

    await repo.enqueueOutboxEvent({
      eventId: 'evt-db-a1',
      tenantId: 'tenant-a',
      connectionId: 'conn-a',
      aggregateId: 'SLIP-A1',
      eventType: 'hr.payroll.paid',
      payload: { slip_id: 'A1', period: '2026-11' },
      nowMs: pastMs,
    });
    await repo.enqueueOutboxEvent({
      eventId: 'evt-db-b1',
      tenantId: 'tenant-b',
      connectionId: 'conn-b',
      aggregateId: 'SLIP-B1',
      eventType: 'hr.payroll.paid',
      payload: { slip_id: 'B1', period: '2026-11' },
      nowMs: pastMs,
    });

    const fetchedEvents = [];
    globalThis.fetch = async (_url, init) => {
      const body = JSON.parse(init.body);
      fetchedEvents.push({ tenant: body.tenant_claim, eventId: body.event_id });
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    };

    // Calling tms-sync POST as tenant-a must process ONLY tenant-a, leaving tenant-b untouched
    const tokenA = createToken({ id: 'HR-A', name: 'HR A', role: 'admin', employeeId: 'HR-A', tenantId: 'tenant-a' });
    const syncRes = await tmsSyncRoute.POST(
      new Request('https://hr.test/api/hr/payroll/tms-sync', {
        method: 'POST',
        headers: { Authorization: `Bearer ${tokenA}` },
      })
    );
    assert.equal(syncRes.status, 200);
    const syncBody = await syncRes.json();
    assert.equal(syncBody.claimedCount, 1);
    assert.deepEqual(fetchedEvents, [{ tenant: 'tenant-a', eventId: 'evt-db-a1' }]);

    const tenantBRowAfterSync = (
      await db.query("select status, attempt_count, lease_owner from integration_outbox where event_id = 'evt-db-b1'")
    ).rows[0];
    assert.equal(tenantBRowAfterSync.status, 'pending');
    assert.equal(Number(tenantBRowAfterSync.attempt_count), 0);
    assert.equal(tenantBRowAfterSync.lease_owner, null);

    // confirm-pay rejects token from another tenant
    const tokenB = createToken({ id: 'HR-A', name: 'HR A', role: 'admin', employeeId: 'HR-A', tenantId: 'tenant-b' });
    const crossTenantPay = await confirmPayRoute.POST(
      new Request('https://hr.test/api/hr/payroll/confirm-pay', {
        method: 'POST',
        headers: { Authorization: `Bearer ${tokenB}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ period: '2026-11' }),
      })
    );
    assert.equal(crossTenantPay.status, 401);

    // confirm-pay succeeds for verified tenant-a and keeps tenant-b outbox row untouched
    const validPay = await confirmPayRoute.POST(
      new Request('https://hr.test/api/hr/payroll/confirm-pay', {
        method: 'POST',
        headers: { Authorization: `Bearer ${tokenA}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ period: '2026-11' }),
      })
    );
    assert.equal(validPay.status, 200);
    const tenantBRowAfterPay = (
      await db.query("select status, attempt_count from integration_outbox where event_id = 'evt-db-b1'")
    ).rows[0];
    assert.equal(tenantBRowAfterPay.status, 'pending');
    assert.equal(Number(tenantBRowAfterPay.attempt_count), 0);

    // Enqueue another tenant-a event and verify unscoped cron drains both tenant-a and tenant-b
    await repo.enqueueOutboxEvent({
      eventId: 'evt-db-a2',
      tenantId: 'tenant-a',
      connectionId: 'conn-a',
      aggregateId: 'SLIP-A2',
      eventType: 'hr.payroll.paid',
      payload: { slip_id: 'A2', period: '2026-11' },
      nowMs: pastMs,
    });

    const cronRes = await cronOutboxRoute.POST(
      new Request('https://hr.test/api/cron/integration-outbox', {
        method: 'POST',
        headers: { Authorization: 'Bearer test-cron-secret' },
      })
    );
    assert.equal(cronRes.status, 200);
    const cronBody = await cronRes.json();
    assert.equal(cronBody.claimedCount, 2);

    const statuses = (
      await db.query('select tenant_id, event_id, status from integration_outbox order by event_id asc')
    ).rows;
    assert.deepEqual(
      statuses.map((r) => [r.tenant_id, r.event_id, r.status]),
      [
        ['tenant-a', 'evt-db-a1', 'delivered'],
        ['tenant-a', 'evt-db-a2', 'delivered'],
        ['tenant-b', 'evt-db-b1', 'delivered'],
      ]
    );

    // Direct runIntegrationOutbox() empty-string tenantId guard
    await assert.rejects(() => runIntegrationOutbox({ tenantId: '   ' }), /tenantId/);
  } finally {
    globalThis.fetch = originalFetch;
    for (const [k, v] of Object.entries(oldEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    await db.close();
    hooks.deregister();
  }
});

test('regression: TMS amount "1,250" and amount_minor 125000 never convert to 0', async () => {
  const { mapTmsEarningsToHr, parseTmsAmount } = await import('../lib/tms-earnings-mapper.js');
  const { createPayrollImportBatch, clearPayrollImportsForTests } = await import('../lib/payroll-tms-import.js');
  const { fetchNexusPayrollLines } = await import('../lib/nexus-payroll-source.js');

  assert.equal(parseTmsAmount('1,250'), 1250);
  assert.equal(parseTmsAmount('1,250.50'), 1250.5);
  assert.ok(Number.isNaN(parseTmsAmount('')));
  assert.ok(Number.isNaN(parseTmsAmount('not-a-number')));

  const employees = [{ employeeId: 'EMP-1', name: 'Somchai', department: 'Fleet', status: 'active' }];
  const links = [{ tmsDriverId: 'DRV-1', hrEmployeeId: 'EMP-1', active: true, verifiedBy: 'HR' }];

  // 1. Mapper with comma-formatted string "1,250" and v2 minor units 125000
  const mapped = mapTmsEarningsToHr(
    [
      { Driver_ID: 'DRV-1', Driver_Name: 'Somchai', tripCount: 2, totalDriverCost: '1,250' },
      { driverId: 'DRV-1', driverName: 'Somchai', tripCount: 1, amountMinor: 125000 },
      { driverId: 'DRV-1', driverName: 'Somchai', tripCount: 1, amount_minor: 125000 },
      { driverId: 'DRV-1', driverName: 'Somchai', tripCount: 1, amount: '1,250.50' },
    ],
    employees,
    links
  );
  assert.equal(mapped.earnings[0].valid, true);
  assert.equal(mapped.earnings[0].driverCost, 1250);
  assert.equal(mapped.earnings[1].driverCost, 1250);
  assert.equal(mapped.earnings[2].driverCost, 1250);
  assert.equal(mapped.earnings[3].driverCost, 1250.5);
  assert.equal(mapped.summary.totalMatchedAmount, 5000.5);

  // 2. Payroll import batch helper with comma-formatted "1,250" and amount_minor: 125000
  clearPayrollImportsForTests();
  const batch = await createPayrollImportBatch({
    tenantId: 'tenant-reg',
    period: '2026-11',
    createdBy: 'HR',
    employees,
    explicitLinks: links,
    database: null,
    lines: [
      {
        earning_line_id: 'L-STR-COMMA',
        revision: 1,
        job_id: 'JOB-1',
        driver_id: 'DRV-1',
        verified_at: '2026-11-10T10:00:00+07:00',
        payment_owner: 'hr_payroll',
        totalDriverCost: '1,250',
        currency: 'THB',
      },
      {
        earning_line_id: 'L-MINOR',
        revision: 1,
        job_id: 'JOB-2',
        driver_id: 'DRV-1',
        verified_at: '2026-11-11T10:00:00+07:00',
        payment_owner: 'hr_payroll',
        amount_minor: 125000,
        currency: 'THB',
      },
    ],
  });
  assert.equal(batch.lines[0].amountMinor, 125000);
  assert.equal(batch.lines[0].amountDecimal, 1250);
  assert.equal(batch.lines[0].payableMinor, 125000);
  assert.equal(batch.lines[1].amountMinor, 125000);
  assert.equal(batch.lines[1].amountDecimal, 1250);
  assert.equal(batch.lines[1].payableMinor, 125000);
  assert.equal(batch.reconciliation.importedPayableMinor, 250000);

  // 3. fetchNexusPayrollLines with amount_minor: 125000
  const originalFetch = globalThis.fetch;
  const prevUrl = process.env.NEXUS_TMS_URL;
  const prevKey = process.env.NEXUS_TMS_API_KEY;
  const prevConn = process.env.NEXUS_TMS_CONNECTION_ID;
  try {
    process.env.NEXUS_TMS_URL = 'https://tms.example.test';
    process.env.NEXUS_TMS_API_KEY = 'key';
    process.env.NEXUS_TMS_CONNECTION_ID = 'conn-reg';
    globalThis.fetch = async () =>
      new Response(
        JSON.stringify({
          version: 2,
          tenantId: 'tenant-reg',
          connectionId: 'conn-reg',
          period: '2026-11',
          lines: [
            {
              earning_line_id: 'L-V2-1',
              job_id: 'JOB-V2-1',
              driver_id: 'DRV-1',
              revision: 1,
              verified_at: '2026-11-12T10:00:00+07:00',
              amount_minor: 125000,
              currency: 'THB',
              payment_owner: 'hr_payroll',
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    const source = await fetchNexusPayrollLines('tenant-reg', '2026-11');
    assert.equal(source.lines.length, 1);
    assert.equal(source.lines[0].amount_minor, 125000);
  } finally {
    globalThis.fetch = originalFetch;
    if (prevUrl === undefined) delete process.env.NEXUS_TMS_URL;
    else process.env.NEXUS_TMS_URL = prevUrl;
    if (prevKey === undefined) delete process.env.NEXUS_TMS_API_KEY;
    else process.env.NEXUS_TMS_API_KEY = prevKey;
    if (prevConn === undefined) delete process.env.NEXUS_TMS_CONNECTION_ID;
    else process.env.NEXUS_TMS_CONNECTION_ID = prevConn;
  }
});
