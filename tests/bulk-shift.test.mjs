import test from 'node:test';
import assert from 'node:assert/strict';

import { planDates, validatePlan, buildRequests, findOverwrites, matchesEmploymentGroup } from '../lib/bulk-shift.js';

const plan = {
  mode: 'dates', employeeIds: ['A', 'B'], shiftType: 'off',
  dates: ['2027-10-25', '2027-05-03', '2027-05-03', '2027-12-06'],
};

test('specific dates are de-duplicated, sorted and sent one request per day with no weekly off', () => {
  assert.deepEqual(planDates(plan), ['2027-05-03', '2027-10-25', '2027-12-06']);
  const requests = buildRequests(plan);
  assert.equal(requests.length, 3);
  assert.deepEqual(requests[0], {
    employee_ids: ['A', 'B'], shift_type: 'off', start_time: null, end_time: null,
    start_date: '2027-05-03', end_date: '2027-05-03', off_days: [],
  });
});

test('range mode sends one request and keeps the chosen weekly days off', () => {
  const [request, ...rest] = buildRequests({
    mode: 'range', from: '2027-01-01', to: '2027-01-07', offDays: [0], employeeIds: ['A'],
    shiftType: 'morning', startTime: '08:00', endTime: '17:00',
  });
  assert.equal(rest.length, 0);
  assert.deepEqual(request.off_days, [0]);
  assert.equal(request.start_time, '08:00');
});

test('limits and missing input are rejected before anything is sent', () => {
  assert.equal(validatePlan(plan), null);
  assert.match(validatePlan({ ...plan, employeeIds: [] }), /พนักงาน/);
  assert.match(validatePlan({ ...plan, dates: [] }), /วันที่/);
  assert.match(validatePlan({ ...plan, mode: 'range', from: '2027-01-01', to: '2030-01-01' }), /92/);
  assert.match(validatePlan({ ...plan, shiftType: 'morning' }), /เวลา/);
});

test('only shifts of chosen people on chosen days count as overwritten', () => {
  const existing = [
    { employee_id: 'A', shift_date: '2027-05-03' },
    { employee_id: 'C', shift_date: '2027-05-03' },
    { employee_id: 'A', shift_date: '2027-05-04' },
  ];
  assert.deepEqual(findOverwrites(existing, plan.employeeIds, planDates(plan)), [existing[0]]);
});

test('employment groups include daily pay-cycle variants', () => {
  assert.ok(matchesEmploymentGroup('daily:biweekly', 'daily'));
  assert.ok(matchesEmploymentGroup('', 'monthly'));
  assert.ok(!matchesEmploymentGroup('daily', 'monthly'));
});
