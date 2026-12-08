import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import ExcelJS from 'exceljs';
import { createBrandedExcelBuffer } from '../lib/branded-excel.js';

const root = new URL('../', import.meta.url);
registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith('@/')) {
      const target = new URL(specifier.slice(2) + (specifier.endsWith('.js') ? '' : '.js'), root).href;
      return { url: target, shortCircuit: true };
    }
    return next(specifier, context);
  },
});

const WorkbookCtor = ExcelJS?.Workbook || ExcelJS?.default?.Workbook;

test('Wave 3: createBrandedExcelBuffer renders branded executive styling, frozen header, autoFilter, zebra rows, and SUM formulas', async () => {
  const columns = [
    { key: 'id', label: 'SLIP ID', format: (v) => `PR${String(v).padStart(4, '0')}` },
    { key: 'employee_id', label: 'รหัสพนักงาน' },
    { key: 'name', label: 'ชื่อ-สกุล' },
    { key: 'base_salary', label: 'ฐานเงินเดือน', format: (v) => `${Number(v || 0).toLocaleString('th-TH')} ฿` },
    {
      key: 'net',
      label: 'สุทธิ',
      // Simulate React element returned by ResourceTable column formatters
      format: (v) => ({ props: { children: `${Number(v || 0).toLocaleString('th-TH')} ฿` } }),
    },
    {
      key: 'status',
      label: 'สถานะ',
      badge: { paid: 'green', draft: 'gray' },
      badgeLabels: { paid: 'จ่ายแล้ว', draft: 'ร่าง' },
    },
  ];

  const rows = [
    { id: 1, employee_id: 'EMP-0001', name: 'สมชาย ใจดี', base_salary: 35000, net: 33250.5, status: 'paid' },
    { id: 2, employee_id: 'EMP-0002', name: 'สมหญิง ขยันยิ่ง', base_salary: 28000, net: 26800, status: 'draft' },
    { id: 3, employee_id: 'EMP-0003', name: 'วิชัย รักงาน', base_salary: 42000, net: 39900.25, status: 'paid' },
  ];

  const buffer = await createBrandedExcelBuffer({
    title: 'รายงานเงินเดือนพนักงาน',
    subtitle: 'งวด 2026-12',
    sheetName: 'Payroll/2026:12',
    rows,
    columns,
    companyProfile: {
      legalName: 'บริษัท เวฟสาม โลจิสติกส์ จำกัด',
      primaryColor: '#7C3AED',
    },
  });

  const wb = new WorkbookCtor();
  await wb.xlsx.load(buffer);
  const ws = wb.worksheets[0];

  // Sheet name sanitized (no / or :)
  assert.equal(ws.name, 'Payroll 2026 12');

  // Row 1-2: Title Banner merged across all 6 columns with brand primaryColor
  const titleCell = ws.getCell('A1');
  assert.equal(titleCell.value, 'บริษัท เวฟสาม โลจิสติกส์ จำกัด — รายงานเงินเดือนพนักงาน');
  assert.equal(titleCell.isMerged, true);
  assert.equal(ws.getCell('F2').master.address, 'A1');
  assert.equal(titleCell.fill?.fgColor?.argb, 'FF7C3AED');
  assert.equal(titleCell.font?.name, 'Sarabun');
  assert.equal(titleCell.font?.size, 14);
  assert.equal(titleCell.font?.bold, true);
  assert.equal(titleCell.font?.color?.argb, 'FFFFFFFF');

  // Row 3: Metadata Strip merged with soft brand tint + Thai metadata
  const metaCell = ws.getCell('A3');
  assert.equal(ws.getCell('F3').master.address, 'A3');
  assert.match(String(metaCell.value), /งวด 2026-12/);
  assert.match(String(metaCell.value), /ออกรายงาน:/);
  assert.match(String(metaCell.value), /จำนวน 3 รายการ/);
  assert.equal(metaCell.fill?.fgColor?.argb, 'FFEFE7FD');

  // Row 4: Dark header row (#0F172A) + white bold font + frozen + autoFilter
  const headerCell = ws.getCell('A4');
  assert.equal(headerCell.value, 'SLIP ID');
  assert.equal(headerCell.fill?.fgColor?.argb, 'FF0F172A');
  assert.equal(headerCell.font?.bold, true);
  assert.equal(headerCell.font?.color?.argb, 'FFFFFFFF');

  assert.equal(ws.views?.[0]?.state, 'frozen');
  assert.equal(ws.views?.[0]?.ySplit, 4);
  assert.ok(ws.autoFilter, 'autoFilter should be enabled');
  const autoFilterStr =
    typeof ws.autoFilter === 'string'
      ? ws.autoFilter
      : `${ws.autoFilter.from?.row}:${ws.autoFilter.to?.row}`;
  assert.match(autoFilterStr, /A4:F7|4:7/);

  // Data Rows (5..7): Zebra striping, borders, formatted values, numeric formatting
  assert.equal(ws.getCell('A5').value, 'PR0001');
  assert.equal(ws.getCell('F5').value, 'จ่ายแล้ว');
  assert.equal(ws.getCell('F6').value, 'ร่าง');

  assert.equal(ws.getCell('A5').fill?.fgColor?.argb, 'FFFFFFFF');
  assert.equal(ws.getCell('A6').fill?.fgColor?.argb, 'FFF8FAFC');
  assert.equal(ws.getCell('A7').fill?.fgColor?.argb, 'FFFFFFFF');
  assert.equal(ws.getCell('B5').border?.top?.style, 'thin');
  assert.equal(ws.getCell('B5').border?.top?.color?.argb, 'FFE2E8F0');

  assert.equal(ws.getCell('D5').value, 35000);
  assert.equal(ws.getCell('D5').numFmt, '#,##0.00');
  assert.equal(ws.getCell('D5').alignment?.horizontal, 'right');
  assert.equal(ws.getCell('E5').value, 33250.5);
  assert.equal(ws.getCell('E5').numFmt, '#,##0.00');

  // Column widths clamped between 12 and 42
  for (let c = 1; c <= 6; c += 1) {
    const w = ws.getColumn(c).width;
    assert.ok(w >= 12 && w <= 42, `Column ${c} width ${w} should be within [12, 42]`);
  }

  // Row 8: Summary Footer Row with real Excel SUM formulas
  const summaryLabel = ws.getCell('A8');
  assert.equal(summaryLabel.value, 'รวมทั้งหมด');
  assert.equal(summaryLabel.font?.bold, true);
  assert.equal(summaryLabel.fill?.fgColor?.argb, 'FFEBE1FC');

  const sumBaseCell = ws.getCell('D8');
  const sumNetCell = ws.getCell('E8');
  assert.equal(sumBaseCell.formula || sumBaseCell.value?.formula, 'SUM(D5:D7)');
  assert.equal(sumNetCell.formula || sumNetCell.value?.formula, 'SUM(E5:E7)');
  assert.equal(sumNetCell.numFmt, '#,##0.00');
  assert.equal(sumNetCell.font?.bold, true);
  // Non-summable ID column A must NOT have a SUM formula
  assert.equal(ws.getCell('A8').formula, undefined);
});

