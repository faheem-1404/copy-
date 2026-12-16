/**
 * Dev-only /api/analyze middleware — mirrors api/analyze.js for `vite dev`.
 *
 * Vercel functions do not run under the local Vite server, so without this the
 * Desk analysis tab would 404 on localhost. `apply: 'serve'` keeps it out of
 * the production bundle; production uses the real serverless function.
 *
 * Auth: every request must carry a Firebase ID token whose email is on the
 * admin allowlist — same policy as admin-auth.js, so a student session cannot
 * burn the Gemini quota. The signature is verified against Google's keys.
 */
import { fileURLToPath } from 'node:url';
import { loadEnv } from 'vite';
import { authorise } from '../admin-controls/server/admin-auth.js';
import { translateWithGemini, normaliseTargets } from '../api/translate-lib.js';
import { verifyIdToken, allowRequest } from '../api/translate.js';

const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-3.5-flash';
/**
 * Models tried in order. The primary gets a second try after 1.5 s on
 * 429/5xx (the free tier throws transient 503s), then the chain falls
 * through to the next model instead of surfacing `Gemini error (503)`.
 * gemini-2.5-flash is retired for new keys (404 "no longer available"),
 * so it is deliberately absent. Override with GEMINI_FALLBACK_MODELS.
 */
const FALLBACK_MODELS = (process.env.GEMINI_FALLBACK_MODELS ||
  'gemini-3.1-flash-lite,gemini-3.8-flash')
  .split(',')
  .map((m) => m.trim())
  .filter(Boolean);
const MODEL_CHAIN = [...new Set([GEMINI_MODEL, ...FALLBACK_MODELS])];

const RETRIABLE_STATUS = new Set([429, 500, 502, 503, 504]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// A stalled generateContent can hang for minutes under load — cap each
// attempt and the whole chain so the request always answers. Budget leaves
// room for: timeout + 1.5s sleep + timeout + one full fallback attempt.
const ATTEMPT_TIMEOUT_MS = 15_000;
const TOTAL_BUDGET_MS = 45_000;

/**
 * generateContent across MODEL_CHAIN with backoff. Each model gets up to two
 * attempts (1.5 s apart) on retriable statuses; other statuses (404/400…)
 * move straight to the next model. Global caps on sleeps and wall-clock time
 * keep the call responsive on localhost and inside a serverless timeout.
 * @returns {Promise<{ model: string, raw: string }>} raw = upstream JSON body
 */
async function callGemini(key, parts, generationConfig) {
  const attempts = [];
  let sawUnavailable = false;
  let sleeps = 0;
  const startedAt = Date.now();
  const overBudget = () => Date.now() - startedAt > TOTAL_BUDGET_MS;

  for (const model of MODEL_CHAIN) {
    for (let attempt = 1; attempt <= 2; attempt++) {
      if (attempt > 1) {
        if (sleeps >= 2 || overBudget()) break;
        sleeps += 1;
        await sleep(1500);
      }
      if (overBudget()) break;
      let upstream;
      try {
        upstream = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
            body: JSON.stringify({
              contents: [{ role: 'user', parts }],
              generationConfig,
            }),
            signal: AbortSignal.timeout(ATTEMPT_TIMEOUT_MS),
          }
        );
      } catch (err) {
        const timedOut = err?.name === 'TimeoutError' || err?.name === 'AbortError';
        attempts.push(`${model}: ${timedOut ? `timeout after ${ATTEMPT_TIMEOUT_MS / 1000}s` : `network ${err.message}`}`);
        break;
      }
      const raw = await upstream.text();
      if (upstream.ok) return { model, raw };
      attempts.push(`${model}: HTTP ${upstream.status} ${raw.slice(0, 160)}`);
      if (RETRIABLE_STATUS.has(upstream.status)) {
        sawUnavailable = true;
        continue;
      }
      break;
    }
  }

  const sawStall = attempts.some((a) => a.includes('timeout') || a.includes('network'));
  const err = new Error(
    sawUnavailable
      ? `Gemini is overloaded right now — auto-retried ${attempts.length}× (${MODEL_CHAIN.join(', ')}) without success. Wait 15–30 seconds and click Analyse again, or paste the list as text (text-only requests avoid vision throttling).`
      : sawStall
        ? 'Gemini took too long to respond — wait 15–30 seconds and try again, or paste the list as text.'
        : `Gemini rejected the request (${attempts[0] || 'no response'}).`
  );
  err.status = sawUnavailable ? 503 : sawStall ? 504 : 502;
  err.attempts = attempts;
  throw err;
}

/**
 * `vite dev` does not put .env.local into process.env (Vite only forwards
 * VITE_-prefixed keys to import.meta.env), so read the file the same way
 * Vite's config loader does. process.env still wins when exported in a shell.
 */
