'use client';

const DEFAULT_PRIMARY = '#0284C7';
const DEFAULT_ACCENT = '#0F2942';

export function resolveDocColors(company = {}) {
  const rawPrimary = String(company?.primaryColor || '').trim();
  const rawAccent = String(company?.accentColor || '').trim();
  const hexRe = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
  return {
    primaryColor: hexRe.test(rawPrimary) ? rawPrimary : DEFAULT_PRIMARY,
    accentColor: hexRe.test(rawAccent) ? rawAccent : DEFAULT_ACCENT,
  };
}

export function hexToRgba(hex, alpha = 0.12) {
  const clean = String(hex || '').trim().replace('#', '');
  let r = 2;
  let g = 132;
  let b = 199;
  if (clean.length === 3) {
    r = parseInt(clean[0] + clean[0], 16);
    g = parseInt(clean[1] + clean[1], 16);
    b = parseInt(clean[2] + clean[2], 16);
  } else if (clean.length === 6) {
    r = parseInt(clean.slice(0, 2), 16);
    g = parseInt(clean.slice(2, 4), 16);
    b = parseInt(clean.slice(4, 6), 16);
  }
  if ([r, g, b].some((n) => Number.isNaN(n))) {
    return `rgba(2, 132, 199, ${alpha})`;
  }
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function resolveDocImageSrc(value) {
  const v = String(value || '').trim();
  if (!v) return '';
  if (/^(https?:\/\/|data:|\/)/i.test(v)) return v;
  return `/api/assets/image?file=${encodeURIComponent(v)}`;
}

export function formatDocNumber(prefix, id, fallbackPrefix = 'DOC-', pad = 5) {
  const safePrefix = String(prefix || fallbackPrefix).trim() || fallbackPrefix;
  if (id === undefined || id === null || id === '') return safePrefix;
  return `${safePrefix}${String(id).padStart(pad, '0')}`;
}

const THAI_DIGITS_TEXT = ['', 'หนึ่ง', 'สอง', 'สาม', 'สี่', 'ห้า', 'หก', 'เจ็ด', 'แปด', 'เก้า'];
const THAI_POSITIONS_TEXT = ['', 'สิบ', 'ร้อย', 'พัน', 'หมื่น', 'แสน'];

export function thaiNumberText(value) {
  const number = Math.floor(Math.abs(Number(value) || 0));
  if (number === 0) return 'ศูนย์';
  if (number >= 1000000) {
    const million = Math.floor(number / 1000000);
    const rest = number % 1000000;
    return `${thaiNumberText(million)}ล้าน${rest ? thaiNumberText(rest) : ''}`;
  }
  const parts = String(number).split('');
  let text = '';
  for (let i = 0; i < parts.length; i += 1) {
    const digit = Number(parts[i]);
    if (!digit) continue;
    const pos = parts.length - i - 1;
    if (pos === 1 && digit === 1) text += 'สิบ';
    else if (pos === 1 && digit === 2) text += 'ยี่สิบ';
    else if (pos === 0 && digit === 1 && parts.length > 1) text += 'เอ็ด';
    else text += `${THAI_DIGITS_TEXT[digit]}${THAI_POSITIONS_TEXT[pos] || ''}`;
  }
  return text;
}

export function thaiBahtText(value) {
  const amount = Number(value) || 0;
  const baht = Math.floor(amount);
  const satang = Math.round((amount - baht) * 100);
  return satang > 0
    ? `${thaiNumberText(baht)}บาท${thaiNumberText(satang)}สตางค์`
    : `${thaiNumberText(baht)}บาทถ้วน`;
}

export function BrandedDocTopBar({ company = {}, height = 6, style = {} }) {
  const { primaryColor, accentColor } = resolveDocColors(company);
  return (
    <div
      className="branded-doc-topbar"
      style={{
        height,
        width: '100%',
        background: `linear-gradient(90deg, ${primaryColor}, ${accentColor})`,
        WebkitPrintColorAdjust: 'exact',
        printColorAdjust: 'exact',
        borderRadius: '4px 4px 0 0',
        ...style,
      }}
    />
  );
}

export function BrandedDocHeader({
  company = {},
  docTitle,
  docSubtitle,
  docNo,
  docPrefix,
  docId,
  docType,
  issuedDate,
  statusBadge,
  logoUrlOverride,
  hideTopBar = false,
}) {
  const { primaryColor, accentColor } = resolveDocColors(company);
  const logoSrc = resolveDocImageSrc(
    logoUrlOverride || company?.logoDocumentUrl || company?.logoUrl || company?.logoLightUrl || '/brand/hr-pro-logo.svg',
  );
  const legalName = company?.legalName || company?.displayName || company?.name || 'HR Pro Suite';
  const nameEn = company?.nameEn || '';
  const taxBranch = company?.taxBranchCode && company.taxBranchCode !== '00000'
    ? ` (สาขา ${company.taxBranchCode})`
    : company?.taxId && company?.taxBranchCode === '00000'
      ? ' (สำนักงานใหญ่)'
      : '';
  const contacts = [
    company?.phone ? `โทร. ${company.phone}` : '',
    company?.email || '',
    company?.website || '',
  ].filter(Boolean);

  const fallbackPrefix = docType === 'payslip' ? 'SLIP-' : docType === 'cert' ? 'CERT-' : 'DOC-';
  const prefixFromProfile = docPrefix || (
    docType === 'payslip'
      ? company?.docPrefixPayslip
      : docType === 'cert'
        ? company?.docPrefixCert
        : ''
  );
  const finalDocNo = docNo || (docId !== undefined && docId !== null && docId !== ''
    ? formatDocNumber(prefixFromProfile, docId, fallbackPrefix)
    : '');

  return (
    <div className="branded-doc-header-wrap">
      {!hideTopBar && <BrandedDocTopBar company={company} height={6} />}
      <div
        className="branded-doc-header"
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'flex-start',
          gap: 18,
          padding: '16px 0 14px',
          borderBottom: `2px solid ${hexToRgba(primaryColor, 0.22)}`,
          marginBottom: 16,
          flexWrap: 'wrap',
        }}
      >
        {/* Left: Company Logo + Legal Identity */}
        <div style={{ display: 'flex', gap: 14, alignItems: 'flex-start', flex: '1 1 280px', minWidth: 0 }}>
          {logoSrc && (
            <div
              style={{
                width: 58,
                height: 58,
                borderRadius: 10,
                border: '1px solid #E2E8F0',
                background: '#FFFFFF',
                padding: 5,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
              }}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={logoSrc}
                alt={legalName}
                style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }}
              />
            </div>
          )}
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ fontSize: 16, fontWeight: 800, color: '#0F172A', lineHeight: 1.3 }}>
              {legalName}
            </div>
            {nameEn && (
              <div style={{ fontSize: 12, fontWeight: 600, color: '#475569', marginTop: 1 }}>
                {nameEn}
              </div>
            )}
            {company?.taxId && (
              <div style={{ fontSize: 11.5, color: '#334155', marginTop: 3, fontWeight: 600 }}>
                เลขประจำตัวผู้เสียภาษี: <span style={{ fontVariantNumeric: 'tabular-nums' }}>{company.taxId}</span>{taxBranch}
              </div>
            )}
            {company?.address && (
              <div style={{ fontSize: 11.5, color: '#64748B', marginTop: 2, lineHeight: 1.45 }}>
                {company.address}
              </div>
            )}
            {contacts.length > 0 && (
              <div style={{ fontSize: 11, color: '#64748B', marginTop: 2 }}>
                {contacts.join(' · ')}
              </div>
            )}
          </div>
        </div>

        {/* Right: Document Title Pill + Number + Date */}
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'flex-end',
            textAlign: 'right',
            gap: 5,
            flexShrink: 0,
          }}
        >
          {docTitle && (
            <div
              className="branded-doc-pill"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                padding: '5px 13px',
                borderRadius: 999,
                background: hexToRgba(primaryColor, 0.12),
                border: `1px solid ${hexToRgba(primaryColor, 0.3)}`,
                color: accentColor,
                fontSize: 12.5,
                fontWeight: 800,
                letterSpacing: '0.01em',
                WebkitPrintColorAdjust: 'exact',
                printColorAdjust: 'exact',
              }}
            >
              <span
                style={{
                  width: 7,
                  height: 7,
                  borderRadius: '50%',
                  background: primaryColor,
                  display: 'inline-block',
                  WebkitPrintColorAdjust: 'exact',
                  printColorAdjust: 'exact',
                }}
              />
              {docTitle}
            </div>
          )}
          {docSubtitle && (
            <div style={{ fontSize: 10.5, fontWeight: 700, color: primaryColor, letterSpacing: '0.05em', textTransform: 'uppercase' }}>
              {docSubtitle}
            </div>
          )}
          {finalDocNo && (
            <div style={{ fontSize: 12, color: '#334155', marginTop: 2 }}>
              เลขที่เอกสาร:{' '}
              <strong style={{ color: '#0F172A', fontVariantNumeric: 'tabular-nums' }}>{finalDocNo}</strong>
            </div>
          )}
          {issuedDate && (
            <div style={{ fontSize: 11.5, color: '#64748B' }}>
              วันที่ออกเอกสาร: <span style={{ color: '#334155', fontWeight: 600 }}>{issuedDate}</span>
            </div>
          )}
          {statusBadge && <div style={{ marginTop: 2 }}>{statusBadge}</div>}
        </div>
      </div>
    </div>
  );
}

