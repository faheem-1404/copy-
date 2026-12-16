import test from 'node:test';
import assert from 'node:assert/strict';
import { versionedStore } from '../server/order-reconciliation.fixture.mjs';
import { enqueueSnapshot, orderMetadata } from '../server/order-reconciliation.mjs';
import { createCrmClient, CrmClientError, getCrmConfig } from './crm-client.js';
import { createCrmIdentityHandler } from './crm-identity.js';
import {
  createCrmOrderSyncHandler,
  createFirestoreOutboxStore,
  syncFirebaseOrderToCrm,
  toIsoTimestampOrNull,
} from './crm-order-sync.js';

function makeMockRes() {
  const headers = {};
  let body = '';
  return {
    statusCode: 200,
    setHeader(k, v) {
      headers[k.toLowerCase()] = v;
    },
    end(chunk = '') {
      body = chunk;
    },
    json() {
      return body ? JSON.parse(body) : null;
    },
    headers,
  };
}

function jsonResponse(status, payload) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    async json() {
      return payload;
    },
  };
}

const ACCOUNT_ID = '11111111-1111-4111-8111-111111111111';
const CONTACT_ID = '22222222-2222-4222-8222-222222222222';
const ORDER_UUID = '33333333-3333-4333-8333-333333333333';
const LINK_UUID = '44444444-4444-4444-8444-444444444444';

test('CRM config requires an explicit Firebase project and the outbox does not select production by default', () => {
  assert.throws(() => getCrmConfig({ WACRM_BASE_URL: 'https://crm.test', WACRM_API_KEY: 'wacrm_test_key' }), (err) => err.code === 'crm_not_configured' && /FIREBASE_PROJECT_ID/.test(err.message));
  assert.equal(getCrmConfig({ WACRM_BASE_URL: 'https://crm.test', WACRM_API_KEY: 'wacrm_test_key', FIREBASE_PROJECT_ID: 'staging-project' }).firebaseProjectId, 'staging-project');
  assert.equal(createFirestoreOutboxStore({ serviceAccountJson: '{}', projectId: '' }), null);
});

// ============================================================================
// Central CRM Client Tests (Retries, Timeouts, Auth, No Secret Leaks)
// ============================================================================
test('CRM client retries transient 503 and succeeds on 2nd attempt', async () => {
  let calls = 0;
  const crm = createCrmClient({
    baseUrl: 'https://crm.test.local',
    apiKey: 'wacrm_live_test_secret_key',
    accountId: ACCOUNT_ID,
    firebaseProjectId: 'zyphravision---1',
    maxRetries: 2,
    retryBaseDelayMs: 1,
    sleepImpl: async () => {},
    fetchImpl: async () => {
      calls++;
      if (calls === 1) {
        return jsonResponse(503, { error: { code: 'unavailable', message: 'Busy' } });
      }
      return jsonResponse(200, { data: { id: ORDER_UUID, action: 'inserted' } });
    },
  });

  const res = await crm.syncOrder({
    sourceDocumentId: 'doc_1',
    sourceUpdatedAt: '2026-12-08T10:00:00.000Z',
  });
  assert.equal(calls, 2);
  assert.equal(res.data.action, 'inserted');
});

test('CRM client does NOT retry permanent 401 invalid API key or 403 unauthorized project', async () => {
  for (const status of [401, 403]) {
    let calls = 0;
    const crm = createCrmClient({
      baseUrl: 'https://crm.test.local',
      apiKey: 'wacrm_live_bad_key',
      maxRetries: 2,
      retryBaseDelayMs: 1,
      sleepImpl: async () => {},
      fetchImpl: async () => {
        calls++;
        return jsonResponse(status, {
          error: {
            code: status === 401 ? 'unauthorized' : 'forbidden',
            message: status === 401 ? 'Invalid key' : 'Unauthorized project',
          },
        });
      },
    });

    await assert.rejects(
      () =>
        crm.syncOrder({
          sourceDocumentId: 'doc_1',
          sourceUpdatedAt: '2026-12-08T10:00:00.000Z',
        }),
      (err) => err instanceof CrmClientError && err.status === status && err.retryable === false
    );
    assert.equal(calls, 1);
  }
});

