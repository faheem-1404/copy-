import { requestCoreOrderSync } from './utils/crmOrderSync.js';
import { getFirebaseWebConfig } from '../../shared/firebase-config.mjs';
import { initializeApp } from 'firebase/app';
import { 
  getAuth, 
  GoogleAuthProvider, 
  signInWithPopup, 
  signInAnonymously,
  signOut,
  onAuthStateChanged
} from 'firebase/auth';
import {
  getFirestore,
  doc,
  setDoc,
  getDoc,
  getDocs,
  updateDoc,
  deleteDoc,
  collection,
  query,
  where,
  orderBy,
  limit,
  onSnapshot,
  serverTimestamp,
  increment,
  writeBatch,
} from 'firebase/firestore';
import { getStorage, ref as fsRef, uploadBytes, getDownloadURL } from 'firebase/storage';
import { getPrimaryVendor } from './config/vendors';

const DEFAULT_FIREBASE_CONFIG = {
  apiKey: "AIzaSyD-RRccBcfu5RCMh_x8b95QlKQDFywwXMU",
  authDomain: "zyphravision---1.firebaseapp.com",
  projectId: "zyphravision---1",
  storageBucket: "zyphravision---1.firebasestorage.app",
  messagingSenderId: "485383987819",
  appId: "1:485383987819:web:be60822ab355ba3394072e",
  measurementId: "G-S6WMS1L4X1",
};

let firebaseConfig;
try {
  firebaseConfig = getFirebaseWebConfig({
    VITE_FIREBASE_API_KEY: import.meta.env.VITE_FIREBASE_API_KEY,
    VITE_FIREBASE_AUTH_DOMAIN: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
    VITE_FIREBASE_PROJECT_ID: import.meta.env.VITE_FIREBASE_PROJECT_ID,
    VITE_FIREBASE_STORAGE_BUCKET: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
    VITE_FIREBASE_MESSAGING_SENDER_ID: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
    VITE_FIREBASE_APP_ID: import.meta.env.VITE_FIREBASE_APP_ID,
    VITE_FIREBASE_MEASUREMENT_ID: import.meta.env.VITE_FIREBASE_MEASUREMENT_ID,
  });
} catch {
  firebaseConfig = DEFAULT_FIREBASE_CONFIG;
}

// Initialize Firebase App
const app = initializeApp(firebaseConfig);

// Initialize Firebase Authentication
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

// Initialize Firestore Database
export const db = getFirestore(app);

// Firebase Storage (chat image sharing)
export const storage = getStorage(app);

/**
 * 1-Click Google Sign In
 * Creates or updates customer in the 'customers' Firestore collection
 */
export async function signInWithGoogle() {
  try {
    const result = await signInWithPopup(auth, googleProvider);
    const user = result.user;

    // Safely sync customer profile in Firestore without blocking auth on failure
    try {
      const userRef = doc(db, 'customers', user.uid);
      const snap = await getDoc(userRef);

      const baseData = {
        uid: user.uid,
        name: user.displayName || 'Maker',
        email: user.email,
        photoURL: user.photoURL,
        lastLoginAt: serverTimestamp(),
      };

      if (!snap.exists()) {
        await setDoc(userRef, {
          ...baseData,
          createdAt: serverTimestamp(),
          college: '',
          mobile: '',
          location: '',
          ordersCount: 0,
        });
      } else {
        await setDoc(userRef, baseData, { merge: true });
      }
    } catch (firestoreErr) {
      console.warn('Firestore profile sync skipped or restricted:', firestoreErr);
    }

    return user;
  } catch (error) {
    console.error('Google Sign-in Error:', error);
    // Format friendlier message for popup blockers or domain errors
    if (error.code === 'auth/popup-closed-by-user') {
      throw new Error('Sign-in popup was closed before completing. Please try again.');
    } else if (error.code === 'auth/popup-blocked') {
      throw new Error('Browser blocked the Google sign-in popup. Please allow popups for this site.');
    } else if (error.code === 'auth/unauthorized-domain') {
      const host = window.location.hostname;
      throw new Error(
        `Google Sign-In is not enabled for "${host}". Add it in Firebase Console > Authentication > ` +
        `Settings > Authorized domains, then reload. You can use Quick Student Sign-in below meanwhile.`
      );
    }
    throw error;
  }
}

