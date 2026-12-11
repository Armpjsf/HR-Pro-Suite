import { NextResponse } from 'next/server';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import { checkRateLimit } from './rate-limit.js';
import { generateResponse } from './gemini.js';
import { getLineMappings, setLineMapping, findUserByEmployeeId, addAuditEntry } from './db.js';
import { createDownloadToken } from './auth.js';
import { getTenantCompanyProfile } from './company.js';
import { getDeploymentTenantId } from './deployment-tenant.js';
import { consumeLineLinkCode, normalizeLinkCode } from './line-link.js';

const lineMemory = new Map();

function memoryKey(tenantId, userId) {
  return `${tenantId || 'default-tenant'}:${userId || 'unknown'}`;
}

function getLineHistory(tenantId, userId) {
  return lineMemory.get(memoryKey(tenantId, userId)) || [];
}

function rememberLineTurn(tenantId, userId, userText, assistantText) {
  const key = memoryKey(tenantId, userId);
  const next = [
    ...getLineHistory(tenantId, userId),
    { role: 'user', content: userText },
    { role: 'ai', content: assistantText },
  ].slice(-8);
  lineMemory.set(key, next);
}

/**
 * ตรวจสอบความถูกต้องของ LINE Webhook Signature ด้วย timingSafeEqual
 */
export function verifyLineSignature(bodyText, signature, channelSecret, { allowEmptySecret = false } = {}) {
  const secret = String(channelSecret || '');
  if (!secret) return Boolean(allowEmptySecret);
  if (!signature || typeof signature !== 'string') return false;

  const expected = crypto
    .createHmac('SHA256', secret)
    .update(bodyText)
    .digest('base64');

  const expectedBuf = Buffer.from(expected, 'utf8');
  const receivedBuf = Buffer.from(signature, 'utf8');
  if (expectedBuf.length !== receivedBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, receivedBuf);
}

/**
 * ส่งข้อความตอบกลับไปยัง LINE Platform
 */