export function BrandedDocFooter({
  company = {},
  signatureUrlOverride,
  stampUrlOverride,
  signerNameOverride,
  signerTitleOverride,
  issuedDate,
  showEmployeeSign = false,
  employeeLabel = 'พนักงาน / ผู้รับเงิน',
  contactText,
  docFooterNoteOverride,
  fallbackFooterNote,
}) {
  const { primaryColor } = resolveDocColors(company);
  const sigSrc = resolveDocImageSrc(signatureUrlOverride || company?.signatureUrl);
  const stampSrc = resolveDocImageSrc(stampUrlOverride || company?.stampUrl);
  const signerName = signerNameOverride || company?.signatoryName || 'ผู้มีอำนาจลงนาม';
  const signerTitle = signerTitleOverride || company?.signatoryTitle || 'ฝ่ายทรัพยากรบุคคล';
  const companyDisplay = company?.legalName || company?.displayName || company?.name || 'HR Pro Suite';
  const footerNote = docFooterNoteOverride || company?.docFooterNote || fallbackFooterNote || `${companyDisplay} — เอกสารอิเล็กทรอนิกส์จากระบบ HR Pro Suite`;

  return (
    <div className="branded-doc-footer" style={{ marginTop: 24, breakInside: 'avoid', pageBreakInside: 'avoid' }}>
      <div
        className="branded-doc-sign-grid"
        style={{
          display: 'grid',
          gridTemplateColumns: showEmployeeSign
            ? (stampSrc ? '1fr auto 1fr' : '1fr 1fr')
            : (stampSrc ? 'minmax(110px, 1fr) minmax(200px, 260px)' : '1fr'),
          alignItems: 'end',
          gap: 20,
          paddingTop: 12,
          paddingBottom: 14,
        }}
      >
        {showEmployeeSign && (
          <div style={{ textAlign: 'center', fontSize: 12, color: '#334155' }}>
            <div style={{ height: 52 }} />
            <div style={{ borderTop: '1px dotted #94A3B8', paddingTop: 6, margin: '0 auto', maxWidth: 210 }}>
              ลงชื่อผู้รับเงิน
            </div>
            <div style={{ fontSize: 11.5, color: '#64748B', marginTop: 2 }}>{employeeLabel}</div>
          </div>
        )}

        {stampSrc && (
          <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center' }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={stampSrc}
              alt="ตราประทับบริษัท"
              style={{ width: 105, maxHeight: 95, objectFit: 'contain', opacity: 0.92 }}
            />
          </div>
        )}

        <div
          style={{
            textAlign: 'center',
            fontSize: 12,
            color: '#0F172A',
            justifySelf: !showEmployeeSign && !stampSrc ? 'end' : 'stretch',
            minWidth: 200,
          }}
        >
          <div style={{ minHeight: 52, display: 'flex', alignItems: 'flex-end', justifyContent: 'center', marginBottom: 4 }}>
            {sigSrc && (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={sigSrc}
                alt="ลายเซ็นผู้มีอำนาจ"
                style={{ maxWidth: 165, maxHeight: 54, objectFit: 'contain' }}
              />
            )}
          </div>
          <div style={{ borderTop: '1px dotted #94A3B8', paddingTop: 6, margin: '0 auto', maxWidth: 230, fontWeight: 600 }}>
            ({signerName})
          </div>
          <div style={{ fontSize: 11.5, color: '#475569', marginTop: 2 }}>{signerTitle}</div>
          {issuedDate && (
            <div style={{ fontSize: 11, color: '#64748B', marginTop: 2 }}>วันที่ {issuedDate}</div>
          )}
        </div>
      </div>

      {contactText && (
        <div style={{ fontSize: 11.5, color: '#475569', marginBottom: 8 }}>
          {contactText}
        </div>
      )}

      <div
        style={{
          borderTop: `1px dashed ${hexToRgba(primaryColor, 0.35)}`,
          paddingTop: 10,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 8,
          fontSize: 11,
          color: '#64748B',
          textAlign: 'center',
        }}
      >
        <span
          style={{
            width: 6,
            height: 6,
            borderRadius: '50%',
            background: primaryColor,
            flexShrink: 0,
            WebkitPrintColorAdjust: 'exact',
            printColorAdjust: 'exact',
          }}
        />
        <span>{footerNote}</span>
      </div>
    </div>
  );
}

