'use client';

import { useEffect, useRef, useState } from 'react';
import { authHeaders } from '@/components/hr/exportUtils';
import { normalizePortableCompanyProfile } from '@/lib/company-profile-portable';

const PRIMARY_PRESETS = [
  { hex: '#0284C7', label: 'Ocean Blue' },
  { hex: '#0F2942', label: 'Fleet Navy' },
  { hex: '#16A34A', label: 'Emerald Green' },
  { hex: '#7C3AED', label: 'Royal Violet' },
  { hex: '#EA580C', label: 'Logistics Orange' },
  { hex: '#DC2626', label: 'Crimson Red' },
];

const ACCENT_PRESETS = [
  { hex: '#0F2942', label: 'Deep Navy' },
  { hex: '#0369A1', label: 'Deep Sky' },
  { hex: '#0D9488', label: 'Teal' },
  { hex: '#4F46E5', label: 'Indigo' },
  { hex: '#334155', label: 'Slate' },
  { hex: '#1E293B', label: 'Charcoal' },
];

const EMPTY_PROFILE = {
  displayName: 'HR Pro Suite',
  shortName: 'HR',
  productLabel: 'HR Pro Suite',
  legalName: '',
  nameEn: '',
  taxId: '',
  taxBranchCode: '00000',
  address: '',
  phone: '',
  email: '',
  website: '',
  primaryColor: '#0284C7',
  accentColor: '#0F2942',
  logoLightUrl: '/brand/hr-pro-logo.svg',
  logoDarkUrl: '/brand/hr-pro-logo.svg',
  logoDocumentUrl: '',
  signatureUrl: '',
  stampUrl: '',
  bankName: '',
  bankAccountNo: '',
  bankAccountName: '',
  signatoryName: '',
  signatoryTitle: '',
  docPrefixPayslip: 'SLIP-',
  docPrefixCert: 'CERT-',
  docFooterNote: '',
  employeeIdPrefix: 'EMP-',
};

function resolvePreviewSrc(value) {
  const v = String(value || '').trim();
  if (!v) return '';
  if (/^(https?:\/\/|data:|\/)/i.test(v)) return v;
  return `/api/assets/image?file=${encodeURIComponent(v)}`;
}

function ColorSwatchPicker({ label, value, onChange, presets }) {
  const safeColor = /^#[0-9a-fA-F]{6}$/.test(value || '') ? value : presets[0].hex;
  return (
    <div className="hr-field">
      <label>{label}</label>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          {presets.map((p) => {
            const active = String(value || '').toLowerCase() === p.hex.toLowerCase();
            return (
              <button
                key={p.hex}
                type="button"
                title={`${p.label} (${p.hex})`}
                aria-label={`${label} ${p.label} ${p.hex}`}
                onClick={() => onChange(p.hex)}
                style={{
                  width: 28,
                  height: 28,
                  borderRadius: 8,
                  background: p.hex,
                  border: active ? '2px solid #0F172A' : '2px solid #FFFFFF',
                  boxShadow: active ? '0 0 0 2px #0284C7' : '0 1px 3px rgba(15,23,42,0.2)',
                  cursor: 'pointer',
                }}
              />
            );
          })}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <input
            type="color"
            value={safeColor}
            onChange={(e) => onChange(e.target.value.toUpperCase())}
            aria-label={`${label} color picker`}
            style={{ width: 36, height: 32, padding: 2, borderRadius: 8, border: '1px solid var(--hr-border-solid)', cursor: 'pointer', background: '#fff' }}
          />
          <input
            type="text"
            className="hr-input"
            value={value || ''}
            onChange={(e) => onChange(e.target.value)}
            placeholder="#0284C7"
            style={{ width: 110, fontFamily: 'monospace' }}
          />
        </div>
      </div>
    </div>
  );
}