test('CRM client handles request timeout and exhausts bounded retries', async () => {
  let calls = 0;
  const crm = createCrmClient({
    baseUrl: 'https://crm.test.local',
    apiKey: 'wacrm_live_test_key',
    maxRetries: 2,
    retryBaseDelayMs: 1,
    sleepImpl: async () => {},
    fetchImpl: async () => {
      calls++;
      const err = new Error('The operation was aborted due to timeout');
      err.name = 'TimeoutError';
      throw err;
    },
  });

  await assert.rejects(
    () =>
      crm.syncOrder({
        sourceDocumentId: 'doc_timeout',
        sourceUpdatedAt: '2026-12-08T10:00:00.000Z',
      }),
    (err) => err instanceof CrmClientError && err.code === 'crm_unavailable' && err.retryable === true
  );
  assert.equal(calls, 3);
});

// ============================================================================
// Identity Resolution & Explicit Linking Tests
// ============================================================================
test('Identity: existing linked Firebase customer resolves contactId from verified token', async () => {
  const crm = createCrmClient({
    baseUrl: 'https://crm.test.local',
    apiKey: 'wacrm_live_test_key',
    accountId: ACCOUNT_ID,
    firebaseProjectId: 'staging-project',
    fetchImpl: async (_url, init) => {
      const body = JSON.parse(init.body);
      assert.equal(body.firebase_uid, 'verified_fb_uid');
      assert.equal(body.firebase_project_id, 'staging-project');
      return jsonResponse(200, {
        data: { result: 'linked', contactId: CONTACT_ID, verificationStatus: 'verified' },
      });
    },
  });

  const handler = createCrmIdentityHandler({
    verifyIdTokenImpl: async () => ({ uid: 'verified_fb_uid', email: 'cust@example.com' }),
    createCrmClientImpl: () => crm,
  });

  const res = makeMockRes();
  await handler(
    {
      method: 'POST',
      headers: { authorization: 'Bearer fake_fb_token' },
      // Spoofed firebase_uid in body must be ignored in favor of verified token uid
      body: { action: 'resolve', firebase_uid: 'spoofed_uid' },
    },
    res
  );

  assert.equal(res.statusCode, 200);
  const json = res.json();
  assert.equal(json.resolution.result, 'linked');
  assert.equal(json.resolution.contactId, CONTACT_ID);
  assert.equal(json.requiresManualReview, false);
});

test('Identity: candidate CRM matches require manual review and never auto-merge', async () => {
  const crm = createCrmClient({
    baseUrl: 'https://crm.test.local',
    apiKey: 'wacrm_live_test_key',
    fetchImpl: async () =>
      jsonResponse(200, {
        data: { result: 'candidate_email_match', contactId: CONTACT_ID },
      }),
  });

  const handler = createCrmIdentityHandler({
    verifyIdTokenImpl: async () => ({ uid: 'fb_uid_unlinked', email: 'cust@example.com' }),
    createCrmClientImpl: () => crm,
  });

  const res = makeMockRes();
  await handler(
    { method: 'POST', headers: { authorization: 'Bearer tok' }, body: { action: 'resolve' } },
    res
  );

  assert.equal(res.statusCode, 200);
  assert.equal(res.json().requiresManualReview, true);
});

test('Identity: unlinked customer returns non-merged result', async () => {
  const crm = createCrmClient({
    baseUrl: 'https://crm.test.local',
    apiKey: 'wacrm_live_test_key',
    fetchImpl: async () =>
      jsonResponse(200, {
        data: { result: 'manual_review_required', manualReviewReason: 'No email or phone' },
      }),
  });

  const handler = createCrmIdentityHandler({
    verifyIdTokenImpl: async () => ({ uid: 'fb_uid_new', email: '' }),
    createCrmClientImpl: () => crm,
  });

  const res = makeMockRes();
  await handler(
    { method: 'POST', headers: { authorization: 'Bearer tok' }, body: { action: 'resolve' } },
    res
  );
  assert.equal(res.statusCode, 200);
  assert.equal(res.json().resolution.result, 'manual_review_required');
  assert.equal(res.json().requiresManualReview, true);
});