const fmtBaht2 = (v) =>
  Number(v || 0).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function BrandedPayslipBreakdown({ company = {}, slip = {}, netPayWords = '' }) {
  const { primaryColor, accentColor } = resolveDocColors(company);
  const income =
    Number(slip.base_salary || 0) +
    Number(slip.ot_pay || 0) +
    Number(slip.bonus || 0) +
    Number(slip.driving_pay || 0) +
    Number(slip.reimbursements || 0);
  const totalDed = Number(slip.tax || 0) + Number(slip.sso || 0) + Number(slip.deduction || 0);

  const earningsRows = [
    { label: 'เงินเดือน / ค่าจ้างฐาน', amount: slip.base_salary },
    { label: 'ค่าล่วงเวลา (OT)', amount: slip.ot_pay },
    { label: 'ค่าขับรถ / ค่าเที่ยว (TMS)', amount: slip.driving_pay },
    { label: 'โบนัส / ค่าตอบแทนพิเศษ', amount: slip.bonus },
    { label: 'คืนค่าใช้จ่าย', amount: slip.reimbursements },
  ];

  const deductionRows = [
    { label: 'เงินสมทบประกันสังคม (SSO)', amount: slip.sso },
    { label: 'ภาษีเงินได้หัก ณ ที่จ่าย (WHT)', amount: slip.tax },
    { label: 'หักขาดงาน / ค่าปรับ / อื่นๆ', amount: slip.deduction },
  ];

  return (
    <div className="branded-doc-payslip-breakdown">
      <div
        className="branded-doc-slip-grid"
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(250px, 1fr))',
          gap: 14,
          marginBottom: 16,
          breakInside: 'avoid',
          pageBreakInside: 'avoid',
        }}
      >
        {/* Earnings Table (Emerald Accent) */}
        <div
          style={{
            border: '1px solid #A7F3D0',
            borderRadius: 12,
            overflow: 'hidden',
            background: '#FFFFFF',
            display: 'flex',
            flexDirection: 'column',
          }}
        >
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5, flex: 1 }}>
            <thead>
              <tr
                style={{
                  background: '#ECFDF5',
                  color: '#065F46',
                  borderBottom: '1.5px solid #A7F3D0',
                  WebkitPrintColorAdjust: 'exact',
                  printColorAdjust: 'exact',
                }}
              >
                <th style={{ padding: '9px 12px', textAlign: 'left', fontWeight: 700 }}>
                  รายรับ (Earnings)
                </th>
                <th style={{ padding: '9px 12px', textAlign: 'right', fontWeight: 700 }}>
                  จำนวน (บาท)
                </th>
              </tr>
            </thead>
            <tbody>
              {earningsRows.map((row, idx) => (
                <tr key={idx} style={{ borderBottom: '1px solid #F1F5F9' }}>
                  <td style={{ padding: '8px 12px', color: '#1E293B' }}>{row.label}</td>
                  <td
                    style={{
                      padding: '8px 12px',
                      textAlign: 'right',
                      fontWeight: 600,
                      color: '#0F172A',
                      fontVariantNumeric: 'tabular-nums',
                    }}
                  >
                    {fmtBaht2(row.amount)}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr
                style={{
                  background: '#F0FDF4',
                  borderTop: '1.5px solid #A7F3D0',
                  WebkitPrintColorAdjust: 'exact',
                  printColorAdjust: 'exact',
                }}
              >
                <td style={{ padding: '9px 12px', fontWeight: 800, color: '#065F46' }}>
                  รวมรายรับทั้งสิ้น
                </td>
                <td
                  style={{
                    padding: '9px 12px',
                    textAlign: 'right',
                    fontWeight: 800,
                    color: '#047857',
                    fontVariantNumeric: 'tabular-nums',
                  }}
                >
                  {fmtBaht2(income)}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>

        {/* Deductions Table (Rose Accent) */}
        <div
          style={{
            border: '1px solid #FECDD3',
            borderRadius: 12,
            overflow: 'hidden',
            background: '#FFFFFF',
            display: 'flex',
            flexDirection: 'column',
          }}
        >
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5, flex: 1 }}>
            <thead>
              <tr
                style={{
                  background: '#FFF1F2',
                  color: '#9F1239',
                  borderBottom: '1.5px solid #FECDD3',
                  WebkitPrintColorAdjust: 'exact',
                  printColorAdjust: 'exact',
                }}
              >
                <th style={{ padding: '9px 12px', textAlign: 'left', fontWeight: 700 }}>
                  รายหัก (Deductions)
                </th>
                <th style={{ padding: '9px 12px', textAlign: 'right', fontWeight: 700 }}>
                  จำนวน (บาท)
                </th>
              </tr>
            </thead>
            <tbody>
              {deductionRows.map((row, idx) => (
                <tr key={idx} style={{ borderBottom: '1px solid #F1F5F9' }}>
                  <td style={{ padding: '8px 12px', color: '#1E293B' }}>{row.label}</td>
                  <td
                    style={{
                      padding: '8px 12px',
                      textAlign: 'right',
                      fontWeight: 600,
                      color: '#BE123C',
                      fontVariantNumeric: 'tabular-nums',
                    }}
                  >
                    {fmtBaht2(row.amount)}
                  </td>
                </tr>
              ))}
              {/* Spacer rows to balance visual height with 5-row earnings card */}
              <tr style={{ borderBottom: '1px solid #F1F5F9' }}>
                <td style={{ padding: '8px 12px', color: 'transparent', userSelect: 'none' }}>&nbsp;</td>
                <td style={{ padding: '8px 12px' }} />
              </tr>
              <tr>
                <td style={{ padding: '8px 12px', color: 'transparent', userSelect: 'none' }}>&nbsp;</td>
                <td style={{ padding: '8px 12px' }} />
              </tr>
            </tbody>
            <tfoot>
              <tr
                style={{
                  background: '#FFF1F2',
                  borderTop: '1.5px solid #FECDD3',
                  WebkitPrintColorAdjust: 'exact',
                  printColorAdjust: 'exact',
                }}
              >
                <td style={{ padding: '9px 12px', fontWeight: 800, color: '#9F1239' }}>
                  รวมรายหักทั้งสิ้น
                </td>
                <td
                  style={{
                    padding: '9px 12px',
                    textAlign: 'right',
                    fontWeight: 800,
                    color: '#BE123C',
                    fontVariantNumeric: 'tabular-nums',
                  }}
                >
                  {fmtBaht2(totalDed)}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>

      {/* Net Pay Brand Gradient Box */}
      <div
        className="branded-doc-net-box"
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 10,
          background: `linear-gradient(135deg, ${primaryColor}, ${accentColor})`,
          color: '#FFFFFF',
          padding: '15px 20px',
          borderRadius: 14,
          marginBottom: 16,
          boxShadow: `0 6px 18px ${hexToRgba(primaryColor, 0.22)}`,
          WebkitPrintColorAdjust: 'exact',
          printColorAdjust: 'exact',
          breakInside: 'avoid',
          pageBreakInside: 'avoid',
        }}
      >
        <div>
          <div style={{ fontSize: 13.5, fontWeight: 800, color: '#FFFFFF', letterSpacing: '0.01em' }}>
            ยอดเงินได้สุทธิ (Net Pay)
          </div>
          {netPayWords && (
            <div style={{ fontSize: 11.5, color: 'rgba(255, 255, 255, 0.9)', marginTop: 2 }}>
              ({netPayWords})
            </div>
          )}
        </div>
        <div
          style={{
            fontSize: 23,
            fontWeight: 800,
            color: '#FFFFFF',
            fontVariantNumeric: 'tabular-nums',
            letterSpacing: '-0.01em',
          }}
        >
          {fmtBaht2(slip.net)} ฿
        </div>
      </div>
    </div>
  );
}

export default BrandedDocHeader;