function geminiKey() {
  if (process.env.GEMINI_API_KEY) return process.env.GEMINI_API_KEY;
  const env = loadEnv('development', fileURLToPath(new URL('..', import.meta.url)), ['GEMINI_']);
  return env.GEMINI_API_KEY || '';
}

const PROMPT = `You extract order line items from a price image (photo of a handwritten slip, a vendor bill, a supplier rate-list screenshot, or a chat dump) and any free-text message — including plain pasted vendor bills / purchase lists like "ESP32 x1 370, DHT22 x1 120".

Return ONLY minified JSON, no markdown fences:
{
  "customerName": string,
  "customerPhone": string,
  "items": [
    { "name": string, "qty": number, "unitPrice": number, "sku": string, "rawText": string }
  ],
  "notes": string,
  "imageKind": "handwritten" | "screenshot" | "chat" | "mixed"
}

Extraction rules:
- qty defaults to 1 if unclear; unitPrice is the per-unit rate in INR (strip ₹ and thousands separators).
- Columnar bills: a row reads Qty × Rate = Amount. unitPrice must be the RATE column — never the line Amount, never the invoice grand total.
- Pack / lot pricing: "10 pcs @ ₹8" → qty 10, unitPrice 8. "pack of 10 ₹80" → qty 1, unitPrice 80. Keep the pack wording in rawText.
- Total rows ("Total", "Grand total", "Sub total", "Net payable", "Bill amount") are NOT items — mention them in notes instead.
- Unreadable lines are omitted, never invented. If the price is clear but the quantity is not, take qty 1.
- sku: the short code printed on the line if visible (e.g. "ESP32-WROOM"), else "".

Naming rules (names are matched against a component catalog, so they must be clean and specific):
- Full canonical part name as printed: brand + model/part number + component type — e.g. "ESP32 WROOM-32 Dev Module", "DHT22 Digital Temperature Humidity Sensor", "Arduino Uno R3".
- Keep only identifying tokens; drop filler such as "item", "component", "qty", "rate", "as per list", supplier and shop names, dates and page furniture.
- Preserve identifying abbreviations and part numbers exactly ("L293D", "7805", "HC-SR04") — never translate or expand them.
- rawText: the untouched original line (name + qty + price) exactly as read, for auditing.

Other:
- customerName/Phone only if clearly present; else "". Phone as digits only, exactly as printed.
- notes: one short line on what the image was (e.g. "Handwritten vendor slip, 6 lines, GST extra") plus anything useful that was not an item.
- Several images are one list split across photos: merge all lines into a single items array. Merge two lines only when component name AND unitPrice match (sum their qty); otherwise keep them separate.
- Chat dumps: only rows that look like wanted parts/prices are items; greetings, addresses and payment talk go to notes.
- imageKind reflects the dominant source: "handwritten", "screenshot", "chat", or "mixed".
- If there is no usable order data, return {"items":[],"notes":"No line items found","imageKind":"mixed","customerName":"","customerPhone":""}.`;

function send(res, status, payload) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(payload));
}

function extractJson(text) {
  if (!text) return null;
  let t = String(text).trim();
  t = t.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '');
  const start = t.indexOf('{');
  const end = t.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    return JSON.parse(t.slice(start, end + 1));
  } catch {
    return null;
  }
}

async function readBody(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  return Buffer.concat(chunks).toString('utf-8');
}

