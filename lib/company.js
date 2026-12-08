import { supabase } from './supabase.js';
import { getDeploymentTenantId } from './deployment-tenant.js';

const testProfiles = new Map();
const runtimeProfiles = new Map();

const MAX_LOGO_BYTES = 2 * 1024 * 1024; // 2 MB
const ALLOWED_BRAND_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/svg+xml',
]);

function resolveTenantId(contextOrTenantId) {
  if (typeof contextOrTenantId === 'string' && contextOrTenantId.trim()) {
    return contextOrTenantId.trim();
  }
  if (contextOrTenantId && typeof contextOrTenantId === 'object' && typeof contextOrTenantId.tenantId === 'string' && contextOrTenantId.tenantId.trim()) {
    return contextOrTenantId.tenantId.trim();
  }
  return getDeploymentTenantId();
}

function defaultNeutralProfile(tenantId) {
  return {
    tenantId,
    legalEntityId: `le-${tenantId}`,
    displayName: 'HR Pro Suite',
    shortName: 'HR',
    name: 'HR Pro Suite',
    legalName: '',
    nameEn: '',
    taxId: '',
    taxBranchCode: '00000',
    address: '',
    phone: '',
    email: '',
    website: '',
    logoLightUrl: '/brand/hr-pro-logo.svg',
    logoDarkUrl: '/brand/hr-pro-logo.svg',
    logoDocumentUrl: '',
    signatureUrl: '',
    stampUrl: '',
    primaryColor: '#0284C7',
    accentColor: '#0F2942',
    supportEmail: '',
    supportPhone: '',
    productLabel: 'HR Pro Suite',
    bankName: '',
    bankAccountNo: '',
    bankAccountName: '',
    signatoryName: '',
    signatoryTitle: '',
    signatureAssetId: null,
    stampAssetId: null,
    docPrefixPayslip: 'SLIP-',
    docPrefixCert: 'CERT-',
    docFooterNote: '',
    employeeIdPrefix: 'EMP-',
    version: 1,
    setupComplete: false,
  };
}

function normalizeCompanyProfile(tenantId, raw = {}) {
  const base = defaultNeutralProfile(tenantId);
  const legalName = String(raw.legalName ?? raw.legal_name ?? raw.company_name_th ?? raw.company_name ?? '').trim();
  const displayName = String(
    raw.displayName ?? raw.display_name ?? raw.brand_name ?? raw.brandName ?? raw.name ?? (legalName || base.displayName),
  ).trim();
  const name = String(raw.name ?? raw.shortName ?? (displayName || legalName || base.name)).trim();
  const shortName = String(raw.shortName ?? raw.short_name ?? name).trim();
  const nameEn = String(raw.nameEn ?? raw.name_en ?? raw.company_name_en ?? '').trim();
  const taxId = String(raw.taxId ?? raw.tax_id ?? '').trim();
  const taxBranchCode = String(raw.taxBranchCode ?? raw.tax_branch_code ?? raw.branch_code ?? base.taxBranchCode).trim();
  const address = String(raw.address ?? raw.registered_address ?? '').trim();
  const phone = String(raw.phone ?? raw.supportPhone ?? raw.support_phone ?? '').trim();
  const email = String(raw.email ?? raw.supportEmail ?? raw.support_email ?? '').trim();
  const website = String(raw.website ?? '').trim();
  const logoLightUrl = String(raw.logoLightUrl ?? raw.logo_light_url ?? raw.logoUrl ?? raw.logo_url ?? base.logoLightUrl).trim();
  const logoDarkUrl = String(raw.logoDarkUrl ?? raw.logo_dark_url ?? logoLightUrl).trim();
  const logoDocumentUrl = String(raw.logoDocumentUrl ?? raw.logo_document_url ?? raw.logoUrl ?? raw.logo_url ?? '').trim();
  const signatureUrl = String(raw.signatureUrl ?? raw.signature_url ?? '').trim();
  const stampUrl = String(raw.stampUrl ?? raw.stamp_url ?? '').trim();
  const primaryColor = String(raw.primaryColor ?? raw.primary_color ?? base.primaryColor).trim();
  const accentColor = String(raw.accentColor ?? raw.accent_color ?? base.accentColor).trim();
  const supportEmail = String(raw.supportEmail ?? raw.support_email ?? email).trim();
  const supportPhone = String(raw.supportPhone ?? raw.support_phone ?? phone).trim();
  const productLabel = String(raw.productLabel ?? raw.product_label ?? base.productLabel).trim();
  const bankName = String(raw.bankName ?? raw.bank_name ?? '').trim();
  const bankAccountNo = String(raw.bankAccountNo ?? raw.bank_account_no ?? '').trim();
  const bankAccountName = String(raw.bankAccountName ?? raw.bank_account_name ?? '').trim();
  const signatoryName = String(raw.signatoryName ?? raw.signatory_name ?? '').trim();
  const signatoryTitle = String(raw.signatoryTitle ?? raw.signatory_title ?? '').trim();
  const signatureAssetId = raw.signatureAssetId ?? raw.signature_asset_id ?? null;
  const stampAssetId = raw.stampAssetId ?? raw.stamp_asset_id ?? null;
  const docPrefixPayslip = String(raw.docPrefixPayslip ?? raw.doc_prefix_payslip ?? base.docPrefixPayslip).trim() || base.docPrefixPayslip;
  const docPrefixCert = String(raw.docPrefixCert ?? raw.doc_prefix_cert ?? base.docPrefixCert).trim() || base.docPrefixCert;
  const docFooterNote = String(raw.docFooterNote ?? raw.doc_footer_note ?? '').trim();
  const employeeIdPrefix = String(raw.employeeIdPrefix ?? raw.employee_id_prefix ?? base.employeeIdPrefix).trim() || base.employeeIdPrefix;
  const legalEntityId = String(raw.legalEntityId ?? raw.legal_entity_id ?? raw.entity_id ?? base.legalEntityId).trim();
  const version = Number(raw.version) > 0 ? Number(raw.version) : 1;
  const setupComplete = Boolean(legalName && taxId && address);

  return {
    tenantId,
    legalEntityId,
    displayName,
    shortName,
    name,
    legalName,
    nameEn,
    taxId,
    taxBranchCode,
    address,
    phone,
    email,
    website,
    logoLightUrl,
    logoDarkUrl,
    logoDocumentUrl,
    signatureUrl,
    stampUrl,
    primaryColor,
    accentColor,
    supportEmail,
    supportPhone,
    productLabel,
    bankName,
    bankAccountNo,
    bankAccountName,
    signatoryName,
    signatoryTitle,
    signatureAssetId,
    stampAssetId,
    docPrefixPayslip,
    docPrefixCert,
    docFooterNote,
    employeeIdPrefix,
    version,
    setupComplete,
  };
}

