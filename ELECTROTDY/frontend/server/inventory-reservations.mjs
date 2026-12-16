import { createHash } from 'node:crypto';
import { orderMetadata, pendingReconciliation } from './order-reconciliation.mjs';

export const INVENTORY_COLLECTION = 'inventoryItems';
export const RESERVED_ORDER_COLLECTION = 'reservedOrders';
const OUTBOX_COLLECTION = 'crmSyncOutbox';
const INITIAL_REVISION = '1970-01-01T00:00:00Z';
const ID = /^[A-Za-z0-9_-]{1,128}$/;
const validId = (value) => typeof value === 'string' && ID.test(value);
const count = (value) => Number.isSafeInteger(value) && value >= 0;

class ReservationError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

function requireValue(condition, code) {
  if (!condition) throw new ReservationError(code);
}

function normalizedLines(lines) {
  requireValue(Array.isArray(lines) && lines.length >= 1 && lines.length <= 50, 'invalid_line_items');
  const quantities = new Map();
  for (const line of lines) {
    requireValue(validId(line?.productId), 'invalid_product');
    requireValue(count(line.quantity) && line.quantity > 0, 'invalid_quantity');
    const quantity = (quantities.get(line.productId) ?? 0) + line.quantity;
    requireValue(count(quantity), 'invalid_quantity');
    quantities.set(line.productId, quantity);
  }
  return [...quantities].sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0)
    .map(([productId, quantity]) => ({ productId, quantity }));
}

function hash(input) {
  return createHash('sha256').update(JSON.stringify(input)).digest('hex');
}

async function commitWithRetry(store, prepare) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const { writes, order } = await prepare();
    if (!writes.length || await store.commit(writes)) return order;
  }
  throw new ReservationError('inventory_busy');
}

function orderWrite(orderId, order, expected = null) {
  return { collection: RESERVED_ORDER_COLLECTION, id: orderId, data: order, expected };
}

function outboxWrite(orderId, order, projectId, now, previous) {
  const metadata = orderMetadata(orderId, {
    collection: RESERVED_ORDER_COLLECTION, data: order, updateTime: INITIAL_REVISION,
  }, order.crmAccountId, projectId);
  return { collection: OUTBOX_COLLECTION, id: orderId,
    data: pendingReconciliation(metadata, now, previous?.data.createdAt),
    expected: previous?.updateTime ?? null };
}

function validateStock(row, productId) {
  requireValue(row && row.data.productId === productId && count(row.data.availableQuantity), 'invalid_product');
}

function stockWrite(productId, row, availableQuantity) {
  requireValue(count(availableQuantity), 'invalid_stock');
  return { collection: INVENTORY_COLLECTION, id: productId, data: { ...row.data, availableQuantity },
    expected: row.updateTime };
}

/**
 * Internal Core operation. The caller supplies verified identity and terms, after
 * channel-specific authorization. Prices and availability come only from the
 * published inventory records. All writes are applied in one Firestore commit.
 */
export async function reserveOrder(store, request, now = Date.now) {
  const { accountId, projectId, correlationId, customerUid, quoteId = null, quoteVersion = null } = request;
  requireValue([accountId, projectId, correlationId, customerUid].every(validId), 'invalid_order_identity');
  requireValue(quoteId === null ? quoteVersion === null : validId(quoteId) && count(quoteVersion) && quoteVersion > 0,
    'invalid_quote_identity');
  const lines = normalizedLines(request.items);
  const orderId = hash([accountId, correlationId]);
  const fingerprint = hash([projectId, customerUid, quoteId, quoteVersion, lines]);

  const loadReplay = async () => {
    const existing = await store.read(RESERVED_ORDER_COLLECTION, orderId);
    if (!existing) return null;
    requireValue(existing.data.fingerprint === fingerprint, 'correlation_conflict');
    return existing.data;
  };
  const prepare = async () => {
    const existing = await loadReplay();
    if (existing) return { order: existing, writes: [] };

    const rows = await Promise.all(lines.map(({ productId }) => store.read(INVENTORY_COLLECTION, productId)));
    const writes = [];
    let subtotalMinor = 0;
    const items = lines.map(({ productId, quantity }, index) => {
      const row = rows[index];
      validateStock(row, productId);
      const { availableQuantity, unitPriceMinor, enabled, name, sku } = row.data;
      requireValue(enabled === true && count(unitPriceMinor) && typeof name === 'string' && name.trim(), 'invalid_product');
      requireValue(availableQuantity >= quantity, 'insufficient_stock');
      subtotalMinor += unitPriceMinor * quantity;
      requireValue(count(subtotalMinor), 'invalid_total');
      writes.push(stockWrite(productId, row, availableQuantity - quantity));
      return { productId, name, sku: typeof sku === 'string' ? sku : null, qty: quantity, unitPrice: unitPriceMinor / 100 };
    });
    const order = {
      orderId, correlationId, customerUid, projectId, crmAccountId: accountId, quoteId, quoteVersion, fingerprint,
      currency: 'INR', subtotalMinor, subtotal: subtotalMinor / 100, items, status: 'reserved', reference: orderId,
    };
    writes.push(orderWrite(orderId, order), outboxWrite(orderId, order, projectId, now));
    return { order, writes };
  };
  try {
    return await commitWithRetry(store, prepare);
  } catch (error) {
    // The winner may commit after the initial lookup and before our stock reads,
    // or Firestore may commit successfully before the HTTP response is lost.
    if (error.code === 'correlation_conflict') throw error;
    const existing = await loadReplay();
    if (existing) return existing;
    throw error;
  }
}

/**
 * Internal state transition. Payment confirmation requires evidence verified by
 * the caller. Expiry is called only after an approved policy selects a due order.
 * A guarded commit makes confirmation and release mutually exclusive.
 */
export async function transitionReservation(store, identity, target, now = Date.now) {
  const { accountId, projectId, orderId } = identity;
  requireValue([accountId, projectId, orderId].every(validId), 'invalid_order_identity');
  const transitions = {
    reserved: ['payment_pending', 'paid', 'cancelled', 'expired'],
    payment_pending: ['paid', 'cancelled', 'expired'],
    paid: ['fulfilled'],
  };
  requireValue(['payment_pending', 'paid', 'cancelled', 'expired', 'fulfilled'].includes(target), 'invalid_transition');

  return commitWithRetry(store, async () => {
    const current = await store.read(RESERVED_ORDER_COLLECTION, orderId);
    requireValue(current?.data.crmAccountId === accountId && current.data.projectId === projectId, 'order_not_found');
    if (current.data.status === target) return { order: current.data, writes: [] };
    requireValue(transitions[current.data.status]?.includes(target), 'invalid_transition');
    const previous = await store.read(OUTBOX_COLLECTION, orderId);
    requireValue(previous?.data.orderId === orderId && previous.data.accountId === accountId &&
      previous.data.projectId === projectId && previous.data.correlationId === current.data.correlationId, 'invalid_outbox_identity');
    const order = { ...current.data, status: target };
    const writes = [];
    if (target === 'cancelled' || target === 'expired') {
      const rows = await Promise.all(order.items.map(({ productId }) => store.read(INVENTORY_COLLECTION, productId)));
      for (const [index, { productId, qty }] of order.items.entries()) {
        const row = rows[index];
        validateStock(row, productId);
        writes.push(stockWrite(productId, row, row.data.availableQuantity + qty));
      }
    }
    writes.push(orderWrite(orderId, order, current.updateTime), outboxWrite(orderId, order, projectId, now, previous));
    return { order, writes };
  });
}
