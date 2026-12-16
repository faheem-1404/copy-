/**
 * Vercel serverless: /api/translate — bidirectional chat translation.
 *
 * Called by the storefront (same origin) and by the standalone vendor portal
 * (cross-origin via VITE_API_BASE). Reuses the Gemini MODEL_CHAIN from
 * analyze.js; GEMINI_API_KEY lives in Vercel env — never in the client.
 *
 * Abuse protection (it is an open, customer-facing endpoint):
 *   1. requires a valid Firebase ID token (verified server-side through
 *      identitytoolkit accounts:lookup — no firebase-admin needed)
 *   2. per-uid in-memory rate limit (resets on cold start; best effort)
 *   3. 1000-char text cap, ≤2 target languages
 */
import crypto from 'node:crypto';
import { callGemini } from './analyze.js';
import { translateWithGemini, normaliseTargets } from './translate-lib.js';

const FIREBASE_PROJECT_ID = process.env.FIREBASE_PROJECT_ID || '';
const SECURETOKEN_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
let certsCache = { certs: null, exp: 0 };

const FIREBASE_WEB_API_KEY = process.env.FIREBASE_WEB_API_KEY || '';

const RATE_LIMIT_PER_HOUR = 120;
const tokenCache = new Map(); // idToken → { uid, email, exp }
const rateBuckets = new Map(); // uid → { count, windowStart }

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

async function getGoogleCerts() {
  if (certsCache.certs && certsCache.exp > Date.now()) return certsCache.certs;
  const res = await fetch(SECURETOKEN_CERTS_URL, { signal: AbortSignal.timeout(6000) });
  if (!res.ok) return null;
  const certs = await res.json();
  const maxAgeMatch = (res.headers.get('cache-control') || '').match(/max-age=(\d+)/i);
  const ttlMs = (maxAgeMatch ? Number(maxAgeMatch[1]) : 3600) * 1000;
  certsCache = { certs, exp: Date.now() + Math.min(ttlMs, 6 * 3600 * 1000) };
  return certs;
}

function decodeJwtPart(b64Url) {
  const padded = b64Url.replace(/-/g, '+').replace(/_/g, '/');
  return JSON.parse(Buffer.from(padded, 'base64').toString('utf8'));
}

async function verifyJwtWithGoogleCerts(idToken) {
  const parts = idToken.split('.');
  if (parts.length !== 3) return null;
  const [headerB64, payloadB64, sigB64] = parts;
  const header = decodeJwtPart(headerB64);
  const payload = decodeJwtPart(payloadB64);
  if (header?.alg !== 'RS256' || !header?.kid) return null;

  const nowSec = Math.floor(Date.now() / 1000);
  if (!payload?.sub || payload.aud !== FIREBASE_PROJECT_ID) return null;
  if (payload.iss !== `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`) return null;
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec - 30) return null;

  const certs = await getGoogleCerts();
  const certPem = certs?.[header.kid];
  if (!certPem) return null;

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();
  const sigBuf = Buffer.from(sigB64.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
  if (!verifier.verify(certPem, sigBuf)) return null;

  return {
    uid: payload.user_id || payload.sub,
    email: String(payload.email || '').toLowerCase(),
    emailVerified: payload.email_verified === true,
    exp: Math.min(payload.exp * 1000, Date.now() + 20 * 60 * 1000),
  };
}

/** Verify a Firebase ID token via Google public X.509 certs (fallback: accounts:lookup). */
export async function verifyIdToken(idToken) {
  if (!idToken || typeof idToken !== 'string' || idToken.split('.').length !== 3) return null;
  if (!FIREBASE_PROJECT_ID || !FIREBASE_WEB_API_KEY) return null;
  const cached = tokenCache.get(idToken);
  if (cached && cached.exp > Date.now()) return cached;
  if (tokenCache.size > 500) tokenCache.clear();

  try {
    const verified = await verifyJwtWithGoogleCerts(idToken);
    if (verified) {
      tokenCache.set(idToken, verified);
      return verified;
    }
  } catch {}

  try {
    const res = await fetch(
      `https://identitytoolkit.googleapis.com/v1beta/accounts:lookup?key=${FIREBASE_WEB_API_KEY}`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Referer: 'https://electrody.zyphra.co.in/',
        },
        body: JSON.stringify({ idToken }),
        signal: AbortSignal.timeout(8000),
      }
    );
    if (!res.ok) return null;
    const data = await res.json();
    const user = data?.users?.[0];
    if (!user?.localId) return null;
    const entry = {
      uid: user.localId,
      email: (user.email || '').toLowerCase(),
      emailVerified: user.emailVerified === true,
      exp: Date.now() + 20 * 60 * 1000,
    };
    tokenCache.set(idToken, entry);
    return entry;
  } catch {
    return null;
  }
}

/** Fixed-window hourly cap per uid. Returns true when allowed. */
export function allowRequest(uid) {
  const now = Date.now();
  const bucket = rateBuckets.get(uid);
  if (!bucket || now - bucket.windowStart > 60 * 60 * 1000) {
    rateBuckets.set(uid, { count: 1, windowStart: now });
    if (rateBuckets.size > 2000) rateBuckets.clear();
    return true;
  }
  bucket.count += 1;
  return bucket.count <= RATE_LIMIT_PER_HOUR;
}

function geminiKey() {
  return process.env.GEMINI_API_KEY || '';
}

export default async function handler(req, res) {
  cors(res);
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
    send(res, 500, { error: 'Translation is not configured on the server.' });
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
  const targets = normaliseTargets(body.targets);

  try {
    const result = await translateWithGemini({ text, targets, key, callGemini });
    send(res, 200, result);
  } catch (err) {
    if (err?.attempts) {
      console.error('translate gemini failed:', err.attempts.join(' | '));
    } else {
      console.error('translate failed:', err?.message || err);
    }
    send(res, err?.status || 502, { error: 'Translation unavailable right now.' });
  }
}

async function readBody(req) {
  if (req.body !== undefined) return typeof req.body === 'string' ? req.body : JSON.stringify(req.body);
  const chunks = [];
  for await (const c of req) chunks.push(c);
  return Buffer.concat(chunks).toString('utf-8');
}
