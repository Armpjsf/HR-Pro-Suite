import { NextResponse } from 'next/server';
import { getDeploymentTenantId } from '@/lib/deployment-tenant';
import { getTenantLineChannel } from '@/lib/line-oa-config';
import { handleLineWebhookRequest } from '@/lib/line-webhook-handler';

export async function POST(request) {
  const tenantId = getDeploymentTenantId();
  const channel = await getTenantLineChannel(tenantId, 1);

  if (channel && !channel.isActive) {
    return NextResponse.json({ error: 'LINE channel is inactive' }, { status: 404 });
  }

  const channelSecret = channel?.channelSecret || process.env.LINE_CHANNEL_SECRET || '';
  const channelAccessToken = channel?.channelAccessToken || process.env.LINE_CHANNEL_ACCESS_TOKEN || '';

  return handleLineWebhookRequest(request, {
    tenantId,
    channelSecret,
    channelAccessToken,
    // Keep legacy dev-mode behavior only when neither DB nor env channel secret is configured
    allowEmptySecret: !channelSecret,
  });
}

// LINE webhook GET verification
export async function GET() {
  return NextResponse.json({ status: 'LINE webhook is active and ready' });
}
