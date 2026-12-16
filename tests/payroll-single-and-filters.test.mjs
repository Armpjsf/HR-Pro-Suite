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

const { buildExportFilename, buildFilterSubtitle, exportCSV } = await import('../components/hr/exportUtils.js');
const { parsePayrollPeriod, calcMonthlyTax } = await import('../lib/payroll.js');
const { selectPayrollRecords, scopePayrollTargets, summarizePayrollPreview } = await import('../lib/payroll-generation.js');

test('pure helpers: buildExportFilename, buildFilterSubtitle, and RFC 4180 exportCSV escaping', () => {
  const filename = buildExportFilename('payroll_slips.xlsx', {
    selectedPeriod: '2026-11-1',
    selectedEmployee: 'EMP 001',
    selectedDepartment: 'ขนส่ง',
  });
  assert.equal(filename, 'payroll_slips_2026-11-1_EMP_001');

  const deptFilename = buildExportFilename('payroll_slips', {
    dateFrom: '2026-11-01',
    dateTo: '2026-11-15',
    selectedDepartment: 'บัญชี',
  });
  assert.equal(deptFilename, 'payroll_slips_2026-11-01_to_2026-11-15_บัญชี');

  const subtitle = buildFilterSubtitle({
    selectedPeriod: '2026-11',
    selectedEmployee: 'EMP001',
    employeeName: 'สมชาย ใจดี',
    selectedDepartment: 'ขนส่ง',
    activeBranch: '2',
    branchLabel: 'BKK สำนักงานใหญ่',
    statusTab: 'paid',
    statusLabel: 'จ่ายแล้ว',
    search: 'สมชาย',
  });
  assert.match(subtitle, /งวด 2026-11/);
  assert.match(subtitle, /พนักงาน: EMP001 สมชาย ใจดี/);
  assert.match(subtitle, /แผนก: ขนส่ง/);
  assert.match(subtitle, /สาขา: BKK สำนักงานใหญ่/);
  assert.match(subtitle, /สถานะ: จ่ายแล้ว/);
  assert.match(subtitle, /ค้นหา: สมชาย/);

  const csvResult = exportCSV(
    [{ employee_id: 'EMP001', note: 'ทดสอบ "โควต", มีคอมม่า', net: 15000 }],
    [
      { key: 'employee_id', label: 'รหัส' },
      { key: 'note', label: 'หมายเหตุ' },
      { key: 'net', label: 'สุทธิ' },
    ],
    'test_payroll',
  );
  assert.equal(csvResult.filename, 'test_payroll.csv');
  assert.ok(csvResult.csv.startsWith('\uFEFF'));
  assert.ok(csvResult.csv.includes('"ทดสอบ ""โควต"", มีคอมม่า"'));
});

