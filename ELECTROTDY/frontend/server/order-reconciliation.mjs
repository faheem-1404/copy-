import { randomUUID } from 'node:crypto';
import { CrmClientError } from '../api/crm-client.js';

const MAX_ATTEMPTS = 5;
const LEASE_MS = 45_000;
const SAFE_ID = /^[A-Za-z0-9_-]{1,128}$/;

export const validOrderId = (value) => typeof value === 'string' && SAFE_ID.test(value);
const version = (value) => {
  const parts = typeof value === 'string' && /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d{1,9}))?Z$/.exec(value);
  return parts && Number.isFinite(Date.parse(value)) ? parts[1] + (parts[2] || '').padEnd(9, '0') : null;
};

export function orderMetadata(orderId, snapshot, accountId, projectId) {
  const { data, collection, updateTime } = snapshot;
  const staffRecord = collection === 'deskOrders';
  const reservedRecord = collection === 'reservedOrders';
  if (!validOrderId(orderId) || !['orders', 'deskOrders', 'reservedOrders'].includes(collection) || !version(updateTime) ||
      !accountId || !projectId || (staffRecord && data.crmAccountId && data.crmAccountId !== accountId) ||
      (staffRecord && data.correlationId != null && data.correlationId !== orderId) ||
      (reservedRecord && (data.orderId !== orderId || data.crmAccountId !== accountId ||
        data.projectId !== projectId || !validOrderId(data.correlationId)))) {
    throw new CrmClientError('Core order identity could not be verified', { status: 409, code: 'order_identity_conflict' });
  }
  return {
    orderId, accountId, projectId, collection, sourceUpdatedAt: updateTime,
    correlationId: reservedRecord ? data.correlationId : orderId,
    quoteId: (reservedRecord || staffRecord) && validOrderId(data.quoteId) ? data.quoteId : null,
    quoteVersion: (reservedRecord || staffRecord) && Number.isSafeInteger(data.quoteVersion) && data.quoteVersion > 0 ? data.quoteVersion : null,
  };
}

function sameIdentity(left, right) {
  return ['accountId', 'projectId', 'collection', 'orderId', 'correlationId', 'quoteId', 'quoteVersion']
    .every((field) => left[field] === right[field]);
}

export function pendingReconciliation(metadata, now, createdAt) {
  const timestamp = new Date(now()).toISOString();
  return {
    ...metadata, status: 'pending', attempts: 0, createdAt: createdAt ?? timestamp,
    lastAttemptAt: null, nextRetryAt: timestamp, lastErrorCode: null, lastErrorMessage: null,
    syncedAt: null, leaseId: null, lockedUntil: null,
  };
}

export async function enqueueSnapshot(store, metadata, now = Date.now) {
  const { orderId } = metadata;
  for (let attempt = 0; attempt < 5; attempt++) {
    const old = await store.get(orderId);
    if (old && (!sameIdentity(old, metadata) || !version(old.sourceUpdatedAt))) {
      throw new CrmClientError('Stored reconciliation identity does not match Core', { status: 409, code: 'order_identity_conflict' });
    }
    if (old && (metadata.collection === 'reservedOrders' ||
      version(old.sourceUpdatedAt) >= version(metadata.sourceUpdatedAt))) return old;
    const entry = pendingReconciliation(metadata, now, old?.createdAt);
    if (await store.compareAndSet(orderId, old?.updateTime ?? null, entry)) return entry;
  }
  throw new CrmClientError('Concurrent reconciliation update; retry later', { status: 503, code: 'outbox_busy', retryable: true });
}

export async function reconcileSnapshot({ store, orderId, accountId, projectId, sync, now = Date.now, random = Math.random }) {
  const entry = await store.get(orderId);
  if (!entry || entry.accountId !== accountId || entry.projectId !== projectId) return { skipped: true, reason: 'not_found' };
  if (['completed', 'dead_letter'].includes(entry.status)) return { skipped: true, reason: entry.status };
  if (Date.parse(entry.lockedUntil) > now()) return { skipped: true, reason: 'locked' };
  if (Date.parse(entry.nextRetryAt) > now()) return { skipped: true, reason: 'backoff_not_elapsed' };
  if (entry.attempts >= MAX_ATTEMPTS) {
    const { updateTime, ...rest } = entry;
    const saved = await store.compareAndSet(orderId, updateTime, { ...rest, status: 'dead_letter',
      leaseId: null, lockedUntil: null, nextRetryAt: null, lastErrorCode: 'retry_exhausted',
      lastErrorMessage: 'Reconciliation attempts exhausted.', syncedAt: null });
    return saved ? { ok: false, status: 'dead_letter' } : { skipped: true, reason: 'claimed' };
  }

  const { updateTime, ...rest } = entry;
  const claim = {
    ...rest, status: 'retrying', attempts: entry.attempts + 1, leaseId: randomUUID(),
    lastAttemptAt: new Date(now()).toISOString(), lockedUntil: new Date(now() + LEASE_MS).toISOString(),
  };
  const claimVersion = await store.compareAndSet(orderId, updateTime, claim);
  if (!claimVersion) return { skipped: true, reason: 'claimed' };

  let outcome;
  let patch;
  try {
    const snapshot = await store.readOrder(orderId, claim.collection);
    if (!snapshot) throw new CrmClientError('Core order unavailable', { code: 'core_order_not_found' });
    const current = orderMetadata(orderId, snapshot, accountId, projectId);
    if (!sameIdentity(claim, current) || version(current.sourceUpdatedAt) < version(claim.sourceUpdatedAt)) {
      throw new CrmClientError('Reconciliation identity changed', { code: 'order_identity_conflict' });
    }
    await sync(snapshot, current);
    const syncedAt = new Date(now()).toISOString();
    outcome = { ok: true, status: 'completed' };
    patch = { ...outcome, sourceUpdatedAt: current.sourceUpdatedAt, syncedAt, nextRetryAt: null,
      lastErrorCode: null, lastErrorMessage: null };
  } catch (error) {
    const retryable = !(error instanceof CrmClientError) || error.retryable;
    const status = !retryable || claim.attempts >= MAX_ATTEMPTS ? 'dead_letter' : 'pending';
    const base = Math.min(30_000 * 2 ** (claim.attempts - 1), 3_600_000);
    const rawCode = error instanceof CrmClientError ? error.code : 'reconciliation_unavailable';
    const code = /^[a-z][a-z0-9_]{0,63}$/.test(rawCode) ? rawCode : 'reconciliation_failed';
    outcome = { ok: false, status, attempts: claim.attempts, errorCode: code };
    patch = { status, lastErrorCode: code,
      lastErrorMessage: status === 'dead_letter' ? 'Reconciliation stopped; staff review is required.' : 'Reconciliation failed; a retry is scheduled.',
      nextRetryAt: status === 'pending' ? new Date(now() + Math.round(base * (0.5 + random() * 0.5))).toISOString() : null };
  }
  delete patch.ok;
  const saved = await store.compareAndSet(orderId, claimVersion, { ...claim, ...patch, leaseId: null, lockedUntil: null });
  return saved ? outcome : { skipped: true, reason: 'superseded' };
}