function ImageFieldWithUpload({ label, fieldKey, value, onChange, placeholder, onError, quickAssets = [] }) {
  const inputRef = useRef(null);
  const previewSrc = resolvePreviewSrc(value);

  const handleFile = (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const allowed = ['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'];
    if (!allowed.includes(file.type)) {
      onError('รองรับเฉพาะไฟล์ PNG, JPEG, WebP หรือ SVG เท่านั้น');
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      onError('ขนาดไฟล์ต้องไม่เกิน 2 MB');
      return;
    }
    const reader = new FileReader();
    if (file.type === 'image/svg+xml') {
      reader.onload = () => {
        const text = String(reader.result || '').trim();
        if (!/<svg[\s>]/i.test(text) || /<script\b|\bon[a-z]+\s*=|javascript\s*:|<foreignobject\b/i.test(text)) {
          onError('ไฟล์ SVG ไม่ถูกต้องหรือมีแท็กที่ไม่ปลอดภัย');
          return;
        }
        onChange(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(text)}`);
      };
      reader.readAsText(file);
    } else {
      reader.onload = () => {
        if (typeof reader.result === 'string') onChange(reader.result);
      };
      reader.readAsDataURL(file);
    }
  };

  return (
    <div className="hr-field">
      <label htmlFor={`cp-${fieldKey}`}>{label}</label>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <input
          id={`cp-${fieldKey}`}
          className="hr-input"
          value={value || ''}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          style={{ flex: 1, minWidth: 220 }}
        />
        <input
          ref={inputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/svg+xml"
          style={{ display: 'none' }}
          onChange={handleFile}
        />
        <button
          type="button"
          className="hr-btn"
          onClick={() => inputRef.current?.click()}
        >
          อัปโหลดรูป
        </button>
        {value && (
          <button
            type="button"
            className="hr-btn hr-btn-danger"
            onClick={() => onChange('')}
          >
            ล้าง
          </button>
        )}
      </div>
      {quickAssets.length > 0 && (
        <div style={{ marginTop: 6 }}>
          <select
            className="hr-input"
            value=""
            onChange={(e) => {
              if (e.target.value) onChange(`/api/assets/image?file=${encodeURIComponent(e.target.value)}`);
            }}
            style={{ fontSize: 12, padding: '6px 10px' }}
          >
            <option value="">— เลือกจากคลังเอกสาร/ลายเซ็นที่อัปโหลดไว้ —</option>
            {quickAssets.map((a) => (
              <option key={a.id} value={a.image_url}>
                {a.name || a.signer_name || `#${a.id}`}
              </option>
            ))}
          </select>
        </div>
      )}
      {previewSrc && (
        <div style={{ marginTop: 8, padding: 8, background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 8, display: 'inline-flex', alignItems: 'center', gap: 10 }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={previewSrc}
            alt={label}
            style={{ maxHeight: 48, maxWidth: 180, objectFit: 'contain' }}
          />
        </div>
      )}
    </div>
  );
}

