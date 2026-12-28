import test from 'node:test';
import assert from 'node:assert/strict';

import { buildUpcomingNotice } from '../lib/upcoming-notice.js';

const leaveTypeNames = { annual: 'ลาพักร้อน' };
const holiday = (holiday_date, name) => ({ holiday_date, name });
const leave = (dates, extra = {}) => ({
  leave_type: 'annual', session: 'full', status: 'approved',
  start_date: dates[0], end_date: dates.at(-1), work_dates: dates, ...extra,
});
const build = (input) => buildUpcomingNotice({ leaveTypeNames, ...input });

test('ordinary weekday and plain weekend give no notice', () => {
  assert.equal(build({ today: '2027-03-09' }), null);
  assert.equal(build({ today: '2027-03-12' }), null);
});

test('holiday tomorrow across a year boundary includes the weekend after it', () => {
  const n = build({ today: '2026-12-31', holidays: [holiday('2027-01-01', 'วันขึ้นปีใหม่')] });
  assert.equal(n.title, 'พรุ่งนี้วันหยุด');
  assert.match(n.lines[0], /ช่วงหยุด 1 ม\.ค\. – 3 ม\.ค\./);
  assert.match(n.lines[1], /วันขึ้นปีใหม่/);
});

test('holiday two days ahead is not announced', () => {
  assert.equal(build({ today: '2027-05-18', holidays: [holiday('2027-05-20', 'วันวิสาขบูชา')] }), null);
});

test('Friday before a Monday holiday announces the break', () => {
  const n = build({ today: '2027-02-19', holidays: [holiday('2027-02-22', 'วันมาฆบูชา')] });
  assert.equal(n.title, 'พรุ่งนี้เริ่มช่วงหยุด');
  assert.match(n.lines.join('|'), /22 ก\.พ\. วันมาฆบูชา/);
});

test('approved leave tomorrow shows its type and range', () => {
  const n = build({ today: '2027-03-08', leaves: [leave(['2027-03-09', '2027-03-10'])] });
  assert.equal(n.title, 'พรุ่งนี้คุณลาพักร้อน');
  assert.match(n.lines.join('|'), /ลาพักร้อน 9 มี\.ค\. – 10 มี\.ค\./);
});

test('pending leave is never presented as approved', () => {
  const n = build({ today: '2027-03-08', leaves: [leave(['2027-03-09'], { status: 'pending' })] });
  assert.match(n.title, /รออนุมัติ/);
  assert.match(n.lines.join('|'), /ต้องมาทำงานตามปกติ/);
});

test('half-day leave tomorrow is announced', () => {
  const n = build({ today: '2027-03-08', leaves: [leave(['2027-03-09'], { session: 'half_morning' })] });
  assert.equal(n.title, 'พรุ่งนี้คุณลาพักร้อนครึ่งเช้า');
});

test('a working shift on a holiday tells the employee to come in', () => {
  const n = build({
    today: '2027-05-02',
    holidays: [holiday('2027-05-03', 'วันแรงงาน')],
    shifts: [{ shift_date: '2027-05-03', shift_type: 'morning' }],
  });
  assert.match(n.lines[0], /ต้องมาทำงาน/);
});

test('an off shift turns a working Saturday into part of the break', () => {
  const n = build({
    today: '2027-01-01',
    workDays: [1, 2, 3, 4, 5, 6],
    holidays: [holiday('2027-01-04', 'ทดสอบ')],
    shifts: [{ shift_date: '2027-01-02', shift_type: 'off' }],
  });
  assert.match(n.lines[0], /2 ม\.ค\. – 4 ม\.ค\./);
});
