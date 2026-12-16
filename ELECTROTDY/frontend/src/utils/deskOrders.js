import { getAuth } from 'firebase/auth';
import { requestCoreOrderSync } from './crmOrderSync.js';
/**
 * Desk data layer — Firestore helpers for the owner back-office.
 *
 * Live board reads the master `orders` collection (storefront checkouts) plus
 * `deskOrders` (AI-analyzed price slips). Both are gated in firestore.rules by
 * isCoordinatorOrAdmin(), so this module never widens access — it only shapes
 * what the Desk UI shows.
 */

import {
  db,
} from '../firebase';
import {
  collection,
  doc,
  setDoc,
  updateDoc,
  deleteDoc,
  onSnapshot,
  query,
  orderBy,
  limit,
  serverTimestamp,
} from 'firebase/firestore';

const LIVE_LIMIT = 200;

function toMillis(value) {
  if (!value) return 0;
  if (typeof value.toMillis === 'function') return value.toMillis();
  if (value.seconds) return value.seconds * 1000;
  const t = new Date(value).getTime();
  return Number.isFinite(t) ? t : 0;
}

function normaliseOrder(id, data) {
  const items = Array.isArray(data?.items) ? data.items : [];
  const grand =
    Number(data?.grandTotal) ||
    items.reduce((sum, it) => sum + (Number(it.qty) || 0) * (Number(it.price) || Number(it.unitPrice) || 0), 0);
  return {
    id,
    ...data,
    items: items.map((it) => ({
      name: it.name || '',
      sku: it.sku || '',
      qty: Number(it.qty) || 1,
      price: Number(it.price ?? it.unitPrice) || 0,
      unitPrice: Number(it.unitPrice ?? it.price) || 0,
      quotedPrice: Number(it.quotedPrice) || 0,
      image: it.image || '',
      catalogId: it.catalogId || '',
      rawText: it.rawText || '',
      vendorRef: it.vendorRef || '',
      vendorPrice: Number(it.vendorPrice) || 0,
      websitePrice: Number(it.websitePrice) || 0,
      isPreorder: it.isPreorder === true || it.fulfilmentModel === 'preorder',
      isBundle: it.isBundle === true,
      fulfilmentModel: it.fulfilmentModel || (it.isPreorder ? 'preorder' : 'stocked'),
    })),
    orderType: data?.orderType || (data?.isPreorder ? 'bundle_preorder' : 'standard'),
    isPreorder: data?.isPreorder === true || items.some((it) => it.isPreorder === true || it.fulfilmentModel === 'preorder'),
    isBundleOrder: data?.isBundleOrder === true || items.some((it) => it.isBundle === true),
    fulfilmentModel: data?.fulfilmentModel || (data?.isPreorder ? 'preorder' : 'stocked'),
    bundleFulfilment: data?.bundleFulfilment || null,
    grandTotal: grand,
    _millis: toMillis(data?.createdAt),
  };
}

/**
 * Live subscription over both order sources. Callback receives a single list
 * sorted newest-first, each row tagged `origin: 'checkout' | 'desk'`.
 */
export function subscribeDeskOrders(onUpdate, onError) {
  let checkoutSnap = null;
  let deskSnap = null;
  let failed = false;

  const emit = () => {
    if (failed) return;
    const rows = [];
    const add = (snap, origin) => {
      if (!snap) return;
      snap.docs.forEach((d) => {
        rows.push({ ...normaliseOrder(d.id, d.data()), origin });
      });
    };
    add(checkoutSnap, 'checkout');
    add(deskSnap, 'desk');
    rows.sort((a, b) => b._millis - a._millis);
    onUpdate(rows.slice(0, LIVE_LIMIT));
  };

  const unsubCheckout = onSnapshot(
    query(collection(db, 'orders'), orderBy('createdAt', 'desc'), limit(LIVE_LIMIT)),
    (snap) => {
      checkoutSnap = snap;
      emit();
    },
    (err) => {
      console.warn('Desk checkout orders listener:', err);
      checkoutSnap = checkoutSnap || { docs: [] };
      emit();
      if (onError) onError(err);
    }
  );

  const unsubDesk = onSnapshot(
    query(collection(db, 'deskOrders'), orderBy('createdAt', 'desc'), limit(LIVE_LIMIT)),
    (snap) => {
      deskSnap = snap;
      emit();
    },
    (err) => {
      console.warn('Desk orders listener:', err);
      deskSnap = deskSnap || { docs: [] };
      emit();
      if (err?.code !== 'permission-denied' && onError) onError(err);
    }
  );

  return () => {
    unsubCheckout();
    unsubDesk();
  };
}