export default function CompanyProfileSection({ assets = [], showToast }) {
  const [form, setForm] = useState(EMPTY_PROFILE);
  const [setupComplete, setSetupComplete] = useState(false);
  const [loading, setLoading] = useState(true);
  const [forbidden, setForbidden] = useState(false);
  const [saving, setSaving] = useState(false);
  const importInputRef = useRef(null);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/hr/company-profile', { headers: authHeaders(), cache: 'no-store' })
      .then(async (r) => {
        if (r.status === 403) {
          if (!cancelled) setForbidden(true);
          return null;
        }
        const d = await r.json().catch(() => null);
        if (!cancelled && r.ok && d?.profile) {
          setForm({ ...EMPTY_PROFILE, ...d.profile });
          setSetupComplete(Boolean(d.setupComplete));
        }
        return d;
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, []);

  const setField = (key, val) => setForm((prev) => ({ ...prev, [key]: val }));

  const saveProfile = async (overridePayload = null, successMsg = 'บันทึกข้อมูลบริษัท แบรนด์ และเอกสารแล้ว') => {
    const payload = overridePayload || form;
    const taxClean = String(payload.taxId || '').trim();
    if (taxClean && !/^\d{13}$/.test(taxClean)) {
      showToast('เลขประจำตัวผู้เสียภาษีต้องเป็นตัวเลข 13 หลัก', true);
      return false;
    }

    setSaving(true);
    try {
      const res = await fetch('/api/hr/company-profile', {
        method: 'PATCH',
        headers: authHeaders(true),
        body: JSON.stringify(payload),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast(d.error || 'บันทึกข้อมูลบริษัทไม่สำเร็จ', true);
        return false;
      }
      if (d.profile) {
        setForm({ ...EMPTY_PROFILE, ...d.profile });
        setSetupComplete(Boolean(d.setupComplete));
      }
      showToast(successMsg);
      return true;
    } catch {
      showToast('เชื่อมต่อเซิร์ฟเวอร์ไม่สำเร็จ', true);
      return false;
    } finally {
      setSaving(false);
    }
  };

  const buildPortablePayload = () => {
    const { tenantId: _t, legalEntityId: _le, version: _v, setupComplete: _sc, ...portable } = form;
    return {
      schemaVersion: 1,
      sourceSystem: 'hr-pro-suite',
      exportedAt: new Date().toISOString(),
      profile: portable,
    };
  };

  const handleExportJson = () => {
    const exportObj = buildPortablePayload();
    const blob = new Blob([JSON.stringify(exportObj, null, 2)], { type: 'application/json;charset=utf-8' });
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const slug = String(form.shortName || form.displayName || 'company').toLowerCase().replace(/[^a-z0-9_-]+/g, '-');
    a.download = `company-profile-${slug || 'export'}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.URL.revokeObjectURL(url);
    showToast('ส่งออกไฟล์ JSON โปรไฟล์บริษัทสำเร็จ (พร้อมนำไป Import ใน WMS/TMS)');
  };

  const handleCopyJson = async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(buildPortablePayload(), null, 2));
      showToast('คัดลอก JSON โปรไฟล์บริษัทไปยังคลิปบอร์ดแล้ว');
    } catch {
      showToast('ไม่สามารถคัดลอกอัตโนมัติได้ กรุณาใช้ปุ่ม Export JSON แทน', true);
    }
  };

  const handleImportJsonFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const result = normalizePortableCompanyProfile(parsed, 'hr');
      if (!result) {
        showToast('ไม่พบข้อมูลโปรไฟล์บริษัทในไฟล์ JSON (รองรับไฟล์ Export จาก HR / WMS / TMS)', true);
        return;
      }
      const p = result.profile;
      const patch = {};
      const assign = (key, val) => { if (val !== undefined) patch[key] = val; };
      assign('displayName', p.displayName);
      assign('legalName', p.legalName);
      assign('nameEn', p.legalNameEn);
      assign('taxId', p.taxId);
      assign('taxBranchCode', p.taxBranchCode);
      assign('address', p.address);
      assign('phone', p.phone);
      assign('email', p.email);
      assign('website', p.website);
      assign('primaryColor', p.primaryColor);
      assign('accentColor', p.accentColor);
      assign('logoLightUrl', p.logoUrl);
      assign('logoDocumentUrl', p.documentLogoUrl);
      assign('signatureUrl', p.signatureUrl);
      assign('stampUrl', p.stampUrl);
      assign('bankName', p.bankName);
      assign('bankAccountNo', p.bankAccountNo);
      assign('bankAccountName', p.bankAccountName);
      assign('signatoryName', p.signatoryName);
      assign('signatoryTitle', p.signatoryTitle);
      assign('docFooterNote', p.docFooterNote);
      // HR-only keys survive an HR -> HR round trip.
      if (result.source === 'hr') {
        const own = parsed.profile || {};
        for (const key of ['shortName', 'productLabel', 'logoDarkUrl', 'docPrefixPayslip', 'docPrefixCert', 'employeeIdPrefix']) {
          if (typeof own[key] === 'string') patch[key] = own[key];
        }
      }
      // Fill the form only: the admin reviews and presses Save (no silent auto-save of imported data).
      setForm((prev) => ({ ...EMPTY_PROFILE, ...prev, ...patch }));
      const skipped = result.skippedAssets.length
        ? ` (ข้ามรูปที่ใช้ได้เฉพาะระบบต้นทาง ${result.skippedAssets.length} รายการ — อัปโหลดใหม่ในหน้านี้)`
        : '';
      showToast(`นำเข้า JSON แล้ว — ตรวจสอบแล้วกด "บันทึก" เพื่อยืนยัน${skipped}`);
    } catch (err) {
      const detail = err instanceof Error && /13 หลัก/.test(err.message) ? err.message : null;
      showToast(detail || 'ไม่สามารถอ่านไฟล์ JSON ได้ กรุณาตรวจสอบรูปแบบไฟล์', true);
    }
  };

  if (loading) return <div className="hr-card hr-empty">กำลังโหลดข้อมูลบริษัท...</div>;

  if (forbidden) {
    return (
      <div className="hr-card">
        <h3 className="hr-section-title">🏢 ข้อมูลบริษัท แบรนด์ และเอกสาร (Company & Document Profile)</h3>
        <p style={{ fontSize: 13.5, color: 'var(--hr-text-2)', margin: '8px 0 0' }}>
          สิทธิ์การตั้งค่าข้อมูลนิติบุคคลและแบรนด์บริษัทสงวนไว้สำหรับผู้ดูแลระบบ (Admin) เท่านั้น
        </p>
      </div>
    );
  }

  const logoAssets = assets.filter((a) => a.asset_type === 'company_logo' && a.active !== false && a.image_url);
  const sigAssets = assets.filter((a) => a.asset_type === 'signature' && a.active !== false && a.image_url);
  const stampAssets = assets.filter((a) => a.asset_type === 'company_stamp' && a.active !== false && a.image_url);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Status & Export/Import Toolbar */}
      <div className="hr-card" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <h3 className="hr-section-title" style={{ margin: 0 }}>🏢 ข้อมูลบริษัท แบรนด์ และเอกสาร</h3>
            <span className={`hr-badge ${setupComplete ? 'hr-badge-green' : 'hr-badge-yellow'}`}>
              {setupComplete ? '✓ ข้อมูลนิติบุคคลครบถ้วน' : '⚠ ยังกรอกข้อมูลนิติบุคคลไม่ครบ'}
            </span>
          </div>
          <p style={{ fontSize: 12.5, color: 'var(--hr-text-3)', margin: '6px 0 0' }}>
            ข้อมูลนี้ใช้แสดงบนหน้า Login, สลิปเงินเดือน, หนังสือรับรองเงินเดือน, แบบ 50 ทวิ และสามารถ Export/Import ไปยัง WMS/TMS ได้ทันที
          </p>
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" className="hr-btn" onClick={handleExportJson}>
            📤 Export JSON
          </button>
          <button type="button" className="hr-btn" onClick={handleCopyJson}>
            📋 คัดลอก JSON
          </button>
          <input
            ref={importInputRef}
            type="file"
            accept="application/json,.json"
            style={{ display: 'none' }}
            onChange={handleImportJsonFile}
          />
          <button type="button" className="hr-btn" onClick={() => importInputRef.current?.click()}>
            📥 Import JSON
          </button>
        </div>
      </div>

      {/* 1. Legal & Contact Info */}
      <div className="hr-card">
        <h4 className="hr-section-title" style={{ marginTop: 0 }}>ข้อมูลแบรนด์และนิติบุคคล</h4>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 12 }}>
          <div className="hr-field">
            <label>ชื่อแบรนด์ที่แสดง (Display Name)</label>
            <input className="hr-input" value={form.displayName || ''} onChange={(e) => setField('displayName', e.target.value)} placeholder="เช่น Horizon Logistics" />
          </div>
          <div className="hr-field">
            <label>ชื่อย่อแบรนด์ (Short Name)</label>
            <input className="hr-input" value={form.shortName || ''} onChange={(e) => setField('shortName', e.target.value)} placeholder="เช่น HRZ" />
          </div>
          <div className="hr-field">
            <label>ป้ายชื่อระบบ (Product Label)</label>
            <input className="hr-input" value={form.productLabel || ''} onChange={(e) => setField('productLabel', e.target.value)} placeholder="HR Pro Suite" />
          </div>
          <div className="hr-field">
            <label>ชื่อนิติบุคคล (ภาษาไทย) *</label>
            <input className="hr-input" value={form.legalName || ''} onChange={(e) => setField('legalName', e.target.value)} placeholder="บริษัท ... จำกัด" />
          </div>
          <div className="hr-field">
            <label>ชื่อนิติบุคคล (ภาษาอังกฤษ)</label>
            <input className="hr-input" value={form.nameEn || ''} onChange={(e) => setField('nameEn', e.target.value)} placeholder="Example Co., Ltd." />
          </div>
          <div className="hr-field">
            <label>เลขประจำตัวผู้เสียภาษี 13 หลัก *</label>
            <input className="hr-input" maxLength={13} value={form.taxId || ''} onChange={(e) => setField('taxId', e.target.value.replace(/\D/g, '').slice(0, 13))} placeholder="01055XXXXXXXX" />
          </div>
          <div className="hr-field">
            <label>รหัสสาขา (5 หลัก)</label>
            <input className="hr-input" maxLength={5} value={form.taxBranchCode || ''} onChange={(e) => setField('taxBranchCode', e.target.value)} placeholder="00000" />
          </div>
          <div className="hr-field">
            <label>โทรศัพท์</label>
            <input className="hr-input" value={form.phone || ''} onChange={(e) => setField('phone', e.target.value)} placeholder="02-XXX-XXXX" />
          </div>
          <div className="hr-field">
            <label>อีเมลติดต่อ</label>
            <input className="hr-input" type="email" value={form.email || ''} onChange={(e) => setField('email', e.target.value)} placeholder="hr@company.example" />
          </div>
          <div className="hr-field">
            <label>เว็บไซต์</label>
            <input className="hr-input" value={form.website || ''} onChange={(e) => setField('website', e.target.value)} placeholder="https://company.example" />
          </div>
          <div className="hr-field">
            <label>คำนำหน้ารหัสพนักงานอัตโนมัติ</label>
            <input className="hr-input" value={form.employeeIdPrefix || ''} onChange={(e) => setField('employeeIdPrefix', e.target.value)} placeholder="EMP-" />
          </div>
        </div>
        <div className="hr-field" style={{ marginTop: 4 }}>
          <label>ที่อยู่จดทะเบียนบริษัท (ใช้บนสลิปและ 50 ทวิ) *</label>
          <textarea
            className="hr-input"
            rows={2}
            value={form.address || ''}
            onChange={(e) => setField('address', e.target.value)}
            placeholder="เลขที่ อาคาร ถนน แขวง/ตำบล เขต/อำเภอ จังหวัด รหัสไปรษณีย์"
          />
        </div>
      </div>

      {/* 2. Brand Colors */}
      <div className="hr-card">
        <h4 className="hr-section-title" style={{ marginTop: 0 }}>🎨 สีประจำแบรนด์ (Brand Colors)</h4>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 14 }}>
          <ColorSwatchPicker
            label="สีหลักของแบรนด์ (Primary Color)"
            value={form.primaryColor}
            onChange={(val) => setField('primaryColor', val)}
            presets={PRIMARY_PRESETS}
          />
          <ColorSwatchPicker
            label="สีรอง (Accent Color)"
            value={form.accentColor}
            onChange={(val) => setField('accentColor', val)}
            presets={ACCENT_PRESETS}
          />
        </div>
        {/* Live Preview */}
        <div style={{
          marginTop: 12,
          padding: 14,
          borderRadius: 12,
          border: '1px solid var(--hr-border)',
          background: `linear-gradient(135deg, ${form.accentColor || '#0F2942'} 0%, ${form.primaryColor || '#0284C7'} 100%)`,
          color: '#FFFFFF',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          flexWrap: 'wrap',
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            {resolvePreviewSrc(form.logoLightUrl) && (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={resolvePreviewSrc(form.logoLightUrl)}
                alt="Preview Logo"
                style={{ width: 36, height: 36, objectFit: 'contain', borderRadius: 8, background: '#fff', padding: 3 }}
              />
            )}
            <div>
              <div style={{ fontWeight: 700, fontSize: 15 }}>{form.displayName || 'HR Pro Suite'}</div>
              <div style={{ fontSize: 11.5, opacity: 0.9 }}>{form.legalName || form.productLabel || 'ตัวอย่างหัวแบรนด์'}</div>
            </div>
          </div>
          <span style={{ background: 'rgba(255,255,255,0.2)', padding: '5px 12px', borderRadius: 999, fontSize: 12, fontWeight: 600 }}>
            ตัวอย่างธีมสีแบรนด์
          </span>
        </div>
      </div>

      {/* 3. Logos, Signature, Stamp */}
      <div className="hr-card">
        <h4 className="hr-section-title" style={{ marginTop: 0 }}>🖼️ โลโก้ ลายเซ็นผู้มีอำนาจ และตราประทับ</h4>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(290px, 1fr))', gap: 12 }}>
          <ImageFieldWithUpload
            label="โลโก้หลัก (Light Mode URL / อัปโหลด)"
            fieldKey="logoLightUrl"
            value={form.logoLightUrl}
            onChange={(val) => setField('logoLightUrl', val)}
            placeholder="/brand/hr-pro-logo.svg หรือ https://..."
            onError={(msg) => showToast(msg, true)}
            quickAssets={logoAssets}
          />
          <ImageFieldWithUpload
            label="โลโก้พื้นเข้ม (Dark Mode URL / อัปโหลด)"
            fieldKey="logoDarkUrl"
            value={form.logoDarkUrl}
            onChange={(val) => setField('logoDarkUrl', val)}
            placeholder="/brand/hr-pro-logo.svg หรือ https://..."
            onError={(msg) => showToast(msg, true)}
            quickAssets={logoAssets}
          />
          <ImageFieldWithUpload
            label="โลโก้สำหรับเอกสารทางการ (สลิป / หนังสือรับรอง)"
            fieldKey="logoDocumentUrl"
            value={form.logoDocumentUrl}
            onChange={(val) => setField('logoDocumentUrl', val)}
            placeholder="https://... หรืออัปโหลดไฟล์ PNG/SVG"
            onError={(msg) => showToast(msg, true)}
            quickAssets={logoAssets}
          />
          <ImageFieldWithUpload
            label="ลายเซ็นผู้มีอำนาจ (Signature URL / อัปโหลด)"
            fieldKey="signatureUrl"
            value={form.signatureUrl}
            onChange={(val) => setField('signatureUrl', val)}
            placeholder="https://... หรือเลือกจากคลังลายเซ็น"
            onError={(msg) => showToast(msg, true)}
            quickAssets={sigAssets}
          />
          <ImageFieldWithUpload
            label="ตราประทับบริษัท (Company Stamp URL / อัปโหลด)"
            fieldKey="stampUrl"
            value={form.stampUrl}
            onChange={(val) => setField('stampUrl', val)}
            placeholder="https://... หรือเลือกจากคลังตราประทับ"
            onError={(msg) => showToast(msg, true)}
            quickAssets={stampAssets}
          />
        </div>
      </div>

      {/* 4. Bank & Document Settings */}
      <div className="hr-card">
        <h4 className="hr-section-title" style={{ marginTop: 0 }}>🏦 บัญชีธนาคารและตั้งค่าเอกสาร</h4>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 12 }}>
          <div className="hr-field">
            <label>ธนาคารบริษัท (Bank Name)</label>
            <input className="hr-input" value={form.bankName || ''} onChange={(e) => setField('bankName', e.target.value)} placeholder="เช่น ธนาคารกสิกรไทย" />
          </div>
          <div className="hr-field">
            <label>เลขที่บัญชีบริษัท</label>
            <input className="hr-input" value={form.bankAccountNo || ''} onChange={(e) => setField('bankAccountNo', e.target.value)} placeholder="XXX-X-XXXXX-X" />
          </div>
          <div className="hr-field">
            <label>ชื่อบัญชีบริษัท</label>
            <input className="hr-input" value={form.bankAccountName || ''} onChange={(e) => setField('bankAccountName', e.target.value)} placeholder="บจก. ..." />
          </div>
          <div className="hr-field">
            <label>ชื่อผู้มีอำนาจลงนาม</label>
            <input className="hr-input" value={form.signatoryName || ''} onChange={(e) => setField('signatoryName', e.target.value)} placeholder="เช่น นายสมชาย ใจดี" />
          </div>
          <div className="hr-field">
            <label>ตำแหน่งผู้ลงนาม</label>
            <input className="hr-input" value={form.signatoryTitle || ''} onChange={(e) => setField('signatoryTitle', e.target.value)} placeholder="เช่น กรรมการผู้จัดการ / ผู้อำนวยการฝ่ายบุคคล" />
          </div>
          <div className="hr-field">
            <label>คำนำหน้าเลขที่สลิปเงินเดือน</label>
            <input className="hr-input" value={form.docPrefixPayslip || ''} onChange={(e) => setField('docPrefixPayslip', e.target.value)} placeholder="SLIP-" />
          </div>
          <div className="hr-field">
            <label>คำนำหน้าเลขที่หนังสือรับรอง</label>
            <input className="hr-input" value={form.docPrefixCert || ''} onChange={(e) => setField('docPrefixCert', e.target.value)} placeholder="CERT-" />
          </div>
        </div>
        <div className="hr-field" style={{ marginTop: 4 }}>
          <label>หมายเหตุท้ายเอกสาร (Footer Note)</label>
          <textarea
            className="hr-input"
            rows={2}
            value={form.docFooterNote || ''}
            onChange={(e) => setField('docFooterNote', e.target.value)}
            placeholder="เช่น เอกสารนี้ออกโดยระบบอิเล็กทรอนิกส์ของบริษัท ถือเป็นเอกสารลับเฉพาะบุคคล"
          />
        </div>

        <div style={{ display: 'flex', gap: 10, marginTop: 14, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="hr-btn hr-btn-primary"
            disabled={saving}
            onClick={() => saveProfile()}
          >
            {saving ? 'กำลังบันทึก...' : '💾 บันทึกข้อมูลบริษัท แบรนด์ และเอกสาร'}
          </button>
        </div>
      </div>
    </div>
  );
}
