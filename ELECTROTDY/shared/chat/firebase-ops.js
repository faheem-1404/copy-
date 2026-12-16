/**
 * Order-scoped chat data layer shared by the storefront (customer + super
 * admin), the vendor portal and the embedded /vendor view.
 *
 * Schema:
 *   orders/{orderId}/messages/{msgId}  — thread messages (source of truth)
 *   orders/{orderId}/notes/{msgId}     — independent backup channel: written
 *                                        automatically when the primary
 *                                        `messages` write is rejected, so a
 *                                        message is never lost
 *   threads/{orderId}                  — denormalised inbox meta (badges,
 *                                        unread counters, last message)
 *
 * Delivery contract (important):
 *   1. the message write MUST succeed (primary collection, else the backup
 *      note) — this is the only step that can fail the send;
 *   2. the thread meta (preview / unread badges) is written AFTERWARDS and
 *      is best-effort: a badge or metadata failure must never block a
 *      message;
 *   3. both writes use an explicit client-supplied id, so a retry upserts
 *      the same doc instead of creating a duplicate.
 *
 * Every app imports its own Firebase instance through the `~app/firebase`
 * alias, so this module never hardcodes a config — AND never imports the
 * `firebase/*` packages directly (shared/ sits outside both apps' roots, so
 * package resolution only works through each app's own module graph).
 *
 * Translation: the sender resolves translations BEFORE the write (one round
 * trip through /api/translate). If the API is down the message is still sent
 * with `needsTranslation: true` — a chat must never lose a message because a
 * side service failed.
 */
import {
  db,
  collection,
  doc,
  setDoc,
  updateDoc,
  onSnapshot,
  query,
  orderBy,
  limit,
  serverTimestamp,
  writeBatch,
  where,
  getDoc,
  getDocs,
} from '~app/firebase';

export const MAX_TEXT = 1000;

/** Marker stored on every backup note so rules can enforce the channel. */
export const NOTE_KIND = 'chat-backup';

export const ROLES = {
  customer: 'customer',
  vendor: 'vendor',
  admin: 'admin',
  system: 'system',
};

/** Role-based display aliases — deliberately PII-free (no phone, no email). */
export const ALIAS_FOR = {
  customer: 'Customer',
  vendor: 'Supplier',
  admin: 'ELECTRODY Team',
  system: 'ELECTRODY',
};

export const threadsCol = () => collection(db, 'threads');
export const messagesCol = (orderId) => collection(db, 'orders', orderId, 'messages');
export const notesCol = (orderId) => collection(db, 'orders', orderId, 'notes');
export const threadRef = (orderId) => doc(db, 'threads', orderId);

/** Sort key that keeps latency-compensated (null) timestamps at the bottom. */
const PENDING_TS = Number.MAX_SAFE_INTEGER;

function sortKey(m) {
  const t = toMillis(m.createdAt);
  return t > 0 ? t : PENDING_TS;
}

/**
 * Next `unread` object for a message from `role` (bumps everyone else).
 *
 * Written as a NESTED map on purpose: dotted keys such as `unread.customer`
 * make `request.resource.data.diff(...).affectedKeys()` throw inside
 * firestore.rules, which denies the whole batch for every role — customer,
 * vendor and super admin alike. Rules-side there is no try/catch, so the
 * client must never send dotted field paths on `threads`.
 */
function bumpUnread(existing, role) {
  const cur = (existing && typeof existing.unread === 'object' && existing.unread) || {};
  const next = { customer: 0, vendor: 0, admin: 0, ...cur };
  for (const r of ['customer', 'vendor', 'admin']) {
    if (r !== role) next[r] = (Number(next[r]) || 0) + 1;
  }
  return next;
}

function cleanPreview(text) {
  return String(text || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 140);
}

/** Timestamp → epoch ms (Firestore Timestamp, Date, number or string). */
function toMillis(v) {
  if (!v) return 0;
  if (typeof v.toMillis === 'function') return v.toMillis();
  if (typeof v === 'number') return v;
  const t = new Date(v).getTime();
  return Number.isNaN(t) ? 0 : t;
}