test('pure helpers: scopePayrollTargets, summarizePayrollPreview, parsePayrollPeriod, calcMonthlyTax, selectPayrollRecords', () => {
  const records = [
    { employee_id: 'E1', salary: 30000, employment_type: 'monthly' },
    { employee_id: 'E2', salary: 500, employment_type: 'daily:biweekly' },
    { employee_id: 'E3', salary: 25000, employment_type: 'monthly' },
  ];
  const users = [
    { employee_id: 'E1', name: 'One', status: 'active', branch_id: 1 },
    { employee_id: 'E2', name: 'Two', status: 'active', branch_id: 1 },
    { employee_id: 'E3', name: 'Three', status: 'active', branch_id: 2 },
  ];

  assert.equal(scopePayrollTargets(records, users, { employeeId: 'MISSING' }).notFound, true);

  const single = scopePayrollTargets(records, users, { employeeId: 'E2' });
  assert.equal(single.notFound, false);
  assert.deepEqual(single.records.map((r) => r.employee_id), ['E2']);
  assert.deepEqual(selectPayrollRecords(single.records, single.users, [], { cycle: 'all' }).map((r) => r.employee_id), ['E2']);

  const byIds = scopePayrollTargets(records, users, { employeeIds: ['E1', 'E3'] });
  assert.deepEqual(byIds.records.map((r) => r.employee_id), ['E1', 'E3']);

  const byBranch = scopePayrollTargets(records, users, { branchId: '2' });
  assert.deepEqual(byBranch.records.map((r) => r.employee_id), ['E3']);

  const parsed = parsePayrollPeriod('2026-11-2');
  assert.equal(parsed.isBiweekly, true);
  assert.equal(parsed.periodStart, '2026-11-16');
  assert.equal(parsed.periodEnd, '2026-11-30');

  assert.equal(calcMonthlyTax({ monthlySalary: 15000, ssoMonthly: 750 }), 0);
  assert.ok(calcMonthlyTax({ monthlySalary: 80000, ssoMonthly: 875 }) > 0);

  const summary = summarizePayrollPreview([
    { gross: 20000, sso: 875, tax: 100, net: 19025, action: 'create' },
    { gross: 10000, sso: 500, tax: 0, net: 9500, action: 'overwrite' },
    { gross: 5000, sso: 250, tax: 0, net: 4750, action: 'skip' },
  ]);
  assert.deepEqual(summary, {
    count: 3,
    totalGross: 35000,
    totalSso: 1625,
    totalTax: 100,
    totalNet: 33275,
    willCreate: 1,
    willOverwrite: 1,
    willSkip: 1,
  });
});

