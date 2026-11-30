import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import {
  isValidPeriod,
  isValidPayrollPeriod,
  parsePayrollPeriod,
  formatPayrollPeriodLabel,
  calcSso,
  computeSlip,
  preparePayrollDraft,
} from '../lib/payroll.js';
import {
  isBiweeklyEmploymentType,
  selectPayrollRecords,
  explainPayrollExclusions,
  computeWorkDaysByEmployee,
} from '../lib/payroll-generation.js';

test('isValidPeriod stays strictly monthly while isValidPayrollPeriod and parsePayrollPeriod support biweekly', () => {
  assert.equal(isValidPeriod('2026-11'), true);
  assert.equal(isValidPeriod('2026-11-1'), false);
  assert.equal(isValidPeriod('2026-11-2'), false);

  assert.equal(isValidPayrollPeriod('2026-11'), true);
  assert.equal(isValidPayrollPeriod('2026-11-1'), true);
  assert.equal(isValidPayrollPeriod('2026-11-2'), true);
  assert.equal(isValidPayrollPeriod('2026-11-0'), false);
  assert.equal(isValidPayrollPeriod('2026-11-3'), false);
  assert.equal(isValidPayrollPeriod('2026-13-1'), false);

  assert.deepEqual(parsePayrollPeriod('2026-11'), {
    period: '2026-11',
    month: '2026-11',
    year: 2026,
    monthNum: 11,
    yearBE: 2569,
    half: null,
    isBiweekly: false,
    periodStart: '2026-11-01',
    periodEnd: '2026-11-30',
  });
  assert.deepEqual(parsePayrollPeriod('2026-11-1'), {
    period: '2026-11-1',
    month: '2026-11',
    year: 2026,
    monthNum: 11,
    yearBE: 2569,
    half: 1,
    isBiweekly: true,
    periodStart: '2026-11-01',
    periodEnd: '2026-11-15',
  });
  assert.deepEqual(parsePayrollPeriod('2026-11-2'), {
    period: '2026-11-2',
    month: '2026-11',
    year: 2026,
    monthNum: 11,
    yearBE: 2569,
    half: 2,
    isBiweekly: true,
    periodStart: '2026-11-16',
    periodEnd: '2026-11-30',
  });
  assert.equal(parsePayrollPeriod('2024-02-2').periodEnd, '2024-02-29');
  assert.equal(parsePayrollPeriod('2026-02-2').periodEnd, '2026-02-28');

  assert.equal(formatPayrollPeriodLabel('2026-11'), 'พฤศจิกายน 2569');
  assert.equal(formatPayrollPeriodLabel('2026-11-1'), 'พฤศจิกายน 2569 (งวด 1: 1–15)');
  assert.equal(formatPayrollPeriodLabel('2026-11-2'), 'พฤศจิกายน 2569 (งวด 2: 16–สิ้นเดือน)');
});

test('biweekly SSO respects monthly cap across first and second half and tax scales to 24 periods/year', () => {
  // 2026 SSO monthly cap = 17,500 * 0.05 = 875
  const firstHalf = computeSlip({ monthlySalary: 12000, period: '2026-11-1' });
  assert.equal(firstHalf.sso, 600);
  // Second half remaining cap = 875 - 600 = 275
  const secondHalf = computeSlip({ monthlySalary: 12000, period: '2026-11-2', priorMonthSso: firstHalf.sso });
  assert.equal(secondHalf.sso, 275);
  assert.equal(calcSso(12000, '2026-11-2', { priorMonthSso: 875 }), 0);

  // Tax scaling: 20,000 per biweekly period -> 480,000/yr, higher than 0 tax;
  // whereas 3,325 per biweekly period -> 79,800/yr -> 0 tax
  const lowWage = computeSlip({ monthlySalary: 3325, period: '2026-11-2' });
  assert.equal(lowWage.tax, 0);
  assert.equal(lowWage.sso, 166);
  assert.equal(lowWage.net, 3159);

  // preparePayrollDraft accepts biweekly periods
  assert.equal(preparePayrollDraft({ employee_id: 'EMP001', period: '2026-11-2', base_salary: 3325 }).period, '2026-11-2');
});