function baseThreadPatch(orderId, role, extra) {
  return {
    orderId,
    lastMessageAt: serverTimestamp(),
    lastMessageRole: role,
    updatedAt: serverTimestamp(),
    ...(extra || {}),
  };
}

/* ── Subscriptions ─────────────────────────────────────────────────────── */

/** Meta doc for one order's thread (customer / vendor / admin badge source). */
export function subscribeThread(orderId, cb, onErr) {
  if (!orderId) return () => {};
  return onSnapshot(
    threadRef(orderId),
    (snap) => cb(snap.exists() ? { id: snap.id, ...snap.data() } : null),
    onErr
  );
}

/**
 * Messages of one order, oldest → newest (latest 200 from each channel).
 *
 * Merges the primary `messages` log with the independent `notes` backup
 * channel so a message that had to fall back still renders in the same
 * thread. Dedupe is by doc id (both channels deliberately share the id of a
 * logical message) and the primary collection wins when both exist.
 *
 * The two listeners fail independently: as long as ONE channel is readable
 * the thread keeps working, so a rules problem on one collection can never
 * blank the chat. `onErr` only fires when both are down.
 */
export function subscribeMessages(orderId, cb, onErr) {
  if (!orderId) return () => {};

  let primary = [];
  let backup = [];
  let primaryFailed = false;
  let backupFailed = false;
  let tornDown = false;

  const emit = () => {
    if (tornDown) return;
    const seen = new Set();
    const merged = [];
    for (const m of primary) {
      seen.add(m.id);
      merged.push(m);
    }
    for (const n of backup) {
      if (!seen.has(n.id)) merged.push(n);
    }
    merged.sort((a, b) => sortKey(a) - sortKey(b) || String(a.id).localeCompare(String(b.id)));
    cb(merged);
  };

  const failIfBoth = (e) => {
    if (tornDown || !primaryFailed || !backupFailed) return;
    tornDown = true;
    if (onErr) onErr(e);
  };

  const unPrimary = onSnapshot(
    query(messagesCol(orderId), orderBy('createdAt', 'asc'), limit(200)),
    (snap) => {
      primary = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      primaryFailed = false;
      emit();
    },
    (e) => {
      primaryFailed = true;
      console.warn('messages subscription:', e);
      failIfBoth(e);
      if (!backupFailed) emit(); // keep whatever the backup channel has
    }
  );

  const unBackup = onSnapshot(
    query(notesCol(orderId), orderBy('createdAt', 'asc'), limit(200)),
    (snap) => {
      backup = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      backupFailed = false;
      emit();
    },
    (e) => {
      backupFailed = true;
      console.warn('notes subscription:', e);
      failIfBoth(e);
      if (!primaryFailed) emit();
    }
  );

  return () => {
    tornDown = true;
    unPrimary();
    unBackup();
  };
}

/** Customer inbox: one listener, equality filter only (no composite index). */
export function subscribeCustomerThreads(uid, cb, onErr) {
  if (!uid) {
    cb([]);
    return () => {};
  }
  const q = query(threadsCol(), where('customerUid', '==', uid));
  return onSnapshot(
    q,
    (snap) => cb(snap.docs.map((d) => ({ id: d.id, ...d.data() }))),
    onErr
  );
}

/**
 * Vendor + admin inbox: newest threads first.
 *
 * Rules are not filters: list queries leave the doc-ID wildcard unbound, so
 * the `threads` list rule may only reference `resource` fields the query
 * constrains (see firestore.rules). Therefore:
 *   • admin (vendorUid == null) → isSuperAdmin() passes for any query, so a
 *     single newest-first query works;
 *   • vendor → two equality queries (own + unassigned), merged and sorted
 *     client-side. Equality-only filters use automatic single-field indexes,
 *     so the zero-composite-index guarantee still holds.
 */
