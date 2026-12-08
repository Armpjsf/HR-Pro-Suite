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
  const defaultTitle = REPORT_TITLES[cleanKey] || (sheetName && sheetName !== 'Report' ? sheetName : cleanKey);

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