/**
 * Quick Campus Student / Guest Sign In
 *
 * Backed by a real Firebase *anonymous* session rather than a fabricated
 * local-only user. That matters because Firestore rules can only authorise a
 * genuine `request.auth`, so a fake uid would make order writes fail
 * server-side and pollute `customers/` with junk `student_*` documents.
 *
 * Anonymous users have no email of their own, so the real address supplied at
 * checkout is what gets stored on the customer profile and used as the
 * order/contact key.
 *
 * Requires the "Anonymous" provider to be enabled in the Firebase console.
 */
export async function signInWithCampusStudent(studentData = {}) {
  const profile = {
    name: (studentData.name || '').trim(),
    mobile: (studentData.mobile || '').trim(),
    college: (studentData.college || '').trim(),
    location: (studentData.location || '').trim(),
    email: (studentData.email || '').trim().toLowerCase(),
  };

  // Never downgrade an existing Google account to an anonymous one.
  if (auth.currentUser && !auth.currentUser.isAnonymous) {
    await applyStudentProfile(auth.currentUser.uid, profile);
    cacheStudentSession(auth.currentUser, profile);
    return auth.currentUser;
  }

  let user;
  if (auth.currentUser?.isAnonymous) {
    user = auth.currentUser;
  } else {
    const credential = await signInAnonymously(auth);
    user = credential.user;
  }

  await applyStudentProfile(user.uid, profile);
  cacheStudentSession(user, profile);
  return user;
}

async function applyStudentProfile(uid, profile) {
  const ref = doc(db, 'customers', uid);
  try {
    await setDoc(
      ref,
      { ...profile, isStudentProfile: true, lastLoginAt: serverTimestamp() },
      { merge: true }
    );
  } catch (err) {
    // A profile-sync failure must not block the user from signing in.
    console.warn('Student profile sync skipped or restricted:', err);
  }
}

function cacheStudentSession(user, profile) {
  try {
    localStorage.setItem(
      'etd_student_session',
      JSON.stringify({ uid: user.uid, ...profile })
    );
  } catch (err) {
    console.warn('Could not cache student session:', err);
  }
}

