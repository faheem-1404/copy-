import assert from 'node:assert/strict';
import test from 'node:test';
import { generateKeyPairSync } from 'node:crypto';
import { CrmClientError } from '../api/crm-client.js';
import { createFirestoreOutboxStore } from '../api/crm-order-sync.js';
import { enqueueSnapshot, orderMetadata, reconcileSnapshot } from './order-reconciliation.mjs';
import { versionedStore } from './order-reconciliation.fixture.mjs';

const orderId = 'desk-order-1';
const accountId = 'fixture-account';
const projectId = 'fixture-project';
const snapshot = { data: { status: 'processing', quoteId: 'quote-1', quoteVersion: 2 },
  collection: 'deskOrders', updateTime: '2026-12-10T01:00:00.123456789Z' };
const scope = { orderId, accountId, projectId };
const meta = orderMetadata(orderId, snapshot, accountId, projectId);

test('concurrent dispatchers and retry workers claim one Firestore document version', async () => {
  const store = versionedStore(new Map([[orderId, snapshot]]));
  await Promise.all(Array.from({ length: 10 }, () => enqueueSnapshot(store, meta)));
  assert.equal(store.entries.size, 1);
  let entered;
  let release;
  const inFlight = new Promise((resolve) => { entered = resolve; });
  const wait = new Promise((resolve) => { release = resolve; });
  let writes = 0;
  const sync = async () => { writes++; entered(); await wait; };
  const first = reconcileSnapshot({ ...scope, store, sync });
  await inFlight;
  const other = await Promise.all(Array.from({ length: 9 }, () => reconcileSnapshot({ ...scope, store, sync })));
  assert(other.every((result) => result.skipped));
  release();
  assert.equal((await first).status, 'completed');
  assert.equal(writes, 1);
});

test('a restarted worker uses the same Core identity, with bounded retries and safe diagnostics', async () => {
  const store = versionedStore(new Map([[orderId, snapshot]]));
  let time = 100_000;
  const now = () => time;
  await enqueueSnapshot(store, meta, now);
  const fail = async () => { throw new CrmClientError('Unexpected raw sensitive content', { code: 'crm_unavailable', retryable: true }); };
  for (let i = 1; i <= 5; i++) {
    const result = await reconcileSnapshot({ ...scope, store, now, random: () => 0.5, sync: fail });
    assert.equal(result.attempts, i);
    const row = await store.get(orderId);
    assert.equal(row.correlationId, orderId);
    assert.equal(row.quoteVersion, 2);
    assert.doesNotMatch(JSON.stringify(row), /raw sensitive|customerUid|payload/);
    if (i < 5) {
      assert.equal((await reconcileSnapshot({ ...scope, store, now, sync: fail })).reason, 'backoff_not_elapsed');
      time = Date.parse(row.nextRetryAt) + 1;
    }
  }
  assert.equal((await store.get(orderId)).status, 'dead_letter');
  assert.equal((await reconcileSnapshot({ ...scope, store, now, sync: fail })).reason, 'dead_letter');
});

test('an expired lease recovers while a superseded revision cannot overwrite its record', async () => {
  const store = versionedStore(new Map([[orderId, snapshot]]));
  await enqueueSnapshot(store, meta);
  const old = await store.get(orderId);
  const { updateTime, ...record } = old;
  await store.compareAndSet(orderId, updateTime, { ...record, status: 'retrying', attempts: 1,
    lockedUntil: '2000-01-01T00:00:00Z', leaseId: 'lost-process' });
  const newest = { ...snapshot, updateTime: '2026-12-10T01:00:00.123456790Z' };
  const newestMeta = orderMetadata(orderId, newest, accountId, projectId);
  let calls = 0;
  const result = await reconcileSnapshot({ ...scope, store, sync: async () => {
    calls++;
    store.orders.set(orderId, newest);
    await enqueueSnapshot(store, newestMeta);
  } });
  assert.equal(result.reason, 'superseded');
  assert.equal((await store.get(orderId)).sourceUpdatedAt, newest.updateTime);
  assert.equal((await reconcileSnapshot({ ...scope, store, sync: async (_, metadata) => {
    calls++;
    assert.equal(metadata.sourceUpdatedAt, newest.updateTime);
  } })).status, 'completed');
  assert.equal(calls, 2);
});

test('the same ID cannot be replayed across accounts or with a different Core binding', async () => {
  const store = versionedStore(new Map([[orderId, snapshot]]));
  await enqueueSnapshot(store, meta);
  await assert.rejects(enqueueSnapshot(store, { ...meta, accountId: 'other' }), { code: 'order_identity_conflict' });
  await assert.rejects(enqueueSnapshot(store, { ...meta, quoteVersion: 99 }), { code: 'order_identity_conflict' });
  assert.throws(() => orderMetadata(orderId, { ...snapshot, data: { correlationId: 'other-order-id' } }, accountId, projectId),
    { code: 'order_identity_conflict' });
  const wrong = await reconcileSnapshot({ ...scope, store, accountId: 'other', sync: async () => assert.fail('cross-account sync') });
  assert.equal(wrong.reason, 'not_found');
});

test('Firestore adapter sends existence and updateTime preconditions and treats failed preconditions as lost claims', async () => {
  const keys = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const privateKey = keys.privateKey.export({ type: 'pkcs8', format: 'pem' });
  const requests = [];
  const store = createFirestoreOutboxStore({
    serviceAccountJson: { project_id: projectId, client_email: 'fixture@example.test', private_key: privateKey },
    projectId,
    fetchImpl: async (url, init) => {
      if (String(url).startsWith('https://oauth2.googleapis.com/')) return Response.json({ access_token: 'fixture-only' });
      requests.push({ url: new URL(url), body: JSON.parse(init.body) });
      if (requests.length === 2) return Response.json({ error: { status: 'FAILED_PRECONDITION' } }, { status: 400 });
      return Response.json({ writeResults: [{ updateTime: '2026-12-10T01:00:00Z' }] });
    },
  });
  const first = await store.compareAndSet(orderId, null, { ...meta, status: 'pending' });
  assert.match(requests[0].url.pathname, /documents:commit$/);
  assert.deepEqual(requests[0].body.writes[0].currentDocument, { exists: false });
  assert.equal(await store.compareAndSet(orderId, first, { ...meta, status: 'retrying' }), false);
  assert.deepEqual(requests[1].body.writes[0].currentDocument, { updateTime: first });
});
