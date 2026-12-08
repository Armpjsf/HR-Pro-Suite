import ExcelJS from 'exceljs';

const DEFAULT_PRIMARY = '#0284C7';
const HEADER_BG_ARGB = 'FF0F172A';
const WHITE_ARGB = 'FFFFFFFF';
const ZEBRA_EVEN_ARGB = 'FFFFFFFF';
const ZEBRA_ODD_ARGB = 'FFF8FAFC';
const BORDER_GRAY_ARGB = 'FFE2E8F0';
const METADATA_TEXT_ARGB = 'FF1E293B';
const BODY_TEXT_ARGB = 'FF0F172A';
const SUMMARY_BORDER_TOP_ARGB = 'FF94A3B8';
const SUMMARY_BORDER_BOTTOM_ARGB = 'FF0F172A';
const FONT_FAMILY = 'Sarabun';

const NON_SUMMABLE_KEY_RE =
  /(^id$|_id$|Id$|code$|Code$|phone|tel|tax_id|national_id|sso_number|bank_account|year|month|period|rate|percent|progress|days_per_week|order|sort|version)/i;
const NON_SUMMABLE_LABEL_RE =
  /(รหัส|เลขที่|เลขประจำตัว|เลขประกันสังคม|เบอร์|โทร|ปี|งวด|เรท|อัตรา|เปอร์เซ็นต์|%)/i;
const SUMMABLE_HINT_RE =
  /(salary|pay|bonus|reimburse|tax|sso|deduction|net|amount|total|budget|price|cost|fee|allowance|wage|income|balance|hours|qty|count|contribution|เงิน|บาท|สุทธิ|โบนัส|ภาษี|ปกส|สมทบ|หัก|งบ|ชั่วโมง|จำนวน|ยอด|ค่า)/i;
const MONEY_HINT_RE =
  /(salary|pay|bonus|reimburse|tax|sso|deduction|net|amount|total|budget|price|cost|fee|allowance|wage|income|contribution|เงิน|บาท|สุทธิ|โบนัส|ภาษี|ปกส|สมทบ|หัก|งบ|ค่า)/i;

const WEEKDAY_LABELS = {
  0: 'อาทิตย์',
  1: 'จันทร์',
  2: 'อังคาร',
  3: 'พุธ',
  4: 'พฤหัส',
  5: 'ศุกร์',
  6: 'เสาร์',
};

function getWorkbookCtor() {
  return ExcelJS?.Workbook || ExcelJS?.default?.Workbook;
}