test('Wave 3: default brand color (#0284C7), explicit sumColumns, and empty rows handling', async () => {
  const buffer = await createBrandedExcelBuffer({
    title: 'รายงาน OT',
    rows: [
      { emp: 'EMP-001', hours: 4, amount: 1200 },
      { emp: 'EMP-002', hours: 6, amount: 1800 },
    ],
    columns: [
      { key: 'emp', label: 'พนักงาน' },
      { key: 'hours', label: 'ชั่วโมง' },
      { key: 'amount', label: 'จำนวนเงิน' },
    ],
    sumColumns: ['hours', 'amount'],
  });

  const wb = new WorkbookCtor();
  await wb.xlsx.load(buffer);
  const ws = wb.worksheets[0];
  assert.equal(ws.getCell('A1').fill?.fgColor?.argb, 'FF0284C7');
  assert.equal(ws.getCell('B5').numFmt, '#,##0');
  assert.equal(ws.getCell('C5').numFmt, '#,##0.00');
  assert.equal(ws.getCell('B7').formula || ws.getCell('B7').value?.formula, 'SUM(B5:B6)');
  assert.equal(ws.getCell('C7').formula || ws.getCell('C7').value?.formula, 'SUM(C5:C6)');

  // Empty rows should still produce valid Excel with frozen header & metadata
  const emptyBuffer = await createBrandedExcelBuffer({
    title: 'รายงานว่าง',
    rows: [],
    columns: [{ key: 'name', label: 'ชื่อ' }],
  });
  const wbEmpty = new WorkbookCtor();
  await wbEmpty.xlsx.load(emptyBuffer);
  const wsEmpty = wbEmpty.worksheets[0];
  assert.match(String(wsEmpty.getCell('A3').value), /จำนวน 0 รายการ/);
  assert.equal(wsEmpty.views?.[0]?.ySplit, 4);
});