test('Identity: non-admin cannot create explicit link (403); admin succeeds (201) & unlinks (200)', async () => {
  const crm = createCrmClient({
    baseUrl: 'https://crm.test.local',
    apiKey: 'wacrm_live_test_key',
    fetchImpl: async (_url, init) => {
      if (init.method === 'DELETE') {
        return jsonResponse(200, { data: { unlinked: true, id: LINK_UUID } });
      }
      return jsonResponse(201, { data: { created: true, link: { id: LINK_UUID } } });
    },
  });

  // 1. Non-admin rejected
  const nonAdminHandler = createCrmIdentityHandler({
    verifyIdTokenImpl: async () => ({ uid: 'u1', email: 'customer@example.com' }),
    isDeskAdminImpl: async () => false,
    createCrmClientImpl: () => crm,
  });
  const res403 = makeMockRes();
  await nonAdminHandler(
    {
      method: 'POST',
      headers: { authorization: 'Bearer tok' },
      body: { action: 'link', contactId: CONTACT_ID, externalUid: 'fb_1' },
    },
    res403
  );
  assert.equal(res403.statusCode, 403);

  // 2. Admin link succeeds
  const adminHandler = createCrmIdentityHandler({
    verifyIdTokenImpl: async () => ({ uid: 'admin1', email: 'electrotdy@gmail.com' }),
    isDeskAdminImpl: async () => true,
    createCrmClientImpl: () => crm,
  });
  const res201 = makeMockRes();
  await adminHandler(
    {
      method: 'POST',
      headers: { authorization: 'Bearer tok' },
      body: { action: 'link', contactId: CONTACT_ID, externalUid: 'fb_1', verify: true },
    },
    res201
  );
  assert.equal(res201.statusCode, 201);
  assert.equal(res201.json().data.created, true);

  // 3. Admin unlink succeeds
  const resDel = makeMockRes();
  await adminHandler(
    {
      method: 'DELETE',
      url: `/api/crm-identity?id=${LINK_UUID}`,
      headers: { authorization: 'Bearer tok' },
    },
    resDel
  );
  assert.equal(resDel.statusCode, 200);
  assert.equal(resDel.json().data.unlinked, true);
});

// ============================================================================
// Order Synchronization & Outbox Tests
// ============================================================================
test('Orders: reconcile persisted revisions, ignore forged checkout facts and duplicate events, and accept staff orders without a customer', async () => {
  const projectId = 'fixture-project';
  const accountId = ACCOUNT_ID;
  const orders = new Map();
  const store = versionedStore(orders);
  const seen = [];
  const options = {
    accountId, projectId, outboxStore: store,
    verifyIdTokenImpl: async () => ({ uid: 'cust_1', email: 'cust@example.com' }),
    isDeskAdminImpl: async () => false,
    createCrmClientImpl: () => ({ syncOrder: async (payload) => {
      seen.push(payload);
      return { data: { id: ORDER_UUID, order: { source_document_id: payload.sourceDocumentId } } };
    } }),
  };
  const handler = createCrmOrderSyncHandler(options);
  async function signal(handler, orderId) {
    const result = makeMockRes();
    await handler({ method: 'POST', headers: { authorization: 'Bearer fixture' },
      body: { orderId, order: { customerUid: 'attacker', paymentStatus: 'paid', updatedAt: '2099-12-31T23:59:59Z' } } }, result);
    return result;
  }
  const revision = { collection: 'orders', updateTime: '2026-12-08T10:00:00.123456Z', createTime: '2026-12-08T09:00:00Z',
    data: { customerUid: 'cust_1', grandTotal: 500, paymentStatus: 'paid', status: 'delivered' } };
  orders.set('firestore_doc_1', revision);
  assert.equal((await signal(handler, 'firestore_doc_1')).statusCode, 200);
  assert.equal(seen[0].firebaseCustomerUid, 'cust_1');
  assert.equal(seen[0].sourceUpdatedAt, revision.updateTime);
  assert.equal(seen[0].grandTotal, null);
  assert.equal(seen[0].paymentStatus, null);
  assert.equal(seen[0].fulfillmentStatus, null);
  assert.equal((await signal(handler, 'firestore_doc_1')).statusCode, 200);
  assert.equal(seen.length, 1);
  orders.set('firestore_doc_1', { ...revision, updateTime: '2026-12-08T10:00:00.123457Z' });
  assert.equal((await signal(handler, 'firestore_doc_1')).statusCode, 200);
  orders.set('firestore_doc_1', revision);
  assert.equal((await signal(handler, 'firestore_doc_1')).statusCode, 200);
  assert.equal(seen.length, 2);
  orders.set('desk_doc_99', { ...revision, collection: 'deskOrders', data: { reference: 'Desk 99', status: 'processing' } });
  const adminHandler = createCrmOrderSyncHandler({ ...options,
    verifyIdTokenImpl: async () => ({ uid: 'admin_1', email: 'admin@example.com', emailVerified: true }),
    isDeskAdminImpl: async () => true,
  });
  assert.equal((await signal(adminHandler, 'desk_doc_99')).statusCode, 200);
  assert.equal(seen[2].firebaseCustomerUid, null);
  assert.equal(seen[2].fulfillmentStatus, 'processing');
});

