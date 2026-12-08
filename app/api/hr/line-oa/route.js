import { NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth';
import { requireTenantContext, TenantContextError } from '@/lib/tenantContext';
import { getTenantCompanyProfile } from '@/lib/company';
import { addAuditEntry } from '@/lib/db';
import {
  LineOaValidationError,
  getTenantLineChannel,
  getTenantLineChannelConfig,
  maskSecret,
  recordLineChannelTestResult,
  saveTenantLineChannel,
  testLineChannelConnection,
} from '@/lib/line-oa-config';

export const dynamic = 'force-dynamic';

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

function parseBotSlot(value) {
  if (value === undefined || value === null || value === '') return 1;
  const num = Number(value);
  if (num !== 1 && num !== 2) {
    throw new LineOaValidationError('botSlot ต้องเป็น 1 หรือ 2 เท่านั้น', 400);
  }
  return num;
}

export async function GET(request) {
  const { tenantCtx, errorResponse } = await resolveAdminTenant(request);
  if (errorResponse) return errorResponse;

  try {
    const url = new URL(request.url);
    const botSlot = parseBotSlot(url.searchParams.get('botSlot'));
    const channel = await getTenantLineChannelConfig(tenantCtx.tenantId, botSlot);
    const envToken = String(process.env.LINE_CHANNEL_ACCESS_TOKEN || '').trim();
    const envSecret = String(process.env.LINE_CHANNEL_SECRET || '').trim();
    const envFallbackConfigured = botSlot === 1 && Boolean(envToken || envSecret);

    return NextResponse.json({
      configured: Boolean(channel),
      channel,
      webhookPath: channel?.webhookPath || null,
      envFallbackConfigured,
      envSecretHint: envFallbackConfigured ? maskSecret(envSecret) : '',
      envTokenHint: envFallbackConfigured ? maskSecret(envToken) : '',
    });
  } catch (err) {
    if (err instanceof LineOaValidationError) {
      return NextResponse.json({ error: err.message }, { status: err.statusCode });
    }
    return NextResponse.json({ error: err?.message || 'ไม่สามารถโหลดการตั้งค่า LINE OA ได้' }, { status: 500 });
  }
}

export async function PUT(request) {
  const { tenantCtx, errorResponse } = await resolveAdminTenant(request);
  if (errorResponse) return errorResponse;

  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object') {
    return NextResponse.json({ error: 'รูปแบบข้อมูลไม่ถูกต้อง' }, { status: 400 });
  }

  try {
    const botSlot = parseBotSlot(body.botSlot);
    const channel = await saveTenantLineChannel(tenantCtx.tenantId, {
      botSlot,
      channelSecret: body.channelSecret,
      channelAccessToken: body.channelAccessToken,
      defaultTargetId: body.defaultTargetId,
      isActive: body.isActive,
      rotateWebhookToken: body.rotateWebhookToken === true,
    });

    await addAuditEntry({
      user: tenantCtx.user?.name || tenantCtx.user?.username || 'Admin',
      action: `อัปเดตการตั้งค่า LINE OA (Slot ${botSlot})`,
      channel: 'HR',
    }).catch(() => {});

    return NextResponse.json({
      success: true,
      channel,
      webhookPath: channel.webhookPath,
    });
  } catch (err) {
    if (err instanceof LineOaValidationError) {
      return NextResponse.json({ error: err.message }, { status: err.statusCode });
    }
    return NextResponse.json({ error: err?.message || 'บันทึกการตั้งค่า LINE OA ไม่สำเร็จ' }, { status: 500 });
  }
}

export async function POST(request) {
  const { tenantCtx, errorResponse } = await resolveAdminTenant(request);
  if (errorResponse) return errorResponse;

  const body = await request.json().catch(() => ({}));
  if (!body || typeof body !== 'object') {
    return NextResponse.json({ error: 'รูปแบบข้อมูลไม่ถูกต้อง' }, { status: 400 });
  }

  try {
    const botSlot = parseBotSlot(body.botSlot);
    const stored = await getTenantLineChannel(tenantCtx.tenantId, botSlot, undefined, { includeInactive: true });

    const providedToken = typeof body.channelAccessToken === 'string' ? body.channelAccessToken.trim() : '';
    const accessToken = providedToken || stored?.channelAccessToken || '';
    if (!accessToken) {
      return NextResponse.json(
        { ok: false, error: 'กรุณาระบุ Channel Access Token หรือบันทึกการตั้งค่าก่อนทดสอบ' },
        { status: 400 },
      );
    }

    const sendTestMessage = body.sendTestMessage === true || (body.sendTestMessage !== false && typeof body.targetId === 'string' && body.targetId.trim() !== '');
    const targetId = sendTestMessage
      ? String(body.targetId ?? stored?.defaultTargetId ?? '').trim()
      : '';

    if (body.sendTestMessage === true && !targetId) {
      return NextResponse.json(
        { ok: false, error: 'กรุณาระบุ Group ID หรือ User ID สำหรับส่งข้อความทดสอบ' },
        { status: 400 },
      );
    }

    const companyProfile = await getTenantCompanyProfile(tenantCtx.tenantId).catch(() => null);
    const brandName = companyProfile?.displayName || companyProfile?.legalName || '';

    const result = await testLineChannelConnection({
      accessToken,
      targetId,
      brandName,
    });

    const updatedChannel = await recordLineChannelTestResult(tenantCtx.tenantId, botSlot, result).catch(() => null);

    if (!result.ok) {
      return NextResponse.json(
        {
          ok: false,
          botInfo: result.botInfo || null,
          pushSent: false,
          error: result.error || 'ทดสอบการเชื่อมต่อไม่สำเร็จ',
          channel: updatedChannel,
        },
        { status: result.status === 400 ? 400 : 502 },
      );
    }

    return NextResponse.json({
      ok: true,
      botInfo: result.botInfo,
      pushSent: Boolean(result.pushSent),
      channel: updatedChannel,
    });
  } catch (err) {
    if (err instanceof LineOaValidationError) {
      return NextResponse.json({ error: err.message }, { status: err.statusCode });
    }
    return NextResponse.json({ error: err?.message || 'เกิดข้อผิดพลาดระหว่างทดสอบการเชื่อมต่อ' }, { status: 500 });
  }
}
