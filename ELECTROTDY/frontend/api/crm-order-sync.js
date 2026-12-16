// Synchronize persisted Firestore orders with a versioned, metadata-only outbox.
// Reconciliation workers never write to the Core order collections.
import crypto from 'node:crypto';
import { verifyIdToken } from './translate.js';
import { enqueueSnapshot, orderMetadata, reconcileSnapshot, validOrderId } from '../server/order-reconciliation.mjs';
import { CrmClientError, createCrmClient } from './crm-client.js';

const ALLOWED_ADMIN_EMAILS = new Set([
  'faheemabd1404@gmail.com',
  'faheemofficial1404@gmail.com',
  'electrotdy@gmail.com',
]);

const rateBuckets = new Map();
function allowOrderSignal(uid, now = Date.now()) {
  if (rateBuckets.size >= 5000) {
    for (const [key, value] of rateBuckets) if (value.until <= now) rateBuckets.delete(key);
    if (!rateBuckets.has(uid) && rateBuckets.size >= 5000) return false;
  }
  const old = rateBuckets.get(uid);
  const current = old && old.until > now ? old : { count: 0, until: now + 60 * 60_000 };
  current.count++;
  rateBuckets.set(uid, current);
  return current.count <= 120;
}

async function defaultIsDeskAdmin(email) {
  if (!email) return false;
  return ALLOWED_ADMIN_EMAILS.has(email.toLowerCase());
}

function send(res, status, payload) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(payload));
}

function cors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Sync-Secret');
}

/**
 * Convert Firestore timestamp formats to ISO-8601 string or null.
 * Never fabricates a timestamp when the source value is missing.
 */
export function toIsoTimestampOrNull(val) {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'string') {
    const ms = Date.parse(val);
    return Number.isNaN(ms) ? null : new Date(ms).toISOString();
  }
  if (typeof val === 'number' && Number.isFinite(val)) {
    return new Date(val).toISOString();
  }
  if (typeof val === 'object') {
    if (typeof val.toDate === 'function') {
      return val.toDate().toISOString();
    }
    const sec = val.seconds ?? val._seconds;
    const nsec = val.nanoseconds ?? val._nanoseconds ?? 0;
    if (typeof sec === 'number' && Number.isFinite(sec)) {
      return new Date(sec * 1000 + Math.floor(nsec / 1e6)).toISOString();
    }
  }
  return null;
}

function timingSafeSecretEqual(provided, expected) {
  if (!provided || !expected) return false;
  const a = Buffer.from(String(provided));
  const b = Buffer.from(String(expected));
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

// ----------------------------------------------------------------------------
// Durable Firestore Outbox Store (REST API + Service Account OAuth2 JWT)
// ----------------------------------------------------------------------------
function toFirestoreValue(val) {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') {
    return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  }
  if (typeof val === 'string') return { stringValue: val };
  if (Array.isArray(val)) return { arrayValue: { values: val.map(toFirestoreValue) } };
  if (typeof val === 'object') {
    const fields = Object.fromEntries(Object.entries(val).map(([key, value]) => [key, toFirestoreValue(value)]));
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

function fromFirestoreValue(v) {
  if (!v || typeof v !== 'object') return null;
  if ('nullValue' in v) return null;
  if ('booleanValue' in v) return v.booleanValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('stringValue' in v) return v.stringValue;
  if ('timestampValue' in v) return v.timestampValue;
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(fromFirestoreValue);
  if ('mapValue' in v) {
    return Object.fromEntries(Object.entries(v.mapValue?.fields || {}).map(([key, value]) => [key, fromFirestoreValue(value)]));
  }
  return null;
}

async function getGoogleAccessToken(serviceAccount, fetchImpl = fetch) {
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const claim = Buffer.from(
    JSON.stringify({
      iss: serviceAccount.client_email,
      scope: 'https://www.googleapis.com/auth/datastore',
      aud: 'https://oauth2.googleapis.com/token',
      iat: now,
      exp: now + 3600,
    })
  ).toString('base64url');
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(`${header}.${claim}`);
  const sig = signer.sign(serviceAccount.private_key, 'base64url');

  const res = await fetchImpl('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${header}.${claim}.${sig}`,
    }),
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) throw new Error(`OAuth token exchange failed (${res.status})`);
  const data = await res.json();
  return data.access_token;
}

