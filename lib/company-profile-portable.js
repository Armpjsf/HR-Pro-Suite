/**
 * Cross-system Company Profile JSON import (NEXUS Suite: HR / WMS / TMS).
 *
 * Each system exports its own shape:
 *  - HR  : { schemaVersion, sourceSystem: 'hr-pro-suite', profile: { legalName, nameEn, taxId, primaryColor, ... } }
 *  - WMS : { schema: 'nexus-org-profile-v1', brand: {...}, legal: {...}, bank: {...}, signatory: {...} }
 *  - TMS : { schema: 'nexus-company-profile/v1', company_name, tax_id, branch, primary_color, ... }
 *
 * normalizePortableCompanyProfile() accepts any of them and returns one canonical, flat shape.
 * KEEP IN SYNC with the copies in WMS (lib/companyProfilePortable.ts) and TMS
 * (src/lib/documents/company-profile-portable.ts) — they share the same test fixtures.
 */

const ALIASES = {
  displayName: ['displayName', 'display_name', 'name', 'orgName', 'org_name'],
  logoUrl: ['brandingLogo', 'branding_logo', 'logoLightUrl', 'logo_light_url', 'logoUrl', 'logo_url'],
  documentLogoUrl: ['documentLogo', 'document_logo', 'logoDocumentUrl', 'logo_document_url'],
  primaryColor: ['primaryColor', 'primary_color', 'brandingColor', 'branding_color'],
  accentColor: ['accentColor', 'accent_color'],
  legalName: ['legalName', 'legal_name', 'company_name', 'company_name_th', 'companyName'],
  legalNameEn: ['legalNameEn', 'legal_name_en', 'nameEn', 'name_en', 'company_name_en'],
  taxId: ['taxId', 'tax_id'],
  taxBranchCode: ['taxBranchCode', 'tax_branch_code', 'branchCode', 'branch_code'],
  branchLabel: ['branch'],
  address: ['address'],
  phone: ['phone', 'supportPhone', 'support_phone'],
  fax: ['fax'],
  email: ['email', 'supportEmail', 'support_email'],
  website: ['website'],
  contactName: ['contactName', 'contact_name'],
  bankName: ['bankName', 'bank_name'],
  bankAccountNo: ['bankAccountNo', 'bank_account_no'],
  bankAccountName: ['bankAccountName', 'bank_account_name'],
  signatoryName: ['signatoryName', 'signatory_name'],
  signatoryTitle: ['signatoryTitle', 'signatory_title'],
  signatureUrl: ['signatureUrl', 'signature_url'],
  stampUrl: ['stampUrl', 'stamp_url'],
  docFooterNote: ['docFooterNote', 'doc_footer_note', 'invoice_notes', 'invoiceNotes'],
};

const ASSET_FIELDS = ['logoUrl', 'documentLogoUrl', 'signatureUrl', 'stampUrl'];

const HEAD_OFFICE_RE = /^(สำนักงานใหญ่|สนญ\.?|head\s*office|hq)$/i;

function isPlainObject(v) {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

export function detectPortableSource(raw) {
  if (raw.sourceSystem === 'hr-pro-suite' || (isPlainObject(raw.profile) && raw.schemaVersion !== undefined)) return 'hr';
  if (raw.schema === 'nexus-org-profile-v1' || isPlainObject(raw.legal) || isPlainObject(raw.brand)) return 'wms';
  if (raw.schema === 'nexus-company-profile/v1' || 'company_name' in raw || 'tax_id' in raw) return 'tms';
  return 'unknown';
}

/** A URL another system can load: absolute http(s) or an inline data: URI. */
export function isPortableAssetUrl(v) {
  return /^(https?:\/\/|data:image\/)/i.test(v.trim());
}

/** Map a free-text branch ("สำนักงานใหญ่", "00001", "สาขา 00002") to a 5-digit RD branch code. */
export function branchLabelToCode(label) {
  const v = label.trim();
  if (!v) return undefined;
  if (HEAD_OFFICE_RE.test(v)) return '00000';
  const m = v.match(/(?:^|\D)(\d{5})(?:\D|$)/);
  return m ? m[1] : undefined;
}

/** Inverse of branchLabelToCode, for systems that print a branch label (TMS). */
export function branchCodeToLabel(code) {
  const v = code.trim();
  if (!v) return '';
  return v === '00000' ? 'สำนักงานใหญ่' : v;
}

/**
 * @param {'hr'|'wms'|'tms'} target the importing system; asset URLs from another system are dropped unless absolute.
 * @returns null when the JSON carries no recognisable company profile field.
 */
export function normalizePortableCompanyProfile(input, target) {
  if (!isPlainObject(input)) return null;
  const source = detectPortableSource(input);

  // Flatten: HR wraps in `profile`; WMS nests sections. Nested sections win over top level.
  const base = isPlainObject(input.profile) ? input.profile : input;
  const flat = { ...base };
  for (const section of ['brand', 'legal', 'bank', 'signatory']) {
    const s = base[section];
    if (isPlainObject(s)) Object.assign(flat, s);
  }

  const profile = {};
  for (const key of Object.keys(ALIASES)) {
    for (const alias of ALIASES[key]) {
      const v = flat[alias];
      if (typeof v === 'string') {
        profile[key] = v.trim();
        break;
      }
    }
  }

  if (!profile.taxBranchCode && profile.branchLabel) {
    const code = branchLabelToCode(profile.branchLabel);
    if (code) profile.taxBranchCode = code;
  }

  const skippedAssets = [];
  if (source !== target) {
    // Display name is each product's own label (defaults "HR Pro Suite", "WMS 360", ...): never carry it across.
    delete profile.displayName;
    for (const key of ASSET_FIELDS) {
      const v = profile[key];
      if (v && !isPortableAssetUrl(v)) {
        skippedAssets.push(key);
        delete profile[key];
      }
    }
  }

  if (profile.taxId && !/^\d{13}$/.test(profile.taxId)) {
    throw new Error('เลขประจำตัวผู้เสียภาษีในไฟล์ JSON ต้องเป็นตัวเลข 13 หลัก');
  }

  const hasAny = Object.values(profile).some((v) => typeof v === 'string' && v !== '');
  if (!hasAny) return null;

  return { source, profile, skippedAssets };
}
