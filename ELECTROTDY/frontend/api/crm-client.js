/**
 * ============================================================================
 * Central Server-Side CRM API Client — frontend/api/crm-client.js
 * ============================================================================
 *
 * Connects the ELECTRODY Firebase Control Hub backend (Vercel serverless
 * functions) to the Supabase WhatsApp CRM APIs.
 *
 * Security invariants:
 *   - Uses server-only env vars: WACRM_BASE_URL, WACRM_API_KEY, WACRM_ACCOUNT_ID.
 *   - Never logs API keys, authorization headers, or customer PII.
 *   - Enforces request timeout and safe bounded retries for transient errors
 *     (429, 5xx, network/timeout). Permanent 4xx errors fail fast.
 */

import crypto from 'node:crypto';

const TRANSIENT_STATUS_CODES = new Set([429, 500, 502, 503, 504]);

export class CrmClientError extends Error {
  constructor(message, { status = 500, code = 'crm_error', retryable = false, correlationId = '' } = {}) {
    super(message);
    this.name = 'CrmClientError';
    this.status = status;
    this.code = code;
    this.retryable = retryable;
    this.correlationId = correlationId;
  }
}

export function getCrmConfig(env = process.env) {
  const baseUrl = String(env.WACRM_BASE_URL || '').trim().replace(/\/+$/, '');
  const apiKey = String(env.WACRM_API_KEY || '').trim();
  const accountId = String(env.WACRM_ACCOUNT_ID || '').trim() || undefined;
  const firebaseProjectId = String(env.FIREBASE_PROJECT_ID || '').trim();

  if (!baseUrl) {
    throw new CrmClientError('WACRM_BASE_URL is not configured', {
      status: 500,
      code: 'crm_not_configured',
      retryable: false,
    });
  }
  if (!apiKey || !apiKey.startsWith('wacrm_')) {
    throw new CrmClientError('WACRM_API_KEY is missing or malformed', {
      status: 500,
      code: 'crm_not_configured',
      retryable: false,
    });
  }
  if (!firebaseProjectId) {
    throw new CrmClientError('FIREBASE_PROJECT_ID is not configured', {
      status: 500,
      code: 'crm_not_configured',
      retryable: false,
    });
  }

  return { baseUrl, apiKey, accountId, firebaseProjectId };
}

function isRetryableNetworkError(err) {
  if (!err) return false;
  if (err.name === 'AbortError' || err.name === 'TimeoutError') return true;
  if (err instanceof TypeError) return true; // fetch network failure
  return false;
}

/**
 * Create a reusable CRM API client instance.
 */
