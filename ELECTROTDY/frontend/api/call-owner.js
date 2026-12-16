/**
 * Vercel serverless: /api/call-owner — trigger an outbound ElevenLabs
 * Conversational AI phone call via Twilio to brief the store owner on an
 * order and capture a live decision.
 *
 * Supports two modes (checked in order):
 *   1. Custom Twilio + ElevenLabs Register-Call (works on Twilio Trial too):
 *      Requires ELEVENLABS_API_KEY, ELEVENLABS_AGENT_ID,
 *      TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, and optional TWILIO_PHONE_NUMBER
 *      (defaults to +17372212163).
 *   2. ElevenLabs Managed Twilio Outbound API:
 *      Requires ELEVENLABS_API_KEY, ELEVENLABS_AGENT_ID, ELEVENLABS_PHONE_NUMBER_ID.
 *
 * Caller must present a Firebase ID token of an allowlisted owner/admin account.
 */
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { verifyIdToken } from './translate.js';

const ALLOWED_CALLER_EMAILS = new Set([
  'faheemabd1404@gmail.com',
  'faheemofficial1404@gmail.com',
  'electrotdy@gmail.com',
]);

async function isDeskAdminInFirestore(email) {
  if (!email) return false;
  const projectId = String(process.env.FIREBASE_PROJECT_ID || '').trim();
  if (!projectId) return false;
  try {
    const resp = await fetch(
      `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents/catalogControls/staffAccess`,
      { signal: AbortSignal.timeout(5000) }
    );
    if (!resp.ok) return false;
    const data = await resp.json();
    const values = data?.fields?.accounts?.arrayValue?.values || [];
    const target = email.toLowerCase();
    return values.some((item) => {
      const f = item?.mapValue?.fields || {};
      const itemEmail = String(f.email?.stringValue || '').trim().toLowerCase();
      const active = f.active?.booleanValue !== false;
      const hasDesk = Boolean(f.superAdmin?.booleanValue || f.deskAccess?.booleanValue);
      return itemEmail === target && active && hasDesk;
    });
  } catch {
    return false;
  }
}

// Restrict outbound calls strictly to owner phone numbers (prevents misuse).
const ALLOWED_OWNER_NUMBERS = new Set([
  '+919150526725',
  '+918825471588',
]);

// Deduplicate auto-triggered new-order calls per serverless instance.
const notifiedOrderIds = new Set();

function cors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
}

function send(res, status, payload) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(payload));
}

function normalisePhone(raw) {
  const digits = String(raw || '').replace(/[^\d+]/g, '');
  if (!digits) return '';
  if (digits.startsWith('+')) return digits;
  if (digits.length === 10) return `+91${digits}`;
  if (digits.startsWith('91') && digits.length === 12) return `+${digits}`;
  return digits;
}

function buildItemsSummary(order) {
  const items = Array.isArray(order?.items) ? order.items : [];
  if (!items.length) return 'Hardware components (see Desk for full list)';
  const parts = items.slice(0, 6).map((it) => {
    const qty = Number(it.qty) || 1;
    const name = String(it.name || 'Component').trim();
    return `${name} (x${qty})`;
  });
  if (items.length > 6) parts.push(`and ${items.length - 6} more items`);
  return parts.join(', ').slice(0, 400);
}

function twimlKey(secret) {
  return crypto.createHash('sha256').update(String(secret || '')).digest();
}

function sealTwiml(twiml, secret) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', twimlKey(secret), iv);
  const compressed = zlib.deflateRawSync(Buffer.from(twiml, 'utf8'));
  const enc = Buffer.concat([cipher.update(compressed), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, enc]).toString('base64url');
}

function unsealTwiml(token, secret) {
  const buf = Buffer.from(String(token || ''), 'base64url');
  if (buf.length < 29) return null;
  const iv = buf.subarray(0, 12);
  const tag = buf.subarray(12, 28);
  const enc = buf.subarray(28);
  const decipher = crypto.createDecipheriv('aes-256-gcm', twimlKey(secret), iv);
  decipher.setAuthTag(tag);
  const compressed = Buffer.concat([decipher.update(enc), decipher.final()]);
  return zlib.inflateRawSync(compressed).toString('utf8');
}