function readEnvProfile(tenantId) {
  const rawJson = process.env.HR_COMPANY_PROFILE_JSON;
  if (!rawJson) return null;
  try {
    const parsed = JSON.parse(rawJson);
    if (!parsed || typeof parsed !== 'object') return null;
    if (parsed[tenantId] && typeof parsed[tenantId] === 'object') {
      return parsed[tenantId];
    }
    if (parsed.tenantId && parsed.tenantId !== tenantId) {
      return null;
    }
    if (!parsed.tenantId && tenantId !== getDeploymentTenantId()) {
      return null;
    }
    // Distinguish a tenant map { "tenant-alpha": { ... } } from a flat profile object
    const looksLikeProfile =
      'legalName' in parsed || 'legal_name' in parsed || 'name' in parsed || 'displayName' in parsed || 'taxId' in parsed || 'tax_id' in parsed;
    return looksLikeProfile ? parsed : null;
  } catch {
    return null;
  }
}

export function setTenantCompanyProfileForTests(tenantId, profile) {
  const key = resolveTenantId(tenantId);
  if (!profile) {
    testProfiles.delete(key);
    return null;
  }
  const normalized = normalizeCompanyProfile(key, profile);
  testProfiles.set(key, normalized);
  return normalized;
}

export function clearTenantCompanyProfilesForTests() {
  testProfiles.clear();
  runtimeProfiles.clear();
}

function isMissingColumnError(err) {
  const msg = String(err?.message || '');
  const code = String(err?.code || '');
  return code === '42703' || code === 'PGRST204' || /column\s+["'\w]+\s+.*does not exist|could not find the ['"\w]+ column/i.test(msg);
}

