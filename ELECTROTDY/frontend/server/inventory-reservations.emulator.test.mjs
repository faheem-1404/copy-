import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import test from 'node:test';
import { createFirestoreOutboxStore } from '../api/crm-order-sync.js';
import { reserveOrder, transitionReservation } from './inventory-reservations.mjs';
import { reconcileSnapshot } from './order-reconciliation.mjs';

const host = process.env.FIRESTORE_EMULATOR_HOST;
if (host && !/^127\.0\.0\.1:\d+$/.test(host)) throw new Error('Tests require a loopback Firestore emulator');
const projectId = 'demo-electrody-hardening';
const fixtureKey = host ? generateKeyPairSync('rsa', { modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' } }).privateKey : null;
const accountId = 'fixture-account';
const product = () => randomUUID();
const identity = { projectId, accountId, customerUid: 'fixture-customer' };
const request = (items, fields = {}) => ({ ...identity, items, correlationId: randomUUID(), ...fields });

function newStore() {
  return createFirestoreOutboxStore({
    projectId,
    serviceAccountJson: { client_email: 'fixture@example.test', private_key: fixtureKey },
    fetchImpl: (url, options) => {
      if (url === 'https://oauth2.googleapis.com/token') return Promise.resolve(Response.json({ access_token: 'owner' }));
      const remote = new URL(url);
      assert.equal(remote.hostname, 'firestore.googleapis.com');
      return fetch(`http://${host}${remote.pathname}${remote.search}`, options);
    },
  });
}

async function addStock(store, values) {
  assert.equal(await store.commit(values.map(([id, availableQuantity, unitPriceMinor = 1299]) => ({
    collection: 'inventoryItems', id, expected: null, data: { productId: id, availableQuantity, unitPriceMinor,
      enabled: true, name: 'Fixture component', sku: 'FIXTURE' },
  }))), true);
}

async function available(store, id) {
  return (await store.read('inventoryItems', id)).data.availableQuantity;
}

const emulator = (name, fn) => test(name, { skip: !host }, fn);

emulator('commits authoritative multi-line totals, stock, order and durable outbox together', async () => {
  const store = newStore();
  const a = product(), b = product();
  await addStock(store, [[a, 5, 1200], [b, 1, 500]]);
  const input = request([{ productId: a, quantity: 2, price: 0 }, { productId: b, quantity: 1 }, { productId: a, quantity: 1 }]);
  const order = await reserveOrder(store, input);
  assert.equal(order.subtotalMinor, 4100);
  assert.equal(await available(store, a), 2);
  assert.equal(await available(store, b), 0);
  assert.deepEqual((await store.read('reservedOrders', order.orderId)).data, order);
  const outbox = await newStore().get(order.orderId);
  assert.equal(outbox.status, 'pending');
  assert.equal(outbox.correlationId, input.correlationId);

  let delivered = 0;
  const result = await reconcileSnapshot({
    store: newStore(), accountId, projectId, orderId: order.orderId,
    sync: async (snapshot, metadata) => {
      assert.equal(snapshot.data.subtotalMinor, 4100);
      assert.equal(metadata.correlationId, input.correlationId);
      delivered++;
    },
  });
  assert.deepEqual(result, { ok: true, status: 'completed' });
  assert.equal(delivered, 1);
});

emulator('rejects invalid products, quantities and unavailable lines without partial decrements', async () => {
  const store = newStore();
  const a = product(), b = product();
  await addStock(store, [[a, 3], [b, 0]]);
  await assert.rejects(reserveOrder(store, request([{ productId: a, quantity: 1.5 }])), { code: 'invalid_quantity' });
  await assert.rejects(reserveOrder(store, request([{ productId: product(), quantity: 1 }])), { code: 'invalid_product' });
  await assert.rejects(reserveOrder(store, request([{ productId: a, quantity: 1 }, { productId: b, quantity: 1 }])),
    { code: 'insufficient_stock' });
  assert.equal(await available(store, a), 3);
  assert.equal(await available(store, b), 0);
});

emulator('only one parallel request can reserve the final unit', async () => {
  const store = newStore();
  const id = product();
  await addStock(store, [[id, 1]]);
  const lines = [{ productId: id, quantity: 1 }];
  const results = await Promise.allSettled([reserveOrder(store, request(lines)), reserveOrder(newStore(), request(lines))]);
  assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
  assert.equal(results.find((result) => result.status === 'rejected').reason.code, 'insufficient_stock');
  assert.equal(await available(store, id), 0);
});

emulator('parallel same-correlation requests return one order and reject conflicting payloads', async () => {
  const store = newStore();
  const id = product();
  await addStock(store, [[id, 1]]);
  const input = request([{ productId: id, quantity: 1 }]);
  const [first, second] = await Promise.all([reserveOrder(store, input), reserveOrder(newStore(), input)]);
  assert.equal(first.orderId, second.orderId);
  assert.equal(await available(store, id), 0);
  await assert.rejects(reserveOrder(store, { ...input, items: [{ productId: id, quantity: 2 }] }), { code: 'correlation_conflict' });
  await assert.rejects(reserveOrder(store, { ...input, customerUid: 'other-customer' }), { code: 'correlation_conflict' });
});

emulator('a failed outbox write aborts the order and every stock write', async () => {
  const store = newStore();
  const a = product(), b = product();
  await addStock(store, [[a, 3], [b, 4]]);
  let orderId;
  const badStore = { ...store, commit: (writes) => store.commit(writes.map((write) => {
    if (write.collection !== 'crmSyncOutbox') return write;
    orderId = write.id;
    return { ...write, expected: '2020-01-01T00:00:00Z' };
  })) };
  await assert.rejects(reserveOrder(badStore, request([{ productId: a, quantity: 2 }, { productId: b, quantity: 2 }])),
    { code: 'inventory_busy' });
  assert.equal(await store.read('reservedOrders', orderId), null);
  assert.equal(await store.get(orderId), null);
  assert.equal(await available(store, a), 3);
  assert.equal(await available(store, b), 4);
});

emulator('a failed stock precondition aborts persistence and the other stock write', async () => {
  const store = newStore();
  const a = product(), b = product();
  await addStock(store, [[a, 3], [b, 4]]);
  let orderId;
  const badStore = { ...store, commit: (writes) => {
    orderId = writes.find((write) => write.collection === 'reservedOrders').id;
    return store.commit(writes.map((write) => write.id !== b ? write : { ...write, expected: '2020-01-01T00:00:00Z' }));
  } };
  await assert.rejects(reserveOrder(badStore, request([{ productId: a, quantity: 2 }, { productId: b, quantity: 2 }])),
    { code: 'inventory_busy' });
  assert.equal(await store.read('reservedOrders', orderId), null);
  assert.equal(await store.get(orderId), null);
  assert.equal(await available(store, a), 3);
  assert.equal(await available(store, b), 4);
});

for (const action of ['cancelled', 'expired']) {
  emulator(`duplicate ${action} transitions restore inventory once and reject stale payment`, async () => {
    const store = newStore();
    const id = product();
    await addStock(store, [[id, 3]]);
    const order = await reserveOrder(store, request([{ productId: id, quantity: 2 }]));
    const scope = { ...identity, orderId: order.orderId };
    await Promise.all([transitionReservation(store, scope, action), transitionReservation(newStore(), scope, action)]);
    assert.equal(await available(store, id), 3);
    await assert.rejects(transitionReservation(store, scope, 'paid'), { code: 'invalid_transition' });
    await assert.rejects(transitionReservation(store, { ...scope, accountId: 'other-account' }, action), { code: 'order_not_found' });
  });

  emulator(`payment and ${action} compete atomically`, async () => {
    const store = newStore();
    const id = product();
    await addStock(store, [[id, 1]]);
    const order = await reserveOrder(store, request([{ productId: id, quantity: 1 }]));
    const scope = { ...identity, orderId: order.orderId };
    await transitionReservation(store, scope, 'payment_pending');
    const results = await Promise.allSettled([transitionReservation(store, scope, 'paid'), transitionReservation(newStore(), scope, action)]);
    assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
    const final = (await store.read('reservedOrders', order.orderId)).data.status;
    assert.ok(['paid', action].includes(final));
    assert.equal(await available(store, id), final === 'paid' ? 0 : 1);
  });
}

emulator('a lost commit response recovers the same order without a second decrement', async () => {
  const store = newStore();
  const id = product();
  await addStock(store, [[id, 1]]);
  const input = request([{ productId: id, quantity: 1 }]);
  const flaky = { ...store, commit: async (writes) => {
    assert.equal(await store.commit(writes), true);
    throw new Error('Synthetic lost HTTP response');
  } };
  const recovered = await reserveOrder(flaky, input);
  assert.equal((await reserveOrder(newStore(), input)).orderId, recovered.orderId);
  assert.equal(await available(store, id), 0);
  assert.equal((await store.get(recovered.orderId)).status, 'pending');
});
