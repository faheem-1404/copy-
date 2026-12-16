import { useState, useEffect } from 'react';
import { auth, db, signInWithPopup, GoogleAuthProvider, signOut, onAuthStateChanged, doc, getDoc, setDoc } from './firebase';

const APPROVED_VENDOR_EMAILS = [
  'manansurana2503@gmail.com',
  'faheemabd1404@gmail.com',
  'faheemofficial1404@gmail.com',
  'zyphravision@gmail.com',
];

function isApprovedVendor(email) {
  if (!email || typeof email !== 'string') return false;
  const clean = email.trim().toLowerCase();
  return APPROVED_VENDOR_EMAILS.some((allowed) => allowed.toLowerCase() === clean);
}

export function useVendorAuth() {
  const [vendor, setVendor] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      if (!user) {
        setVendor(null);
        setLoading(false);
        return;
      }

      try {
        const vendorRef = doc(db, 'vendors', user.uid);
        const snap = await getDoc(vendorRef);
        const approved = isApprovedVendor(user.email);

        if (snap.exists()) {
          const data = snap.data();
          if (approved) {
            setVendor({
              uid: user.uid,
              email: user.email,
              name: data.name || user.displayName || 'Vendor',
              locale: data.locale || 'en-IN',
              isActive: data.isActive !== false,
            });
          } else {
            await signOut(auth);
            setVendor(null);
            setError('Access denied. Your email is not approved for this vendor portal.');
          }
        } else {
          if (approved) {
            await setDoc(vendorRef, {
              name: user.displayName || 'Vendor',
              email: user.email,
              locale: 'en-IN',
              isActive: true,
              createdAt: new Date(),
            });
            setVendor({
              uid: user.uid,
              email: user.email,
              name: 'Vendor',
              locale: 'en-IN',
              isActive: true,
            });
          } else {
            await signOut(auth);
            setVendor(null);
            setError('Access denied. Your email is not approved.');
          }
        }
      } catch (e) {
        console.error('Vendor auth error:', e);
        setError('Failed to verify vendor access. Please try again.');
      }
      setLoading(false);
    });

    return () => unsubscribe();
  }, []);

  const signIn = async () => {
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    try {
      await signInWithPopup(auth, provider);
    } catch (e) {
      console.error('Google sign-in error:', e);
      setError('Google sign-in failed. Please try again.');
    }
  };

  const signOutVendor = async () => {
    await signOut(auth);
    setVendor(null);
  };

  return { vendor, loading, error, signIn, signOutVendor };
}

export default useVendorAuth;