test('Orders: a transient CRM failure leaves a durable retry record without a customer payload', async () => {
  const projectId = 'fixture-project';
  const snapshot = { collection: 'orders', updateTime: '2026-12-10T01:00:00Z',
    data: { customerUid: 'fixture-customer-1', customerAddress: 'do-not-store' } };
  const outboxStore = versionedStore(new Map([['checkout-1', snapshot]]));
  const handler = createCrmOrderSyncHandler({
    accountId: ACCOUNT_ID, projectId, outboxStore,
    verifyIdTokenImpl: async () => ({ uid: 'fixture-customer-1' }),
    createCrmClientImpl: () => ({ syncOrder: async () => {
      assert.equal((await outboxStore.get('checkout-1')).status, 'retrying');
      throw new CrmClientError('fixture-only', { status: 503, code: 'crm_unavailable', retryable: true });
    } }),
  });
  const res = makeMockRes();
  await handler({ method: 'POST', headers: { authorization: 'Bearer fixture' },
    body: { orderId: 'checkout-1' }, }, res);
  assert.equal(res.statusCode, 202);
  assert.equal(res.json().queuedForRetry, true);
  const record = await outboxStore.get('checkout-1');
  assert.equal(record.status, 'pending');
  assert.equal(record.attempts, 1);
  assert.equal(record.lastErrorCode, 'crm_unavailable');
  assert(!JSON.stringify(record).includes('do-not-store'));
  assert(!Object.hasOwn(record, 'payload'));
});

test('Orders: missing source timestamp is rejected without fabricating timestamps', async () => {
  assert.equal(toIsoTimestampOrNull(null), null);
  const crm = createCrmClient({
    baseUrl: 'https://crm.test.local',
    apiKey: 'wacrm_live_test_key',
    fetchImpl: async () => {
      throw new Error('Should not be called');
    },
  });

  await assert.rejects(
    () =>
      syncFirebaseOrderToCrm({
        crm,
        orderId: 'doc_no_ts',
        order: { customerUid: 'cust_1' },
      }),
    (err) => err instanceof CrmClientError && err.code === 'missing_source_timestamp'
  );
});

test('Auth: invalid Firebase ID token returns 401 on identity and order sync endpoints', async () => {
  const identityHandler = createCrmIdentityHandler({
    verifyIdTokenImpl: async () => null,
    createCrmClientImpl: () => {
      throw new Error('Should not create CRM client for unauthenticated requests');
    },
  });
  const orderHandler = createCrmOrderSyncHandler({
    verifyIdTokenImpl: async () => null,
    createCrmClientImpl: () => {
      throw new Error('Should not create CRM client for unauthenticated requests');
    },
    outboxStore: null,
  });

  const res1 = makeMockRes();
  await identityHandler(
    { method: 'POST', headers: { authorization: 'Bearer invalid' }, body: { action: 'resolve' } },
    res1
  );
  assert.equal(res1.statusCode, 401);

  const res2 = makeMockRes();
  await orderHandler(
    {
      method: 'POST',
      headers: { authorization: 'Bearer invalid' },
      body: { orderId: 'doc_1', order: { customerUid: 'u1', updatedAt: '2026-12-08T10:00:00Z' } },
    },
    res2
  );
  assert.equal(res2.statusCode, 401);
});

test('Config: missing CRM env vars returns 500 crm_not_configured cleanly', async () => {
  const identityHandler = createCrmIdentityHandler({
    verifyIdTokenImpl: async () => ({ uid: 'fb_1', email: 'cust@example.com' }),
    createCrmClientImpl: () => createCrmClient({ baseUrl: '', apiKey: '' }),
  });

  const res = makeMockRes();
  await identityHandler(
    { method: 'POST', headers: { authorization: 'Bearer valid' }, body: { action: 'resolve' } },
    res
  );
  assert.equal(res.statusCode, 500);
  assert.equal(res.json().code, 'crm_not_configured');
});