test('Wave 3: exportExcel supports both legacy (rows, columns, filename) and (rows, filename, sheetName, options) and caches /api/company/public', async () => {
  const { exportExcel, clearExportCompanyProfileCache } = await import('../components/hr/exportUtils.js');

  const prevWindow = globalThis.window;
  const prevFetch = globalThis.fetch;
  let fetchCount = 0;

  try {
    clearExportCompanyProfileCache();
    globalThis.window = {};
    globalThis.fetch = async (url) => {
      if (url === '/api/company/public') {
        fetchCount += 1;
        return {
          ok: true,
          async json() {
            return { displayName: 'ACME Transport', primaryColor: '#16A34A' };
          },
        };
      }
      throw new Error(`Unexpected fetch: ${url}`);
    };

    // 1. Legacy HR caller signature: exportExcel(rows, columns, filename)
    const legacyResult = await exportExcel(
      [{ employeeId: 'EMP-01', name: 'นภา ใจงาม' }],
      [
        { key: 'employeeId', label: 'รหัสพนักงาน' },
        { key: 'name', label: 'ชื่อ' },
      ],
      'employees',
    );
    assert.equal(legacyResult.filename, 'employees.xlsx');
    assert.equal(fetchCount, 1);

    const wb1 = new WorkbookCtor();
    await wb1.xlsx.load(legacyResult.buffer);
    const ws1 = wb1.worksheets[0];
    assert.equal(ws1.getCell('A1').fill?.fgColor?.argb, 'FF16A34A');
    assert.match(String(ws1.getCell('A1').value), /ACME Transport/);
    assert.match(String(ws1.getCell('A1').value), /ทะเบียนรายชื่อพนักงาน/);

    // 2. Second call uses cached companyProfile (fetchCount stays 1) and supports (rows, filename, sheetName, options)
    const modernResult = await exportExcel(
      [{ item: 'ค่าทางด่วน', amount: 450 }],
      'custom_expenses',
      'Expenses',
      { subtitle: 'ประจำเดือนธันวาคม' },
    );
    assert.equal(modernResult.filename, 'custom_expenses.xlsx');
    assert.equal(fetchCount, 1);

    const wb2 = new WorkbookCtor();
    await wb2.xlsx.load(modernResult.buffer);
    const ws2 = wb2.worksheets[0];
    assert.equal(ws2.name, 'Expenses');
    assert.equal(ws2.getCell('A1').fill?.fgColor?.argb, 'FF16A34A');
    assert.equal(ws2.getCell('B6').formula || ws2.getCell('B6').value?.formula, 'SUM(B5:B5)');
  } finally {
    clearExportCompanyProfileCache();
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
    if (prevFetch === undefined) delete globalThis.fetch;
    else globalThis.fetch = prevFetch;
  }
});