export function normalizeHexColor(input, fallback = DEFAULT_PRIMARY) {
  const raw = String(input || '').trim();
  const match = raw.match(/^#?([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/);
  if (!match) {
    return fallback === DEFAULT_PRIMARY
      ? { hex6: '0284C7', argb: 'FF0284C7', r: 2, g: 132, b: 199 }
      : normalizeHexColor(fallback, DEFAULT_PRIMARY);
  }
  let hex = match[1].toUpperCase();
  if (hex.length === 3) {
    hex = hex
      .split('')
      .map((ch) => ch + ch)
      .join('');
  }
  return {
    hex6: hex,
    argb: `FF${hex}`,
    r: parseInt(hex.slice(0, 2), 16),
    g: parseInt(hex.slice(2, 4), 16),
    b: parseInt(hex.slice(4, 6), 16),
  };
}

function mixWithWhiteArgb(rgb, whiteRatio = 0.88) {
  const ratio = Math.min(1, Math.max(0, whiteRatio));
  const primaryRatio = 1 - ratio;
  const r = Math.round(rgb.r * primaryRatio + 255 * ratio);
  const g = Math.round(rgb.g * primaryRatio + 255 * ratio);
  const b = Math.round(rgb.b * primaryRatio + 255 * ratio);
  const toHex = (n) => n.toString(16).padStart(2, '0').toUpperCase();
  return `FF${toHex(r)}${toHex(g)}${toHex(b)}`;
}

export function sanitizeSheetName(name, fallback = 'Report') {
  const cleaned = String(name || '')
    .replace(/[\\/*?:[\]]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const base = cleaned || fallback;
  return base.slice(0, 31);
}

export function colIndexToLetter(colNumber) {
  let num = colNumber;
  let letter = '';
  while (num > 0) {
    const rem = (num - 1) % 26;
    letter = String.fromCharCode(65 + rem) + letter;
    num = Math.floor((num - 1) / 26);
  }
  return letter || 'A';
}

function reactNodeToText(node) {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) {
    return node.map(reactNodeToText).filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
  }
  if (typeof node === 'object' && node.props) {
    return reactNodeToText(node.props.children);
  }
  return String(node);
}

function formatWeekdaysText(value) {
  const days = String(value || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (days.length === 0) return '-';
  return days.map((d) => WEEKDAY_LABELS[d] || d).join(', ');
}

function normalizeColumns(columns, rows) {
  if (Array.isArray(columns) && columns.length > 0) {
    return columns.map((col, idx) =>
      typeof col === 'string'
        ? { key: col, label: col }
        : { ...col, key: col.key ?? `col_${idx}`, label: col.label ?? col.key ?? `Column ${idx + 1}` },
    );
  }
  const keys = [];
  const seen = new Set();
  for (const row of rows) {
    if (row && typeof row === 'object') {
      for (const k of Object.keys(row)) {
        if (!seen.has(k)) {
          seen.add(k);
          keys.push(k);
        }
      }
    }
  }
  if (keys.length === 0) {
    return [{ key: 'info', label: 'ข้อมูล' }];
  }
  return keys.map((k) => ({ key: k, label: k }));
}

function isFormattedNumericMirror(text) {
  if (!text) return false;
  return /^[+-]?\s*[\d,]+(\.\d+)?\s*(฿|บาท|THB)?$/i.test(text.trim());
}

function resolveCellValue(row, col, forceNumeric = false) {
  const raw = row?.[col.key];

  if (col.badgeLabels && raw !== undefined && raw !== null && col.badgeLabels[raw] !== undefined) {
    return col.badgeLabels[raw];
  }
  if (col.type === 'weekdays') {
    return formatWeekdaysText(raw);
  }

  if (forceNumeric) {
    if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
    if (typeof raw === 'string' && raw.trim() !== '') {
      const parsed = Number(raw.replace(/,/g, ''));
      if (Number.isFinite(parsed)) return parsed;
    }
  }

  if (typeof raw === 'number' && Number.isFinite(raw)) {
    if (typeof col.format === 'function') {
      const formattedText = reactNodeToText(col.format(raw, row));
      if (formattedText && !isFormattedNumericMirror(formattedText)) {
        return formattedText;
      }
    }
    return raw;
  }

  if (typeof col.format === 'function') {
    const formatted = col.format(raw, row);
    const text = reactNodeToText(formatted);
    return text === '' ? '-' : text;
  }

  if (typeof raw === 'string' && raw.trim() !== '') {
    const looksLikeSummableNumeric =
      (col.isNumeric || SUMMABLE_HINT_RE.test(`${col.key} ${col.label}`)) &&
      !NON_SUMMABLE_KEY_RE.test(String(col.key || '')) &&
      !NON_SUMMABLE_LABEL_RE.test(String(col.label || ''));
    if (looksLikeSummableNumeric && /^-?\d+(\.\d+)?$/.test(raw.trim())) {
      const parsed = Number(raw);
      if (Number.isFinite(parsed)) return parsed;
    }
  }

  if (raw === null || raw === undefined || raw === '') return '-';
  if (typeof raw === 'boolean') return raw ? 'ใช่' : 'ไม่ใช่';
  return raw;
}

function detectColumnMeta(columns, resolvedRows, explicitSumColumns) {
  const explicitSet = Array.isArray(explicitSumColumns)
    ? new Set(explicitSumColumns.map((item) => String(item)))
    : null;

  return columns.map((col, colIdx) => {
    const keyStr = String(col.key || '');
    const labelStr = String(col.label || '');
    const values = resolvedRows.map((r) => r[colIdx]);
    const numericValues = values.filter((v) => typeof v === 'number' && Number.isFinite(v));
    const hasNumeric = numericValues.length > 0;
    const allNonEmptyNumeric =
      hasNumeric &&
      values.every((v) => (typeof v === 'number' && Number.isFinite(v)) || v === '-' || v === '' || v == null);

    const isExplicitSum = explicitSet
      ? explicitSet.has(keyStr) || explicitSet.has(labelStr) || explicitSet.has(String(colIdx))
      : false;

    const isNonSummableId =
      NON_SUMMABLE_KEY_RE.test(keyStr) || NON_SUMMABLE_LABEL_RE.test(labelStr);
    const hasSummableHint = SUMMABLE_HINT_RE.test(`${keyStr} ${labelStr}`);
    const hasMoneyHint = MONEY_HINT_RE.test(`${keyStr} ${labelStr}`);

    const shouldSum = explicitSet
      ? isExplicitSum
      : Boolean(col.sum) || (!isNonSummableId && hasNumeric && (hasSummableHint || allNonEmptyNumeric));

    const isNumericCol = isExplicitSum || Boolean(col.isNumeric) || (hasNumeric && allNonEmptyNumeric);
    const hasDecimals = numericValues.some((n) => !Number.isInteger(n));
    const numFmt = col.numFmt || (hasMoneyHint || hasDecimals ? '#,##0.00' : '#,##0');

    return {
      col,
      colIdx,
      shouldSum,
      isNumericCol,
      numFmt,
    };
  });
}

function formatThaiReportDate(date = new Date()) {
  try {
    return `${date.toLocaleString('th-TH', {
      timeZone: 'Asia/Bangkok',
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    })} น.`;
  } catch {
    return date.toISOString().slice(0, 16).replace('T', ' ');
  }
}

function estimateDisplayLength(value, numFmt) {
  if (value === null || value === undefined) return 0;
  if (typeof value === 'number' && Number.isFinite(value)) {
    const decimals = numFmt && numFmt.includes('.00') ? 2 : 0;
    return value.toLocaleString('en-US', {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    }).length;
  }
  const str = String(value);
  // Combining Thai marks have zero glyph width; count base characters fairly
  return str.replace(/[\u0E31\u0E34-\u0E3A\u0E47-\u0E4E]/g, '').length;
}

const THIN_CELL_BORDER = {
  top: { style: 'thin', color: { argb: BORDER_GRAY_ARGB } },
  left: { style: 'thin', color: { argb: BORDER_GRAY_ARGB } },
  bottom: { style: 'thin', color: { argb: BORDER_GRAY_ARGB } },
  right: { style: 'thin', color: { argb: BORDER_GRAY_ARGB } },
};

/**
 * สร้าง Buffer ของไฟล์ Excel ดีไซน์ Modern Executive พร้อมแบรนด์บริษัท
 */
export async function createBrandedExcelBuffer({
  title = 'รายงานข้อมูล HR',
  subtitle = '',
  sheetName = 'Report',
  rows = [],
  columns,
  companyProfile = {},
  sumColumns,
} = {}) {
  const safeRows = Array.isArray(rows) ? rows : [];
  const normalizedCols = normalizeColumns(columns, safeRows);
  const colCount = normalizedCols.length;

  const WorkbookCtor = getWorkbookCtor();
  const workbook = new WorkbookCtor();
  const companyName = String(
    companyProfile?.legalName || companyProfile?.displayName || companyProfile?.name || 'HR Pro Suite',
  ).trim();

  workbook.creator = companyName;
  workbook.created = new Date();

  const ws = workbook.addWorksheet(sanitizeSheetName(sheetName, 'Report'));
  const primaryRgb = normalizeHexColor(companyProfile?.primaryColor, DEFAULT_PRIMARY);
  const metaTintArgb = mixWithWhiteArgb(primaryRgb, 0.88);
  const summaryTintArgb = mixWithWhiteArgb(primaryRgb, 0.85);

  // Resolve values first so numeric detection & auto-fit work accurately
  const explicitSet = Array.isArray(sumColumns) ? new Set(sumColumns.map(String)) : null;
  const resolvedRows = safeRows.map((row) =>
    normalizedCols.map((col, idx) => {
      const forced = explicitSet
        ? explicitSet.has(String(col.key)) || explicitSet.has(String(col.label)) || explicitSet.has(String(idx))
        : false;
      return resolveCellValue(row, col, forced);
    }),
  );

  const colMeta = detectColumnMeta(normalizedCols, resolvedRows, sumColumns);

  // Row 1-2: Title Banner
  const cleanTitle = String(title || '').trim() || 'รายงานข้อมูล HR';
  const bannerText = cleanTitle.includes(companyName) ? cleanTitle : `${companyName} — ${cleanTitle}`;
  ws.mergeCells(1, 1, 2, colCount);
  const bannerCell = ws.getCell(1, 1);
  bannerCell.value = bannerText;
  bannerCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: primaryRgb.argb } };
  bannerCell.font = { name: FONT_FAMILY, size: 14, bold: true, color: { argb: WHITE_ARGB } };
  bannerCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1, wrapText: true };
  ws.getRow(1).height = 22;
  ws.getRow(2).height = 22;

  // Row 3: Metadata Strip
  ws.mergeCells(3, 1, 3, colCount);
  const metaParts = [];
  if (subtitle) metaParts.push(String(subtitle).trim());
  metaParts.push(`ออกรายงาน: ${formatThaiReportDate()}`);
  metaParts.push(`จำนวน ${safeRows.length.toLocaleString('th-TH')} รายการ`);
  const metaCell = ws.getCell(3, 1);
  metaCell.value = metaParts.join('   |   ');
  metaCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: metaTintArgb } };
  metaCell.font = { name: FONT_FAMILY, size: 10, color: { argb: METADATA_TEXT_ARGB } };
  metaCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  metaCell.border = {
    bottom: { style: 'thin', color: { argb: primaryRgb.argb } },
  };
  ws.getRow(3).height = 22;

  // Row 4: Table Header
  const headerRowNumber = 4;
  const headerRow = ws.getRow(headerRowNumber);
  headerRow.height = 26;
  colMeta.forEach(({ col, isNumericCol }, idx) => {
    const cell = headerRow.getCell(idx + 1);
    cell.value = col.label || col.key;
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: HEADER_BG_ARGB } };
    cell.font = { name: FONT_FAMILY, size: 11, bold: true, color: { argb: WHITE_ARGB } };
    cell.alignment = {
      vertical: 'middle',
      horizontal: isNumericCol ? 'right' : 'left',
      wrapText: true,
    };
    cell.border = THIN_CELL_BORDER;
  });

  // Freeze Header Row & Enable Auto-Filter
  ws.views = [{ state: 'frozen', ySplit: headerRowNumber }];
  const firstDataRow = headerRowNumber + 1;
  const lastDataRow = safeRows.length > 0 ? headerRowNumber + safeRows.length : headerRowNumber;
  ws.autoFilter = {
    from: { row: headerRowNumber, column: 1 },
    to: { row: lastDataRow, column: colCount },
  };

  // Data Rows with Zebra Striping
  resolvedRows.forEach((rowValues, rIdx) => {
    const excelRow = ws.getRow(firstDataRow + rIdx);
    excelRow.height = 21;
    const bgArgb = rIdx % 2 === 0 ? ZEBRA_EVEN_ARGB : ZEBRA_ODD_ARGB;

    rowValues.forEach((val, cIdx) => {
      const meta = colMeta[cIdx];
      const cell = excelRow.getCell(cIdx + 1);
      cell.value = val;
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bgArgb } };
      cell.font = { name: FONT_FAMILY, size: 10.5, color: { argb: BODY_TEXT_ARGB } };
      cell.border = THIN_CELL_BORDER;

      const isNumber = typeof val === 'number' && Number.isFinite(val);
      cell.alignment = {
        vertical: 'middle',
        horizontal: isNumber || meta.isNumericCol ? 'right' : (meta.col.align || 'left'),
      };
      if (isNumber) {
        cell.numFmt = meta.numFmt;
      }
    });
  });

  // Summary Footer Row
  const sumCols = colMeta.filter((m) => m.shouldSum);
  if (safeRows.length > 0 && sumCols.length > 0) {
    const summaryRowNumber = lastDataRow + 1;
    const summaryRow = ws.getRow(summaryRowNumber);
    summaryRow.height = 24;
    const firstNonSumIdx = colMeta.findIndex((m) => !m.shouldSum);

    colMeta.forEach((meta, cIdx) => {
      const cell = summaryRow.getCell(cIdx + 1);
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: summaryTintArgb } };
      cell.font = { name: FONT_FAMILY, size: 11, bold: true, color: { argb: BODY_TEXT_ARGB } };
      cell.border = {
        top: { style: 'thin', color: { argb: SUMMARY_BORDER_TOP_ARGB } },
        left: { style: 'thin', color: { argb: BORDER_GRAY_ARGB } },
        right: { style: 'thin', color: { argb: BORDER_GRAY_ARGB } },
        bottom: { style: 'double', color: { argb: SUMMARY_BORDER_BOTTOM_ARGB } },
      };

      if (meta.shouldSum) {
        const colLetter = colIndexToLetter(cIdx + 1);
        cell.value = { formula: `SUM(${colLetter}${firstDataRow}:${colLetter}${lastDataRow})` };
        cell.numFmt = meta.numFmt;
        cell.alignment = { vertical: 'middle', horizontal: 'right' };
      } else if (cIdx === firstNonSumIdx) {
        cell.value = 'รวมทั้งหมด';
        cell.alignment = { vertical: 'middle', horizontal: 'left' };
      } else {
        cell.value = '';
        cell.alignment = { vertical: 'middle', horizontal: 'left' };
      }
    });
  }

  // Auto-fit column widths (min 12, max 42)
  colMeta.forEach((meta, cIdx) => {
    const headerLen = estimateDisplayLength(meta.col.label || meta.col.key) + 4;
    let maxLen = headerLen;
    for (const rowValues of resolvedRows) {
      const len = estimateDisplayLength(rowValues[cIdx], meta.numFmt);
      if (len > maxLen) maxLen = len;
    }
    if (meta.shouldSum) {
      const sumTotal = resolvedRows.reduce(
        (acc, r) => acc + (typeof r[cIdx] === 'number' && Number.isFinite(r[cIdx]) ? r[cIdx] : 0),
        0,
      );
      const sumLen = estimateDisplayLength(sumTotal, meta.numFmt) + 2;
      if (sumLen > maxLen) maxLen = sumLen;
    }
    ws.getColumn(cIdx + 1).width = Math.max(12, Math.min(42, maxLen + 3));
  });

  return workbook.xlsx.writeBuffer();
}

/**
 * สร้างและดาวน์โหลดไฟล์ Excel แบรนด์บริษัทใน Browser
 */
export async function downloadBrandedExcel({
  filename = 'export',
  title,
  subtitle = '',
  sheetName = 'Report',
  rows = [],
  columns,
  companyProfile = {},
  sumColumns,
} = {}) {
  const safeName = String(filename || 'export').replace(/\.xlsx$/i, '');
  const finalFilename = `${safeName}.xlsx`;

  const buffer = await createBrandedExcelBuffer({
    title: title || safeName,
    subtitle,
    sheetName,
    rows,
    columns,
    companyProfile,
    sumColumns,
  });

  if (typeof document !== 'undefined' && typeof Blob !== 'undefined') {
    const blob = new Blob([buffer], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = finalFilename;
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return { filename: finalFilename, buffer };
}