test('Authorization: non-admin cannot sync another customer order using forged ownership (403)', async () => {
  const store = versionedStore(new Map([['doc_bob_1', { collection: 'orders', data: { customerUid: 'uid_bob' } }]]));
  const handler = createCrmOrderSyncHandler({
    accountId: ACCOUNT_ID, projectId: 'fixture-project', outboxStore: store,
    verifyIdTokenImpl: async () => ({ uid: 'uid_alice', email: 'alice@example.com' }),
    isDeskAdminImpl: async () => false,
    createCrmClientImpl: () => assert.fail('CRM must not be called'),
  });
  const res = makeMockRes();
  await handler({ method: 'POST', headers: { authorization: 'Bearer valid' },
    body: { orderId: 'doc_bob_1', order: { customerUid: 'uid_alice' } } }, res);
  assert.equal(res.statusCode, 403);
  assert.equal(store.entries.size, 0);
});

test('Outbox: authenticated admin retry recovers transient entries and dead-letters permanent 4xx entries', async () => {
  const projectId = 'fixture-project';
  const snapshot = { collection: 'deskOrders', updateTime: '2026-12-08T10:00:00Z',
    data: { status: 'processing' } };
  const store = versionedStore(new Map([['good', snapshot], ['bad', snapshot]]));
  for (const id of ['good', 'bad']) await enqueueSnapshot(store, orderMetadata(id, snapshot, ACCOUNT_ID, projectId));
  const handler = createCrmOrderSyncHandler({
    accountId: ACCOUNT_ID, projectId, outboxStore: store,
    verifyIdTokenImpl: async (token) => ({ uid: 'admin', email: 'admin@example.com', emailVerified: token === 'verified' }),
    isDeskAdminImpl: async () => true,
    createCrmClientImpl: () => ({ syncOrder: async ({ sourceDocumentId }) => {
      if (sourceDocumentId === 'bad') throw new CrmClientError('Private diagnostic', { status: 400, code: 'bad_request' });
      return { data: { id: ORDER_UUID, order: { source_document_id: sourceDocumentId } } };
    } }),
  });
  for (const [token, id, status] of [['unverified','good',403], ['verified','good',200], ['verified','bad',200]]) {
    const res = makeMockRes();
    await handler({ method: 'POST', headers: { authorization: `Bearer ${token}` },
      body: { action: 'retry_outbox', orderId: id } }, res);
    assert.equal(res.statusCode, status);
  }
  assert.equal((await store.get('good')).status, 'completed');
  const dead = await store.get('bad');
  assert.equal(dead.status, 'dead_letter');
  assert.equal(dead.lastErrorCode, 'bad_request');
  assert.doesNotMatch(JSON.stringify(dead), /Private diagnostic/);
});

test('outbox inspection is admin-only and exposes no persisted customer payload', async () => {
  const projectId = 'fixture-project';
  const snapshot = { collection: 'orders', updateTime: '2026-12-10T01:00:00Z', data: { customerUid: 'customer' } };
  const store = versionedStore(new Map([['order-1', snapshot]]));
  const metadata = orderMetadata('order-1', snapshot, ACCOUNT_ID, projectId);
  await enqueueSnapshot(store, metadata);
  await enqueueSnapshot(store, { ...metadata, orderId: 'other-order', correlationId: 'other-order', accountId: 'other-account' });
  const handler = createCrmOrderSyncHandler({
    accountId: ACCOUNT_ID, projectId, outboxStore: store, syncWebhookSecret: 'fixture-secret',
    verifyIdTokenImpl: async (token) => ({ uid: token, email: `${token}@example.test`, emailVerified: true }),
    isDeskAdminImpl: async (email) => email === 'admin@example.test',
  });
  for (const [headers, expected] of [[{ 'x-sync-secret': 'fixture-secret' }, 403],
    [{ authorization: 'Bearer customer' }, 403], [{ authorization: 'Bearer admin' }, 200]]) {
    const res = makeMockRes();
    await handler({ method: 'GET', headers }, res);
    assert.equal(res.statusCode, expected);
    if (expected === 200) {
      assert.deepEqual(res.json().items.map((item) => item.orderId), ['order-1']);
      assert(!Object.hasOwn(res.json().items[0], 'payload'));
    }
  }
});

