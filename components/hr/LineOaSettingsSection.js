'use client';

import { useCallback, useEffect, useState } from 'react';
import { authHeaders } from '@/components/hr/exportUtils';

const SETUP_STEPS = [
  {
    step: 1,
    title: 'สร้าง Messaging API Channel ใน LINE Developers',
    detail: 'เข้าไปที่ LINE Developers Console เลือก Provider ของบริษัท แล้วสร้าง Messaging API Channel ใหม่',
    link: 'https://developers.line.biz/console/',
    linkLabel: 'เปิด LINE Developers Console ↗',
  },
  {
    step: 2,
    title: 'นำ Channel Secret และ Access Token มาบันทึก',
    detail: 'คัดลอก Channel Secret (แท็บ Basic settings) และกด Issue Channel Access Token แบบ long-lived (แท็บ Messaging API) มาวางในฟอร์มด้านล่างแล้วกดบันทึก',
  },
  {
    step: 3,
    title: 'ตั้งค่า Webhook URL และเปิด Use webhook',
    detail: 'คัดลอก Webhook URL เฉพาะองค์กรจากกล่องด้านล่าง ไปวางในช่อง Webhook URL ที่แท็บ Messaging API แล้วกด Verify พร้อมเปิด Use webhook',
  },
  {
    step: 4,
    title: 'ทดสอบการเชื่อมต่อและส่งข้อความทดสอบ',
    detail: 'กดปุ่ม "ทดสอบการเชื่อมต่อ" เพื่อตรวจชื่อและรูปโปรไฟล์บอท หรือกรอก Group/User ID แล้วกด "ส่งข้อความทดสอบ" เพื่อยืนยันการส่งข้อความ',
  },
];