async function callViaRegisterAndTwilio({
  apiKey,
  agentId,
  twilioSid,
  twilioToken,
  twilioFrom,
  toNumber,
  dynamicVariables,
  publicOrigin,
}) {
  // 1. Register call with ElevenLabs to obtain bidirectional WebSocket TwiML
  const regResp = await fetch('https://api.elevenlabs.io/v1/convai/twilio/register-call', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'xi-api-key': apiKey,
    },
    body: JSON.stringify({
      agent_id: agentId,
      from_number: twilioFrom,
      to_number: toNumber,
      direction: 'outbound',
      conversation_initiation_client_data: {
        dynamic_variables: dynamicVariables,
      },
    }),
    signal: AbortSignal.timeout(15_000),
  });

  const twiml = await regResp.text();
  if (!regResp.ok || !twiml.includes('<Response')) {
    return {
      ok: false,
      status: regResp.ok ? 502 : regResp.status,
      error: `ElevenLabs register-call failed (${regResp.status}): ${twiml.slice(0, 240)}`,
    };
  }

  // 2. Dial via Twilio Calls.json using Url (Twilio Trial disallows inline Twiml)
  const token = sealTwiml(twiml, twilioToken);
  const twimlUrl = `${publicOrigin}/api/call-owner?twimlToken=${encodeURIComponent(token)}`;
  const form = new URLSearchParams({
    To: toNumber,
    From: twilioFrom,
    Url: twimlUrl,
  });
  const basicAuth = Buffer.from(`${twilioSid}:${twilioToken}`).toString('base64');

  const twilioResp = await fetch(
    `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(twilioSid)}/Calls.json`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Authorization: `Basic ${basicAuth}`,
      },
      body: form.toString(),
      signal: AbortSignal.timeout(15_000),
    }
  );

  const twilioRaw = await twilioResp.text();
  let twilioData = null;
  try {
    twilioData = JSON.parse(twilioRaw);
  } catch {}

  if (!twilioResp.ok) {
    const detail = twilioData?.message || twilioRaw.slice(0, 240);
    return {
      ok: false,
      status: twilioResp.status,
      error: `Twilio call failed (${twilioResp.status}): ${detail}`,
    };
  }

  return {
    ok: true,
    status: 200,
    payload: {
      ok: true,
      mode: 'twilio-register-call',
      toNumber,
      fromNumber: twilioFrom,
      callSid: twilioData?.sid || null,
      callStatus: twilioData?.status || 'queued',
      message: 'AI Co-Pilot call queued via Twilio.',
    },
  };
}

async function getSignedWebSessionUrl({ apiKey, agentId }) {
  const resp = await fetch(
    `https://api.elevenlabs.io/v1/convai/conversation/get-signed-url?agent_id=${encodeURIComponent(agentId)}`,
    {
      method: 'GET',
      headers: { 'xi-api-key': apiKey },
      signal: AbortSignal.timeout(12_000),
    }
  );
  const raw = await resp.text();
  let parsed = null;
  try {
    parsed = JSON.parse(raw);
  } catch {}
  if (!resp.ok || !parsed?.signed_url) {
    const detail = parsed?.detail?.message || parsed?.detail || parsed?.message || raw.slice(0, 220);
    return {
      ok: false,
      status: resp.ok ? 502 : resp.status,
      error: `ElevenLabs signed URL failed (${resp.status}): ${detail}`,
    };
  }
  return { ok: true, status: 200, signedUrl: parsed.signed_url };
}

async function triggerCallMeBotTelegram({ telegramUser, dynamicVariables }) {
  const text = `New Electrody order ${dynamicVariables.order_id} from ${dynamicVariables.customer_name}, ${dynamicVariables.college}. Total ${dynamicVariables.total}. Open Desk Co-Pilot to confirm.`;
  const url = `https://api.callmebot.com/start.php?user=${encodeURIComponent(telegramUser)}&text=${encodeURIComponent(text)}&lang=en-US-Standard-C&rpt=2`;
  const resp = await fetch(url, { signal: AbortSignal.timeout(12_000) });
  const bodyText = await resp.text();
  if (!resp.ok) {
    return { ok: false, status: resp.status, error: `CallMeBot failed (${resp.status}): ${bodyText.slice(0, 200)}` };
  }
  return {
    ok: true,
    status: 200,
    payload: {
      ok: true,
      mode: 'callmebot-telegram',
      telegramUser,
      message: 'Telegram voice alert triggered via CallMeBot.',
    },
  };
}