export function deskApiPlugin() {
  return {
    name: 'desk-analyze-api',
    apply: 'serve',
    configureServer(server) {
      // ── /api/translate — mirrors api/translate.js for `vite dev` ─────────
      // Same auth + rate limit as production so local testing matches reality.
      server.middlewares.use('/api/translate', async (req, res) => {
        const cors = () => {
          res.setHeader('Access-Control-Allow-Origin', '*');
          res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
          res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
        };
        cors();
        if (req.method === 'OPTIONS') {
          res.statusCode = 204;
          res.end();
          return;
        }
        if (req.method !== 'POST') {
          send(res, 405, { error: 'Method not allowed' });
          return;
        }
        const authHeader = req.headers.authorization || '';
        const idToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : '';
        const identity = await verifyIdToken(idToken);
        if (!identity) {
          send(res, 401, { error: 'Sign in to translate messages.' });
          return;
        }
        if (!allowRequest(identity.uid)) {
          send(res, 429, { error: 'Too many messages — try again shortly.' });
          return;
        }
        const key = geminiKey();
        if (!key) {
          send(res, 500, { error: 'GEMINI_API_KEY not set in frontend/.env.local.' });
          return;
        }
        let body;
        try {
          body = JSON.parse((await readBody(req)) || '{}');
        } catch {
          send(res, 400, { error: 'Invalid JSON body' });
          return;
        }
        const text = String(body.text || '');
        if (!text.trim() || text.length > 1000) {
          send(res, 400, { error: 'Message must be 1–1000 characters.' });
          return;
        }
        try {
          const result = await translateWithGemini({
            text,
            targets: normaliseTargets(body.targets),
            key,
            callGemini,
          });
          send(res, 200, result);
        } catch (err) {
          if (err?.attempts) console.error('translate gemini failed:', err.attempts.join(' | '));
          else console.error('translate failed:', err?.message || err);
          send(res, err?.status || 502, { error: 'Translation unavailable right now.' });
        }
      });

      server.middlewares.use('/api/analyze', async (req, res) => {
        if (req.method === 'OPTIONS') {
          res.statusCode = 204;
          res.setHeader('Access-Control-Allow-Origin', '*');
          res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
          res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
          res.end();
          return;
        }
        if (req.method !== 'POST') {
          send(res, 405, { error: 'Method not allowed' });
          return;
        }

        // Bearer token from the Desk page — verified email, not a client claim.
        const authHeader = req.headers.authorization || '';
        try {
          const result = await authorise(authHeader);
          if (!result.ok) throw new Error(result.reason || 'unauthorised');
        } catch {
          send(res, 401, { error: 'Sign in with an authorised Desk account first.' });
          return;
        }

        const key = geminiKey();
        if (!key) {
          send(res, 500, {
            error: 'GEMINI_API_KEY not set. Put GEMINI_API_KEY=... in frontend/.env.local (gitignored).',
          });
          return;
        }

        let body;
        try {
          body = JSON.parse((await readBody(req)) || '{}');
        } catch {
          send(res, 400, { error: 'Invalid JSON body' });
          return;
        }

        // Up to 3 images in one call (`images: [{dataUrl, mimeType}]`); the
        // legacy single `imageBase64` + `mimeType` shape still works for one photo.
        const legacy = body.imageBase64
          ? [{ dataUrl: body.imageBase64, mimeType: body.mimeType }]
          : [];
        const sourceImages = (Array.isArray(body.images) && body.images.length ? body.images : legacy)
          .slice(0, 3)
          .map((img) => ({
            data: String(img?.dataUrl || img?.imageBase64 || img?.data || '').replace(/^data:[^,]+,/, ''),
            mimeType: String(img?.mimeType || 'image/jpeg'),
          }))
          .filter((img) => img.data);

        const message = String(body.message || '').slice(0, 4000);

        if (!sourceImages.length && !message.trim()) {
          send(res, 400, { error: 'Provide an image, a message, or both.' });
          return;
        }
        const totalImageChars = sourceImages.reduce((sum, img) => sum + img.data.length, 0);
        if (sourceImages.some((img) => img.data.length > 8_000_000) || totalImageChars > 14_000_000) {
          send(res, 413, { error: 'Image too large (max ~6MB each, 3 images per request).' });
          return;
        }

        const parts = [];
        if (message.trim()) parts.push({ text: `Message:\n${message}` });
        if (sourceImages.length > 1) {
          parts.push({
            text: `${sourceImages.length} images below — one parts list split across photos. Merge all line items into a single list.`,
          });
        }
        sourceImages.forEach((img, i) => {
          parts.push({ text: sourceImages.length > 1 ? `Image ${i + 1}/${sourceImages.length}:` : 'Price image:' });
          parts.push({ inline_data: { mime_type: img.mimeType, data: img.data } });
        });
        parts.push({ text: PROMPT });

        try {
          const generationConfig = {
            temperature: 0.1,
            maxOutputTokens: 4096,
            responseMimeType: 'application/json',
          };
          const { model: usedModel, raw } = await callGemini(key, parts, generationConfig);

          const data = JSON.parse(raw);
          const text =
            data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
          const parsed = extractJson(text);
          if (!parsed || !Array.isArray(parsed.items)) {
            send(res, 502, { error: 'Could not parse line items. Try a clearer image.' });
            return;
          }

          const items = parsed.items
            .filter((it) => it && String(it.name || '').trim())
            .map((it) => ({
              name: String(it.name).trim().slice(0, 300),
              qty: Math.max(1, Math.round(Number(it.qty) || 1)),
              unitPrice: Math.max(0, Number(it.unitPrice) || 0),
              sku: String(it.sku || '').trim().slice(0, 60),
              rawText: String(it.rawText || it.name || '').trim().slice(0, 400),
            }));

          send(res, 200, {
            customerName: String(parsed.customerName || '').trim().slice(0, 120),
            customerPhone: String(parsed.customerPhone || '').trim().slice(0, 30),
            notes: String(parsed.notes || '').trim().slice(0, 300),
            imageKind: String(parsed.imageKind || 'mixed').slice(0, 20),
            items,
            model: usedModel,
          });
        } catch (err) {
          if (err?.attempts) {
            console.error('Gemini failed after retries:', err.attempts.join(' | '));
            send(res, err.status || 502, { error: err.message, attempts: err.attempts });
            return;
          }
          console.error('analyze failed', err);
          send(res, 502, { error: 'Analysis failed — check network and try again.' });
        }
      });
    },
  };
}
