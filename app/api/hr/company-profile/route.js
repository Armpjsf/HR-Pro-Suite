import { NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth';
import { requireTenantContext, TenantContextError } from '@/lib/tenantContext';
import {
  getTenantCompanyProfile,
  saveTenantCompanyProfile,
  getPublicBrandProfile,
  getDocumentIssuerProfile,
  buildPortableCompanyProfile,
  validateBrandAssetUpload,
} from '@/lib/company';

export const dynamic = 'force-dynamic';

const HEX_COLOR_RE = /^#[0-9a-fA-F]{3}([0-9a-fA-F]{3})?$/;
const IMAGE_URL_FIELDS = ['logoLightUrl', 'logoDarkUrl', 'logoDocumentUrl', 'signatureUrl', 'stampUrl'];
const ALLOWED_PATCH_FIELDS = [
  'displayName',
  'shortName',
  'name',
  'legalName',
  'nameEn',
  'taxId',
  'taxBranchCode',
  'address',
  'phone',
  'email',
  'website',
  'primaryColor',
  'accentColor',
  'logoLightUrl',
  'logoDarkUrl',
  'logoDocumentUrl',
  'signatureUrl',
  'stampUrl',
  'supportEmail',
  'supportPhone',
  'productLabel',
  'bankName',
  'bankAccountNo',
  'bankAccountName',
  'signatoryName',
  'signatoryTitle',
  'docPrefixPayslip',
  'docPrefixCert',
  'docFooterNote',
  'employeeIdPrefix',
];

function validateTaxId(taxId) {
  if (taxId === undefined || taxId === null || taxId === '') return true;
  return /^\d{13}$/.test(String(taxId).trim());
}

function validateHexColor(color) {
  if (color === undefined || color === null || color === '') return true;
  return HEX_COLOR_RE.test(String(color).trim());
}

function validateInlineSvgDataUrl(value) {
  const str = String(value || '').trim();
  if (!str.toLowerCase().startsWith('data:image/svg+xml')) return { valid: true };
  const commaIdx = str.indexOf(',');
  if (commaIdx === -1) return { valid: false, error: 'รูปแบบ Data URL ของ SVG ไม่ถูกต้อง' };
  const meta = str.slice(0, commaIdx).toLowerCase();
  const rawPayload = str.slice(commaIdx + 1);
  let svgText = '';
  try {
    svgText = meta.includes(';base64')
      ? Buffer.from(rawPayload, 'base64').toString('utf8')
      : decodeURIComponent(rawPayload);
  } catch {
    return { valid: false, error: 'ไม่สามารถอ่านข้อมูล SVG ได้' };
  }
  return validateBrandAssetUpload({
    mimeType: 'image/svg+xml',
    sizeBytes: Buffer.byteLength(svgText, 'utf8'),
    svgText,
  });
}

async function resolveAdminTenant(request) {
  const auth = await requireRole(request, ['admin']);
  if (auth.error) {
    return { errorResponse: NextResponse.json({ error: auth.error }, { status: auth.status || 401 }) };
  }

  try {
    const tenantCtx = await requireTenantContext(request, { allowedRoles: ['admin'] });
    return { tenantCtx };
  } catch (err) {
    if (err instanceof TenantContextError) {
      return { errorResponse: NextResponse.json({ error: err.message }, { status: err.status }) };
    }
    throw err;
  }
}

export async function GET(request) {
  const { tenantCtx, errorResponse } = await resolveAdminTenant(request);
  if (errorResponse) return errorResponse;

  const profile = await getTenantCompanyProfile(tenantCtx);
  const issuer = getDocumentIssuerProfile(profile);
  const exportData = buildPortableCompanyProfile(profile);

  const url = new URL(request.url);
  if (url.searchParams.get('download') === '1' || url.searchParams.get('export') === '1' || url.searchParams.get('format') === 'json') {
    const safeTenant = String(tenantCtx.tenantId || 'company').replace(/[^a-zA-Z0-9_-]/g, '_');
    return new NextResponse(JSON.stringify(exportData, null, 2), {
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="company-profile-${safeTenant}.json"`,
        'Cache-Control': 'no-store',
      },
    });
  }

  return NextResponse.json({
    profile: issuer,
    publicBrand: getPublicBrandProfile(profile),
    setupComplete: issuer.setupComplete,
    exportData,
  });
}

async function handleUpsert(request) {
  const { tenantCtx, errorResponse } = await resolveAdminTenant(request);
  if (errorResponse) return errorResponse;

  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object') {
    return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
  }

  // Support both flat PATCH payloads and exported JSON envelopes { schemaVersion, profile: { ... } }
  const incoming = body.profile && typeof body.profile === 'object' ? body.profile : body;

  if (incoming.taxId !== undefined && !validateTaxId(incoming.taxId)) {
    return NextResponse.json(
      { error: 'เลขประจำตัวผู้เสียภาษีต้องเป็นตัวเลข 13 หลัก' },
      { status: 400 },
    );
  }

  if (incoming.primaryColor !== undefined && !validateHexColor(incoming.primaryColor)) {
    return NextResponse.json(
      { error: 'สีหลัก (primaryColor) ต้องเป็นรหัสสี Hex เช่น #0284C7' },
      { status: 400 },
    );
  }

  if (incoming.accentColor !== undefined && !validateHexColor(incoming.accentColor)) {
    return NextResponse.json(
      { error: 'สีรอง (accentColor) ต้องเป็นรหัสสี Hex เช่น #0F2942' },
      { status: 400 },
    );
  }

  if (body.logoUpload) {
    const check = validateBrandAssetUpload(body.logoUpload);
    if (!check.valid) {
      return NextResponse.json({ error: check.error }, { status: 400 });
    }
  }

  for (const field of IMAGE_URL_FIELDS) {
    if (incoming[field]) {
      const check = validateInlineSvgDataUrl(incoming[field]);
      if (!check.valid) {
        return NextResponse.json({ error: check.error }, { status: 400 });
      }
    }
  }

  // Whitelist editable fields — strips tenantId/legalEntityId/version override attempts
  const safePatch = {};
  for (const field of ALLOWED_PATCH_FIELDS) {
    if (incoming[field] !== undefined) {
      safePatch[field] = incoming[field];
    }
  }

  const saved = await saveTenantCompanyProfile(tenantCtx, safePatch);
  const issuer = getDocumentIssuerProfile(saved);

  return NextResponse.json({
    success: true,
    profile: issuer,
    publicBrand: getPublicBrandProfile(saved),
    setupComplete: issuer.setupComplete,
    exportData: buildPortableCompanyProfile(saved),
  });
}

export async function PATCH(request) {
  return handleUpsert(request);
}

export async function POST(request) {
  return handleUpsert(request);
}