export default function LineOaSettingsSection({ showToast }) {
  const [loading, setLoading] = useState(true);
  const [forbidden, setForbidden] = useState(false);
  const [channel, setChannel] = useState(null);
  const [envFallback, setEnvFallback] = useState({ configured: false, secretHint: '', tokenHint: '' });

  const [channelSecret, setChannelSecret] = useState('');
  const [channelAccessToken, setChannelAccessToken] = useState('');
  const [defaultTargetId, setDefaultTargetId] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [showSecret, setShowSecret] = useState(false);
  const [showToken, setShowToken] = useState(false);

  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [pushTesting, setPushTesting] = useState(false);
  const [testResult, setTestResult] = useState(null);

  const origin = typeof window !== 'undefined' ? window.location.origin : '';

  const applyServerState = useCallback((data) => {
    const ch = data?.channel || null;
    setChannel(ch);
    setEnvFallback({
      configured: Boolean(data?.envFallbackConfigured),
      secretHint: data?.envSecretHint || '',
      tokenHint: data?.envTokenHint || '',
    });
    setDefaultTargetId(ch?.defaultTargetId || '');
    setIsActive(ch ? ch.isActive !== false : true);
    if (ch?.botName || ch?.botPictureUrl || ch?.lastTestStatus) {
      setTestResult((prev) => prev || {
        ok: ch.lastTestStatus === 'ok',
        botInfo: ch.botName || ch.botPictureUrl || ch.botBasicId ? {
          displayName: ch.botName,
          pictureUrl: ch.botPictureUrl,
          basicId: ch.botBasicId,
        } : null,
        error: ch.lastTestError || null,
      });
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/hr/line-oa', { headers: authHeaders(), cache: 'no-store' })
      .then(async (r) => {
        if (r.status === 403) {
          if (!cancelled) setForbidden(true);
          return null;
        }
        const d = await r.json().catch(() => null);
        if (!cancelled && r.ok && d) {
          applyServerState(d);
        }
        return d;
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, [applyServerState]);

  const webhookUrl = channel?.webhookPath
    ? `${origin}${channel.webhookPath}`
    : '';

  const handleCopyWebhook = async () => {
    if (!webhookUrl) {
      showToast('กรุณาบันทึก Channel Secret และ Access Token ก่อนเพื่อสร้าง Webhook URL', true);
      return;
    }
    try {
      await navigator.clipboard.writeText(webhookUrl);
      showToast('คัดลอก Webhook URL แล้ว');
    } catch {
      showToast('ไม่สามารถคัดลอกอัตโนมัติได้ กรุณาคัดลอกจากช่องข้อความโดยตรง', true);
    }
  };

  const handleSave = async (rotateWebhookToken = false) => {
    if (!channel && (!channelSecret.trim() || !channelAccessToken.trim())) {
      showToast('กรุณากรอกทั้ง Channel Secret และ Channel Access Token', true);
      return;
    }

    setSaving(true);
    try {
      const payload = {
        botSlot: 1,
        defaultTargetId: defaultTargetId.trim(),
        isActive,
        rotateWebhookToken,
      };
      if (channelSecret.trim()) payload.channelSecret = channelSecret.trim();
      if (channelAccessToken.trim()) payload.channelAccessToken = channelAccessToken.trim();

      const res = await fetch('/api/hr/line-oa', {
        method: 'PUT',
        headers: authHeaders(true),
        body: JSON.stringify(payload),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast(d.error || 'บันทึกการตั้งค่า LINE OA ไม่สำเร็จ', true);
        return;
      }
      setChannel(d.channel);
      setChannelSecret('');
      setChannelAccessToken('');
      showToast(rotateWebhookToken ? 'สร้าง Webhook URL ใหม่และบันทึกแล้ว' : 'บันทึกการตั้งค่า LINE OA สำเร็จ');
    } catch {
      showToast('เชื่อมต่อเซิร์ฟเวอร์ไม่สำเร็จ', true);
    } finally {
      setSaving(false);
    }
  };

  const runConnectionTest = async (sendTestMessage) => {
    if (sendTestMessage && !defaultTargetId.trim()) {
      showToast('กรุณากรอก Default Admin Group / User ID ก่อนส่งข้อความทดสอบ', true);
      return;
    }

    if (sendTestMessage) setPushTesting(true);
    else setTesting(true);

    try {
      const payload = {
        botSlot: 1,
        sendTestMessage,
      };
      if (channelAccessToken.trim()) {
        payload.channelAccessToken = channelAccessToken.trim();
      }
      if (sendTestMessage) {
        payload.targetId = defaultTargetId.trim();
      }

      const res = await fetch('/api/hr/line-oa', {
        method: 'POST',
        headers: authHeaders(true),
        body: JSON.stringify(payload),
      });
      const d = await res.json().catch(() => ({}));
      setTestResult({
        ok: Boolean(d.ok),
        botInfo: d.botInfo || null,
        pushSent: Boolean(d.pushSent),
        error: d.error || null,
      });
      if (d.channel) {
        setChannel(d.channel);
      }

      if (!res.ok || !d.ok) {
        showToast(d.error || 'ทดสอบการเชื่อมต่อ LINE OA ไม่สำเร็จ', true);
        return;
      }
      showToast(
        sendTestMessage
          ? `เชื่อมต่อบอท ${d.botInfo?.displayName || ''} และส่งข้อความทดสอบสำเร็จ`
          : `เชื่อมต่อบอท ${d.botInfo?.displayName || ''} สำเร็จ`,
      );
    } catch {
      showToast('ไม่สามารถทดสอบการเชื่อมต่อได้', true);
    } finally {
      setTesting(false);
      setPushTesting(false);
    }
  };

  if (loading) {
    return <div className="hr-card hr-empty">กำลังโหลดการตั้งค่า LINE OA...</div>;
  }

  if (forbidden) {
    return (
      <div className="hr-card">
        <h3 className="hr-section-title">💬 เชื่อมต่อ LINE Official Account (LINE OA)</h3>
        <p style={{ fontSize: 13.5, color: 'var(--hr-text-2)', margin: '8px 0 0' }}>
          สิทธิ์การตั้งค่า LINE OA Channel Secret และ Access Token สงวนไว้สำหรับผู้ดูแลระบบ (Admin) เท่านั้น
        </p>
      </div>
    );
  }

  const displayBot = testResult?.botInfo || (channel?.botName || channel?.botPictureUrl || channel?.botBasicId
    ? { displayName: channel.botName, pictureUrl: channel.botPictureUrl, basicId: channel.botBasicId }
    : null);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Status Header */}
      <div className="hr-card" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <h3 className="hr-section-title" style={{ margin: 0 }}>💬 เชื่อมต่อ LINE Official Account (LINE OA)</h3>
            {channel ? (
              <span className={`hr-badge ${channel.isActive ? 'hr-badge-green' : 'hr-badge-yellow'}`}>
                {channel.isActive ? '✓ เชื่อมต่อเฉพาะองค์กรแล้ว' : '⏸ ปิดใช้งานชั่วคราว'}
              </span>
            ) : envFallback.configured ? (
              <span className="hr-badge hr-badge-blue">⚙ ใช้ค่า Fallback จาก Environment (.env)</span>
            ) : (
              <span className="hr-badge hr-badge-yellow">⚠ ยังไม่ได้เชื่อมต่อ LINE OA</span>
            )}
          </div>
          <p style={{ fontSize: 12.5, color: 'var(--hr-text-3)', margin: '6px 0 0', lineHeight: 1.6 }}>
            เชื่อมต่อบอท LINE OA ของบริษัทคุณเองสำหรับตอบคำถาม AI, ส่งสลิปเงินเดือนอัตโนมัติ และแจ้งเตือนพนักงาน (Credential เข้ารหัส AES-256-GCM บนเซิร์ฟเวอร์)
          </p>
        </div>

        {displayBot && (
          <div style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            padding: '8px 12px',
            borderRadius: 10,
            background: '#f8fafc',
            border: '1px solid #e2e8f0',
          }}>
            {displayBot.pictureUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={displayBot.pictureUrl}
                alt={displayBot.displayName || 'LINE Bot'}
                style={{ width: 40, height: 40, borderRadius: '50%', objectFit: 'cover', border: '1px solid #cbd5e1' }}
              />
            ) : (
              <div style={{ width: 40, height: 40, borderRadius: '50%', background: '#06C755', color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700 }}>
                L
              </div>
            )}
            <div>
              <div style={{ fontWeight: 700, fontSize: 13.5, color: 'var(--hr-text)' }}>
                {displayBot.displayName || 'LINE Official Account'}
              </div>
              <div style={{ fontSize: 11.5, color: 'var(--hr-text-3)' }}>
                {displayBot.basicId || 'เชื่อมต่อบอทแล้ว'}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* 4-Step Setup Guide */}
      <div className="hr-card">
        <h4 className="hr-section-title" style={{ marginTop: 0 }}>📘 คู่มือการเชื่อมต่อ LINE OA (4 ขั้นตอน)</h4>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 12 }}>
          {SETUP_STEPS.map((item) => (
            <div
              key={item.step}
              style={{
                padding: 12,
                borderRadius: 10,
                background: '#f8fafc',
                border: '1px solid #e2e8f0',
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{
                  width: 24,
                  height: 24,
                  borderRadius: '50%',
                  background: '#06C755',
                  color: '#fff',
                  fontSize: 12,
                  fontWeight: 700,
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                }}>
                  {item.step}
                </span>
                <span style={{ fontWeight: 600, fontSize: 13, color: 'var(--hr-text)' }}>{item.title}</span>
              </div>
              <p style={{ fontSize: 12, color: 'var(--hr-text-2)', margin: 0, lineHeight: 1.55 }}>{item.detail}</p>
              {item.link && (
                <a
                  href={item.link}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{ fontSize: 12, fontWeight: 600, color: '#0284c7', textDecoration: 'none', marginTop: 'auto' }}
                >
                  {item.linkLabel}
                </a>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* Webhook URL Card */}
      <div className="hr-card">
        <h4 className="hr-section-title" style={{ marginTop: 0 }}>🔗 Webhook URL เฉพาะองค์กร</h4>
        <p style={{ fontSize: 12.5, color: 'var(--hr-text-3)', marginTop: 0, marginBottom: 10 }}>
          นำ URL นี้ไปใส่ใน LINE Developers Console → Messaging API → Webhook URL แล้วเปิดใช้งาน Use webhook
        </p>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <input
            className="hr-input"
            readOnly
            value={webhookUrl || 'บันทึก Channel Secret และ Access Token ด้านล่างเพื่อสร้าง Webhook URL'}
            style={{ flex: 1, minWidth: 260, fontFamily: 'monospace', fontSize: 12.5, background: '#f8fafc' }}
            aria-label="Webhook URL"
          />
          <button
            type="button"
            className="hr-btn hr-btn-primary"
            onClick={handleCopyWebhook}
            disabled={!webhookUrl}
          >
            📋 Copy Webhook URL
          </button>
          {channel && (
            <button
              type="button"
              className="hr-btn"
              disabled={saving}
              onClick={() => handleSave(true)}
              title="สร้าง Webhook Token ใหม่ (ต้องนำ URL ใหม่ไปอัปเดตใน LINE Developers Console ด้วย)"
            >
              🔄 สร้าง URL ใหม่
            </button>
          )}
        </div>
      </div>

      {/* Credentials Form */}
      <div className="hr-card">
        <h4 className="hr-section-title" style={{ marginTop: 0 }}>🔐 ข้อมูลการเชื่อมต่อ Messaging API</h4>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 14 }}>
          <div className="hr-field">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <label htmlFor="line-channel-secret">Channel Secret</label>
              {(channel?.secretHint || envFallback.secretHint) && (
                <span style={{ fontSize: 11.5, color: '#15803d', fontFamily: 'monospace' }}>
                  บันทึกแล้ว: {channel?.secretHint || envFallback.secretHint}
                </span>
              )}
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              <input
                id="line-channel-secret"
                type={showSecret ? 'text' : 'password'}
                className="hr-input"
                autoComplete="new-password"
                value={channelSecret}
                onChange={(e) => setChannelSecret(e.target.value)}
                placeholder={channel?.secretHint ? `คงค่าเดิม (${channel.secretHint}) หรือกรอกใหม่เพื่อเปลี่ยน` : 'เช่น 32 ตัวอักษรจาก Basic settings'}
                style={{ flex: 1, fontFamily: 'monospace' }}
              />
              <button
                type="button"
                className="hr-btn"
                onClick={() => setShowSecret((v) => !v)}
                aria-label="สลับการแสดง Channel Secret"
              >
                {showSecret ? 'ซ่อน' : 'แสดง'}
              </button>
            </div>
          </div>

          <div className="hr-field">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <label htmlFor="line-access-token">Channel Access Token (long-lived)</label>
              {(channel?.tokenHint || envFallback.tokenHint) && (
                <span style={{ fontSize: 11.5, color: '#15803d', fontFamily: 'monospace' }}>
                  บันทึกแล้ว: {channel?.tokenHint || envFallback.tokenHint}
                </span>
              )}
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              <input
                id="line-access-token"
                type={showToken ? 'text' : 'password'}
                className="hr-input"
                autoComplete="new-password"
                value={channelAccessToken}
                onChange={(e) => setChannelAccessToken(e.target.value)}
                placeholder={channel?.tokenHint ? `คงค่าเดิม (${channel.tokenHint}) หรือกรอกใหม่เพื่อเปลี่ยน` : 'วาง Channel Access Token จาก Messaging API'}
                style={{ flex: 1, fontFamily: 'monospace' }}
              />
              <button
                type="button"
                className="hr-btn"
                onClick={() => setShowToken((v) => !v)}
                aria-label="สลับการแสดง Channel Access Token"
              >
                {showToken ? 'ซ่อน' : 'แสดง'}
              </button>
            </div>
          </div>
        </div>

        <div className="hr-field" style={{ marginTop: 12 }}>
          <label htmlFor="line-default-target">Default Admin Group ID / User ID (สำหรับส่งข้อความทดสอบหรือแจ้งเตือนส่วนกลาง)</label>
          <input
            id="line-default-target"
            type="text"
            className="hr-input"
            value={defaultTargetId}
            onChange={(e) => setDefaultTargetId(e.target.value)}
            placeholder="เช่น Cxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx หรือ Uxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"
            style={{ fontFamily: 'monospace' }}
          />
        </div>

        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, marginTop: 10, fontSize: 13.5, cursor: 'pointer' }}>
          <input
            type="checkbox"
            checked={isActive}
            onChange={(e) => setIsActive(e.target.checked)}
          />
          <span>เปิดใช้งานบอท LINE OA นี้ (รับ Webhook และส่งแจ้งเตือนสลิปเงินเดือน)</span>
        </label>

        {/* Action Buttons */}
        <div style={{ display: 'flex', gap: 10, marginTop: 16, flexWrap: 'wrap', alignItems: 'center' }}>
          <button
            type="button"
            className="hr-btn hr-btn-primary"
            disabled={saving}
            onClick={() => handleSave(false)}
          >
            {saving ? 'กำลังบันทึก...' : '💾 บันทึกการตั้งค่า LINE OA'}
          </button>

          <button
            type="button"
            className="hr-btn"
            disabled={testing || pushTesting || (!channel && !channelAccessToken.trim() && !envFallback.configured)}
            onClick={() => runConnectionTest(false)}
          >
            {testing ? '⏳ กำลังทดสอบ...' : '🔌 ทดสอบการเชื่อมต่อ'}
          </button>

          <button
            type="button"
            className="hr-btn"
            disabled={testing || pushTesting || !defaultTargetId.trim() || (!channel && !channelAccessToken.trim() && !envFallback.configured)}
            onClick={() => runConnectionTest(true)}
          >
            {pushTesting ? '⏳ กำลังส่ง...' : '📨 ส่งข้อความทดสอบ'}
          </button>
        </div>

        {/* Test Feedback Box */}
        {(testResult || channel?.lastTestedAt) && (
          <div
            style={{
              marginTop: 14,
              padding: 12,
              borderRadius: 10,
              border: `1px solid ${(testResult ? testResult.ok : channel?.lastTestStatus === 'ok') ? '#bbf7d0' : '#fecaca'}`,
              background: (testResult ? testResult.ok : channel?.lastTestStatus === 'ok') ? '#f0fdf4' : '#fef2f2',
              display: 'flex',
              alignItems: 'center',
              gap: 12,
              flexWrap: 'wrap',
            }}
          >
            {displayBot?.pictureUrl && (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={displayBot.pictureUrl}
                alt={displayBot.displayName || 'Bot avatar'}
                style={{ width: 44, height: 44, borderRadius: '50%', objectFit: 'cover', border: '1px solid #cbd5e1' }}
              />
            )}
            <div style={{ flex: 1, minWidth: 200 }}>
              <div style={{ fontWeight: 700, fontSize: 13.5, color: (testResult ? testResult.ok : channel?.lastTestStatus === 'ok') ? '#15803d' : '#b91c1c' }}>
                {(testResult ? testResult.ok : channel?.lastTestStatus === 'ok')
                  ? `✓ เชื่อมต่อสำเร็จ${displayBot?.displayName ? `: ${displayBot.displayName}` : ''}${testResult?.pushSent ? ' (ส่งข้อความทดสอบแล้ว)' : ''}`
                  : `✗ ทดสอบการเชื่อมต่อไม่สำเร็จ`}
              </div>
              {displayBot?.basicId && (
                <div style={{ fontSize: 12, color: '#475569' }}>LINE Basic ID: {displayBot.basicId}</div>
              )}
              {(testResult?.error || channel?.lastTestError) && !(testResult?.ok) && (
                <div style={{ fontSize: 12, color: '#991b1b', marginTop: 2 }}>
                  {testResult?.error || channel?.lastTestError}
                </div>
              )}
              {channel?.lastTestedAt && (
                <div style={{ fontSize: 11, color: '#64748b', marginTop: 2 }}>
                  ทดสอบล่าสุด: {new Date(channel.lastTestedAt).toLocaleString('th-TH')}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
