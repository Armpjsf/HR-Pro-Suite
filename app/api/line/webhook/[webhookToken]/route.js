import { NextResponse } from 'next/server';
import { getLineChannelByWebhookToken } from '@/lib/line-oa-config';
import { handleLineWebhookRequest } from '@/lib/line-webhook-handler';

export async function POST(request, { params }) {
  const { webhookToken } = await params;
  const channel = await getLineChannelByWebhookToken(webhookToken);

  if (!channel || !channel.isActive) {
    return NextResponse.json({ error: 'LINE channel not found or inactive' }, { status: 404 });
  }

  return handleLineWebhookRequest(request, {
    tenantId: channel.tenantId,
    channelSecret: channel.channelSecret,
    channelAccessToken: channel.channelAccessToken,
    allowEmptySecret: false,
  });
}

export async function GET(_request, { params }) {
  const { webhookToken } = await params;
  const channel = await getLineChannelByWebhookToken(webhookToken);

  if (!channel || !channel.isActive) {
    return NextResponse.json({ error: 'LINE channel not found or inactive' }, { status: 404 });
  }

  return NextResponse.json({
    status: 'LINE webhook is active and ready',
    botSlot: channel.botSlot,
  });
}
