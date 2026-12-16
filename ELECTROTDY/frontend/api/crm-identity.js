/**
 * ============================================================================
 * Vercel serverless: /api/crm-identity
 * ============================================================================
 *
 * Bridges verified Firebase Authentication users / admins to the Supabase CRM
 * identity endpoints:
 *   - POST (action: 'resolve') → POST /api/identity/resolve
 *   - POST (action: 'link')    → POST /api/identity/links   (admin only)
 *   - DELETE (?id=<linkId>)    → DELETE /api/identity/links (admin only)
 *
 * Security:
 *   - Firebase UID is always taken from the verified Firebase ID token,
 *     never from an unverified request body field during self-resolution.
 *   - Explicit link creation/verification and unlinking require an
 *     authenticated desk/store admin.
 */

import crypto from 'node:crypto';
import { verifyIdToken } from './translate.js';
import { CrmClientError, createCrmClient } from './crm-client.js';

const ALLOWED_ADMIN_EMAILS = new Set([
  'faheemabd1404@gmail.com',
  'faheemofficial1404@gmail.com',
  'electrotdy@gmail.com',
]);

async function defaultIsDeskAdmin(email) {
  if (!email) return false;
  const projectId = String(process.env.FIREBASE_PROJECT_ID || '').trim();
  if (!projectId) return false;
  if (ALLOWED_ADMIN_EMAILS.has(email.toLowerCase())) return true;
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

function send(res, status, payload) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(payload));
}

function cors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
}

export function createCrmIdentityHandler({
  verifyIdTokenImpl = verifyIdToken,
  isDeskAdminImpl = defaultIsDeskAdmin,
  createCrmClientImpl = createCrmClient,
} = {}) {
  return async function handler(req, res) {
    cors(res);
    if (req.method === 'OPTIONS') {
      res.statusCode = 204;
      res.end();
      return;
    }

    const correlationId = crypto.randomUUID();

    try {
      const authHeader = String(req.headers?.authorization || '');
      const idToken = authHeader.replace(/^\s*bearer\s+/i, '').trim();
      const verifiedUser = await verifyIdTokenImpl(idToken);

      if (!verifiedUser?.uid) {
        return send(res, 401, { error: 'Unauthorized: valid Firebase ID token required', correlationId });
      }

      const crm = createCrmClientImpl();

      if (req.method === 'DELETE') {
        const isAdmin = await isDeskAdminImpl(verifiedUser.email);
        if (!isAdmin) {
          return send(res, 403, { error: 'Forbidden: admin authorization required to unlink identities', correlationId });
        }

        const url = new URL(req.url || '/', 'http://localhost');
        const linkId = url.searchParams.get('id');
        if (!linkId) {
          return send(res, 400, { error: 'Query parameter id is required', correlationId });
        }

        const result = await crm.deleteIdentityLink(linkId, { correlationId });
        return send(res, 200, { ok: true, correlationId, data: result.data });
      }

      if (req.method !== 'POST') {
        return send(res, 405, { error: 'Method not allowed', correlationId });
      }

      const body =
        typeof req.body === 'string'
          ? JSON.parse(req.body || '{}')
          : req.body && typeof req.body === 'object'
            ? req.body
            : {};

      const action = body.action || 'resolve';

      if (action === 'resolve') {
        // Always derive firebase_uid from the verified Firebase token (never body.firebase_uid)
        const result = await crm.resolveIdentity({
          firebaseUid: verifiedUser.uid,
          userEmail: verifiedUser.email || body.userEmail || null,
          userPhone: body.userPhone || null,
          correlationId,
        });

        const resolution = result.data;
        return send(res, 200, {
          ok: true,
          correlationId,
          resolution,
          requiresManualReview:
            resolution?.result === 'candidate_email_match' ||
            resolution?.result === 'candidate_phone_match' ||
            resolution?.result === 'conflicting_identity' ||
            resolution?.result === 'manual_review_required',
        });
      }

      if (action === 'link') {
        const isAdmin = await isDeskAdminImpl(verifiedUser.email);
        if (!isAdmin) {
          return send(res, 403, { error: 'Forbidden: admin authorization required to create identity links', correlationId });
        }

        const { contactId, externalUid, linkingMethod = 'manual_explicit', verify = true } = body;
        if (!contactId || !externalUid) {
          return send(res, 400, { error: 'contactId and externalUid are required', correlationId });
        }

        const result = await crm.createOrVerifyIdentityLink({
          contactId,
          externalUid,
          linkingMethod,
          verify: Boolean(verify),
          correlationId,
        });
        return send(res, result.status, { ok: true, correlationId, data: result.data });
      }

      return send(res, 400, { error: `Unsupported action: ${action}`, correlationId });
    } catch (err) {
      if (err instanceof CrmClientError) {
        return send(res, err.status, {
          ok: false,
          error: err.message,
          code: err.code,
          retryable: err.retryable,
          correlationId: err.correlationId || correlationId,
        });
      }
      console.error('[api/crm-identity] unexpected error:', err?.message || err);
      return send(res, 500, { ok: false, error: 'Internal server error', correlationId });
    }
  };
}

export default createCrmIdentityHandler();
