'use client';

import { downloadBrandedExcel } from '@/lib/branded-excel';

const REPORT_TITLES = {
  employees: 'ทะเบียนรายชื่อพนักงาน',
  payroll_slips: 'รายงานเงินเดือนพนักงาน',
  expense_claims: 'รายงานการเบิกค่าใช้จ่าย',
  ot_records: 'รายงานการทำงานล่วงเวลา (OT)',
  social_security: 'รายงานข้อมูลประกันสังคม',
  leave_requests: 'รายงานการลางาน',
  leave_types: 'ข้อมูลประเภทการลา',
  time_records: 'รายงานบันทึกเวลาเข้า-ออกงาน',
  shifts: 'รายงานตารางกะการทำงานรายวัน',
  shift_patterns: 'ข้อมูลรูปแบบกะการทำงาน',
  benefits_loans: 'รายงานสวัสดิการและเงินกู้',
  evaluations: 'รายงานการประเมินผลงาน',
  okrs: 'รายงานเป้าหมาย OKRs',
  onboarding: 'รายงานติดตามการรับพนักงานใหม่ (Onboarding)',
  trainings: 'รายงานหลักสูตรอบรม',
  company_trips: 'รายงานทริปและกิจกรรมบริษัท',
  job_openings: 'รายงานตำแหน่งงานที่เปิดรับสมัคร',
  applicants: 'รายงานรายชื่อผู้สมัครงาน',
  announcements: 'รายงานประกาศบริษัท',
  branches: 'ข้อมูลสาขา',
  departments: 'ข้อมูลแผนก',
  positions: 'ข้อมูลตำแหน่งงาน',
  holidays: 'รายงานวันหยุดประจำปี',
  meeting_rooms: 'ข้อมูลห้องประชุม',
  room_bookings: 'รายงานการจองห้องประชุม',
  document_requests: 'รายงานคำขอเอกสารรับรอง',
  assets: 'ทะเบียนทรัพย์สินบริษัท',
  asset_requests: 'รายงานคำขอเบิก/คืนทรัพย์สิน',
  users: 'รายชื่อผู้ใช้งานระบบ',
  locations: 'ข้อมูลจุดปักหมุด GPS',
  peer_evaluations: 'รายงานผลประเมิน 360 องศา',
  hr_summary_report: 'รายงานสรุปภาพรวม HR',
  shifts_calendar: 'ตารางกะการทำงานรายเดือน',
};

const CACHE_TTL_MS = 60_000;
let cachedProfile = null;
let cachedAt = 0;
let inflightPromise = null;

async function fetchCachedCompanyProfile() {
  if (typeof window === 'undefined' || typeof fetch !== 'function') {
    return {};
  }
  const now = Date.now();
  if (cachedProfile && now - cachedAt < CACHE_TTL_MS) {
    return cachedProfile;
  }
  if (!inflightPromise) {
    inflightPromise = fetch('/api/company/public', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : {}))
      .then((data) => {
        if (data && typeof data === 'object') {
          cachedProfile = data;
          cachedAt = Date.now();
          return data;
        }
        return {};
      })
      .catch(() => cachedProfile || {})
      .finally(() => {
        inflightPromise = null;
      });
  }
  return inflightPromise;
}

export function clearExportCompanyProfileCache() {
  cachedProfile = null;
  cachedAt = 0;
  inflightPromise = null;
}

/**
 * Export rows เป็นไฟล์ Excel แบรนด์บริษัท (Modern Executive)
 * รองรับทั้ง signature เดิม exportExcel(rows, columns, filename, options)
 * และ exportExcel(rows, filename, sheetName, options)
 */
export async function exportExcel(rows, columnsOrFilename, filenameOrSheetName, maybeOptions) {
  const safeRows = Array.isArray(rows) ? rows : [];
  let columns;
  let filename;
  let sheetName;
  let options;

  if (Array.isArray(columnsOrFilename)) {
    columns = columnsOrFilename;
    filename = typeof filenameOrSheetName === 'string' && filenameOrSheetName ? filenameOrSheetName : 'export';
    options = maybeOptions && typeof maybeOptions === 'object' ? maybeOptions : {};
    sheetName = options.sheetName || filename;
  } else {
    filename = typeof columnsOrFilename === 'string' && columnsOrFilename ? columnsOrFilename : 'export';
    if (typeof filenameOrSheetName === 'object' && filenameOrSheetName !== null) {
      options = filenameOrSheetName;
      sheetName = options.sheetName || 'Report';
    } else {
      sheetName = typeof filenameOrSheetName === 'string' && filenameOrSheetName ? filenameOrSheetName : 'Report';
      options = maybeOptions && typeof maybeOptions === 'object' ? maybeOptions : {};
    }
    columns = options.columns;
  }

  const companyProfile = options.companyProfile || (await fetchCachedCompanyProfile());
  const cleanKey = String(filename).replace(/\.xlsx$/i, '');
  const matchedTitleKey =
    REPORT_TITLES[cleanKey]
      ? cleanKey
      : Object.keys(REPORT_TITLES)
          .sort((a, b) => b.length - a.length)
          .find((k) => cleanKey.startsWith(`${k}_`));
  const defaultTitle =
    (matchedTitleKey ? REPORT_TITLES[matchedTitleKey] : null) ||
    (sheetName && sheetName !== 'Report' ? sheetName : cleanKey);

  return downloadBrandedExcel({
    filename,
    title: options.title || defaultTitle,
    subtitle: options.subtitle || '',
    sheetName,
    rows: safeRows,
    columns,
    companyProfile,
    sumColumns: options.sumColumns,
  });
}

