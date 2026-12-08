import crypto from 'crypto';
import { supabase } from './supabase.js';
import { getDeploymentTenantId } from './deployment-tenant.js';

const LINE_BOT_INFO_URL = 'https://api.line.me/v2/bot/info';
const LINE_PUSH_URL = 'https://api.line.me/v2/bot/message/push';

export class LineOaValidationError extends Error {
  constructor(message, statusCode = 400) {
    super(message);
    this.name = 'LineOaValidationError';
    this.statusCode = statusCode;
  }
}

function resolveTenantId(contextOrTenantId) {
  if (typeof contextOrTenantId === 'string' && contextOrTenantId.trim()) {
    return contextOrTenantId.trim();
  }
  if (contextOrTenantId && typeof contextOrTenantId === 'object' && typeof contextOrTenantId.tenantId === 'string' && contextOrTenantId.tenantId.trim()) {
    return contextOrTenantId.tenantId.trim();
  }
  return getDeploymentTenantId();
}

function normalizeBotSlot(botSlot) {
  if (botSlot === undefined || botSlot === null || botSlot === '') return 1;
  const parsed = Number(botSlot);
  if (parsed !== 1 && parsed !== 2) {
    throw new LineOaValidationError('botSlot ต้องเป็น 1 หรือ 2 เท่านั้น', 400);
  }
  return parsed;
}

function isMissingRelationError(err) {
  const msg = String(err?.message || '');
  const code = String(err?.code || '');
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    /relation\s+["'\w.]+\s+does not exist|could not find the table/i.test(msg)
  );
}

function getEncryptionKey() {
  const raw =
    process.env.LINE_CREDENTIALS_ENCRYPTION_KEY ||
    process.env.JWT_SECRET ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    (process.env.NODE_ENV !== 'production' ? 'hr-ai-chatbot-secret-key-dev-only' : '');

  if (!raw) {
    throw new Error('Missing encryption key: configure LINE_CREDENTIALS_ENCRYPTION_KEY, JWT_SECRET, or SUPABASE_SERVICE_ROLE_KEY');
  }
  return crypto.createHash('sha256').update(String(raw)).digest();
}

