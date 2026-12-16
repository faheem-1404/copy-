import { getFirebaseWebConfig } from '../../shared/firebase-config.mjs';
import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  onAuthStateChanged,
} from 'firebase/auth';
import {
  getFirestore,
  doc,
  setDoc,
  getDoc,
  getDocs,
  updateDoc,
  collection,
  query,
  orderBy,
  limit,
  onSnapshot,
  where,
  serverTimestamp,
  increment,
  writeBatch,
} from 'firebase/firestore';
import { getStorage, ref as fsRef, uploadBytes, getDownloadURL } from 'firebase/storage';

const firebaseConfig = getFirebaseWebConfig({
  VITE_FIREBASE_API_KEY: import.meta.env.VITE_FIREBASE_API_KEY,
  VITE_FIREBASE_AUTH_DOMAIN: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  VITE_FIREBASE_PROJECT_ID: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  VITE_FIREBASE_STORAGE_BUCKET: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  VITE_FIREBASE_MESSAGING_SENDER_ID: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  VITE_FIREBASE_APP_ID: import.meta.env.VITE_FIREBASE_APP_ID,
  VITE_FIREBASE_MEASUREMENT_ID: import.meta.env.VITE_FIREBASE_MEASUREMENT_ID,
});

const app = initializeApp(firebaseConfig);

export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });
export const db = getFirestore(app);

// Firebase Storage (chat image sharing)
export const storage = getStorage(app);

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

export { signInWithPopup, GoogleAuthProvider, signOut, onAuthStateChanged, doc, setDoc, getDoc, getDocs, updateDoc, collection, query, orderBy, limit, onSnapshot };

// Modular surface re-exported for shared/ modules (order chat) — shared code
// can only resolve packages through each app's own module graph.
export { where, serverTimestamp, increment, writeBatch };
export { fsRef as ref, uploadBytes, getDownloadURL };
export default app;