export function subscribeRecentThreads(vendorUid, cb, onErr) {
  const mapDocs = (snap) => snap.docs.map((d) => ({ id: d.id, ...d.data() }));

  if (vendorUid == null) {
    const q = query(threadsCol(), orderBy('lastMessageAt', 'desc'), limit(100));
    return onSnapshot(q, (snap) => cb(mapDocs(snap)), onErr);
  }

  let mine = [];
  let open = [];
  let failed = false;
  const emit = () => {
    if (failed) return;
    const merged = [...mine, ...open];
    merged.sort((a, b) => toMillis(b.lastMessageAt) - toMillis(a.lastMessageAt));
    cb(merged.slice(0, 100));
  };
  const fail = (e) => {
    if (failed) return;
    failed = true;
    if (onErr) onErr(e);
  };
  const unMine = onSnapshot(
    query(threadsCol(), where('vendorId', '==', vendorUid)),
    (snap) => {
      mine = mapDocs(snap);
      emit();
    },
    fail
  );
  const unOpen = onSnapshot(
    query(threadsCol(), where('vendorId', '==', '')),
    (snap) => {
      open = mapDocs(snap);
      emit();
    },
    fail
  );
  return () => {
    unMine();
    unOpen();
  };
}

/* ── Reads ─────────────────────────────────────────────────────────────── */

export async function fetchThread(orderId) {
  const snap = await getDoc(threadRef(orderId));
  return snap.exists() ? { id: snap.id, ...snap.data() } : null;
}

export async function fetchMessages(orderId, cap = 200) {
  const merge = (docs) =>
    docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => sortKey(a) - sortKey(b) || String(a.id).localeCompare(String(b.id)));

  const read = async (col) => {
    try {
      return merge((await getDocs(query(col, orderBy('createdAt', 'asc'), limit(cap)))).docs);
    } catch (e) {
      console.warn('fetchMessages channel unavailable:', e);
      return [];
    }
  };

  const [primary, backup] = await Promise.all([
    read(messagesCol(orderId)),
    read(notesCol(orderId)),
  ]);
  const seen = new Set(primary.map((m) => m.id));
  return [...primary, ...backup.filter((n) => !seen.has(n.id))];
}

/* ── Writes ────────────────────────────────────────────────────────────── */

export function welcomeText(orderRef) {
  const ref = orderRef ? ` ${orderRef}` : '';
  return (
    `You're connected with the ELECTRODY team about order${ref}. ` +
    'Ask anything here — messages are translated automatically and no phone numbers are shared in this chat.'
  );
}

/**
 * Message doc. `translations` = { lang, en, target } from the API, or null
 * when translation failed (graceful degradation → raw text, flagged).
 *
 * Field roles:
 *   text     — what the RECIPIENT reads (translated into their language)
 *   original — what the sender typed (what the sender sees in their own UI)
 *   en       — English rendering (admin's default view; source if already EN)
 */
function buildMessage({ role, uid, text, translations, imageUrl }) {
  const original = String(text || '').slice(0, MAX_TEXT);
  const t = translations || {};
  return {
    senderRole: role,
    senderUid: uid || '',
    senderAlias: ALIAS_FOR[role] || 'Team',
    text: t.target || t.en || original,
    original,
    en: t.en || original,
    lang: t.lang || 'unknown',
    needsTranslation: !t.lang,
    imageUrl: imageUrl || '',
    createdAt: serverTimestamp(),
  };
}

/**
 * First-message thread seeding. The parent ORDER is the source of truth for
 * membership: a vendor/admin writer can read it, a customer writer passes
 * their own uid in `extra` (customers have no read on the top-level order).
 * That is what makes a vendor-first thread (e.g. the mark-ready notice) show
 * up in the customer's inbox query on `customerUid`.
 */
function seedNewThread(snap, role, extra, order) {
  const existing = snap || {};
  const o = order || {};
  const patch = {
    customerUid: existing.customerUid || extra?.customerUid || o.customerUid || '',
    customerAlias:
      existing.customerAlias || extra?.customerAlias || o.customerName || 'Customer',
    vendorId: existing.vendorId || extra?.vendorId || o.vendorId || '',
    vendorLang: existing.vendorLang || extra?.vendorLang || 'en',
    unread: { customer: 0, vendor: 0, admin: 0 },
  };
  // Badge everyone except the author — including both counterparties for an
  // admin/system notice.
  for (const r of ['customer', 'vendor', 'admin']) {
    if (r !== role) patch.unread[r] = 1;
  }
  return patch;
}

