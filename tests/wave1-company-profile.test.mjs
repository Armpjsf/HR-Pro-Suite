import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { registerHooks } from 'node:module';
import bcrypt from 'bcryptjs';

const root = new URL('../', import.meta.url);
const fixtureURL = new URL('./support/isolated-supabase.mjs', import.meta.url).href;

registerHooks({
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

test('Wave 1: company_profiles graceful fallback (005), extended migration (20261204), export/import JSON, and /api/me + tax-cert companyProfile', async () => {
  const { database: db } = await import('./support/isolated-supabase.mjs');
  const { createToken } = await import('../lib/auth.js');
  const {
    clearTenantCompanyProfilesForTests,
    getTenantCompanyProfile,
    saveTenantCompanyProfile,
  } = await import('../lib/company.js');
  const companyRoute = await import('../app/api/hr/company-profile/route.js');
  const publicRoute = await import('../app/api/company/public/route.js');
  const taxCertRoute = await import('../app/api/me/tax-cert/route.js');
  const meRoute = await import('../app/api/me/route.js');

  const prevTenant = process.env.HR_TENANT_ID;
  try {
    clearTenantCompanyProfilesForTests();
    process.env.HR_TENANT_ID = 'tenant-wave1';

    await db.exec('create role anon;create role authenticated;create role service_role;').catch(() => {});
    for (const file of ['schema.sql', 'schema-hr.sql', ...[1, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21].map((n) => `schema-phase${n}.sql`)]) {
      await db.exec(await fs.readFile(new URL('supabase/' + file, root), 'utf8'));
    }
    // Apply 005 baseline first (before extended migration) to test graceful fallback
    await db.exec(await fs.readFile(new URL('supabase/migrations/005_company_profiles_and_snapshots.sql', root), 'utf8'));

    const hash = await bcrypt.hash('pass1234', 4);
    await db.query(
      "insert into users(id,username,password,name,role,employee_id,department,status) values('ADM-W1','adminw1',$1,'Admin Wave1','admin','EMP-0001','HR','active') on conflict (id) do nothing",
      [hash],
    );
    await db.query(
      "insert into users(id,username,password,name,role,employee_id,department,status) values('EMP-W1','empw1',$1,'Emp Wave1','employee','EMP-0002','Ops','active') on conflict (id) do nothing",
      [hash],
    );
    await db.query(
      "insert into employee_records(employee_id,position,start_date,salary,national_id,tax_id) values('EMP-0002','Driver','2025-01-01',22000,'1100100100200','1100100100200') on conflict (employee_id) do nothing",
    );

    // 1. Pre-extended-migration graceful fallback saves baseline company_profiles + legal_entities
    const preMigrationSaved = await saveTenantCompanyProfile('tenant-wave1', {
      displayName: 'Wave One Logistics',
      legalName: 'บริษัท เวฟวัน โลจิสติกส์ จำกัด',
      taxId: '0105561111111',
      address: '99 ถนนพระราม 9 กรุงเทพฯ 10310',
      primaryColor: '#16A34A',
    });
    assert.equal(preMigrationSaved.legalName, 'บริษัท เวฟวัน โลจิสติกส์ จำกัด');

    const { rows: [cpBaseline] } = await db.query("select * from company_profiles where tenant_id = 'tenant-wave1'");
    const { rows: [leBaseline] } = await db.query("select * from legal_entities where tenant_id = 'tenant-wave1'");
    assert.equal(cpBaseline.brand_name, 'Wave One Logistics');
    assert.equal(leBaseline.legal_name, 'บริษัท เวฟวัน โลจิสติกส์ จำกัด');
    assert.equal(leBaseline.tax_id, '0105561111111');

    // 2. Apply extended migration 20261204_company_profiles_extended.sql
    await db.exec(await fs.readFile(new URL('supabase/migrations/20261204_company_profiles_extended.sql', root), 'utf8'));
    clearTenantCompanyProfilesForTests();

    const adminToken = createToken({ id: 'ADM-W1', username: 'adminw1', name: 'Admin Wave1', role: 'admin', employeeId: 'EMP-0001', tenantId: 'tenant-wave1' });
    const empToken = createToken({ id: 'EMP-W1', username: 'empw1', name: 'Emp Wave1', role: 'employee', employeeId: 'EMP-0002', tenantId: 'tenant-wave1' });

    // Reject invalid hex color and unsafe SVG data URL
    const badColorRes = await companyRoute.PATCH(new Request('http://localhost/api/hr/company-profile', {
      method: 'PATCH',
      headers: { cookie: `hr-token=${adminToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ primaryColor: 'not-a-color' }),
    }));
    assert.equal(badColorRes.status, 400);

    const badSvgRes = await companyRoute.PATCH(new Request('http://localhost/api/hr/company-profile', {
      method: 'PATCH',
      headers: { cookie: `hr-token=${adminToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ signatureUrl: 'data:image/svg+xml;utf8,<svg><script>alert(1)</script></svg>' }),
    }));
    assert.equal(badSvgRes.status, 400);

    // Valid PATCH with extended fields
    const patchRes = await companyRoute.PATCH(new Request('http://localhost/api/hr/company-profile', {
      method: 'PATCH',
      headers: { cookie: `hr-token=${adminToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        displayName: 'Wave One Fleet',
        legalName: 'บริษัท เวฟวัน ฟลีท จำกัด',
        nameEn: 'Wave One Fleet Co., Ltd.',
        taxId: '0105562222222',
        taxBranchCode: '00001',
        address: '123 ถนนสุขุมวิท กรุงเทพฯ 10110',
        phone: '02-555-0199',
        email: 'hr@waveone.example',
        website: 'https://waveone.example',
        primaryColor: '#7C3AED',
        accentColor: '#0F2942',
        logoLightUrl: 'https://cdn.example.com/wave-logo.png',
        signatureUrl: 'https://cdn.example.com/wave-sig.png',
        stampUrl: 'https://cdn.example.com/wave-stamp.png',
        bankName: 'ธนาคารกสิกรไทย',
        bankAccountNo: '001-2-34567-8',
        bankAccountName: 'บจก. เวฟวัน ฟลีท',
        signatoryName: 'นายทดสอบ ระบบ',
        signatoryTitle: 'กรรมการผู้จัดการ',
        docPrefixPayslip: 'WVSLIP-',
        docPrefixCert: 'WVCERT-',
        docFooterNote: 'เอกสารอิเล็กทรอนิกส์ Wave One',
      }),
    }));
    assert.equal(patchRes.status, 200);
    const patchJson = await patchRes.json();
    assert.equal(patchJson.profile.accentColor, '#0F2942');
    assert.equal(patchJson.profile.docPrefixPayslip, 'WVSLIP-');
    assert.equal(patchJson.profile.docPrefixCert, 'WVCERT-');

    // Clear in-memory cache and re-read from PostgreSQL to verify persistence
    clearTenantCompanyProfilesForTests();
    const fromDb = await getTenantCompanyProfile('tenant-wave1');
    assert.equal(fromDb.legalName, 'บริษัท เวฟวัน ฟลีท จำกัด');
    assert.equal(fromDb.accentColor, '#0F2942');
    assert.equal(fromDb.signatureUrl, 'https://cdn.example.com/wave-sig.png');
    assert.equal(fromDb.stampUrl, 'https://cdn.example.com/wave-stamp.png');
    assert.equal(fromDb.docPrefixPayslip, 'WVSLIP-');
    assert.equal(fromDb.docPrefixCert, 'WVCERT-');
    assert.equal(fromDb.docFooterNote, 'เอกสารอิเล็กทรอนิกส์ Wave One');

    // Export JSON download + Import JSON envelope via POST
    const exportRes = await companyRoute.GET(new Request('http://localhost/api/hr/company-profile?download=1', {
      headers: { cookie: `hr-token=${adminToken}` },
    }));
    assert.equal(exportRes.status, 200);
    assert.match(exportRes.headers.get('content-disposition') || '', /attachment; filename="company-profile-tenant-wave1\.json"/);
    const exportedJson = await exportRes.json();
    assert.equal(exportedJson.schemaVersion, 1);
    assert.equal(exportedJson.profile.legalName, 'บริษัท เวฟวัน ฟลีท จำกัด');

    const importRes = await companyRoute.POST(new Request('http://localhost/api/hr/company-profile', {
      method: 'POST',
      headers: { cookie: `hr-token=${adminToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        ...exportedJson,
        profile: { ...exportedJson.profile, tenantId: 'spoofed-tenant', docFooterNote: 'Imported Note' },
      }),
    }));
    assert.equal(importRes.status, 200);
    const importedJson = await importRes.json();
    assert.equal(importedJson.profile.tenantId, 'tenant-wave1');
    assert.equal(importedJson.profile.docFooterNote, 'Imported Note');

    // Public brand includes accentColor but excludes sensitive fields
    const pubRes = await publicRoute.GET();
    const pubJson = await pubRes.json();
    assert.equal(pubJson.accentColor, '#0F2942');
    assert.equal('signatureUrl' in pubJson, false);
    assert.equal('stampUrl' in pubJson, false);
    assert.equal('taxId' in pubJson, false);

    // /api/me and /api/me/tax-cert include companyProfile without bankAccountNo
    const meRes = await meRoute.GET(new Request('http://localhost/api/me', {
      headers: { cookie: `hr-token=${empToken}` },
    }));
    assert.equal(meRes.status, 200);
    const meJson = await meRes.json();
    assert.equal(meJson.companyProfile.legalName, 'บริษัท เวฟวัน ฟลีท จำกัด');
    assert.equal(meJson.companyProfile.taxId, '0105562222222');
    assert.equal(meJson.companyProfile.docPrefixPayslip, 'WVSLIP-');
    assert.equal('bankAccountNo' in meJson.companyProfile, false);

    const taxCertRes = await taxCertRoute.GET(new Request('http://localhost/api/me/tax-cert?year=2569', {
      headers: { cookie: `hr-token=${empToken}` },
    }));
    assert.equal(taxCertRes.status, 200);
    const taxCertJson = await taxCertRes.json();
    assert.equal(taxCertJson.companyProfile.legalName, 'บริษัท เวฟวัน ฟลีท จำกัด');
    assert.equal(taxCertJson.companyProfile.taxId, '0105562222222');
    assert.equal(taxCertJson.companyProfile.signatureUrl, 'https://cdn.example.com/wave-sig.png');
    assert.equal('bankAccountNo' in taxCertJson.companyProfile, false);
  } finally {
    clearTenantCompanyProfilesForTests();
    if (prevTenant === undefined) delete process.env.HR_TENANT_ID;
    else process.env.HR_TENANT_ID = prevTenant;
  }
});