export async function replyLineMessage(replyToken, messages, channelAccessToken) {
  if (!channelAccessToken) {
    console.log('[LINE Mock] Reply token:', replyToken, JSON.stringify(messages, null, 2));
    return;
  }

  const res = await fetch('https://api.line.me/v2/bot/message/reply', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${channelAccessToken}`,
    },
    body: JSON.stringify({ replyToken, messages }),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`LINE reply failed: ${res.status} ${detail}`);
  }
}

/**
 * Flex Message สำหรับการติดต่อ HR ตัวจริง (Human Escalation)
 */
function createHumanEscalationResponse(employeeName = '', companyProfile = null) {
  const companyName = companyProfile?.legalName || companyProfile?.displayName || companyProfile?.name || 'ฝ่ายทรัพยากรบุคคล';
  const companyPhone = companyProfile?.phone || companyProfile?.supportPhone || 'ติดต่อผ่านระบบ HR';
  const companyEmail = companyProfile?.email || companyProfile?.supportEmail || 'ติดต่อฝ่ายบุคคลผ่านระบบ HR';
  const telUri = companyProfile?.phone ? `tel:${String(companyProfile.phone).replace(/[^+\d]/g, '')}` : null;

  const footerButtons = [];
  if (telUri) {
    footerButtons.push({
      type: 'button',
      action: { type: 'uri', label: '📞 โทรหาฝ่ายบุคคล', uri: telUri },
      style: 'primary',
      color: '#7c3aed',
      height: 'sm',
    });
  }
  footerButtons.push({
    type: 'button',
    action: { type: 'message', label: 'แจ้งให้ HR โทรกลับ', text: 'ต้องการให้เจ้าหน้าที่ HR ติดต่อกลับด่วน' },
    style: 'secondary',
    height: 'sm',
  });

  return {
    type: 'flex',
    altText: 'ช่องทางการติดต่อฝ่ายบุคคล (HR)',
    contents: {
      type: 'bubble',
      header: {
        type: 'box',
        layout: 'vertical',
        backgroundColor: '#7c3aed',
        paddingAll: '16px',
        contents: [
          { type: 'text', text: '👩‍💼 ฝ่ายทรัพยากรบุคคล (HR)', weight: 'bold', size: 'md', color: '#ffffff' },
          { type: 'text', text: companyName, size: 'xs', color: '#ddd6fe', margin: 'xs' },
        ],
      },
      body: {
        type: 'box',
        layout: 'vertical',
        spacing: 'md',
        contents: [
          {
            type: 'text',
            text: `สวัสดีค่ะคุณ ${employeeName || 'พนักงาน'} หากต้องการติดต่อเจ้าหน้าที่ HR เพื่อปรึกษาเรื่องส่วนตัว ร้องเรียน หรือสอบถามข้อมูลเพิ่มเติม สามารถติดต่อได้ตามช่องทางนี้ค่ะ:`,
            wrap: true,
            size: 'sm',
            color: '#374151',
          },
          {
            type: 'box',
            layout: 'vertical',
            margin: 'md',
            spacing: 'sm',
            backgroundColor: '#f3f4f6',
            paddingAll: '12px',
            cornerRadius: '8px',
            contents: [
              { type: 'text', text: `📞 โทรศัพท์: ${companyPhone}`, size: 'xs', weight: 'bold', color: '#1f2937' },
              { type: 'text', text: '⏰ เวลาทำการ: จันทร์ - ศุกร์ 08:30 - 17:30 น.', size: 'xs', color: '#4b5563' },
              { type: 'text', text: `✉️ อีเมล: ${companyEmail}`, size: 'xs', color: '#4b5563' },
              { type: 'separator', margin: 'sm' },
              { type: 'text', text: '🚨 เหตุฉุกเฉิน/อุบัติเหตุ 24 ชม.: โทร 1669 / สายด่วนฉุกเฉินของบริษัท', size: 'xs', color: '#dc2626', weight: 'bold' },
            ],
          },
        ],
      },
      footer: {
        type: 'box',
        layout: 'vertical',
        spacing: 'sm',
        contents: footerButtons,
      },
    },
  };
}

/**
 * Flex Message สำหรับการแสดงคำตอบและเอกสารแนบ
 */
function createFlexResponse(text, documents = [], _userName = '', downloadUser = null) {
  const baseUrl = (process.env.NEXT_PUBLIC_APP_URL || '').trim().replace(/\/$/, '');
  const contents = {
    type: 'bubble',
    header: {
      type: 'box',
      layout: 'horizontal',
      contents: [
        { type: 'text', text: '🤖 พี่ HR ผู้ช่วยอัจฉริยะ', weight: 'bold', size: 'sm', color: '#7c3aed' },
      ],
    },
    body: {
      type: 'box',
      layout: 'vertical',
      contents: [
        {
          type: 'text',
          text: text.replace(/\*\*/g, '').replace(/<br\/>/g, '\n').slice(0, 1800),
          wrap: true,
          size: 'sm',
          color: '#1f2937',
          lineSpacing: '4px',
        },
      ],
    },
  };

  if (documents.length > 0) {
    contents.footer = {
      type: 'box',
      layout: 'vertical',
      spacing: 'sm',
      contents: [
        {
          type: 'text',
          text: '📄 แตะปุ่มด้านล่างเพื่อดาวน์โหลดไฟล์จริง:',
          size: 'xs',
          color: '#6b7280',
          weight: 'bold',
        },
        ...documents.slice(0, 5).map((doc) => {
          const downloadUrl = `${baseUrl}/api/documents/${doc.id}/download${downloadUser ? `?token=${encodeURIComponent(createDownloadToken(downloadUser, doc.id))}` : ''}`;
          const cleanName = (doc.name || 'เอกสาร').replace(/^แบบฟอร์ม|^Template/i, '').trim();
          const label = `📥 โหลด: ${cleanName.slice(0, 11)}`;
          return {
            type: 'button',
            action: {
              type: 'uri',
              label,
              uri: downloadUrl,
            },
            style: 'primary',
            color: '#7c3aed',
            height: 'sm',
          };
        }),
      ],
    };
  }

  return {
    type: 'flex',
    altText: text.slice(0, 100),
    contents,
  };
}

/**
 * Flex Message ชวนลงทะเบียนครั้งแรก
 */
function createRegistrationPrompt(companyProfile = null) {
  const companyName = companyProfile?.legalName || companyProfile?.displayName || companyProfile?.name || 'HR Pro Suite';
  return {
    type: 'flex',
    altText: 'ลงทะเบียนเพื่อใช้งาน HR Assistant',
    contents: {
      type: 'bubble',
      header: {
        type: 'box',
        layout: 'vertical',
        backgroundColor: '#7c3aed',
        paddingAll: '16px',
        contents: [
          { type: 'text', text: '🤖 ระบบ HR Assistant', weight: 'bold', size: 'lg', color: '#ffffff', align: 'center' },
          { type: 'text', text: companyName, size: 'xs', color: '#ddd6fe', align: 'center', margin: 'xs' },
        ],
      },
      body: {
        type: 'box',
        layout: 'vertical',
        spacing: 'md',
        contents: [
          { type: 'text', text: 'สวัสดีค่ะ! ยินดีต้อนรับสู่ระบบบริการข้อมูลพนักงาน', wrap: true, size: 'sm', color: '#374151' },
          { type: 'text', text: 'เพื่อความปลอดภัย กรุณาขอรหัสผูกบัญชีในแอปพนักงาน (เมนูข้อมูลส่วนตัว > ผูกบัญชี LINE) แล้วพิมพ์รหัสที่ได้ที่นี่ รหัสใช้ได้ครั้งเดียวและหมดอายุใน 10 นาที ห้ามพิมพ์รหัสผ่านในแชทนะคะ', wrap: true, size: 'xs', color: '#6b7280' },
          {
            type: 'box',
            layout: 'vertical',
            backgroundColor: '#f5f3ff',
            paddingAll: '10px',
            cornerRadius: '6px',
            contents: [
              { type: 'text', text: 'ตัวอย่างการพิมพ์: ผูก ABCD-EFGH', weight: 'bold', size: 'xs', color: '#6d28d9', align: 'center' },
            ],
          },
        ],
      },
    },
  };
}

/**
 * Quick Reply buttons อัจฉริยะตามหมวดหมู่คำถาม
 */
function getQuickReply(intentType = '') {
  const appUrl = (process.env.NEXT_PUBLIC_APP_URL || '').trim().replace(/\/$/, '');
  if (intentType === 'leave' || intentType === 'leave_submit_guide' || intentType === 'data_query') {
    const items = [];
    if (appUrl) {
      items.push({ type: 'action', action: { type: 'uri', label: '🌐 ยื่นลาในระบบ', uri: `${appUrl}/me` } });
    }
    items.push(
      { type: 'action', action: { type: 'message', label: '📅 วันลาคงเหลือ', text: 'วันลาคงเหลือ' } },
      { type: 'action', action: { type: 'message', label: '📋 กฎการลาป่วย', text: 'ระเบียบการลาป่วยต้องใช้ใบรับรองแพทย์ไหม' } },
      { type: 'action', action: { type: 'message', label: '📞 ติดต่อ HR', text: 'ติดต่อ HR' } },
    );
    return { items };
  }

  return {
    items: [
      { type: 'action', action: { type: 'message', label: '📅 วันลาคงเหลือ', text: 'วันลาคงเหลือ' } },
      { type: 'action', action: { type: 'message', label: '📂 รายการฟอร์ม', text: 'มีแบบฟอร์มอะไรให้โหลดบ้าง' } },
      { type: 'action', action: { type: 'message', label: '📋 ระเบียบทำงาน', text: 'เวลาทำงานและกฎระเบียบบริษัท' } },
      { type: 'action', action: { type: 'message', label: '💰 เงินเดือน/โอที', text: 'รอบการจ่ายเงินเดือนและค่าโอที' } },
      { type: 'action', action: { type: 'message', label: '📞 ติดต่อ HR', text: 'ติดต่อ HR' } },
    ],
  };
}

export async function handleLineWebhookRequest(request, config = {}) {
  try {
    const bodyText = await request.text();
    const signature = request.headers.get('x-line-signature');

    const tenantId = config.tenantId || getDeploymentTenantId();
    const channelSecret = config.channelSecret ?? '';
    const channelAccessToken = config.channelAccessToken ?? '';
    const allowEmptySecret = Boolean(config.allowEmptySecret);

    if (!verifyLineSignature(bodyText, signature, channelSecret, { allowEmptySecret })) {
      return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
    }

    let body;
    try {
      body = JSON.parse(bodyText);
    } catch {
      return NextResponse.json({ error: 'Invalid JSON payload' }, { status: 400 });
    }

    const events = Array.isArray(body?.events) ? body.events : [];
    if (events.length === 0) {
      return NextResponse.json({ success: true });
    }

    const companyProfile = await getTenantCompanyProfile(tenantId).catch(() => null);

    for (const event of events) {
      const userId = event.source?.userId;

      // Event เพิ่มเพื่อนใหม่
      if (event.type === 'follow') {
        await replyLineMessage(event.replyToken, [createRegistrationPrompt(companyProfile)], channelAccessToken);
        continue;
      }

      // Event ได้รับข้อความ
      if (event.type === 'message' && event.message?.type === 'text') {
        const text = event.message.text.trim();

        // 0. ผูกบัญชีด้วยรหัสใช้ครั้งเดียวจากแอปพนักงาน (รูปแบบ: ผูก ABCD-EFGH)
        if (/^ผูก(\s|[:=\-]|$)/.test(text)) {
          const perUser = checkRateLimit(`line-link:${tenantId}:${userId}`, 5, 15 * 60_000);
          const perTenant = checkRateLimit(`line-link-tenant:${tenantId}`, 60, 15 * 60_000);
          if (!perUser.allowed || !perTenant.allowed) {
            await replyLineMessage(
              event.replyToken,
              [{ type: 'text', text: 'พยายามผูกบัญชีบ่อยเกินไป กรุณารอ 15 นาทีแล้วลองใหม่' }],
              channelAccessToken,
            );
            continue;
          }
          const rawCode = text.replace(/^ผูก\s*[:=\-]?\s*/, '');
          const failText = '❌ รหัสไม่ถูกต้อง หมดอายุ หรือถูกใช้ไปแล้ว\nกรุณาขอรหัสใหม่ในแอปพนักงาน (ข้อมูลส่วนตัว > ผูกบัญชี LINE) แล้วพิมพ์: ผูก XXXX-XXXX';
          if (!normalizeLinkCode(rawCode)) {
            await replyLineMessage(event.replyToken, [{ type: 'text', text: failText }], channelAccessToken);
            continue;
          }
          const linkedEmployeeId = await consumeLineLinkCode({ tenantId, code: rawCode });
          const linkedEmployee = linkedEmployeeId ? await findUserByEmployeeId(linkedEmployeeId) : null;
          if (!linkedEmployee || linkedEmployee.status !== 'active') {
            await replyLineMessage(event.replyToken, [{ type: 'text', text: failText }], channelAccessToken);
            continue;
          }
          await setLineMapping(userId, {
            employeeId: linkedEmployee.employeeId,
            name: linkedEmployee.name,
            role: linkedEmployee.role,
            registeredAt: new Date().toISOString(),
            tenantId,
          });
          await addAuditEntry({ user: linkedEmployee.name, action: 'ผูก LINE สำเร็จ (รหัสใช้ครั้งเดียว)', channel: 'LINE' });
          await replyLineMessage(
            event.replyToken,
            [{
              type: 'text',
              text: `✅ ผูกบัญชีสำเร็จเรียบร้อยค่ะ!\n\nยินดีต้อนรับคุณ ${linkedEmployee.name} (${linkedEmployee.employeeId})\nคุณสามารถพิมพ์คำถามเกี่ยวกับระเบียบ สวัสดิการ วันลา หรือสอบถามข้อข้องใจกับพี่ HR ได้เลยนะคะ`,
              quickReply: getQuickReply(),
            }],
            channelAccessToken,
          );
          continue;
        }

        // 1. คำสั่งเดิม (ลงทะเบียน <รหัสพนักงาน> <รหัสผ่าน>) ปิดเป็นค่าเริ่มต้น เพราะรหัสผ่านจะค้างในประวัติแชท
        //    เปิดชั่วคราวได้ด้วย LINE_LEGACY_PASSWORD_REGISTER=1 เท่านั้น
        if (/^ลงทะเบียน/i.test(text) && process.env.LINE_LEGACY_PASSWORD_REGISTER !== '1') {
          await replyLineMessage(
            event.replyToken,
            [{
              type: 'text',
              text: '🔒 เพื่อความปลอดภัย ระบบไม่รับรหัสผ่านทางแชทแล้วค่ะ\n\n1) เปิดแอปพนักงาน > ข้อมูลส่วนตัว > ผูกบัญชี LINE แล้วกดขอรหัส\n2) พิมพ์ที่นี่: ผูก XXXX-XXXX\n\nหากเคยพิมพ์รหัสผ่านในแชทนี้ กรุณาลบข้อความและเปลี่ยนรหัสผ่านด้วยนะคะ',
            }],
            channelAccessToken,
          );
          continue;
        }

        // 1b. (legacy, ปิดโดยค่าเริ่มต้น) ตรวจสอบคำสั่งลงทะเบียน (รูปแบบ: ลงทะเบียน <รหัสพนักงาน> <รหัสผ่าน>)
        if (/^ลงทะเบียน/i.test(text)) {
          const limit = checkRateLimit(`line-register:${tenantId}:${userId}`, 5, 15 * 60_000);
          if (!limit.allowed) {
            await replyLineMessage(
              event.replyToken,
              [{ type: 'text', text: 'พยายามผูกบัญชีบ่อยเกินไป กรุณารอ 15 นาทีแล้วลองใหม่' }],
              channelAccessToken,
            );
            continue;
          }
          const parts = text.replace(/^ลงทะเบียน\s*[:=\-]?\s*/i, '').trim().split(/\s+/);
          const empId = parts[0];
          const password = parts.slice(1).join(' ');

          if (!empId) {
            await replyLineMessage(
              event.replyToken,
              [{ type: 'text', text: '❌ กรุณาระบุรหัสพนักงานและรหัสผ่าน\nตัวอย่าง: ลงทะเบียน EMP-0001 123456' }],
              channelAccessToken,
            );
            continue;
          }

          const employee = await findUserByEmployeeId(empId);
          if (!employee || employee.status !== 'active') {
            await replyLineMessage(
              event.replyToken,
              [{
                type: 'text',
                text: `❌ ไม่พบรหัสพนักงาน "${empId}" ในระบบบริษัท\nกรุณาตรวจสอบรหัสพนักงานที่ถูกต้อง หรือติดต่อฝ่ายบุคคลนะคะ`,
              }],
              channelAccessToken,
            );
            continue;
          }

          // ตรวจสอบความถูกต้องของรหัสผ่านเพื่อป้องกันการสวมรอย
          if (!password || !employee.password || !(await bcrypt.compare(password, employee.password))) {
            await replyLineMessage(
              event.replyToken,
              [{
                type: 'text',
                text: `⚠️ รหัสผ่านไม่ถูกต้อง หรือยังไม่ได้ระบุรหัสผ่าน\nกรุณาพิมพ์: ลงทะเบียน ${empId} <รหัสผ่านระบบ>\n(หากลืมรหัสผ่าน กรุณาติดต่อฝ่ายบุคคล)`,
              }],
              channelAccessToken,
            );
            continue;
          }

          await setLineMapping(userId, {
            employeeId: employee.employeeId,
            name: employee.name,
            role: employee.role,
            registeredAt: new Date().toISOString(),
            tenantId,
          });
          await addAuditEntry({ user: employee.name, action: 'ลงทะเบียน LINE สำเร็จ', channel: 'LINE' });

          await replyLineMessage(
            event.replyToken,
            [{
              type: 'text',
              text: `✅ ลงทะเบียนสำเร็จเรียบร้อยค่ะ!\n\nยินดีต้อนรับคุณ ${employee.name} (${employee.employeeId})\nคุณสามารถพิมพ์คำถามเกี่ยวกับระเบียบ สวัสดิการ วันลา หรือสอบถามข้อข้องใจกับพี่ HR ได้เลยนะคะ`,
              quickReply: getQuickReply(),
            }],
            channelAccessToken,
          );
          continue;
        }

        // 2. ตรวจสอบว่าผู้ใช้ผูกบัญชีหรือยัง
        const lineMappings = await getLineMappings(tenantId);
        const userMapping = lineMappings[userId];
        if (!userMapping) {
          await replyLineMessage(event.replyToken, [createRegistrationPrompt(companyProfile)], channelAccessToken);
          continue;
        }

        // ดึงข้อมูลผู้ใช้ล่าสุดจากฐานข้อมูลพนักงาน
        let activeUser = null;
        try {
          const freshUser = await findUserByEmployeeId(userMapping.employeeId);
          if (freshUser?.status === 'active') {
            activeUser = { ...freshUser, tenantId };
          }
        } catch (err) {
          console.warn('[LINE Webhook] Failed to fetch fresh user:', err.message);
        }
        if (!activeUser) {
          await replyLineMessage(
            event.replyToken,
            [{ type: 'text', text: 'บัญชีไม่พร้อมใช้งาน กรุณาติดต่อ HR' }],
            channelAccessToken,
          );
          continue;
        }

        // 3. ตรวจสอบเคสขอติดต่อคนจริง / Human Escalation / แจ้งเหตุฉุกเฉิน
        if (/^(ติดต่อ hr|ขอเบอร์ hr|คุยกับคน|คุยกับ hr|แจ้งอุบัติเหตุ|ร้องเรียน|ติดต่อเจ้าหน้าที่|สายด่วน)/i.test(text)) {
          await addAuditEntry({
            user: activeUser.name,
            action: `[ร้องขอติดต่อ HR] ${text}`,
            channel: 'LINE',
            type: 'escalation',
          });

          await replyLineMessage(
            event.replyToken,
            [createHumanEscalationResponse(activeUser.name, companyProfile)],
            channelAccessToken,
          );
          continue;
        }

        // 4. ส่งข้อความเข้าประมวลผลผ่าน Smart Hybrid AI (Gemini Flash / Tier 0)
        const response = await generateResponse(text, activeUser, {
          channel: 'LINE',
          history: getLineHistory(tenantId, userId),
        });

        rememberLineTurn(tenantId, userId, text, response.text);

        await addAuditEntry({
          user: activeUser.name,
          action: text.slice(0, 80),
          channel: 'LINE',
          type: 'chat',
        });

        // 5. ส่งคำตอบกลับ
        const messages = [];
        if (response.documents?.length > 0) {
          const flexMsg = createFlexResponse(response.text, response.documents, activeUser.name, activeUser);
          flexMsg.quickReply = getQuickReply(response.intent);
          messages.push(flexMsg);
        } else if (response.intent === 'leave_submit_guide') {
          messages.push({
            type: 'flex',
            altText: 'แนะนำขั้นตอนการยื่นลาออนไลน์',
            contents: {
              type: 'bubble',
              header: {
                type: 'box',
                layout: 'horizontal',
                contents: [
                  { type: 'text', text: '🏖️ ยื่นใบลาออนไลน์', weight: 'bold', size: 'sm', color: '#7c3aed' },
                ],
              },
              body: {
                type: 'box',
                layout: 'vertical',
                contents: [
                  {
                    type: 'text',
                    text: response.text.replace(/\*\*/g, '').replace(/<br\/>/g, '\n').slice(0, 1800),
                    wrap: true,
                    size: 'sm',
                    color: '#1f2937',
                    lineSpacing: '4px',
                  },
                ],
              },
              footer: (process.env.NEXT_PUBLIC_APP_URL || '').trim() ? {
                type: 'box',
                layout: 'vertical',
                spacing: 'sm',
                contents: [
                  {
                    type: 'button',
                    action: {
                      type: 'uri',
                      label: '🌐 เข้าสู่ระบบเพื่อยื่นใบลา',
                      uri: `${(process.env.NEXT_PUBLIC_APP_URL || '').trim().replace(/\/$/, '')}/me`,
                    },
                    style: 'primary',
                    color: '#7c3aed',
                    height: 'sm',
                  },
                ],
              } : undefined,
            },
            quickReply: getQuickReply(response.intent),
          });
        } else {
          messages.push({
            type: 'text',
            text: response.text.replace(/\*\*/g, '').replace(/<br\/>/g, '\n'),
            quickReply: getQuickReply(response.intent),
          });
        }

        await replyLineMessage(event.replyToken, messages, channelAccessToken);
      }
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('LINE webhook error:', error);
    return NextResponse.json({ error: 'Internal error' }, { status: 500 });
  }
}