/**
 * Parent order snapshot used to seed thread membership on first write.
 * Only writers who can READ the top-level order call this (vendor/admin) —
 * customers are excluded because `orders/{id}` has no customer read rule.
 */
async function fetchOrderForSeed(orderId, role) {
  if (role === 'customer') return null;
  try {
    const snap = await getDoc(doc(db, 'orders', orderId));
    return snap.exists() ? snap.data() : null;
  } catch {
    // Order unreadable/missing — rules will reject the write anyway if it
    // matters; fall back to whatever `extra` carries.
    return null;
  }
}

/**
 * Deliver one message payload.
 *
 * Step 1 of the delivery contract: the message MUST land. Primary channel
 * first (`messages`); if the write is rejected — rules, offline, whatever —
 * the identical payload (same doc id, so a retry cannot duplicate) is written
 * to the independent `notes` backup channel. Only if BOTH are rejected does
 * this throw, and it throws the ORIGINAL error because that is the one that
 * names the failing rule branch.
 *
 * @returns {{id: string, via: 'chat'|'notes'}}
 */
async function deliverMessage({ orderId, payload, msgId }) {
  const id = msgId || doc(messagesCol(orderId)).id;
  try {
    await setDoc(doc(messagesCol(orderId), id), payload);
    return { id, via: 'chat' };
  } catch (primaryErr) {
    try {
      await setDoc(doc(notesCol(orderId), id), {
        ...payload,
        orderId,
        msgId: id,
        kind: NOTE_KIND,
      });
      console.warn('chat: primary write rejected, saved to Order Notes:', primaryErr);
      return { id, via: 'notes' };
    } catch (noteErr) {
      console.error('chat: primary AND backup write rejected', primaryErr, noteErr);
      throw primaryErr;
    }
  }
}

/**
 * Step 2 of the delivery contract: badges / preview / thread seeding.
 *
 * Best-effort BY DESIGN — a failure here is logged and swallowed so that a
 * broken `threads` document (badges, counters, metadata) can never block a
 * message the user already typed. The next send re-attempts the same patch.
 *
 * @param lastRole   value for `lastMessageRole` ('system' for notices)
 * @param bumpRole   who is EXCLUDED from the unread bump — the human who
 *                   triggered a system notice, or the sender of a chat line
 */
async function updateThreadMeta({
  orderId,
  lastRole,
  bumpRole,
  threadExtra,
  preview,
  existingSnap,
  orderData,
  withWelcome,
}) {
  const isNew = !existingSnap.exists();
  const threadPatch = {
    ...baseThreadPatch(orderId, lastRole, threadExtra),
    lastMessagePreview: preview,
    // Never dotted keys — see bumpUnread for why that trips the rules.
    ...(isNew ? {} : { unread: bumpUnread(existingSnap.data(), bumpRole) }),
  };
  if (isNew) {
    Object.assign(threadPatch, seedNewThread(existingSnap.data(), bumpRole, threadExtra, orderData));
  }

  const batch = writeBatch(db);
  if (isNew && withWelcome) {
    const w = welcomeText(threadExtra?.orderRef);
    batch.set(doc(messagesCol(orderId)), {
      senderRole: 'system',
      senderUid: '',
      senderAlias: ALIAS_FOR.system,
      text: w,
      original: w,
      en: w,
      lang: 'en',
      needsTranslation: false,
      imageUrl: '',
      createdAt: serverTimestamp(),
    });
  }
  batch.set(threadRef(orderId), threadPatch, { merge: true });
  await batch.commit();
}

/**
 * Send a chat message (translations resolved by the caller beforehand).
 *
 * `msgId` is the caller's idempotency key: passing the same id twice upserts
 * the same document, so a retry after a flaky network can never duplicate a
 * message. The welcome system message and the thread meta are created after
 * the message lands and are allowed to fail silently.
 *
 * @returns {Promise<{id: string, via: 'chat'|'notes'}>}
 */