async function callViaManagedElevenLabs({
  apiKey,
  agentId,
  phoneNumberId,
  toNumber,
  dynamicVariables,
}) {
  const upstream = await fetch('https://api.elevenlabs.io/v1/convai/twilio/outbound-call', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'xi-api-key': apiKey,
    },
    body: JSON.stringify({
      agent_id: agentId,
      agent_phone_number_id: phoneNumberId,
      to_number: toNumber,
      conversation_initiation_client_data: {
        dynamic_variables: dynamicVariables,
      },
    }),
    signal: AbortSignal.timeout(15_000),
  });

  const raw = await upstream.text();
  let parsed = null;
  try {
    parsed = JSON.parse(raw);
  } catch {}

  if (!upstream.ok) {
    const detail = parsed?.detail?.message || parsed?.detail || parsed?.message || raw.slice(0, 240);
    return {
      ok: false,
      status: upstream.status,
      error: `ElevenLabs call trigger failed (${upstream.status}): ${detail}`,
    };
  }

  return {
    ok: true,
    status: 200,
    payload: {
      ok: true,
      mode: 'elevenlabs-managed',
      toNumber,
      conversationId: parsed?.conversation_id || null,
      callSid: parsed?.callSid || null,
      message: parsed?.message || 'Outbound AI call initiated.',
    },
  };
}