export function encryptSecret(plaintext) {
  const value = String(plaintext ?? '');
  if (!value) return '';
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

export function decryptSecret(payload) {
  const value = String(payload ?? '').trim();
  if (!value) return '';
  const parts = value.split(':');
  if (parts.length !== 4 || parts[0] !== 'v1') {
    throw new Error('Invalid encrypted credential format');
  }
  const iv = Buffer.from(parts[1], 'base64');
  const tag = Buffer.from(parts[2], 'base64');
  const ciphertext = Buffer.from(parts[3], 'base64');
  if (iv.length !== 12 || tag.length !== 16) {
    throw new Error('Invalid encrypted credential payload');
  }
  const decipher = crypto.createDecipheriv('aes-256-gcm', getEncryptionKey(), iv);
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return decrypted.toString('utf8');
}

export function maskSecret(str) {
  const s = String(str ?? '').trim();
  if (!s) return '';
  if (s.length <= 4) return '****';
  return `${'*'.repeat(8)}${s.slice(-4)}`;
}

export function generateWebhookToken() {
  return crypto.randomBytes(24).toString('base64url');
}

export function toPublicChannelDto(row, source = 'database') {
  if (!row) return null;
  const webhookToken = row.webhook_token || null;
  return {
    id: row.id || null,
    tenantId: row.tenant_id,
    botSlot: Number(row.bot_slot || 1),
    botName: row.bot_name || null,
    botPictureUrl: row.bot_picture_url || null,
    botBasicId: row.bot_basic_id || null,
    secretHint: row.secret_hint || '',
    tokenHint: row.token_hint || '',
    hasChannelSecret: Boolean(row.channel_secret_enc || row.secret_hint),
    hasAccessToken: Boolean(row.channel_access_token_enc || row.token_hint),
    webhookToken,
    webhookPath: webhookToken ? `/api/line/webhook/${webhookToken}` : null,
    defaultTargetId: row.default_target_id || '',
    isActive: row.is_active !== false,
    lastTestedAt: row.last_tested_at || null,
    lastTestStatus: row.last_test_status || null,
    lastTestError: row.last_test_error || null,
    createdAt: row.created_at || null,
    updatedAt: row.updated_at || null,
    source,
  };
}

function readEnvFallbackChannel(tenantId, botSlot) {
  if (botSlot !== 1) return null;
  const channelAccessToken = String(process.env.LINE_CHANNEL_ACCESS_TOKEN || '').trim();
  const channelSecret = String(process.env.LINE_CHANNEL_SECRET || '').trim();
  if (!channelAccessToken && !channelSecret) return null;

  return {
    id: null,
    tenantId,
    botSlot: 1,
    botName: null,
    botPictureUrl: null,
    botBasicId: null,
    secretHint: maskSecret(channelSecret),
    tokenHint: maskSecret(channelAccessToken),
    hasChannelSecret: Boolean(channelSecret),
    hasAccessToken: Boolean(channelAccessToken),
    webhookToken: null,
    webhookPath: '/api/line/webhook',
    defaultTargetId: String(process.env.LINE_DEFAULT_TARGET_ID || '').trim(),
    isActive: true,
    lastTestedAt: null,
    lastTestStatus: null,
    lastTestError: null,
    createdAt: null,
    updatedAt: null,
    source: 'env',
    channelSecret,
    channelAccessToken,
  };
}

async function fetchChannelRow(tenantId, botSlot, database = supabase) {
  if (!database || typeof database.from !== 'function') {
    return { row: null, missingTable: true };
  }
  try {
    const { data, error } = await database
      .from('line_oa_channels')
      .select('*')
      .eq('tenant_id', tenantId)
      .eq('bot_slot', botSlot)
      .maybeSingle();

    if (error) {
      if (isMissingRelationError(error)) {
        return { row: null, missingTable: true };
      }
      throw new Error(`[line-oa] Failed to read line_oa_channels: ${error.message}`);
    }
    return { row: data || null, missingTable: false };
  } catch (err) {
    if (
      isMissingRelationError(err) ||
      /Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY/i.test(String(err?.message || ''))
    ) {
      return { row: null, missingTable: true };
    }
    throw err;
  }
}

/**
 * Returns masked/public LINE OA channel configuration for Admin Settings UI.
 * Never includes raw or decrypted credentials.
 */
export async function getTenantLineChannelConfig(contextOrTenantId, botSlot = 1, database = supabase) {
  const tenantId = resolveTenantId(contextOrTenantId);
  const slot = normalizeBotSlot(botSlot);
  const { row } = await fetchChannelRow(tenantId, slot, database);
  if (row) return toPublicChannelDto(row, 'database');
  return null;
}

/**
 * Server-side only: returns decrypted LINE OA credentials for a tenant (with env fallback on slot 1).
 */
export async function getTenantLineChannel(contextOrTenantId, botSlot = 1, database = supabase, options = {}) {
  const tenantId = resolveTenantId(contextOrTenantId);
  const slot = normalizeBotSlot(botSlot);
  const { row } = await fetchChannelRow(tenantId, slot, database);

  if (row) {
    const publicDto = toPublicChannelDto(row, 'database');
    if (row.is_active === false && !options.includeInactive) {
      return {
        ...publicDto,
        channelSecret: '',
        channelAccessToken: '',
      };
    }
    return {
      ...publicDto,
      channelSecret: decryptSecret(row.channel_secret_enc),
      channelAccessToken: decryptSecret(row.channel_access_token_enc),
    };
  }

  return readEnvFallbackChannel(tenantId, slot);
}

/**
 * Server-side only: resolves a tenant's LINE OA channel by its unique webhookToken.
 */
export async function getLineChannelByWebhookToken(webhookToken, database = supabase) {
  const token = String(webhookToken ?? '').trim();
  if (!token || !database || typeof database.from !== 'function') return null;

  try {
    const { data, error } = await database
      .from('line_oa_channels')
      .select('*')
      .eq('webhook_token', token)
      .maybeSingle();

    if (error) {
      if (isMissingRelationError(error)) return null;
      throw new Error(`[line-oa] Failed to resolve webhook token: ${error.message}`);
    }
    if (!data) return null;

    const publicDto = toPublicChannelDto(data, 'database');
    if (data.is_active === false) {
      return {
        ...publicDto,
        channelSecret: '',
        channelAccessToken: '',
      };
    }
    return {
      ...publicDto,
      channelSecret: decryptSecret(data.channel_secret_enc),
      channelAccessToken: decryptSecret(data.channel_access_token_enc),
    };
  } catch (err) {
    if (isMissingRelationError(err)) return null;
    throw err;
  }
}

export async function saveTenantLineChannel(contextOrTenantId, payload = {}, database = supabase) {
  const tenantId = resolveTenantId(contextOrTenantId);
  const slot = normalizeBotSlot(payload.botSlot);
  const { row: existing } = await fetchChannelRow(tenantId, slot, database);

  const rawSecret = typeof payload.channelSecret === 'string' ? payload.channelSecret.trim() : '';
  const rawToken = typeof payload.channelAccessToken === 'string' ? payload.channelAccessToken.trim() : '';

  if (!existing && (!rawSecret || !rawToken)) {
    throw new LineOaValidationError('กรุณากรอกทั้ง Channel Secret และ Channel Access Token', 400);
  }

  const channelSecretEnc = rawSecret ? encryptSecret(rawSecret) : existing.channel_secret_enc;
  const channelAccessTokenEnc = rawToken ? encryptSecret(rawToken) : existing.channel_access_token_enc;
  const secretHint = rawSecret ? maskSecret(rawSecret) : existing.secret_hint;
  const tokenHint = rawToken ? maskSecret(rawToken) : existing.token_hint;

  const webhookToken =
    payload.rotateWebhookToken === true || !existing?.webhook_token
      ? generateWebhookToken()
      : existing.webhook_token;

  const nowIso = new Date().toISOString();
  const rowToSave = {
    tenant_id: tenantId,
    bot_slot: slot,
    bot_name: payload.botName !== undefined ? (payload.botName || null) : (existing?.bot_name ?? null),
    bot_picture_url: payload.botPictureUrl !== undefined ? (payload.botPictureUrl || null) : (existing?.bot_picture_url ?? null),
    bot_basic_id: payload.botBasicId !== undefined ? (payload.botBasicId || null) : (existing?.bot_basic_id ?? null),
    channel_secret_enc: channelSecretEnc,
    channel_access_token_enc: channelAccessTokenEnc,
    secret_hint: secretHint,
    token_hint: tokenHint,
    webhook_token: webhookToken,
    default_target_id:
      payload.defaultTargetId !== undefined
        ? String(payload.defaultTargetId || '').trim() || null
        : (existing?.default_target_id ?? null),
    is_active:
      payload.isActive !== undefined
        ? Boolean(payload.isActive)
        : (existing ? existing.is_active !== false : true),
    last_tested_at: payload.lastTestedAt !== undefined ? payload.lastTestedAt : (existing?.last_tested_at ?? null),
    last_test_status: payload.lastTestStatus !== undefined ? payload.lastTestStatus : (existing?.last_test_status ?? null),
    last_test_error: payload.lastTestError !== undefined ? payload.lastTestError : (existing?.last_test_error ?? null),
    updated_at: nowIso,
  };

  if (!existing) {
    rowToSave.created_at = nowIso;
  }

  const { data, error } = await database
    .from('line_oa_channels')
    .upsert(rowToSave, { onConflict: 'tenant_id,bot_slot' })
    .select('*')
    .single();

  if (error) {
    throw new Error(`[line-oa] Failed to save channel: ${error.message}`);
  }

  return toPublicChannelDto(data, 'database');
}

export async function recordLineChannelTestResult(contextOrTenantId, botSlot = 1, result = {}, database = supabase) {
  const tenantId = resolveTenantId(contextOrTenantId);
  const slot = normalizeBotSlot(botSlot);
  const { row: existing } = await fetchChannelRow(tenantId, slot, database);
  if (!existing) return null;

  const nowIso = new Date().toISOString();
  const patch = {
    last_tested_at: nowIso,
    last_test_status: result.ok ? 'ok' : 'error',
    last_test_error: result.ok ? null : String(result.error || 'Connection test failed').slice(0, 500),
    updated_at: nowIso,
  };
  if (result.botInfo) {
    patch.bot_name = result.botInfo.displayName || existing.bot_name;
    patch.bot_picture_url = result.botInfo.pictureUrl || existing.bot_picture_url;
    patch.bot_basic_id = result.botInfo.basicId || existing.bot_basic_id;
  }

  const { data, error } = await database
    .from('line_oa_channels')
    .update(patch)
    .eq('tenant_id', tenantId)
    .eq('bot_slot', slot)
    .select('*')
    .single();

  if (error) {
    throw new Error(`[line-oa] Failed to update test result: ${error.message}`);
  }

  return toPublicChannelDto(data, 'database');
}

export async function testLineChannelConnection({ accessToken, targetId = '', brandName = '', fetchImpl = null } = {}) {
  const token = String(accessToken ?? '').trim();
  if (!token) {
    return {
      ok: false,
      status: 400,
      error: 'กรุณาระบุ Channel Access Token ก่อนทดสอบการเชื่อมต่อ',
    };
  }

  const doFetch = fetchImpl || globalThis.fetch;
  if (typeof doFetch !== 'function') {
    throw new Error('fetch is not available');
  }

  let infoRes;
  try {
    infoRes = await doFetch(LINE_BOT_INFO_URL, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });
  } catch (err) {
    return {
      ok: false,
      status: 502,
      error: `ไม่สามารถเชื่อมต่อไปยัง LINE API ได้: ${err?.message || 'Network error'}`,
    };
  }

  if (!infoRes.ok) {
    const rawErr = await infoRes.text().catch(() => '');
    let msg = rawErr;
    try {
      const parsed = JSON.parse(rawErr);
      if (parsed?.message) msg = parsed.message;
    } catch {
      // use rawErr
    }
    return {
      ok: false,
      status: infoRes.status,
      error: msg ? `LINE API (${infoRes.status}): ${msg}` : `LINE API ตอบกลับสถานะ ${infoRes.status}`,
    };
  }

  const info = await infoRes.json().catch(() => ({}));
  const botInfo = {
    userId: info.userId || null,
    basicId: info.basicId || null,
    displayName: info.displayName || null,
    pictureUrl: info.pictureUrl || null,
    chatMode: info.chatMode || null,
  };

  const cleanTargetId = String(targetId ?? '').trim();
  if (!cleanTargetId) {
    return {
      ok: true,
      botInfo,
      pushSent: false,
    };
  }

  const displayBrand = String(brandName || botInfo.displayName || 'HR System').trim();
  const pushText = `✅ ทดสอบการเชื่อมต่อ LINE OA สำเร็จ\nระบบ: ${displayBrand}\nบอท: ${botInfo.displayName || '-'}${botInfo.basicId ? ` (${botInfo.basicId})` : ''}`;

  let pushRes;
  try {
    pushRes = await doFetch(LINE_PUSH_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        to: cleanTargetId,
        messages: [{ type: 'text', text: pushText }],
      }),
    });
  } catch (err) {
    return {
      ok: false,
      status: 502,
      botInfo,
      pushSent: false,
      error: `ตรวจสอบบอทสำเร็จ แต่ส่งข้อความทดสอบไม่สำเร็จ: ${err?.message || 'Network error'}`,
    };
  }

  if (!pushRes.ok) {
    const rawPushErr = await pushRes.text().catch(() => '');
    let pushMsg = rawPushErr;
    try {
      const parsed = JSON.parse(rawPushErr);
      if (parsed?.message) pushMsg = parsed.message;
    } catch {
      // use rawPushErr
    }
    return {
      ok: false,
      status: pushRes.status,
      botInfo,
      pushSent: false,
      error: `ตรวจสอบบอทสำเร็จ แต่ส่งข้อความทดสอบไม่สำเร็จ (${pushRes.status}): ${pushMsg || 'Push failed'}`,
    };
  }

  return {
    ok: true,
    botInfo,
    pushSent: true,
  };
}