export async function sendChatMessage({
  orderId,
  role,
  uid,
  text,
  translations,
  imageUrl,
  threadExtra,
  withWelcome = true,
  msgId,
}) {
  if (!orderId) throw new Error('orderId required');
  const trimmed = String(text || '').trim().slice(0, MAX_TEXT);
  if (!trimmed && !imageUrl) throw new Error('Empty message');

  const msg = buildMessage({ role, uid, text: trimmed, translations, imageUrl });
  const preview = cleanPreview(msg.en || trimmed || 'Photo');

  const delivered = await deliverMessage({
    orderId,
    msgId,
    payload: { ...msg },
  });

  // Meta is best-effort — never let it undo a delivered message.
  try {
    const existingSnap = await getDoc(threadRef(orderId));
    const orderData = existingSnap.exists() ? null : await fetchOrderForSeed(orderId, role);
    await updateThreadMeta({
      orderId,
      lastRole: role,
      bumpRole: role,
      threadExtra,
      preview,
      existingSnap,
      orderData,
      withWelcome,
    });
  } catch (e) {
    console.warn('chat: message delivered, thread meta update skipped:', e);
  }

  return delivered;
}

/**
 * Post a system notice (e.g. "Package marked ready for shipment").
 * `authoredBy` decides which unread counters get bumped.
 *
 * Same delivery contract as sendChatMessage: the notice always lands, the
 * badge update is best-effort.
 *
 * @returns {Promise<{id: string, via: 'chat'|'notes'}|null>}
 */
export async function postSystemMessage({ orderId, text, authoredBy = 'admin', threadExtra, msgId }) {
  if (!orderId) throw new Error('orderId required');
  const trimmed = String(text || '').trim().slice(0, MAX_TEXT);
  if (!trimmed) return null;

  const preview = cleanPreview(trimmed);
  const delivered = await deliverMessage({
    orderId,
    msgId,
    payload: {
      senderRole: 'system',
      senderUid: '',
      senderAlias: ALIAS_FOR.system,
      text: trimmed,
      original: trimmed,
      en: trimmed,
      lang: 'en',
      needsTranslation: false,
      imageUrl: '',
      createdAt: serverTimestamp(),
    },
  });

  try {
    const existingSnap = await getDoc(threadRef(orderId));
    const orderData = existingSnap.exists() ? null : await fetchOrderForSeed(orderId, authoredBy);
    await updateThreadMeta({
      orderId,
      lastRole: 'system',
      // The human who triggered the notice keeps their own badge at zero.
      bumpRole: authoredBy,
      threadExtra,
      preview,
      existingSnap,
      orderData,
      withWelcome: false,
    });
  } catch (e) {
    console.warn('chat: system notice delivered, thread meta update skipped:', e);
  }

  return delivered;
}

/** Clear this viewer's unread counter (called when the thread is opened). */
export async function markThreadRead(orderId, role) {
  if (!orderId || !role) return;
  try {
    const tRef = threadRef(orderId);
    const snap = await getDoc(tRef);
    if (!snap.exists()) return; // Thread may not exist yet — nothing to read.
    // Nested write again: `{['unread.' + role]: 0}` trips the same rules
    // evaluation error as dotted increments (see bumpUnread).
    const next = { customer: 0, vendor: 0, admin: 0, ...(snap.data().unread || {}) };
    next[role] = 0;
    await updateDoc(tRef, { unread: next });
  } catch (e) {
    if (e?.code !== 'not-found') console.warn('markThreadRead failed:', e);
  }
}

/** Set the viewer's language preference into the thread (vendor side). */
export async function setThreadVendorLang(orderId, lang, extra) {
  if (!orderId) return;
  try {
    await updateDoc(threadRef(orderId), { vendorLang: lang, ...(extra || {}) });
  } catch (e) {
    if (e?.code !== 'not-found') console.warn('setThreadVendorLang failed:', e);
  }
}