function isMissingRelationError(err) {
  const msg = String(err?.message || '');
  const code = String(err?.code || '');
  return code === '42P01' || code === 'PGRST205' || /relation\s+["'\w.]+\s+does not exist|could not find the table/i.test(msg);
}

function mergeDefinedFields(baseObj = {}, overrideObj = {}) {
  const out = { ...baseObj };
  for (const [k, v] of Object.entries(overrideObj || {})) {
    if (v !== undefined && v !== null && v !== '') {
      out[k] = v;
    }
  }
  return out;
}

async function syncLegalEntityRow(database, tenantId, merged, nowIso) {
  try {
    const legalEntityRow = {
      entity_id: merged.legalEntityId || `le-${tenantId}`,
      tenant_id: tenantId,
      legal_name: merged.legalName || '',
      tax_id: merged.taxId || '',
      branch_code: merged.taxBranchCode || '00000',
      registered_address: merged.address || '',
      phone: merged.phone || null,
      email: merged.email || null,
      bank_name: merged.bankName || null,
      bank_account_no: merged.bankAccountNo || null,
      bank_account_name: merged.bankAccountName || null,
      signatory_name: merged.signatoryName || null,
      signatory_title: merged.signatoryTitle || null,
      is_default: true,
      updated_at: nowIso,
    };
    const { error } = await database
      .from('legal_entities')
      .upsert(legalEntityRow, { onConflict: 'entity_id' });
    if (error && !isMissingRelationError(error) && !isMissingColumnError(error)) {
      console.warn('[company] legal_entities sync warning:', error.message);
    }
  } catch {
    // legal_entities table may not exist in baseline schema
  }
}

export async function getTenantCompanyProfile(contextOrTenantId, database = supabase) {
  const tenantId = resolveTenantId(contextOrTenantId);

  if (testProfiles.has(tenantId)) {
    return { ...testProfiles.get(tenantId) };
  }

  if (runtimeProfiles.has(tenantId)) {
    return { ...runtimeProfiles.get(tenantId) };
  }

  const envProfile = readEnvProfile(tenantId);
  if (envProfile) {
    return normalizeCompanyProfile(tenantId, envProfile);
  }

  if (database && typeof database.from === 'function') {
    let cpRow = null;
    let leRow = null;

    try {
      const { data, error } = await database
        .from('company_profiles')
        .select('*')
        .eq('tenant_id', tenantId)
        .maybeSingle();

      if (!error && data) {
        cpRow = data;
      } else if (tenantId === 'default-tenant') {
        const fallback = await database.from('company_profiles').select('*').limit(1).maybeSingle();
        if (!fallback.error && fallback.data) {
          cpRow = fallback.data;
        }
      }
    } catch {
      // company_profiles table may not exist yet in baseline schema
    }

    try {
      const { data: leData, error: leError } = await database
        .from('legal_entities')
        .select('*')
        .eq('tenant_id', tenantId)
        .order('is_default', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (!leError && leData) {
        leRow = leData;
      }
    } catch {
      // legal_entities table may not exist yet
    }

    if (cpRow || leRow) {
      return normalizeCompanyProfile(tenantId, mergeDefinedFields(leRow || {}, cpRow || {}));
    }

    try {
      const { data: wsData, error: wsError } = await database
        .from('work_settings')
        .select('*')
        .eq('id', 1)
        .maybeSingle();

      if (!wsError && wsData) {
        const embedded = wsData.company_profile
          ? (typeof wsData.company_profile === 'string' ? JSON.parse(wsData.company_profile) : wsData.company_profile)
          : (wsData.legal_name || wsData.company_name ? wsData : null);
        if (embedded && (!embedded.tenant_id || embedded.tenant_id === tenantId)) {
          return normalizeCompanyProfile(tenantId, embedded);
        }
      }
    } catch {
      // Ignore if work_settings has no company columns
    }
  }

  return defaultNeutralProfile(tenantId);
}

export async function saveTenantCompanyProfile(contextOrTenantId, patch = {}, database = supabase) {
  const tenantId = resolveTenantId(contextOrTenantId);
  const current = await getTenantCompanyProfile(tenantId, database);
  const nextVersion = (Number(current.version) || 1) + 1;
  const merged = normalizeCompanyProfile(tenantId, {
    ...current,
    ...patch,
    tenantId,
    version: nextVersion,
  });

  if (database && typeof database.from === 'function') {
    const nowIso = new Date().toISOString();
    const fullRow = {
      tenant_id: tenantId,
      legal_entity_id: merged.legalEntityId,
      brand_name: merged.displayName || merged.name || 'HR Pro Suite',
      display_name: merged.displayName,
      short_name: merged.shortName,
      legal_name: merged.legalName,
      name_en: merged.nameEn,
      tax_id: merged.taxId,
      tax_branch_code: merged.taxBranchCode,
      address: merged.address,
      phone: merged.phone,
      email: merged.email,
      website: merged.website,
      logo_url: merged.logoLightUrl || merged.logoDocumentUrl || null,
      logo_light_url: merged.logoLightUrl,
      logo_dark_url: merged.logoDarkUrl,
      logo_document_url: merged.logoDocumentUrl,
      signature_url: merged.signatureUrl,
      stamp_url: merged.stampUrl,
      primary_color: merged.primaryColor,
      accent_color: merged.accentColor,
      support_email: merged.supportEmail,
      support_phone: merged.supportPhone,
      product_label: merged.productLabel,
      bank_name: merged.bankName,
      bank_account_no: merged.bankAccountNo,
      bank_account_name: merged.bankAccountName,
      signatory_name: merged.signatoryName,
      signatory_title: merged.signatoryTitle,
      doc_prefix_payslip: merged.docPrefixPayslip,
      doc_prefix_cert: merged.docPrefixCert,
      doc_footer_note: merged.docFooterNote,
      employee_id_prefix: merged.employeeIdPrefix,
      version: merged.version,
      updated_at: nowIso,
    };

    try {
      const { data, error } = await database
        .from('company_profiles')
        .upsert(fullRow, { onConflict: 'tenant_id' })
        .select()
        .maybeSingle();

      if (!error) {
        await syncLegalEntityRow(database, tenantId, merged, nowIso);
        const saved = normalizeCompanyProfile(tenantId, mergeDefinedFields(merged, data || {}));
        runtimeProfiles.set(tenantId, saved);
        if (testProfiles.has(tenantId)) testProfiles.set(tenantId, saved);
        return saved;
      }

      if (isMissingColumnError(error)) {
        // Graceful fallback when 20261204_company_profiles_extended.sql has not yet run on 005 baseline table
        const baselineRow = {
          tenant_id: tenantId,
          brand_name: merged.displayName || merged.name || 'HR Pro Suite',
          short_name: merged.shortName || null,
          logo_url: merged.logoLightUrl || merged.logoDocumentUrl || null,
          primary_color: merged.primaryColor || null,
          support_email: merged.supportEmail || merged.email || null,
          support_phone: merged.supportPhone || merged.phone || null,
          updated_at: nowIso,
        };
        const fallback = await database
          .from('company_profiles')
          .upsert(baselineRow, { onConflict: 'tenant_id' })
          .select()
          .maybeSingle();

        if (!fallback.error) {
          await syncLegalEntityRow(database, tenantId, merged, nowIso);
          runtimeProfiles.set(tenantId, merged);
          if (testProfiles.has(tenantId)) testProfiles.set(tenantId, merged);
          return merged;
        }
        if (!isMissingRelationError(fallback.error)) {
          throw new Error(fallback.error.message || 'Failed to save company profile');
        }
      } else if (!isMissingRelationError(error)) {
        throw new Error(error.message || 'Failed to save company profile');
      }
    } catch (err) {
      if (!isMissingRelationError(err) && !isMissingColumnError(err)) {
        throw err;
      }
    }

    await syncLegalEntityRow(database, tenantId, merged, nowIso);
  }

  runtimeProfiles.set(tenantId, merged);
  if (testProfiles.has(tenantId)) {
    testProfiles.set(tenantId, merged);
  }
  return merged;
}

/**
 * Public branding projection — NEVER exposes taxId, bankAccountNo, bankAccountName,
 * signatoryName, signatureAssetId, stampAssetId, signatureUrl, or stampUrl.
 */
export function getPublicBrandProfile(profile) {
  const tenantId = profile?.tenantId || getDeploymentTenantId();
  const base = defaultNeutralProfile(tenantId);
  const src = profile || base;
  return {
    tenantId,
    displayName: src.displayName || src.name || base.displayName,
    shortName: src.shortName || src.name || base.shortName,
    logoLightUrl: src.logoLightUrl || base.logoLightUrl,
    logoDarkUrl: src.logoDarkUrl || src.logoLightUrl || base.logoDarkUrl,
    primaryColor: src.primaryColor || base.primaryColor,
    accentColor: src.accentColor || base.accentColor,
    supportEmail: src.supportEmail || src.email || '',
    supportPhone: src.supportPhone || src.phone || '',
    productLabel: src.productLabel || base.productLabel,
  };
}

/**
 * Full legal issuer projection for authenticated HR operations and document snapshots.
 */
export function getDocumentIssuerProfile(profile) {
  const tenantId = profile?.tenantId || getDeploymentTenantId();
  const normalized = normalizeCompanyProfile(tenantId, profile || {});
  return {
    tenantId: normalized.tenantId,
    legalEntityId: normalized.legalEntityId,
    displayName: normalized.displayName,
    shortName: normalized.shortName,
    legalName: normalized.legalName,
    nameEn: normalized.nameEn,
    name: normalized.name,
    taxId: normalized.taxId,
    taxBranchCode: normalized.taxBranchCode,
    address: normalized.address,
    phone: normalized.phone,
    email: normalized.email,
    website: normalized.website,
    primaryColor: normalized.primaryColor,
    accentColor: normalized.accentColor,
    logoLightUrl: normalized.logoLightUrl,
    logoDarkUrl: normalized.logoDarkUrl,
    logoDocumentUrl: normalized.logoDocumentUrl,
    signatureUrl: normalized.signatureUrl,
    stampUrl: normalized.stampUrl,
    productLabel: normalized.productLabel,
    bankName: normalized.bankName,
    bankAccountNo: normalized.bankAccountNo,
    bankAccountName: normalized.bankAccountName,
    signatoryName: normalized.signatoryName,
    signatoryTitle: normalized.signatoryTitle,
    docPrefixPayslip: normalized.docPrefixPayslip,
    docPrefixCert: normalized.docPrefixCert,
    docFooterNote: normalized.docFooterNote,
    employeeIdPrefix: normalized.employeeIdPrefix,
    version: normalized.version,
    setupComplete: Boolean(normalized.legalName && normalized.taxId && normalized.address),
  };
}

/**
 * Employee-safe company profile projection for Payslip / 50 ทวิ rendering.
 * Includes employer legal/tax/document identity without exposing company bank account numbers.
 */
export function getEmployeeCompanyProfile(profile) {
  const issuer = getDocumentIssuerProfile(profile);
  const { bankAccountNo: _ba, bankAccountName: _ban, bankName: _bn, ...safe } = issuer;
  return safe;
}

/**
 * Portable JSON representation for sharing company profile across HR / WMS / TMS.
 */
export function buildPortableCompanyProfile(profile) {
  const issuer = getDocumentIssuerProfile(profile);
  const { tenantId: _t, legalEntityId: _le, version: _v, setupComplete: _sc, ...portable } = issuer;
  return {
    schemaVersion: 1,
    sourceSystem: 'hr-pro-suite',
    exportedAt: new Date().toISOString(),
    profile: portable,
  };
}

export function validateBrandAssetUpload({ mimeType, sizeBytes, svgText } = {}) {
  const normalizedMime = String(mimeType || '').trim().toLowerCase();
  if (!ALLOWED_BRAND_MIMES.has(normalizedMime)) {
    return {
      valid: false,
      error: 'รองรับเฉพาะไฟล์ PNG, JPEG, WebP หรือ SVG เท่านั้น',
    };
  }

  const size = Number(sizeBytes);
  if (!Number.isFinite(size) || size <= 0) {
    return { valid: false, error: 'ขนาดไฟล์ไม่ถูกต้อง' };
  }
  if (size > MAX_LOGO_BYTES) {
    return { valid: false, error: 'ขนาดไฟล์โลโก้ต้องไม่เกิน 2 MB' };
  }

  if (normalizedMime === 'image/svg+xml') {
    const rawSvg = String(svgText || '');
    if (!/<svg[\s>]/i.test(rawSvg)) {
      return { valid: false, error: 'ไฟล์ SVG ไม่ถูกต้อง' };
    }
    const unsafePatterns = [
      /<script\b/i,
      /\bonload\s*=/i,
      /\bonerror\s*=/i,
      /\bon[a-z]+\s*=/i,
      /javascript\s*:/i,
      /<foreignobject\b/i,
    ];
    if (unsafePatterns.some((re) => re.test(rawSvg))) {
      return {
        valid: false,
        error: 'SVG มีสคริปต์หรือแท็กที่ไม่ปลอดภัย (<script>, event handler, javascript:, foreignObject)',
      };
    }
    return { valid: true, mimeType: normalizedMime, sanitizedSvg: rawSvg.trim() };
  }

  return { valid: true, mimeType: normalizedMime };
}

function getSyncCompanyProfile() {
  const tenantId = getDeploymentTenantId();
  if (testProfiles.has(tenantId)) return testProfiles.get(tenantId);
  if (runtimeProfiles.has(tenantId)) return runtimeProfiles.get(tenantId);
  const envProfile = readEnvProfile(tenantId);
  if (envProfile) return normalizeCompanyProfile(tenantId, envProfile);
  return defaultNeutralProfile(tenantId);
}

// Backward-compatible dynamic proxy for legacy callers importing { COMPANY }
export const COMPANY = new Proxy({}, {
  get(_target, prop) {
    return getSyncCompanyProfile()[prop];
  },
  ownKeys() {
    return Reflect.ownKeys(getSyncCompanyProfile());
  },
  getOwnPropertyDescriptor(_target, prop) {
    const profile = getSyncCompanyProfile();
    if (prop in profile) {
      return { enumerable: true, configurable: true, value: profile[prop] };
    }
    return undefined;
  },
});
