/**
 * Verifies Firebase ID tokens and checks them against the admin allowlist.
 *
 * Zero dependencies on purpose: the app is a small Vite dev server and pulling
 * in `firebase-admin` for one check would add a large dependency tree plus a
 * service-account credential that this repo has no reason to hold. Firebase ID
 * tokens are Google-signed RS256 JWTs, so the signature can be verified against
 * Google's published certificates using Node's built-in crypto, and the claims
 * that matter (`aud`, `iss`, `exp`) are checked by hand.
 *
 * This is the real security boundary. Hiding the Cleanup button in the UI is
 * only a convenience - anyone who can reach the dev server could otherwise POST
 * straight to the endpoint without ever loading the page.
 */

import crypto from 'node:crypto';
import fs from 'node:fs/promises';

// Must match src/firebase.js.
const PROJECT_ID = 'zyphravision---1';
const ISSUER_PREFIX = 'https://securetoken.google.com/';
const CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
const ALLOWLIST_PATH = new URL('../data/admin_emails.json', import.meta.url);

const CERT_TTL_MS = 60 * 60 * 1000;
let certCache = { fetchedAt: 0, certs: {} };

async function getSigningCerts() {
  if (Date.now() - certCache.fetchedAt < CERT_TTL_MS && certCache.certs) {
    return certCache.certs;
  }
  const resp = await fetch(CERTS_URL);
  if (!resp.ok) {
    throw new Error(`could not fetch Google signing certificates (HTTP ${resp.status})`);
  }
  certCache = { fetchedAt: Date.now(), certs: await resp.json() };
  return certCache.certs;
}

function decodeSegment(segment) {
  return JSON.parse(Buffer.from(segment, 'base64url').toString('utf8'));
}

/**
 * Verify a Firebase ID token and return its claims.
 * Throws with a human-readable reason on any failure.
 */
export async function verifyIdToken(idToken) {
  if (!idToken || typeof idToken !== 'string') {
    throw new Error('no token supplied');
  }
  const parts = idToken.split('.');
  if (parts.length !== 3) throw new Error('malformed token');

  const [headerSeg, payloadSeg, signatureSeg] = parts;

  let header;
  try {
    header = decodeSegment(headerSeg);
  } catch {
    throw new Error('malformed token header');
  }
  // Pinning the algorithm is what stops an attacker swapping in "alg":"none"
  // or a symmetric algorithm and presenting a self-signed token.
  if (header.alg !== 'RS256') {
    throw new Error(`unsupported token algorithm: ${header.alg}`);
  }

  const certs = await getSigningCerts();
  const cert = certs[header.kid];
  if (!cert) {
    // Almost always a rotated signing key rather than a forgery. Drop the cache
    // so the next attempt refetches, then report it as such.
    certCache = { fetchedAt: 0, certs: {} };
    throw new Error('unknown signing key - token may have been issued against a rotated certificate');
  }

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerSeg}.${payloadSeg}`);
  verifier.end();
  const signatureOk = verifier.verify(cert, Buffer.from(signatureSeg, 'base64url'));
  if (!signatureOk) throw new Error('invalid token signature');

  let claims;
  try {
    claims = decodeSegment(payloadSeg);
  } catch {
    throw new Error('malformed token payload');
  }

  if (claims.aud !== PROJECT_ID) {
    throw new Error('token was not issued for this project');
  }
  if (claims.iss !== ISSUER_PREFIX + PROJECT_ID) {
    throw new Error('unexpected token issuer');
  }
  if (!claims.exp || claims.exp * 1000 < Date.now()) {
    throw new Error('token has expired');
  }

  return claims;
}

/** Lowercased allowlist, re-read from disk on every call so edits apply live. */
export async function getAllowedAdmins() {
  try {
    const raw = JSON.parse(await fs.readFile(ALLOWLIST_PATH, 'utf-8'));
    return (raw.emails || []).map((e) => String(e).trim().toLowerCase()).filter(Boolean);
  } catch {
    // Fail closed. An unreadable or malformed allowlist must never mean
    // "everyone is an admin".
    return [];
  }
}

/**
 * Full check for one request: valid Firebase token AND an allowlisted email.
 * Returns { ok, email, reason }.
 */
export async function authorise(authorizationHeader) {
  const header = authorizationHeader || '';
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  if (!match) {
    return { ok: false, reason: 'sign in with an authorised Google account' };
  }

  let claims;
  try {
    claims = await verifyIdToken(match[1]);
  } catch (err) {
    return { ok: false, reason: err.message };
  }

  const email = String(claims.email || '').toLowerCase();
  if (!email) {
    return { ok: false, reason: 'this account has no email address' };
  }
  if (claims.email_verified === false) {
    return { ok: false, reason: 'email address is not verified' };
  }

  const allowed = await getAllowedAdmins();
  if (!allowed.includes(email)) {
    return { ok: false, email, reason: `${email} is not on the admin allowlist` };
  }

  return { ok: true, email };
}