/** Reads the cached student profile, if any, for instant first paint. */
export function readCachedStudentSession() {
  try {
    const raw = localStorage.getItem('etd_student_session');
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

/**
 * Sign out current user
 */
export async function logOut() {
  return signOut(auth);
}

/**
 * Update Customer details (College, Phone, Location) in Firestore
 */
export async function updateCustomerProfile(uid, profileData) {
  if (!uid) return;
  const userRef = doc(db, 'customers', uid);
  await setDoc(userRef, {
    ...profileData,
    updatedAt: serverTimestamp(),
  }, { merge: true });
}

/**
 * Record an order in the 'orders' collection, keyed by the customer's email.
 *
 * Two writes happen so the order is easy to find either way:
 *   1. orders/{autoId}                    — the master record (email searchable)
 *   2. customers/{uid}/orders/{autoId}    — per-account order history
 */
/**
 * Short, human-readable reference for an order.
 *
 * Firestore auto-IDs are 20 characters of base64 ("t36OjICWsr3aK..."). That is
 * fine as a key but useless when the shop desk is reading the orders collection
 * to answer "which order was that?" or matching a customer to a WhatsApp chat.
 * Derived from the order id rather than a counter, so it needs no extra read,
 * no transaction, and cannot fail or collide independently of the write.
 */
function orderReference(orderId) {
  if (!orderId) return null;
  return 'ETD-' + String(orderId).replace(/[^a-zA-Z0-9]/g, '').slice(0, 6).toUpperCase();
}

export async function recordOrderInFirestore(orderData) {
  const uid = orderData.customerUid || auth.currentUser?.uid || null;
  const customerEmail = (orderData.customerEmail || '').trim().toLowerCase();

  // Firestore rules require a real authenticated session to write.
  if (!uid) {
    console.warn('Order not logged: no authenticated user.');
    return { ok: false, orderId: null, error: 'auth/missing-session' };
  }

  const orderRef = doc(collection(db, 'orders'));
  const orderPayload = {
    ...orderData,
    // Readable reference, set before the write so the stored document is the
    // one the desk sees. Mirrors the document id, so the two can never drift.
    reference: orderReference(orderRef.id),
    customerUid: uid,
    customerEmail,
    // Lowercased duplicate kept for exact-match queries on the email key.
    customerEmailKey: customerEmail,
    authType: auth.currentUser?.isAnonymous ? 'anonymous' : 'google',
    paymentStatus: orderData.paymentStatus || 'pending_confirmation',
    createdAt: serverTimestamp(),
    status: 'pending_whatsapp',
    orderType: orderData.orderType || 'standard',
    isPreorder: orderData.isPreorder === true,
    isBundleOrder: orderData.isBundleOrder === true,
    fulfilmentModel: orderData.fulfilmentModel || (orderData.isPreorder ? 'preorder' : 'stocked'),
    // Governance: component inventory is never deducted at preorder placement.
    inventoryDeducted: false,
    // Owner-gated visibility: a coordinator only ever sees an order once the
    // store owner (faheemabd1404) has explicitly granted access to it.
    // Default false — orders are private to the owner until granted.
    accessGranted: orderData.accessGranted === true,
    // Denormalised so the orders collection can be filtered without opening
    // each document, and so a glance at the console answers "how much did
    // this person spend" without arithmetic.
    units: orderData.items?.reduce((n, it) => n + (Number(it.qty) || 0), 0) ?? 0,
    itemCount: orderData.items?.length ?? 0,
    // Active assigned vendor for upcoming orders (dynamically resolved from primary vendor config)
    vendorAssignedEmail:
      orderData.vendorAssignedEmail ||
      (typeof getPrimaryVendor === 'function' ? getPrimaryVendor()?.email : null) ||
      'manansurana2503@gmail.com',
    vendorEmail:
      orderData.vendorEmail ||
      orderData.vendorAssignedEmail ||
      (typeof getPrimaryVendor === 'function' ? getPrimaryVendor()?.email : null) ||
      'manansurana2503@gmail.com',
    vendorStatus: orderData.vendorStatus || 'pending',
  };

  // 1 automatic retry on transient network errors / busy Firestore
  let lastErr = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await setDoc(orderRef, orderPayload);
      lastErr = null;
      break;
    } catch (writeErr) {
      lastErr = writeErr;
      if (attempt === 0) {
        await new Promise((resolve) => setTimeout(resolve, 600));
      }
    }
  }

  if (lastErr) {
    console.error('Failed to log order to Firestore:', lastErr);
    return {
      ok: false,
      orderId: null,
      error: lastErr?.code || lastErr?.message || 'unknown',
    };
  }

  // Master order succeeded! Secondary bookkeeping below must never fail the order.
  // 1. Per-account copy so customer can view order in "My Orders".
  try {
    await setDoc(doc(db, 'customers', uid, 'orders', orderRef.id), orderPayload);
  } catch (histErr) {
    console.warn('Order history copy failed (master order still saved):', histErr);
  }

  // 2. Keep customer profile counters/details current.
  try {
    const userRef = doc(db, 'customers', uid);
    const snap = await getDoc(userRef);
    const existing = snap.exists() ? snap.data() : {};
    await setDoc(
      userRef,
      {
        ordersCount: (existing.ordersCount || 0) + 1,
        lastOrderAt: serverTimestamp(),
        email: customerEmail || existing.email || '',
        name: orderData.customerName || existing.name || '',
        college: orderData.customerCollege || existing.college || '',
        mobile: orderData.customerMobile || existing.mobile || '',
        location: orderData.customerLocation || existing.location || '',
      },
      { merge: true }
    );
  } catch (profileErr) {
    console.warn('Customer profile update warning (master order still saved):', profileErr);
  }

  // The authoritative order already exists. Notify CRM without delaying checkout.
  void requestCoreOrderSync(auth, orderRef.id);

  return { ok: true, orderId: orderRef.id, reference: orderPayload.reference };
}