test('single-employee generate, preview mode, branch scoping, and filter-aware payroll export', async (t) => {
  const { database: db } = await import('./support/isolated-supabase.mjs');
  try {
    await db.exec('create role anon; create role authenticated; create role service_role;');
    for (const file of [
      'schema.sql',
      'schema-hr.sql',
      ...[1, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21].map((n) => `schema-phase${n}.sql`),
    ]) {
      await db.exec(await fs.readFile(new URL('supabase/' + file, root), 'utf8'));
    }
    for (const file of ['008_payroll_import_batches.sql', '010_driving_income.sql', '013_biweekly_payroll_periods.sql']) {
      await db.exec(await fs.readFile(new URL('supabase/migrations/' + file, root), 'utf8'));
    }

    const password = 'test-password-only';
    const hash = await bcrypt.hash(password, 4);
    await db.exec(`
      insert into branches(id, code, name) values (1, 'BKK', 'สำนักงานใหญ่'), (2, 'CNX', 'สาขาเชียงใหม่');
    `);
    for (const [id, role, branchId, dept, salary, empType, bankName, bankAcc] of [
      ['HR', 'hr', 1, 'HR', 0, 'monthly', '', ''],
      ['EMP1', 'employee', 1, 'ขนส่ง', 30000, 'monthly', 'Bank "A", Ltd.', '111-2-33333-4'],
      ['EMP2', 'employee', 1, 'ขนส่ง', 600, 'daily:biweekly', 'KBANK', '222-3-44444-5'],
      ['EMP3', 'employee', 2, 'คลังสินค้า', 22000, 'monthly', 'SCB', '333-4-55555-6'],
    ]) {
      await db.query(
        'insert into users(id, username, password, name, role, employee_id, branch_id, department, status) values($1,$1,$2,$1,$3,$1,$4,$5,$6)',
        [id, hash, role, branchId, dept, 'active'],
      );
      await db.query(
        'insert into employee_records(employee_id, salary, employment_type, bank_name, bank_account, national_id) values($1,$2,$3,$4,$5,$6)',
        [id, salary, empType, bankName, bankAcc, `110000000000${id.slice(-1)}`],
      );
    }

    await db.exec(`
      insert into time_records(employee_id, work_date, status, clock_in) values
        ('EMP2', '2026-11-02', 'normal', '08:00:00'),
        ('EMP2', '2026-11-03', 'normal', '08:00:00');
      insert into ot_records(employee_id, ot_date, hours, rate, amount, status) values
        ('EMP2', '2026-11-03', 2, 1.5, 450, 'approved');
      insert into expense_claims(employee_id, category, amount, claim_date, status) values
        ('EMP2', 'fuel', 300, '2026-11-04', 'approved');
    `);

    const login = await import('../app/api/auth/login/route.js');
    const generate = await import('../app/api/hr/payroll/generate/route.js');
    const pay = await import('../app/api/hr/payroll/confirm-pay/route.js');
    const exportRoute = await import('../app/api/hr/payroll/export/route.js');

    const req = (path, cookie, body) =>
      new Request('https://hr.test' + path, {
        method: body === undefined ? 'GET' : 'POST',
        headers: { ...(cookie ? { cookie } : {}), 'Content-Type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });

    const loginRes = await login.POST(req('/api/auth/login', null, { username: 'HR', password }));
    assert.equal(loginRes.status, 200);
    const hrCookie = loginRes.headers.get('set-cookie').split(';')[0];

    await t.test('single unknown employeeId returns 404', async () => {
      const res = await generate.POST(req('/api/hr/payroll/generate', hrCookie, {
        period: '2026-11',
        employeeId: 'NO_SUCH_EMP',
        preview: true,
      }));
      assert.equal(res.status, 404);
      const data = await res.json();
      assert.equal(data.error, 'ไม่พบพนักงานที่เลือก');
    });

    await t.test('preview mode computes exact breakdown for single biweekly employee without writing to DB', async () => {
      const res = await generate.POST(req('/api/hr/payroll/generate', hrCookie, {
        period: '2026-11',
        employeeId: 'EMP2',
        preview: true,
      }));
      assert.equal(res.status, 200, await res.clone().text());
      const data = await res.json();
      assert.equal(data.preview, true);
      assert.equal(data.period, '2026-11');
      assert.equal(data.items.length, 1);

      const item = data.items[0];
      assert.equal(item.employeeId, 'EMP2');
      assert.equal(item.workDays, 2);
      assert.equal(item.baseSalary, 1200);
      assert.equal(item.otPay, 450);
      assert.equal(item.reimbursements, 300);
      assert.equal(item.gross, 1950);
      assert.equal(item.action, 'create');
      assert.equal(item.skipReason, null);
      assert.equal(data.summary.count, 1);
      assert.equal(data.summary.willCreate, 1);
      assert.equal(data.summary.totalNet, item.net);

      const countInDb = (await db.query('select count(*)::int as c from payroll_slips')).rows[0].c;
      assert.equal(countInDb, 0, 'preview must not persist any payroll_slips');
    });

    await t.test('single save writes only that employee, and preview reflects skip/overwrite/paid', async () => {
      const saveRes = await generate.POST(req('/api/hr/payroll/generate', hrCookie, {
        period: '2026-11',
        employeeId: 'EMP2',
        preview: false,
      }));
      assert.equal(saveRes.status, 200, await saveRes.clone().text());
      const saved = await saveRes.json();
      assert.equal(saved.created, 1);
      assert.equal(saved.items.length, 1);
      assert.equal(saved.items[0].employeeId, 'EMP2');

      const dbSlips = (await db.query('select employee_id, status from payroll_slips')).rows;
      assert.equal(dbSlips.length, 1);
      assert.equal(dbSlips[0].employee_id, 'EMP2');

      // Preview again without overwrite -> skip
      const skipPreview = await generate.POST(req('/api/hr/payroll/generate', hrCookie, {
        period: '2026-11',
        employeeId: 'EMP2',
        overwrite: false,
        preview: true,
      }));
      const skipData = await skipPreview.json();
      assert.equal(skipData.items[0].action, 'skip');
      assert.equal(skipData.summary.willSkip, 1);

      // Preview with overwrite -> overwrite
      const ovPreview = await generate.POST(req('/api/hr/payroll/generate', hrCookie, {
        period: '2026-11',
        employeeId: 'EMP2',
        overwrite: true,
        preview: true,
      }));
      const ovData = await ovPreview.json();
      assert.equal(ovData.items[0].action, 'overwrite');
      assert.equal(ovData.summary.willOverwrite, 1);

      // Generate branch 1 (EMP1) + branch 2 (EMP3) using branchId and employeeIds
      const branch2Res = await generate.POST(req('/api/hr/payroll/generate', hrCookie, {
        period: '2026-11',
        branchId: 2,
        preview: false,
      }));
      assert.equal(branch2Res.status, 200);
      assert.equal((await branch2Res.json()).created, 1);

      const emp1Res = await generate.POST(req('/api/hr/payroll/generate', hrCookie, {
        period: '2026-11',
        employeeIds: ['EMP1'],
        preview: false,
      }));
      assert.equal(emp1Res.status, 200);
      assert.equal((await emp1Res.json()).created, 1);

      // Confirm payment for all 2026-11 slips so pnd1/sso exports work
      const payRes = await pay.POST(req('/api/hr/payroll/confirm-pay', hrCookie, { period: '2026-11' }));
      assert.equal(payRes.status, 200, await payRes.clone().text());

      // Preview on paid slip -> action: 'skip'
      const paidPreview = await generate.POST(req('/api/hr/payroll/generate', hrCookie, {
        period: '2026-11',
        employeeId: 'EMP1',
        overwrite: true,
        preview: true,
      }));
      const paidPreviewData = await paidPreview.json();
      assert.equal(paidPreviewData.items[0].action, 'skip');
      assert.match(paidPreviewData.items[0].skipReason, /paid/);
    });

    await t.test('export supports employeeId, branchId, RFC 4180 escaping, filename suffix, and 404 on empty', async () => {
      // Single-employee bank export with comma & quotes in bank name
      const emp1Bank = await exportRoute.GET(req('/api/hr/payroll/export?period=2026-11&format=bank&employeeId=EMP1', hrCookie));
      assert.equal(emp1Bank.status, 200);
      assert.match(emp1Bank.headers.get('content-disposition'), /filename="payroll-bank-2026-11-EMP1\.csv"/);
      const rawBytes = Buffer.from(await emp1Bank.clone().arrayBuffer());
      assert.deepEqual([...rawBytes.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
      const csvText = await emp1Bank.text();
      const lines = csvText.trim().split('\n');
      assert.equal(lines.length, 2);
      assert.ok(lines[1].includes('"Bank ""A"", Ltd."'));

      // Single-employee pnd1 & sso exports
      const emp1Pnd = await exportRoute.GET(req('/api/hr/payroll/export?period=2026-11&format=pnd1&employeeId=EMP1', hrCookie));
      assert.equal(emp1Pnd.status, 200);
      assert.match(emp1Pnd.headers.get('content-disposition'), /filename="pnd1-2026-11-EMP1\.csv"/);

      // Branch-filtered export (branch 2 has only EMP3)
      const branch2Bank = await exportRoute.GET(req('/api/hr/payroll/export?period=2026-11&format=bank&branchId=2', hrCookie));
      assert.equal(branch2Bank.status, 200);
      const b2Lines = (await branch2Bank.text()).trim().split('\n');
      assert.equal(b2Lines.length, 2);
      assert.ok(b2Lines[1].includes('"EMP3"'));

      // 0 matching rows -> 404 JSON error instead of empty CSV
      const emptyRes = await exportRoute.GET(req('/api/hr/payroll/export?period=2026-11&format=bank&employeeId=NONEXISTENT', hrCookie));
      assert.equal(emptyRes.status, 404);
      const emptyErr = await emptyRes.json();
      assert.equal(emptyErr.error, 'ไม่พบข้อมูลเงินเดือนตามเงื่อนไขที่เลือก');
    });
  } finally {
    await db.close();
    hooks.deregister();
  }
});
