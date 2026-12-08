import test from 'node:test';
import assert from 'node:assert/strict';
import {
  branchCodeToLabel,
  branchLabelToCode,
  normalizePortableCompanyProfile,
} from '../lib/company-profile-portable.js';

// Shapes copied from each system's real Export JSON (keep identical across HR / WMS / TMS tests).
const HR_EXPORT = {
  schemaVersion: 1,
  sourceSystem: 'hr-pro-suite',
  exportedAt: '2026-12-08T00:00:00.000Z',
  profile: {
    displayName: 'HR Pro Suite',
    shortName: 'HR',
    productLabel: 'HR Pro Suite',
    legalName: 'บริษัท ทดสอบ จำกัด',
    nameEn: 'Test Co., Ltd.',
    taxId: '0105500000001',
    taxBranchCode: '00000',
    address: '1 ถนนทดสอบ',
    phone: '02-000-0000',
    email: 'hr@example.com',
    website: 'https://example.com',
    primaryColor: '#0284C7',
    accentColor: '#0F2942',
    logoLightUrl: '/brand/hr-pro-logo.svg',
    logoDarkUrl: '/brand/hr-pro-logo.svg',
    logoDocumentUrl: 'https://cdn.example.com/logo.png',
    signatureUrl: 'sig_123.png',
    stampUrl: 'https://cdn.example.com/stamp.png',
    bankName: 'KBANK',
    bankAccountNo: '123-4-56789-0',
    bankAccountName: 'บริษัท ทดสอบ จำกัด',
    signatoryName: 'นาย ทดสอบ',
    signatoryTitle: 'กรรมการผู้จัดการ',
    docPrefixPayslip: 'SLIP-',
    docPrefixCert: 'CERT-',
    docFooterNote: 'หมายเหตุ',
    employeeIdPrefix: 'EMP-',
  },
};

const WMS_EXPORT = {
  schema: 'nexus-org-profile-v1',
  exportedAt: '2026-12-08T00:00:00.000Z',
  brand: {
    name: 'WMS 360',
    brandingLogo: 'https://cdn.example.com/logo.png',
    documentLogo: '',
    brandingColor: '#0ea5e9',
    accentColor: '#10b981',
  },
  legal: {
    legalName: 'บริษัท ทดสอบ จำกัด',
    legalNameEn: 'Test Co., Ltd.',
    taxId: '0105500000001',
    taxBranchCode: '00001',
    address: '1 ถนนทดสอบ',
    phone: '02-000-0000',
    email: 'wms@example.com',
    website: 'https://example.com',
  },
  bank: { bankName: 'KBANK', bankAccountNo: '123-4-56789-0', bankAccountName: 'บริษัท ทดสอบ จำกัด' },
  signatory: {
    signatoryName: 'นาย ทดสอบ',
    signatoryTitle: 'กรรมการผู้จัดการ',
    signatureUrl: '',
    stampUrl: '',
    docFooterNote: 'หมายเหตุ',
  },
};

const TMS_EXPORT = {
  schema: 'nexus-company-profile/v1',
  exported_at: '2026-12-08T00:00:00.000Z',
  company_name: 'บริษัท ทดสอบ จำกัด',
  company_name_en: 'Test Co., Ltd.',
  tax_id: '0105500000001',
  branch: 'สำนักงานใหญ่',
  address: '1 ถนนทดสอบ',
  phone: '02-000-0000',
  fax: '',
  email: 'tms@example.com',
  website: 'https://example.com',
  bank_name: 'KBANK',
  bank_account_name: 'บริษัท ทดสอบ จำกัด',
  bank_account_no: '123-4-56789-0',
  logo_url: 'https://cdn.example.com/logo.png',
  contact_name: 'ฝ่ายบัญชี',
  primary_color: '#2563EB',
  accent_color: '#0EA5E9',
  signatory_name: 'นาย ทดสอบ',
  signatory_title: 'กรรมการผู้จัดการ',
  signature_url: '',
  stamp_url: '',
  doc_footer_note: 'หมายเหตุ',
  invoice_notes: 'หมายเหตุ',
  doc_prefix_invoice: 'INV-',
  doc_prefix_billing: 'BN-',
  doc_prefix_voucher: 'PV-',
};

const EXPECTED_LEGAL = {
  legalName: 'บริษัท ทดสอบ จำกัด',
  legalNameEn: 'Test Co., Ltd.',
  taxId: '0105500000001',
  address: '1 ถนนทดสอบ',
  bankName: 'KBANK',
  bankAccountNo: '123-4-56789-0',
  signatoryName: 'นาย ทดสอบ',
  signatoryTitle: 'กรรมการผู้จัดการ',
  docFooterNote: 'หมายเหตุ',
};

for (const [source, file] of [['hr', HR_EXPORT], ['wms', WMS_EXPORT], ['tms', TMS_EXPORT]]) {
  test(`portable profile: reads legal entity, bank and signatory from a ${source} export`, () => {
    const res = normalizePortableCompanyProfile(file, 'hr');
    assert.equal(res.source, source);
    for (const [k, v] of Object.entries(EXPECTED_LEGAL)) assert.equal(res.profile[k], v, k);
    assert.match(res.profile.primaryColor, /^#[0-9a-f]{6}$/i);
  });
}

test('portable profile: maps tax branch codes from every shape', () => {
  assert.equal(normalizePortableCompanyProfile(HR_EXPORT, 'tms').profile.taxBranchCode, '00000');
  assert.equal(normalizePortableCompanyProfile(WMS_EXPORT, 'tms').profile.taxBranchCode, '00001');
  assert.equal(normalizePortableCompanyProfile(TMS_EXPORT, 'hr').profile.taxBranchCode, '00000');
  assert.equal(branchLabelToCode('สาขา 00002'), '00002');
  assert.equal(branchLabelToCode('คลังบางนา'), undefined);
  assert.equal(branchCodeToLabel('00000'), 'สำนักงานใหญ่');
});

test('portable profile: drops product display name and HR-local asset paths across systems', () => {
  const cross = normalizePortableCompanyProfile(HR_EXPORT, 'wms');
  assert.equal(cross.profile.displayName, undefined);
  assert.equal(cross.profile.logoUrl, undefined);
  assert.equal(cross.profile.signatureUrl, undefined);
  assert.equal(cross.profile.documentLogoUrl, 'https://cdn.example.com/logo.png');
  assert.deepEqual(cross.skippedAssets.sort(), ['logoUrl', 'signatureUrl']);
  const self = normalizePortableCompanyProfile(HR_EXPORT, 'hr');
  assert.equal(self.profile.displayName, 'HR Pro Suite');
  assert.equal(self.profile.signatureUrl, 'sig_123.png');
  assert.equal(normalizePortableCompanyProfile(WMS_EXPORT, 'hr').profile.displayName, undefined);
});

test('portable profile: rejects files with no profile fields and invalid tax ids', () => {
  assert.equal(normalizePortableCompanyProfile({ foo: 'bar' }, 'hr'), null);
  assert.equal(normalizePortableCompanyProfile([], 'hr'), null);
  assert.throws(() => normalizePortableCompanyProfile({ tax_id: '12345' }, 'hr'), /13 หลัก/);
});
