'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import AppIcon from '@/components/ui/Icons';

export default function ChangePasswordPage() {
  const router = useRouter();
  const [form, setForm] = useState({ currentPassword: '', newPassword: '', confirm: '' });
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [forced, setForced] = useState(false);

  useEffect(() => {
    fetch('/api/auth/me')
      .then((r) => {
        if (r.status === 401) { router.replace('/'); return null; }
        return r.json();
      })
      .then((d) => { if (d) setForced(d.mustChangePassword === true); })
      .catch(() => {});
  }, [router]);

  async function submit(e) {
    e.preventDefault();
    setError('');
    if (form.newPassword !== form.confirm) { setError('รหัสผ่านใหม่และการยืนยันไม่ตรงกัน'); return; }
    setLoading(true);
    try {
      const res = await fetch('/api/me/password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword: form.currentPassword, newPassword: form.newPassword }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setError(data.error || 'เปลี่ยนรหัสผ่านไม่สำเร็จ'); setLoading(false); return; }
      try {
        const stored = JSON.parse(localStorage.getItem('hr-user') || 'null');
        if (stored) localStorage.setItem('hr-user', JSON.stringify({ ...stored, mustChangePassword: false }));
      } catch {}
      router.replace('/');
    } catch {
      setError('ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์ได้ กรุณาลองใหม่อีกครั้ง');
      setLoading(false);
    }
  }

  const set = (key) => (e) => setForm((p) => ({ ...p, [key]: e.target.value }));

  return (
    <div className="login-root">
      <div className="login-card">
        <div className="login-header">
          <h1 className="login-heading">{forced ? 'ตั้งรหัสผ่านใหม่' : 'เปลี่ยนรหัสผ่าน'}</h1>
          <p className="login-subheading">
            {forced
              ? 'บัญชีนี้ใช้รหัสผ่านชั่วคราว กรุณาตั้งรหัสผ่านของคุณเองก่อนเริ่มใช้งาน'
              : 'กรอกรหัสผ่านปัจจุบันและรหัสผ่านใหม่'}
          </p>
        </div>
        <form onSubmit={submit} className="login-form">
          {error && (
            <div className="login-error-banner" role="alert">
              <AppIcon name="alert-triangle" size={18} style={{ color: '#DC2626' }} />
              <span>{error}</span>
            </div>
          )}
          <div className="form-group">
            <label htmlFor="currentPassword">รหัสผ่านปัจจุบัน{forced ? ' (รหัสชั่วคราวที่ได้รับ)' : ''}</label>
            <div className="input-with-icon">
              <input id="currentPassword" type="password" value={form.currentPassword} onChange={set('currentPassword')} autoComplete="current-password" required />
            </div>
          </div>
          <div className="form-group">
            <label htmlFor="newPassword">รหัสผ่านใหม่ (อย่างน้อย 8 ตัวอักษร)</label>
            <div className="input-with-icon">
              <input id="newPassword" type="password" value={form.newPassword} onChange={set('newPassword')} autoComplete="new-password" minLength={8} required />
            </div>
          </div>
          <div className="form-group">
            <label htmlFor="confirm">ยืนยันรหัสผ่านใหม่</label>
            <div className="input-with-icon">
              <input id="confirm" type="password" value={form.confirm} onChange={set('confirm')} autoComplete="new-password" minLength={8} required />
            </div>
          </div>
          <button type="submit" className="login-submit-btn" disabled={loading}>
            <span>{loading ? 'กำลังบันทึก...' : 'บันทึกรหัสผ่านใหม่'}</span>
          </button>
        </form>
      </div>
    </div>
  );
}