test('selectPayrollRecords and explainPayrollExclusions separate biweekly and monthly cycles transparently', () => {
  const records = [
    { employee_id: 'admin-001', salary: 0, employment_type: 'monthly' },
    { employee_id: 'EMP001', salary: 350, employment_type: 'daily:biweekly' },
    { employee_id: '2502', salary: 0, employment_type: 'daily:biweekly' },
    { employee_id: 'M001', salary: 25000, employment_type: 'monthly' },
  ];
  const users = [
    { employee_id: 'admin-001', name: 'Admin', status: 'active' },
    { employee_id: 'EMP001', name: 'Driver 1', status: 'active' },
    { employee_id: '2502', name: 'Driver 2', status: 'active' },
    { employee_id: 'EMP002', name: 'No Record', status: 'active' },
    { employee_id: 'M001', name: 'Monthly Staff', status: 'active' },
  ];

  assert.equal(isBiweeklyEmploymentType('daily:biweekly'), true);
  assert.equal(isBiweeklyEmploymentType('daily:end_month'), false);

  const biweeklySelected = selectPayrollRecords(records, users, [], { cycle: 'biweekly' });
  assert.deepEqual(biweeklySelected.map((r) => r.employee_id), ['EMP001']);

  const biweeklyExclusions = explainPayrollExclusions(records, users, [], { cycle: 'biweekly' });
  assert.equal(biweeklyExclusions.find((e) => e.employeeId === 'EMP002')?.reason, 'ยังไม่มีข้อมูลเงินเดือน (กรุณากรอกฐานเงินเดือนในหน้าข้อมูลพนักงาน)');
  assert.equal(biweeklyExclusions.find((e) => e.employeeId === '2502')?.reason, 'ฐานเงินเดือนเป็น 0 บาท และไม่มีค่าเที่ยว TMS ในงวดนี้');
  assert.equal(biweeklyExclusions.find((e) => e.employeeId === 'M001')?.reason, 'ไม่ได้ตั้งค่าเป็นรอบจ่ายทุก 15 วัน (biweekly)');

  const monthlySelected = selectPayrollRecords(records, users, [], { cycle: 'monthly' });
  assert.deepEqual(monthlySelected.map((r) => r.employee_id), ['M001']);

  const monthlyExclusions = explainPayrollExclusions(records, users, [], { cycle: 'monthly' });
  assert.equal(monthlyExclusions.find((e) => e.employeeId === 'EMP001')?.reason, 'ตั้งค่าเป็นรอบจ่ายทุก 15 วัน (กรุณาเลือกคำนวณงวดที่ 1 หรือ งวดที่ 2)');
});

test('half-month daily workdays count half-day leave as 0.5 day and full-day leave as 0', () => {
  const timeRows = [
    { employee_id: 'EMP001', work_date: '2026-11-16', status: 'normal', clock_in: '07:58:40' },
    { employee_id: 'EMP001', work_date: '2026-11-17', status: 'normal', clock_in: '07:56:41' },
    { employee_id: 'EMP001', work_date: '2026-11-18', status: 'normal', clock_in: '07:51:55' },
    { employee_id: 'EMP001', work_date: '2026-11-19', status: 'leave', clock_in: null },
    { employee_id: 'EMP001', work_date: '2026-11-20', status: 'normal', clock_in: '07:56:52' },
    { employee_id: 'EMP001', work_date: '2026-11-23', status: 'late', clock_in: '08:01:03' },
    { employee_id: 'EMP001', work_date: '2026-11-24', status: 'normal', clock_in: '07:53:38' },
    { employee_id: 'EMP001', work_date: '2026-11-25', status: 'normal', clock_in: '07:59:54' },
    { employee_id: 'EMP001', work_date: '2026-11-26', status: 'normal', clock_in: '07:49:59' },
    { employee_id: 'EMP001', work_date: '2026-11-27', status: 'normal', clock_in: '07:56:33' },
    { employee_id: 'EMP001', work_date: '2026-11-30', status: 'normal', clock_in: '08:00:28' },
  ];
  const leaveRows = [
    { employee_id: 'EMP001', leave_type: 'sick', session: 'half_afternoon', status: 'approved', work_dates: ['2026-11-18'] },
    { employee_id: 'EMP001', leave_type: 'sick', session: 'full', status: 'approved', work_dates: ['2026-11-19'] },
  ];
  const { workDaysMap } = computeWorkDaysByEmployee(timeRows, leaveRows);
  assert.equal(workDaysMap.get('EMP001'), 9.5);
});