/**
 * Reads back the signed-in customer's own order history.
 *
 * Reads the per-account copy at customers/{uid}/orders rather than the master
 * orders/ log: the rules deliberately deny clients any read on the master log,
 * and the per-account copy holds the same payload. That is what makes "My
 * Orders" possible without weakening the rules.
 */
export async function fetchCustomerOrders(uid, max = 50) {
  if (!uid) return [];
  try {
    const q = query(
      collection(db, 'customers', uid, 'orders'),
      orderBy('createdAt', 'desc'),
      limit(max)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  } catch (err) {
    // A missing composite index or a rules change must not break the page; the
    // caller shows an empty history rather than an error screen.
    console.warn('Order history unavailable:', err);
    return [];
  }
}

/**
 * Persists the live cart against the account, so a buyer who switches device
 * comes back to the basket they left. One document per account, written
 * wholesale - there is only ever one cart.
 */
export async function saveCustomerCart(uid, items) {
  if (!uid) return false;
  try {
    await setDoc(
      doc(db, 'customers', uid, 'cart', 'current'),
      {
        items: (items || []).map((it) => ({
          id: it.id,
          name: it.name || '',
          price: Number(it.price) || 0,
          qty: Number(it.qty) || 1,
          image: it.image || '',
          category: it.category || '',
        })),
        itemCount: (items || []).reduce((sum, it) => sum + (Number(it.qty) || 0), 0),
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
    return true;
  } catch (err) {
    console.warn('Cart sync skipped or restricted:', err);
    return false;
  }
}

/** Reads back the account's saved cart. Returns [] when there is nothing. */
export async function fetchCustomerCart(uid) {
  if (!uid) return [];
  try {
    const snap = await getDoc(doc(db, 'customers', uid, 'cart', 'current'));
    if (!snap.exists()) return [];
    const data = snap.data();
    return Array.isArray(data?.items) ? data.items : [];
  } catch (err) {
    console.warn('Saved cart unavailable:', err);
    return [];
  }
}

/**
 * Firestore `in` filters accept at most 10 values — split larger promo scopes
 * into parallel queries and merge the results.
 */
function chunkPromoCodes(promoCodes) {
  const upper = [...new Set(promoCodes.map((c) => String(c).trim().toUpperCase()).filter(Boolean))];
  const chunks = [];
  for (let i = 0; i < upper.length; i += 10) chunks.push(upper.slice(i, i + 10));
  return chunks;
}

function byCreatedAtDesc(a, b) {
  const ta = a.createdAt?.toMillis?.() || (a.createdAt?.seconds ? a.createdAt.seconds * 1000 : new Date(a.createdAt || 0).getTime());
  const tb = b.createdAt?.toMillis?.() || (b.createdAt?.seconds ? b.createdAt.seconds * 1000 : new Date(b.createdAt || 0).getTime());
  return tb - ta;
}

/**
 * Fetches orders for the coordinator's promo code(s).
 * If promoCodes is null or empty, returns all orders (for super-admins).
 *
 * When `grantedOnly` is true the query is server-filtered to orders the store
 * owner has granted access to (`accessGranted == true`), so ungranted orders
 * never leave Firestore for a coordinator. The store owner reads everything.
 *
 * Coordinator reads are additionally scoped BY PROMO CODE SERVER-SIDE
 * (`promoCode in [...]`) — another campus's orders are never even downloaded.
 * An empty promo scope for a coordinator is refused outright rather than
 * degrading into an unscoped read. The client-side filters below remain as a
 * safety net for older documents and fallback paths.
 */
export async function fetchCoordinatorOrders(promoCodes = null, max = 250, opts = {}) {
  const grantedOnly = opts.grantedOnly === true;
  const promoChunks = promoCodes && promoCodes.length > 0 ? chunkPromoCodes(promoCodes) : [];
  if (grantedOnly && promoChunks.length === 0) {
    throw new Error('Promo scope required: coordinator reads need at least one promo code.');
  }
  try {
    const ordersCol = collection(db, 'orders');
    let all;
    if (grantedOnly) {
      try {
        const snaps = await Promise.all(
          promoChunks.map((codes) =>
            getDocs(
              query(ordersCol, where('accessGranted', '==', true), where('promoCode', 'in', codes), limit(max))
            )
          )
        );
        all = snaps.flatMap((snap) => snap.docs.map((d) => ({ id: d.id, ...d.data() })));
      } catch (scopeErr) {
        // Missing composite index (or similar infrastructure error): keep the
        // coordinator's view working with today's granted-only query and let
        // the client-side promo filter enforce scope. Never drop the promo
        // safety net for this fallback.
        console.warn('Promo-scoped query unavailable, falling back to granted-only query:', scopeErr);
        const snap = await getDocs(query(ordersCol, where('accessGranted', '==', true), limit(max)));
        all = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      }
    } else {
      let snap;
      try {
        const q = query(ordersCol, orderBy('createdAt', 'desc'), limit(max));
        snap = await getDocs(q);
      } catch (orderErr) {
        console.warn('Ordered query fallback to default getDocs:', orderErr);
        snap = await getDocs(ordersCol);
      }
      all = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    }

    // Sort descending by creation date
    all.sort(byCreatedAtDesc);

    // Client-side safety net (covers the fallback path and older documents
    // that pre-date the accessGranted field).
    if (grantedOnly) all = all.filter((o) => o.accessGranted === true);

    if (promoChunks.length > 0) {
      const set = new Set(promoChunks.flat());
      all = all.filter((o) => o.promoCode && set.has(String(o.promoCode).trim().toUpperCase()));
    }
    return all;
  } catch (err) {
    console.error('Failed to fetch coordinator orders from Firestore:', err);
    throw err;
  }
}

/**
 * Subscribes to real-time order updates for campus coordinators.
 * `opts.grantedOnly` mirrors fetchCoordinatorOrders (see above), including the
 * server-side promo-code scope: each promo chunk gets its own listener and the
 * snapshots are merged before they reach the UI.
 */
export function subscribeCoordinatorOrders(promoCodes, onUpdate, onError, opts = {}) {
  const grantedOnly = opts.grantedOnly === true;
  const promoChunks = promoCodes && promoCodes.length > 0 ? chunkPromoCodes(promoCodes) : [];
  if (grantedOnly && promoChunks.length === 0) {
    const err = new Error('Promo scope required: coordinator reads need at least one promo code.');
    console.warn('Coordinator subscription refused (no promo scope):', err);
    if (onError) onError(err);
    return () => {};
  }
  try {
    const ordersCol = collection(db, 'orders');
    const sortAndDeliver = (docs) => {
      docs.sort(byCreatedAtDesc);
      onUpdate(docs);
    };
    const safetyNet = (docs) => {
      if (grantedOnly) docs = docs.filter((o) => o.accessGranted === true);
      if (promoChunks.length > 0) {
        const set = new Set(promoChunks.flat());
        docs = docs.filter((o) => o.promoCode && set.has(String(o.promoCode).trim().toUpperCase()));
      }
      return docs;
    };

    if (grantedOnly) {
      const listenGrantedOnly = () => {
        // Fallback (see fetchCoordinatorOrders): scoped listeners failed.
        return onSnapshot(
          query(ordersCol, where('accessGranted', '==', true), limit(150)),
          (snap) => sortAndDeliver(safetyNet(snap.docs.map((d) => ({ id: d.id, ...d.data() })))),
          (err) => {
            console.warn('Real-time order snapshot notice:', err);
            if (onError) onError(err);
          }
        );
      };

      let scoped = true;
      let fallbackUnsub = null;
      const perChunk = promoChunks.map(() => []);
      const publishScoped = () => {
        const merged = new Map();
        perChunk.flat().forEach((d) => merged.set(d.id, d));
        sortAndDeliver([...merged.values()]);
      };
      const unsubs = promoChunks.map((codes, i) =>
        onSnapshot(
          query(ordersCol, where('accessGranted', '==', true), where('promoCode', 'in', codes), limit(150)),
          (snap) => {
            if (!scoped) return;
            perChunk[i] = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
            publishScoped();
          },
          (err) => {
            if (scoped && (err?.code === 'failed-precondition' || err?.code === 'invalid-argument')) {
              // Likely a missing composite index — downgrade to the
              // granted-only listener; safetyNet still enforces promo scope.
              console.warn('Promo-scoped listener unavailable, using granted-only listener:', err);
              scoped = false;
              fallbackUnsub = listenGrantedOnly();
              return;
            }
            console.warn('Real-time order snapshot notice:', err);
            if (onError) onError(err);
          }
        )
      );
      return () => {
        unsubs.forEach((u) => u && u());
        if (fallbackUnsub) fallbackUnsub();
      };
    }

    const q = query(ordersCol, orderBy('createdAt', 'desc'), limit(150));
    return onSnapshot(
      q,
      (snap) => sortAndDeliver(safetyNet(snap.docs.map((d) => ({ id: d.id, ...d.data() })))),
      (err) => {
        console.warn('Real-time order snapshot notice:', err);
        if (onError) onError(err);
      }
    );
  } catch (err) {
    console.warn('Could not attach real-time order listener:', err);
    if (onError) onError(err);
    return () => {};
  }
}

/**
 * Admin: Updates order status, payment status, flag status, notes
 */
export async function updateOrderInFirestore(orderId, patch) {
  if (!orderId) throw new Error('Order ID required');
  const ref = doc(db, 'orders', orderId);
  const payload = {
    ...patch,
    updatedAt: serverTimestamp(),
  };
  await updateDoc(ref, payload);
  void requestCoreOrderSync(auth, orderId);

  // If customerUid exists, keep customer order history copy in sync
  if (patch.customerUid) {
    try {
      const custOrderRef = doc(db, 'customers', patch.customerUid, 'orders', orderId);
      await setDoc(custOrderRef, payload, { merge: true });
    } catch (e) {
      console.warn('Could not update customer order history copy:', e);
    }
  }
  return true;
}

/**
 * Update order with vendor-specific fields
 */
export async function updateOrderVendorStatus(orderId, updateData) {
  if (!orderId) throw new Error('Order ID required');
  const ref = doc(db, 'orders', orderId);
  const payload = {
    vendorStatus: updateData.vendorStatus,
    vendorNotes: updateData.vendorNotes,
    vendorLastActionAt: updateData.vendorLastActionAt,
    vendorId: updateData.vendorId,
  };
  if (updateData.vendorItemPrices !== undefined) {
    payload.vendorItemPrices = updateData.vendorItemPrices;
  }
  await updateDoc(ref, payload);
  void requestCoreOrderSync(auth, orderId);

  // Also update per-account copy if customerUid exists
  if (updateData.customerUid) {
    try {
      const custOrderRef = doc(db, 'customers', updateData.customerUid, 'orders', orderId);
      await setDoc(custOrderRef, payload, { merge: true });
    } catch (e) {
      console.warn('Could not update customer vendor order copy:', e);
    }
  }
  return true;
}

/**
 * Admin: Permanently deletes an order from Firestore
 */
export async function deleteOrderInFirestore(orderId, customerUid = null) {
  if (!orderId) throw new Error('Order ID required');
  const ref = doc(db, 'orders', orderId);
  await deleteDoc(ref);

  if (customerUid) {
    try {
      const custOrderRef = doc(db, 'customers', customerUid, 'orders', orderId);
      await deleteDoc(custOrderRef);
    } catch (e) {
      console.warn('Could not delete customer order history copy:', e);
    }
  }
  return true;
}

export { onAuthStateChanged };

// Re-export Firestore helpers for feature modules (vendors, etc.)
export { collection, query, orderBy, limit, getDocs, doc, getDoc, updateDoc, setDoc, signInWithPopup, signOut };

// Modular surface re-exported for shared/ modules (order chat) — shared code
// can only resolve packages through each app's own module graph.
export { onSnapshot, where, serverTimestamp, increment, writeBatch };
export { fsRef as ref, uploadBytes, getDownloadURL };

export default app;