/** Save an AI-analyzed slip as a new desk order. */
export async function saveDeskOrder(payload) {
  const ref = doc(collection(db, 'deskOrders'));
  const items = (payload.items || []).map((it) => {
    const quoted = Math.max(0, Number(it.unitPrice) || 0);
    const website = Math.max(0, Number(it.websitePrice) || 0);
    // The bill runs at the website price when known — that is the price
    // quoted from the site and carries the margin. Slip-quoted rate is kept
    // as quotedPrice so the cost side stays auditable.
    const sell = website > 0 ? website : quoted;
    return {
      name: String(it.name || '').slice(0, 300),
      sku: String(it.sku || '').slice(0, 60),
      qty: Math.max(1, Number(it.qty) || 1),
      unitPrice: sell,
      price: sell,
      quotedPrice: quoted,
      image: it.image || '',
      catalogId: it.catalogId || '',
      rawText: String(it.rawText || '').slice(0, 400),
      // Bill-analysis provenance: audited Excel reference + both price columns.
      vendorRef: String(it.vendorRef || '').slice(0, 120),
      vendorPrice: Math.max(0, Number(it.vendorPrice) || 0),
      websitePrice: website,
    };
  });
  const grandTotal = items.reduce((s, it) => s + it.qty * it.unitPrice, 0);
  const reference =
    'DSK-' + ref.id.replace(/[^a-zA-Z0-9]/g, '').slice(0, 6).toUpperCase();

  const docData = {
    reference,
    source: 'desk',
    origin: 'desk',
    customerName: String(payload.customerName || '').slice(0, 120),
    customerMobile: String(payload.customerPhone || '').slice(0, 30),
    customerEmail: String(payload.customerEmail || '').toLowerCase().slice(0, 200),
    items,
    subtotal: grandTotal,
    discount: 0,
    deliveryFee: 0,
    grandTotal,
    status: 'pending_whatsapp',
    paymentStatus: 'pending_confirmation',
    notes: String(payload.notes || '').slice(0, 400),
    imageKind: payload.imageKind || 'mixed',
    // Compressed data-URL thumbnail of the source slip (kept small for the
    // 1 MB Firestore document cap — Desk only needs a recognisable crop).
    sourceImage: payload.sourceImage || '',
    sourceMessage: String(payload.sourceMessage || '').slice(0, 2000),
    invoiceNo: null,
    // Owner-gated visibility (matches master `orders`): coordinators only see
    // an order after the store owner grants access to it.
    accessGranted: false,
    units: items.reduce((n, it) => n + it.qty, 0),
    itemCount: items.length,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  await setDoc(ref, docData);
  void requestCoreOrderSync(getAuth(), ref.id);
  return { ok: true, orderId: ref.id, reference };
}

/** Status / payment / invoice-number patch shared by the board and Bills tab. */
export async function patchDeskOrder(orderId, origin, patch) {
  const col = origin === 'checkout' ? 'orders' : 'deskOrders';
  const ref = doc(db, col, orderId);
  await updateDoc(ref, { ...patch, updatedAt: serverTimestamp() });
  // Keep the customer history copy in step when we know the owner.
  if (patch.customerUid) {
    try {
      await setDoc(
        doc(db, 'customers', patch.customerUid, 'orders', orderId),
        { ...patch, updatedAt: serverTimestamp() },
        { merge: true }
      );
    } catch (e) {
      console.warn('customer history sync skipped', e);
    }
  }

  void requestCoreOrderSync(getAuth(), orderId);
}

export async function removeDeskOrder(orderId, origin) {
  if (origin !== 'desk') {
    throw new Error('Checkout orders are archived from the Coordinator Hub, not deleted here.');
  }
  await deleteDoc(doc(db, 'deskOrders', orderId));
}

export { toMillis };