function sanitizeFilenamePart(value) {
  return String(value ?? '')
    .trim()
    .replace(/[\\/:*?"<>|\s]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

/**
 * สร้างชื่อไฟล์ export ที่สื่อความหมายตามตัวกรองที่ใช้งานอยู่
 */
export function buildExportFilename(baseName, filters = {}) {
  const rawBase = String(baseName || 'export').replace(/\.(xlsx|csv)$/i, '');
  const cleanBase = sanitizeFilenamePart(rawBase) || 'export';
  const f = filters && typeof filters === 'object' ? filters : {};

  const from = sanitizeFilenamePart(f.dateFrom || f.from || '');
  const to = sanitizeFilenamePart(f.dateTo || f.to || '');
  const rawPeriod = f.selectedPeriod || f.period || '';
  const period = rawPeriod && rawPeriod !== 'all' ? sanitizeFilenamePart(rawPeriod) : '';

  const rawEmp = f.selectedEmployee || f.employeeId || f.employee || '';
  const emp = rawEmp && rawEmp !== 'all' ? sanitizeFilenamePart(rawEmp) : '';
  const rawDept = f.selectedDepartment || f.department || '';
  const dept = rawDept && rawDept !== 'all' ? sanitizeFilenamePart(rawDept) : '';

  let datePart = '';
  if (from && to) datePart = `${from}_to_${to}`;
  else if (from) datePart = `from_${from}`;
  else if (to) datePart = `to_${to}`;
  else if (period) datePart = period;

  const empPart = emp || dept || '';
  return [cleanBase, datePart, empPart].filter(Boolean).join('_');
}

/**
 * สร้างคำอธิบายตัวกรองภาษาไทยสำหรับแสดงในหัวรายงานที่ส่งออก
 */
export function buildFilterSubtitle(filters = {}) {
  const f = filters && typeof filters === 'object' ? filters : {};
  const parts = [];

  const from = String(f.dateFrom || f.from || '').trim();
  const to = String(f.dateTo || f.to || '').trim();
  if (from && to) parts.push(`ช่วงวันที่ ${from} ถึง ${to}`);
  else if (from) parts.push(`ตั้งแต่ ${from}`);
  else if (to) parts.push(`ถึง ${to}`);

  const period = f.selectedPeriod || f.period;
  if (period && period !== 'all') parts.push(`งวด ${period}`);

  const emp = f.selectedEmployee || f.employeeId || f.employee;
  if (emp && emp !== 'all') {
    const empName = f.employeeName ? ` ${f.employeeName}` : '';
    parts.push(`พนักงาน: ${f.employeeLabel || `${emp}${empName}`}`);
  }

  const dept = f.selectedDepartment || f.department;
  if (dept && dept !== 'all') parts.push(`แผนก: ${dept}`);

  const branch = f.activeBranch || f.branch;
  if (branch && branch !== 'all') {
    parts.push(`สาขา: ${f.branchLabel || f.branchName || branch}`);
  }

  const status = f.statusTab || f.status;
  if (status && status !== 'all') {
    parts.push(`สถานะ: ${f.statusLabel || status}`);
  }

  if (f.search && String(f.search).trim()) {
    parts.push(`ค้นหา: ${String(f.search).trim()}`);
  }

  return parts.join(' | ');
}

/**
 * Export rows เป็นไฟล์ CSV (RFC 4180 + UTF-8 BOM เพื่อให้ Excel เปิดภาษาไทยได้ถูกต้อง)
 */
export function exportCSV(rows, columns, filename = 'export') {
  const safeRows = Array.isArray(rows) ? rows : [];
  let cols = Array.isArray(columns) && columns.length > 0 ? columns : null;
  if (!cols && safeRows.length > 0 && typeof safeRows[0] === 'object' && safeRows[0] !== null) {
    cols = Object.keys(safeRows[0]).map((k) => ({ key: k, label: k }));
  }
  cols = (cols || []).map((c, idx) =>
    typeof c === 'string'
      ? { key: c, label: c }
      : { ...c, key: c.key ?? `col_${idx}`, label: c.label || c.key || `col_${idx}` }
  );

  const escapeCsvCell = (val) => `"${String(val ?? '').replace(/"/g, '""')}"`;

  const headerLine = cols.map((c) => escapeCsvCell(c.label || c.key)).join(',');
  const dataLines = safeRows.map((row) =>
    cols
      .map((c) => {
        let val;
        if (typeof c.exportValue === 'function') {
          val = c.exportValue(row);
        } else {
          const raw = row?.[c.key];
          if (c.badgeLabels && raw !== undefined && raw !== null && c.badgeLabels[raw] !== undefined) {
            val = c.badgeLabels[raw];
          } else {
            val = raw;
          }
        }
        return escapeCsvCell(val);
      })
      .join(',')
  );

  const csvContent = `\uFEFF${[headerLine, ...dataLines].join('\r\n')}`;
  const cleanName = String(filename || 'export').replace(/\.csv$/i, '') || 'export';
  const finalFilename = `${cleanName}.csv`;

  if (typeof document !== 'undefined' && typeof Blob !== 'undefined') {
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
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

  return { filename: finalFilename, csv: csvContent };
}

/**
 * พิมพ์เป็น PDF — ใช้ print dialog ของ browser (hr.css มี @media print ซ่อน sidebar/ปุ่ม)
 */
export function printPDF() {
  window.print();
}

/**
 * Header สำหรับเรียก API พร้อม JWT token
 */
export function authHeaders(json = false) {
  return {
    ...(json ? { 'Content-Type': 'application/json' } : {}),
  };
}