test('CRM client: retries HTTP 429 rate limit and succeeds on next attempt', async () => {
  let calls = 0;
  const crm = createCrmClient({
    baseUrl: 'https://crm.test.local',
    apiKey: 'wacrm_live_test_key',
    maxRetries: 1,
    retryBaseDelayMs: 1,
    sleepImpl: async () => {},
    fetchImpl: async () => {
      calls++;
      if (calls === 1) {
        return {
          ok: false,
          status: 429,
          headers: { get: (k) => (k.toLowerCase() === 'retry-after' ? '0' : null) },
          async json() {
            return { error: { code: 'rate_limited', message: 'Slow down' } };
          },
        };
      }
      return jsonResponse(200, { data: { action: 'inserted', order: { id: ORDER_UUID } } });
    },
  });

  const res = await crm.syncOrder({
    sourceDocumentId: 'doc_429',
    sourceUpdatedAt: '2026-12-08T10:00:00.000Z',
  });
  assert.equal(calls, 2);
  assert.equal(res.data.action, 'inserted');
});

test('admin recovers a missed canonical order signal without projecting unverified checkout facts', async () => {
  const projectId = 'fixture-project';
  const snapshot = {
    collection: 'orders', updateTime: '2026-12-10T01:00:00Z',
    data: { customerUid: 'fixture-owner', paymentStatus: 'paid', grandTotal: 10 },
  };
  const outboxStore = versionedStore(new Map([['lost-signal', snapshot]]));
  outboxStore.listOrders = async (collection, pageToken) => {
    assert.deepEqual([collection, pageToken], ['orders', 'fixture-cursor']);
    return { items: [{ orderId: 'lost-signal', ...snapshot }], nextPageToken: 'next-cursor' };
  };
  const sent = [];
  const handler = createCrmOrderSyncHandler({
    accountId: ACCOUNT_ID, projectId, outboxStore,
    verifyIdTokenImpl: async (token) => ({ uid: token, email: `${token}@example.test`, emailVerified: true }),
    isDeskAdminImpl: async (email) => email === 'admin@example.test',
    createCrmClientImpl: () => ({ syncOrder: async (payload) => {
      sent.push(payload);
      return { data: { id: ORDER_UUID } };
    } }),
  });
  const run = async (token) => {
    const result = makeMockRes();
    await handler({ method: 'POST', headers: { authorization: `Bearer ${token}` },
      body: { action: 'recover_outbox', collection: 'orders', pageToken: 'fixture-cursor' } }, result);
    return result;
  };
  assert.equal((await run('customer')).statusCode, 403);
  assert.equal(outboxStore.entries.size, 0);
  assert.equal((await run('admin')).json().nextPageToken, 'next-cursor');
  await run('admin');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].firebaseCustomerUid, 'fixture-owner');
  assert.equal(sent[0].paymentStatus, null);
  assert.equal(sent[0].grandTotal, null);
  assert.equal((await outboxStore.get('lost-signal')).status, 'completed');
});

test('a scheduled worker credential only authorizes a bounded sweep and reveals no order details', async () => {
  const snapshot = { collection: 'deskOrders', updateTime: '2026-12-10T01:00:00Z', data: { status: 'processing' } };
  const outboxStore = versionedStore(new Map([['fixture-order', snapshot]]));
  outboxStore.listOrders = async () => ({ items: [{ orderId: 'fixture-order', ...snapshot }], nextPageToken: null });
  const handler = createCrmOrderSyncHandler({
    accountId: ACCOUNT_ID, projectId: 'fixture-project', outboxStore,
    workerSecret: 'fixture-worker', syncWebhookSecret: 'fixture-webhook',
    verifyIdTokenImpl: async () => null,
    createCrmClientImpl: () => ({ syncOrder: async () => ({ data: { id: ORDER_UUID } }) }),
  });
  const worker = { 'x-reconciliation-worker-secret': 'fixture-worker' };
  const run = async (method, headers, action) => {
    const result = makeMockRes();
    await handler({ method, headers, body: { collection: 'deskOrders', action, orderId: 'fixture-order' } }, result);
    return result;
  };
  assert.equal((await run('GET', worker)).statusCode, 401);
  assert.equal((await run('POST', worker, 'retry_outbox')).statusCode, 401);
  assert.equal((await run('POST', { 'x-sync-secret': 'fixture-webhook' }, 'sweep_outbox')).statusCode, 403);
  assert.deepEqual((await run('POST', worker, 'sweep_outbox')).json(), {
    ok: true, scanned: 1, errors: 0, nextPageToken: null,
  });
  assert.equal((await outboxStore.get('fixture-order')).status, 'completed');
});