test('migration 013 supports biweekly periods in PostgreSQL RPCs and guards', async () => {
  const db = new PGlite();
  const root = new URL('../', import.meta.url);
  try {
    await db.exec('create role anon; create role authenticated; create role service_role;');
    for (const file of [
      'schema.sql',
      'schema-hr.sql',
      ...[1, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21].map((n) => `schema-phase${n}.sql`),
      'migrations/006_entitlements_and_quotas.sql',
      'migrations/007_integration_links_outbox_inbox.sql',
      'migrations/008_payroll_import_batches.sql',
      'migrations/009_inbox_leases_and_quota_accounting_fix.sql',
      'migrations/010_driving_income.sql',
      'migrations/013_biweekly_payroll_periods.sql',
    ]) {
      await db.exec(await fs.readFile(new URL('supabase/' + file, root), 'utf8'));
    }

    await db.exec(`
      insert into users(id,username,password,name,employee_id) values('EMP001','emp1','fake','Emp One','EMP001');
      insert into employee_records(employee_id,salary,employment_type) values('EMP001',350,'daily:biweekly');
      insert into leave_types(code,name,paid,deduct_balance) values('unpaid_biw','Unpaid',false,false);
      insert into ot_records(employee_id,ot_date,hours,rate,amount,status) values
        ('EMP001','2026-11-10',2,100,200,'approved'),
        ('EMP001','2026-11-20',3,100,300,'approved');
      insert into expense_claims(employee_id,category,amount,claim_date,status) values
        ('EMP001','other',150,'2026-11-12','approved'),
        ('EMP001','other',250,'2026-11-22','approved');
    `);

    await assert.rejects(
      db.query('select save_payroll_draft($1::jsonb, false)', [
        JSON.stringify({ employee_id: 'EMP001', period: '2026-11-3', base_salary: 1000, net: 1000 }),
      ]),
      /Invalid payroll period/,
    );

    const draft1 = { employee_id: 'EMP001', period: '2026-11-1', base_salary: 3500, ot_pay: 200, bonus: 0, reimbursements: 150, tax: 0, sso: 175, deduction: 0, net: 3675 };
    const draft2 = { employee_id: 'EMP001', period: '2026-11-2', base_salary: 3325, ot_pay: 300, bonus: 0, reimbursements: 250, tax: 0, sso: 166, deduction: 0, net: 3709 };

    assert.equal((await db.query('select save_payroll_draft($1::jsonb, false) as r', [JSON.stringify(draft1)])).rows[0].r, 'created');
    assert.equal((await db.query('select save_payroll_draft($1::jsonb, false) as r', [JSON.stringify(draft2)])).rows[0].r, 'created');

    // Confirm only first half: only 2026-11-01..2026-11-15 OT/expenses become paid
    const paid1 = await db.query("select * from confirm_payroll_payment('2026-11-1', null)");
    assert.equal(paid1.rows.length, 1);
    assert.equal(paid1.rows[0].period, '2026-11-1');

    const otAfter1 = (await db.query("select ot_date::text, status from ot_records where employee_id='EMP001' order by ot_date")).rows;
    assert.equal(otAfter1[0].status, 'paid');
    assert.equal(otAfter1[1].status, 'approved');

    // Guard blocks adding approved expense in closed first half, but allows in open second half
    await assert.rejects(
      db.query("insert into expense_claims(employee_id,category,amount,claim_date,status) values('EMP001','other',50,'2026-11-11','approved')"),
      /งวดนี้จ่ายแล้ว/,
    );
    const unpaidLeave1 = (await db.query("select * from submit_leave_request('EMP001','unpaid_biw','2026-11-11','2026-11-11','full','Test')")).rows[0];
    await assert.rejects(
      db.query("select * from review_leave_request($1,'approve','HR')", [unpaidLeave1.id]),
      /งวดที่จ่ายแล้ว/,
    );
    const unpaidLeave2 = (await db.query("select * from submit_leave_request('EMP001','unpaid_biw','2026-11-25','2026-11-25','full','Test')")).rows[0];
    const approved2 = (await db.query("select * from review_leave_request($1,'approve','HR')", [unpaidLeave2.id])).rows[0];
    assert.equal(approved2.status, 'approved');

    // Confirm second half
    const paid2 = await db.query("select * from confirm_payroll_payment('2026-11-2', null)");
    assert.equal(paid2.rows.length, 1);
    assert.equal(paid2.rows[0].period, '2026-11-2');

    const otAfter2 = (await db.query("select status from ot_records where employee_id='EMP001' order by ot_date")).rows;
    assert.deepEqual(otAfter2.map((r) => r.status), ['paid', 'paid']);
  } finally {
    await db.close();
  }
});