export function createCrmClient({
  baseUrl,
  apiKey,
  accountId,
  firebaseProjectId,
  timeoutMs = 8000,
  maxRetries = 2,
  retryBaseDelayMs = 250,
  fetchImpl = fetch,
  sleepImpl = (ms) => new Promise((r) => setTimeout(r, ms)),
} = {}) {
  const config =
    baseUrl && apiKey
      ? {
          baseUrl: String(baseUrl).replace(/\/+$/, ''),
          apiKey,
          accountId,
          firebaseProjectId,
        }
      : getCrmConfig();

  async function request(method, path, { body, correlationId = crypto.randomUUID() } = {}) {
    const url = `${config.baseUrl}${path}`;
    let lastError = null;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        const res = await fetchImpl(url, {
          method,
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${config.apiKey}`,
            'X-Correlation-ID': correlationId,
          },
          body: body !== undefined ? JSON.stringify(body) : undefined,
          signal: AbortSignal.timeout(timeoutMs),
          redirect: 'error',
        });

        const parsed = await res.json().catch(() => null);

        if (res.ok) {
          return {
            ok: true,
            status: res.status,
            correlationId,
            data: parsed?.data ?? parsed,
          };
        }

        const errCode = parsed?.error?.code || `http_${res.status}`;
        const errMsg = parsed?.error?.message || `CRM API returned HTTP ${res.status}`;
        const retryable = TRANSIENT_STATUS_CODES.has(res.status);

        lastError = new CrmClientError(errMsg, {
          status: res.status,
          code: errCode,
          retryable,
          correlationId,
        });

        if (!retryable || attempt >= maxRetries) {
          throw lastError;
        }

        const retryAfterHeader = res.headers?.get?.('retry-after');
        const retryAfterMs = retryAfterHeader ? Number(retryAfterHeader) * 1000 : 0;
        const backoffMs = Math.max(retryAfterMs, retryBaseDelayMs * Math.pow(2, attempt));
        await sleepImpl(backoffMs);
      } catch (err) {
        if (err instanceof CrmClientError && !err.retryable) {
          throw err;
        }
        const retryable = err instanceof CrmClientError ? err.retryable : isRetryableNetworkError(err);
        lastError =
          err instanceof CrmClientError
            ? err
            : new CrmClientError(
                err?.name === 'TimeoutError' || err?.name === 'AbortError'
                  ? 'CRM API request timed out'
                  : 'CRM API network error',
                {
                  status: 503,
                  code: 'crm_unavailable',
                  retryable,
                  correlationId,
                }
              );

        if (!retryable || attempt >= maxRetries) {
          throw lastError;
        }
        await sleepImpl(retryBaseDelayMs * Math.pow(2, attempt));
      }
    }

    throw lastError;
  }

  return {
    firebaseProjectId: config.firebaseProjectId,
    accountId: config.accountId,

    resolveIdentity({ firebaseUid, userEmail = null, userPhone = null, correlationId } = {}) {
      return request('POST', '/api/identity/resolve', {
        correlationId,
        body: {
          ...(config.accountId ? { account_id: config.accountId } : {}),
          firebase_project_id: config.firebaseProjectId,
          firebase_uid: firebaseUid,
          user_email: userEmail,
          user_phone: userPhone,
        },
      });
    },

    createOrVerifyIdentityLink({
      contactId,
      externalUid,
      linkingMethod = 'manual_explicit',
      verify = false,
      correlationId,
    }) {
      return request('POST', '/api/identity/links', {
        correlationId,
        body: {
          ...(config.accountId ? { account_id: config.accountId } : {}),
          contact_id: contactId,
          provider: 'firebase',
          external_project_id: config.firebaseProjectId,
          external_uid: externalUid,
          linking_method: linkingMethod,
          verify,
        },
      });
    },

    deleteIdentityLink(linkId, { correlationId } = {}) {
      return request('DELETE', `/api/identity/links?id=${encodeURIComponent(linkId)}`, {
        correlationId,
      });
    },

    syncOrder({
      sourceDocumentId,
      sourceReference = null,
      firebaseCustomerUid = null,
      contactId = null,
      syncStatus = 'synced',
      fulfillmentStatus = null,
      sourceCreatedAt = null,
      sourceUpdatedAt,
      currency = 'INR',
      subtotal = null,
      discount = null,
      deliveryFee = null,
      grandTotal = null,
      paymentMethod = null,
      paymentStatus = null,
      deliveryInfo = null,
      lineItems = null,
      correlationId,
    }) {
      return request('POST', '/api/sync/orders', {
        correlationId,
        body: {
          ...(config.accountId ? { account_id: config.accountId } : {}),
          source_provider: 'firebase',
          source_project_id: config.firebaseProjectId,
          source_document_id: sourceDocumentId,
          source_reference: sourceReference,
          firebase_customer_uid: firebaseCustomerUid,
          ...(contactId ? { contact_id: contactId } : {}),
          sync_status: syncStatus,
          fulfillment_status: fulfillmentStatus,
          source_created_at: sourceCreatedAt,
          source_updated_at: sourceUpdatedAt,
          currency,
          subtotal,
          discount,
          delivery_fee: deliveryFee,
          grand_total: grandTotal,
          payment_method: paymentMethod,
          payment_status: paymentStatus,
          delivery_info: deliveryInfo,
          line_items: lineItems,
        },
      });
    },
  };
}