export default async function handler(req, res) {
  cors(res);
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }

  // Twilio fetches this URL when dialing (GET or POST, no Firebase auth header)
  const reqUrl = new URL(req.url || '/', 'https://electrody.zyphra.co.in');
  const twimlToken = reqUrl.searchParams.get('twimlToken');
  if (twimlToken) {
    const twilioToken = process.env.TWILIO_AUTH_TOKEN || '';
    try {
      const xml = unsealTwiml(twimlToken, twilioToken);
      if (!xml || !xml.includes('<Response')) {
        console.warn('[call-owner] invalid twimlToken');
        res.statusCode = 403;
        res.end('Invalid TwiML token');
        return;
      }
      console.info('[call-owner] serving TwiML to Twilio:', xml.slice(0, 180));
      res.statusCode = 200;
      res.setHeader('Content-Type', 'text/xml; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.end(xml);
    } catch {
      res.statusCode = 403;
      res.end('Invalid TwiML token');
    }
    return;
  }

  if (req.method !== 'POST') {
    send(res, 405, { error: 'Method not allowed' });
    return;
  }

  let body = req.body;
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body);
    } catch {
      body = {};
    }
  }
  body = body || {};

  const isAutoNewOrder = body.trigger === 'new_order';
  const authHeader = req.headers?.authorization || '';
  const idToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const caller = await verifyIdToken(idToken);
  if (!caller) {
    send(res, 401, { error: 'Session token could not be verified — please sign out and sign in again.' });
    return;
  }
  if (!isAutoNewOrder) {
    const isAllowed =
      ALLOWED_CALLER_EMAILS.has(caller.email) || (await isDeskAdminInFirestore(caller.email));
    if (!isAllowed) {
      send(res, 403, { error: `Unauthorized (${caller.email || 'unknown'}): owner sign-in required to trigger AI calls.` });
      return;
    }
  }

  const order = body.order || {};
  if (isAutoNewOrder) {
    const dedupKey = String(order.orderId || order.reference || '').trim();
    if (!dedupKey) {
      send(res, 400, { error: 'orderId is required for new_order trigger.' });
      return;
    }
    if (notifiedOrderIds.has(dedupKey)) {
      send(res, 200, { ok: true, skipped: true, reason: 'already_notified' });
      return;
    }
    if (notifiedOrderIds.size > 500) notifiedOrderIds.clear();
    notifiedOrderIds.add(dedupKey);
  }

  const isWebSession = body.mode === 'web_session';
  const apiKey = process.env.ELEVENLABS_API_KEY || '';
  const agentId = process.env.ELEVENLABS_AGENT_ID || '';
  const phoneNumberId = process.env.ELEVENLABS_PHONE_NUMBER_ID || '';
  const twilioSid = process.env.TWILIO_ACCOUNT_SID || '';
  const twilioToken = process.env.TWILIO_AUTH_TOKEN || '';
  const twilioFrom = normalisePhone(process.env.TWILIO_PHONE_NUMBER || '+17372212163');
  const callMeBotUser = String(process.env.CALLMEBOT_TELEGRAM_USER || '').trim();

  const hasTwilioBridge = Boolean(twilioSid && twilioToken);
  const hasManagedPhone = Boolean(phoneNumberId);

  if (!apiKey || !agentId || (!isWebSession && !hasTwilioBridge && !hasManagedPhone && !(isAutoNewOrder && callMeBotUser))) {
    const missing = [
      !apiKey && 'ELEVENLABS_API_KEY',
      !agentId && 'ELEVENLABS_AGENT_ID',
      (!isWebSession && !hasTwilioBridge && !hasManagedPhone) && 'TWILIO_ACCOUNT_SID + TWILIO_AUTH_TOKEN (or ELEVENLABS_PHONE_NUMBER_ID)',
    ].filter(Boolean);
    send(res, 500, { error: `Missing Vercel env var(s): ${missing.join(', ')}` });
    return;
  }

  const grandTotalNum = Number(order.grandTotal);
  const formattedTotal = Number.isFinite(grandTotalNum) && grandTotalNum > 0
    ? `${Math.round(grandTotalNum)} rupees`
    : String(order.total || '1250 rupees');

  const dynamicVariables = {
    order_id: String(order.reference || order.orderId || 'ETD-TEST'),
    customer_name: String(order.customerName || 'Test Customer'),
    college: String(order.customerCollege || order.college || 'VIT Chennai'),
    items_summary: String(order.itemsSummary || buildItemsSummary(order)),
    total: formattedTotal,
  };

  if (isWebSession) {
    try {
      const sess = await getSignedWebSessionUrl({ apiKey, agentId });
      if (!sess.ok) {
        send(res, sess.status, { error: sess.error });
        return;
      }
      send(res, 200, {
        ok: true,
        mode: 'web_session',
        signedUrl: sess.signedUrl,
        dynamicVariables,
      });
    } catch (err) {
      send(res, 500, { error: err?.message || 'Failed to start web voice session' });
    }
    return;
  }

  if (isAutoNewOrder && callMeBotUser) {
    try {
      const cb = await triggerCallMeBotTelegram({ telegramUser: callMeBotUser, dynamicVariables });
      if (!cb.ok) {
        send(res, cb.status, { error: cb.error });
        return;
      }
      send(res, 200, cb.payload);
    } catch (err) {
      send(res, 500, { error: err?.message || 'CallMeBot alert failed' });
    }
    return;
  }

  const envDefault = normalisePhone(process.env.OWNER_PHONE_NUMBER || '+919150526725');
  const requestedTo = isAutoNewOrder
    ? envDefault
    : (normalisePhone(body.toNumber) || envDefault);
  if (!ALLOWED_OWNER_NUMBERS.has(requestedTo) && requestedTo !== envDefault) {
    send(res, 400, { error: 'Destination number is not in the allowlisted owner phones.' });
    return;
  }

  const proto = String(req.headers['x-forwarded-proto'] || 'https').split(',')[0].trim();
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || 'electrody.zyphra.co.in').split(',')[0].trim();
  const publicOrigin = `${proto}://${host}`;

  try {
    const result = hasTwilioBridge
      ? await callViaRegisterAndTwilio({
          apiKey,
          agentId,
          twilioSid,
          twilioToken,
          twilioFrom,
          toNumber: requestedTo,
          dynamicVariables,
          publicOrigin,
        })
      : await callViaManagedElevenLabs({
          apiKey,
          agentId,
          phoneNumberId,
          toNumber: requestedTo,
          dynamicVariables,
        });

    if (!result.ok) {
      send(res, result.status, { error: result.error });
      return;
    }
    send(res, 200, result.payload);
  } catch (err) {
    send(res, 502, { error: `Call request error: ${err?.message || 'network timeout'}` });
  }
}