const orderCollections = ['orders', 'deskOrders', 'reservedOrders'];

export function createFirestoreOutboxStore({
  serviceAccountJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON,
  projectId = process.env.FIREBASE_PROJECT_ID || '',
  fetchImpl = fetch,
} = {}) {
  if (!serviceAccountJson || !String(projectId).trim()) return null;
  let sa;
  try {
    sa = typeof serviceAccountJson === 'string' ? JSON.parse(serviceAccountJson) : serviceAccountJson;
  } catch {
    return null;
  }
  if (!sa?.client_email || !sa?.private_key) return null;

  if (sa.project_id && sa.project_id !== projectId) return null;
  const base = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents`;
  const outbox = 'crmSyncOutbox';
  const decode = (doc) => fromFirestoreValue({ mapValue: { fields: doc.fields || {} } });

  async function api(path, options = {}) {
    const token = await getGoogleAccessToken(sa, fetchImpl);
    return fetchImpl(base + path, {
      ...options,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      redirect: 'error', signal: AbortSignal.timeout(5000),
    });
  }
  async function read(collection, id) {
    const res = await api(`/${collection}/${encodeURIComponent(id)}`);
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`Firestore read failed (${res.status})`);
    const doc = await res.json();
    return { data: decode(doc), updateTime: doc.updateTime, createTime: doc.createTime, collection };
  }
  async function commit(writes) {
    const documentRoot = `projects/${projectId}/databases/(default)/documents`;
    if (writes.some(({ id }) => !validOrderId(id))) throw new Error('Invalid Firestore document ID');
    const response = await api(':commit', {
      method: 'POST',
      body: JSON.stringify({ writes: writes.map(({ collection, id, data, expected }) => ({
        update: { name: `${documentRoot}/${collection}/${id}`, fields: toFirestoreValue(data).mapValue.fields },
        currentDocument: expected ? { updateTime: expected } : { exists: false },
      })) }),
    });
    const result = await response.json().catch(() => null);
    if (response.ok && result) return result;
    if (['ABORTED', 'FAILED_PRECONDITION', 'ALREADY_EXISTS', 'NOT_FOUND'].includes(result?.error?.status)) return null;
    throw new Error('Firestore atomic commit failed');
  }
  return {
    read,
    async commit(writes) { return Boolean(await commit(writes)); },
    async get(orderId) {
      const result = await read(outbox, orderId);
      return result && { ...result.data, updateTime: result.updateTime };
    },
    async readOrder(orderId, collection) {
      if (collection && !orderCollections.includes(collection)) throw new Error('Invalid order collection');
      if (collection) return read(collection, orderId);
      const matches = (await Promise.all(orderCollections.map((name) => read(name, orderId)))).filter(Boolean);
      if (matches.length > 1) throw new CrmClientError('Core document ID is ambiguous', { status: 409, code: 'order_identity_conflict' });
      return matches[0] || null;
    },
    async compareAndSet(orderId, expected, entry) {
      const committed = await commit([{ collection: outbox, id: orderId, data: entry, expected }]);
      if (!committed) return false;
      const updateTime = committed.writeResults?.[0]?.updateTime;
      if (!updateTime) throw new Error('Firestore guarded write did not return a version');
      return updateTime;
    },
    async listOrders(collection, pageToken = '') {
      if (!orderCollections.includes(collection)) throw new Error('Invalid order collection');
      const params = new URLSearchParams({ pageSize: '5' });
      if (pageToken) params.set('pageToken', pageToken);
      const response = await api(`/${collection}?${params}`);
      if (!response.ok) throw new Error('Firestore order scan failed');
      const result = await response.json();
      return {
        items: (result.documents || []).map((doc) => ({
          orderId: doc.name.split('/').at(-1), data: decode(doc), collection,
          updateTime: doc.updateTime, createTime: doc.createTime,
        })),
        nextPageToken: result.nextPageToken || null,
      };
    },
    async list(accountId, projectId, pageToken = '') {
      const params = new URLSearchParams({ pageSize: '100' });
      if (pageToken) params.set('pageToken', pageToken);
      const response = await api(`/${outbox}?${params}`);
      if (!response.ok) throw new Error(`Firestore outbox list failed (${response.status})`);
      const result = await response.json();
      return { items: (result.documents || []).map(decode).filter((item) =>
        item.accountId === accountId && item.projectId === projectId), nextPageToken: result.nextPageToken || null };
    },
  };
}

/**
 * Project an already-persisted Core order into the idempotent CRM sync API.
 */
export async function syncFirebaseOrderToCrm({
  crm,
  orderId,
  order,
  correlationId = crypto.randomUUID(),
  firestoreSnapshot,
}) {
  if (!orderId || typeof orderId !== 'string') {
    throw new CrmClientError('orderId (canonical Firestore document ID) is required', {
      status: 400,
      code: 'bad_request',
      retryable: false,
      correlationId,
    });
  }

  const sourceCreatedAt = firestoreSnapshot?.createTime || toIsoTimestampOrNull(order?.createdAt);
  const sourceUpdatedAt = firestoreSnapshot?.updateTime || toIsoTimestampOrNull(order?.updatedAt) || sourceCreatedAt;

  if (!sourceUpdatedAt) {
    throw new CrmClientError(
      'Order source timestamp (updatedAt or createdAt) is required; source timestamps are never fabricated',
      {
        status: 400,
        code: 'missing_source_timestamp',
        retryable: false,
        correlationId,
      }
    );
  }

  const lineItems = Array.isArray(order?.items)
    ? order.items.map((it) => {
        const qty = Number(it?.qty) || 1;
        const unitPrice = Number(it?.unitPrice ?? it?.price) || 0;
        return {
          name: String(it?.name || 'Item'),
          sku: it?.sku ? String(it.sku) : null,
          qty,
          unit_price: unitPrice,
          line_total: Number((qty * unitPrice).toFixed(2)),
        };
      })
    : null;

  const deliveryInfo =
    order?.delivery || order?.customerAddress || order?.customerLocation || order?.customerCollege
      ? {
          ...(order.delivery && typeof order.delivery === 'object' ? order.delivery : {}),
          ...(order.customerAddress ? { address: String(order.customerAddress) } : {}),
          ...(order.customerLocation ? { location: String(order.customerLocation) } : {}),
          ...(order.customerCollege ? { college: String(order.customerCollege) } : {}),
        }
      : null;

  const payload = {
    sourceDocumentId: orderId,
    sourceReference: order?.reference || null,
    firebaseCustomerUid: order?.customerUid || null,
    contactId: null, // Resolve via verified Firebase identity on the CRM server.
    syncStatus: 'synced',
    fulfillmentStatus: order?.status || null,
    sourceCreatedAt,
    sourceUpdatedAt,
    currency: order?.currency || 'INR',
    subtotal: typeof order?.subtotal === 'number' ? order.subtotal : null,
    discount: typeof order?.discount === 'number' ? order.discount : null,
    deliveryFee: typeof order?.deliveryFee === 'number' ? order.deliveryFee : null,
    grandTotal: typeof order?.grandTotal === 'number' ? order.grandTotal : null,
    paymentMethod: order?.paymentMethod ? String(order.paymentMethod) : null,
    paymentStatus: order?.paymentStatus ? String(order.paymentStatus) : null,
    deliveryInfo,
    lineItems,
    correlationId,
  };

  const res = await crm.syncOrder(payload);
  return { ok: true, correlationId, result: res.data };
}


export function createCrmOrderSyncHandler({
  verifyIdTokenImpl = verifyIdToken,
  isDeskAdminImpl = defaultIsDeskAdmin,
  createCrmClientImpl = () => createCrmClient({ maxRetries: 0 }),
  outboxStore = createFirestoreOutboxStore(),
  syncWebhookSecret = process.env.WACRM_SYNC_WEBHOOK_SECRET || '',
  workerSecret = process.env.WACRM_RECONCILIATION_WORKER_SECRET || '',
  allowRequestImpl = allowOrderSignal,
  accountId = process.env.WACRM_ACCOUNT_ID || '',
  projectId = process.env.FIREBASE_PROJECT_ID || '',
} = {}) {
  return async function handler(req, res) {
    cors(res);
    if (req.method === 'OPTIONS') { res.statusCode = 204; return res.end(); }
    if (!['GET', 'POST'].includes(req.method)) return send(res, 405, { error: 'Method not allowed' });
    const requestId = crypto.randomUUID();
    try {
      let body;
      try { body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body || {}; }
      catch { return send(res, 400, { error: 'Invalid JSON', code: 'invalid_request' }); }
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        return send(res, 400, { error: 'Invalid body', code: 'invalid_request' });
      }
      const action = body.action;
      const worker = req.method === 'POST' && action === 'sweep_outbox' && workerSecret !== syncWebhookSecret &&
        timingSafeSecretEqual(req.headers?.['x-reconciliation-worker-secret'], workerSecret);
      const trusted = timingSafeSecretEqual(req.headers?.['x-sync-secret'], syncWebhookSecret);
      const token = String(req.headers?.authorization || '').replace(/^Bearer\s+/i, '').trim();
      const user = trusted || worker ? null : await verifyIdTokenImpl(token);
      if (!trusted && !worker && !user?.uid) return send(res, 401, { error: 'Unauthorized', code: 'unauthorized' });
      if ((!trusted || worker) && !allowRequestImpl(worker ? `worker:${projectId}` : user.uid)) {
        res.setHeader('Retry-After', '3600');
        return send(res, 429, { error: 'Rate limit reached', code: 'rate_limited' });
      }
      const admin = !!user && (user.emailVerified === true || user.email_verified === true) && await isDeskAdminImpl(user.email);
      const inspecting = req.method === 'GET';
      if (((inspecting || action === 'retry_outbox' || action === 'recover_outbox') && !admin) ||
          (action === 'sweep_outbox' && !worker)) {
        return send(res, 403, { error: 'Reconciliation access required', code: 'forbidden' });
      }
      if (!outboxStore || !accountId || !projectId) {
        return send(res, 503, { error: 'Reconciliation storage is not configured', code: 'reconciliation_not_configured' });
      }
      const sync = async (snapshot, meta) => {
        const result = await syncFirebaseOrderToCrm({ crm: createCrmClientImpl(), orderId: meta.orderId,
          // Checkout creates are client-writable under the existing rules.
          // Only transfer attribution until Core has a trusted commerce ledger.
          order: snapshot.collection === 'orders' ? { customerUid: snapshot.data.customerUid } : {
            ...snapshot.data, paymentStatus: null, paymentMethod: null,
          },
          firestoreSnapshot: snapshot, correlationId: meta.correlationId });
        const returned = result.result?.order;
        if (typeof result.result?.id !== 'string' || !result.result.id) {
          throw new CrmClientError('CRM did not acknowledge the order write', { code: 'crm_invalid_ack', retryable: true });
        }
        if ((returned?.source_document_id && returned.source_document_id !== meta.orderId) ||
            (returned?.account_id && returned.account_id !== meta.accountId) ||
            (returned?.source_project_id && returned.source_project_id !== meta.projectId)) {
          throw new CrmClientError('CRM returned a different Core order', { code: 'order_identity_conflict' });
        }
      };
      const retry = (id) => reconcileSnapshot({ store: outboxStore, orderId: id, accountId, projectId, sync });
      if (inspecting) {
        const page = typeof req.query?.pageToken === 'string' ? req.query.pageToken.slice(0, 1024) : '';
        const result = await outboxStore.list(accountId, projectId, page);
        const fields = ['orderId', 'correlationId', 'quoteId', 'quoteVersion', 'collection', 'status', 'attempts',
          'createdAt', 'lastAttemptAt', 'nextRetryAt', 'lastErrorCode', 'lastErrorMessage', 'syncedAt', 'lockedUntil'];
        return send(res, 200, { ok: true, items: result.items.map((item) =>
          Object.fromEntries(fields.filter((field) => Object.hasOwn(item, field)).map((field) => [field, item[field]]))),
        nextPageToken: result.nextPageToken });
      }
      if (action === 'recover_outbox' || action === 'sweep_outbox') {
        const { collection, pageToken = '' } = body;
        if (!orderCollections.includes(collection) || typeof pageToken !== 'string' || pageToken.length > 1024) {
          return send(res, 400, { error: 'A valid collection and page token are required', code: 'invalid_request' });
        }
        const page = await outboxStore.listOrders(collection, pageToken);
        const scoped = page.items.filter(({ data }) =>
          collection === 'orders' || ((!data.crmAccountId || data.crmAccountId === accountId) &&
            (collection !== 'reservedOrders' || data.projectId === projectId && data.crmAccountId === accountId)));
        const processed = await Promise.all(scoped.map(async ({ orderId, ...snapshot }) => {
          try {
            await enqueueSnapshot(outboxStore, orderMetadata(orderId, snapshot, accountId, projectId));
            return { orderId, ...await retry(orderId) };
          } catch (error) {
            return { orderId, ok: false, errorCode: error instanceof CrmClientError ? error.code : 'recovery_failed' };
          }
        }));
        if (worker) {
          const errors = processed.filter((item) => item.ok === false).length;
          return send(res, 200, { ok: true, scanned: page.items.length, errors, nextPageToken: page.nextPageToken });
        }
        return send(res, 200, { ok: true, processed, nextPageToken: page.nextPageToken });
      }
      if (action === 'retry_outbox') {
        if (!validOrderId(body.orderId)) return send(res, 400, { error: 'A Core order ID is required', code: 'invalid_request' });
        return send(res, 200, { ok: true, processed: [{ orderId: body.orderId, ...await retry(body.orderId) }] });
      }
      if (action !== undefined || !validOrderId(body.orderId)) {
        return send(res, 400, { error: 'A valid Core order ID is required', code: 'invalid_request' });
      }
      const snapshot = await outboxStore.readOrder(body.orderId);
      if (!snapshot || (!trusted && !admin && (snapshot.collection !== 'orders' || snapshot.data.customerUid !== user.uid))) {
        return send(res, 403, { error: 'Core order not accessible', code: 'forbidden' });
      }
      const metadata = orderMetadata(body.orderId, snapshot, accountId, projectId);
      if (body.correlationId != null && body.correlationId !== metadata.correlationId) {
        return send(res, 409, { error: 'Correlation ID does not match Core', code: 'order_identity_conflict' });
      }
      const entry = await enqueueSnapshot(outboxStore, metadata);
      if (entry.status === 'completed') return send(res, 200, { ok: true, status: 'completed' });
      const result = await retry(body.orderId);
      return send(res, result.ok ? 200 : result.status === 'dead_letter' ? 409 : 202, {
        ...result, queuedForRetry: result.status === 'pending', correlationId: metadata.correlationId,
      });
    } catch (err) {
      if (err instanceof CrmClientError) return send(res, err.status, { error: 'Reconciliation rejected', code: err.code, requestId });
      return send(res, 503, { error: 'Reconciliation storage is unavailable', code: 'reconciliation_unavailable', requestId });
    }
  };
}

export default createCrmOrderSyncHandler();
