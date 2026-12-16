import React, { createContext, useContext, useEffect, useRef, useState } from 'react'; 
import { 
  auth, 
  db, 
  signInWithGoogle, 
  signInWithCampusStudent,
  logOut, 
  onAuthStateChanged,
  updateCustomerProfile,
  readCachedStudentSession
} from '../firebase';
import { doc, onSnapshot } from 'firebase/firestore';
import { checkGoogleSignInAvailability } from '../utils/authDomains';
import { getAllowedAdminEmails } from '../../admin-controls/ui/adminEmails';
import { getCoordinatorByEmail, isSuperAdminEmail } from '../config/coordinators';
import { 
  checkHasDeskAccess, 
  checkIsSuperAdmin, 
  checkHasCoordinatorAccess, 
  isStaffAccountRevoked, 
  getStaffAccount,
  getStaffAccounts,
  sanitizeStaffAccounts
} from '../utils/accessControl';

const AuthContext = createContext({
  user: null,
  customerData: null,
  loading: true,
  authError: null,
  googleAvailability: { hostname: '', authorized: true, domains: [], known: false },
  isStudentProfile: false,
  displayName: '',
  email: '',
  signInWithGoogle: async () => {},
  loginAsStudent: async () => {},
  logOut: async () => {},
  saveProfile: async () => {},
  clearAuthError: () => {},
});

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [customerData, setCustomerData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState(null);
  const [googleAvailability, setGoogleAvailability] = useState({
    hostname: typeof window !== 'undefined' ? window.location.hostname : '',
    authorized: true,
    domains: [],
    known: false,
  });
  const resolvedCrmUidRef = useRef(null);

  // Preflight the authorized-domain check so UI never offers a popup that must fail.
  useEffect(() => {
    let active = true;
    checkGoogleSignInAvailability().then((result) => {
      if (active) setGoogleAvailability(result);
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    const unsubscribeDocRef = { current: null };

    const teardownDocListener = () => {
      if (unsubscribeDocRef.current) {
        unsubscribeDocRef.current();
        unsubscribeDocRef.current = null;
      }
    };

    // Paint immediately from the cached student profile while Firebase resolves,
    // so a signed-in student never sees a flash of the logged-out state.
    const cached = readCachedStudentSession();
    if (cached?.uid) {
      setUser((prev) => prev ?? { uid: cached.uid, displayName: cached.name, email: cached.email });
      setCustomerData({
        name: cached.name || '',
        email: cached.email || '',
        college: cached.college || '',
        mobile: cached.mobile || '',
        location: cached.location || '',
        isStudentProfile: true,
      });
    }

    const unsubscribeAuth = onAuthStateChanged(auth, (currentUser) => {
      // Always drop the previous profile listener before registering a new one,
      // otherwise switching Google accounts leaks a Firestore subscription.
      teardownDocListener();

      if (currentUser) {
        setUser(currentUser);
        setAuthError(null);

        // Drop the cached student profile only when it belongs to a *different*
        // account — otherwise a signed-in student's own cache would be wiped.
        const cachedNow = readCachedStudentSession();
        if (!cachedNow || cachedNow.uid !== currentUser.uid) {
          localStorage.removeItem('etd_student_session');
        }

        // Listen to live customer document updates in Firestore safely
        try {
          const userRef = doc(db, 'customers', currentUser.uid);
          unsubscribeDocRef.current = onSnapshot(userRef, (docSnap) => {
            if (docSnap.exists()) {
              setCustomerData(docSnap.data());
            }
          }, (err) => {
            console.warn('Firestore user snap warning (non-fatal):', err);
          });
        } catch (snapErr) {
          console.warn('Firestore snap setup warning:', snapErr);
        }
        // Non-blocking CRM identity resolution for signed-in Google users.
        // Never auto-links or auto-merges; server derives UID from verified ID token.
        if (
          !currentUser.isAnonymous &&
          typeof currentUser.getIdToken === 'function' &&
          resolvedCrmUidRef.current !== currentUser.uid
        ) {
          resolvedCrmUidRef.current = currentUser.uid;
          currentUser
            .getIdToken()
            .then((idToken) => {
              if (!idToken || typeof fetch !== 'function') return;
              return fetch('/api/crm-identity', {
                method: 'POST',
                keepalive: true,
                headers: {
                  'Content-Type': 'application/json',
                  Authorization: `Bearer ${idToken}`,
                },
                body: JSON.stringify({
                  action: 'resolve',
                  userEmail: currentUser.email || null,
                  userPhone: currentUser.phoneNumber || null,
                }),
              });
            })
            .catch(() => {});
        }
      } else if (!readCachedStudentSession()) {
        resolvedCrmUidRef.current = null;
        setUser(null);
        setCustomerData(null);
      }

      setLoading(false);
    });

    return () => {
      unsubscribeAuth();
      teardownDocListener();
    };
  }, []);

  const saveProfile = async (profileData) => {
    if (!user) return;

    // Student profiles are backed by a real (anonymous) Firebase session, so the
    // profile is written to Firestore exactly like a Google profile. The cache
    // is only kept in sync for instant first paint.
    const cached = readCachedStudentSession();
    if (cached && cached.uid === user.uid) {
      setCustomerData((prev) => ({ ...prev, ...profileData }));
      localStorage.setItem('etd_student_session', JSON.stringify({ ...cached, ...profileData }));
    }

    try {
      await updateCustomerProfile(user.uid, profileData);
    } catch (err) {
      console.warn('Save profile firestore sync warning:', err);
    }
  };

  const handleSignIn = async () => {
    setAuthError(null);
    try {
      return await signInWithGoogle();
    } catch (err) {
      const msg = err.message || 'Google sign in failed. Please try again or use Quick Student Sign-in.';
      setAuthError(msg);
      throw err;
    }
  };

  const loginAsStudent = async (studentData = {}) => {
    setAuthError(null);
    try {
      const studentUser = await signInWithCampusStudent(studentData);
      // onAuthStateChanged will pick up the real session; seed the profile now
      // so the UI updates immediately rather than waiting on the snapshot.
      setUser(studentUser);
      setCustomerData({
        name: studentData.name || '',
        email: studentData.email || '',
        college: studentData.college || '',
        mobile: studentData.mobile || '',
        location: studentData.location || '',
        isStudentProfile: true,
      });
      return studentUser;
    } catch (err) {
      // Firebase reports a disabled provider as either
      // auth/operation-not-allowed or auth/admin-restricted-operation depending
      // on the SDK path, so both are mapped to the same actionable message.
      const providerDisabled =
        err?.code === 'auth/operation-not-allowed' ||
        err?.code === 'auth/admin-restricted-operation';
      const msg = providerDisabled
        ? 'Campus sign-in is unavailable: the Anonymous provider is disabled. Firebase Console → Authentication → Sign-in method → enable "Anonymous", then try again. Google sign-in works in the meantime.'
        : err?.message || 'Campus sign-in failed. Please try again.';
      setAuthError(msg);
      throw err;
    }
  };

  const handleLogOut = async () => {
    try {
      localStorage.removeItem('etd_student_session');
      setUser(null);
      setCustomerData(null);
      setAuthError(null);
      await logOut();
    } catch (err) {
      console.error('Logout error:', err);
    }
  };

  // Anonymous sessions carry no displayName/email of their own, so the readable
  // identity is derived from the Firestore profile document.
  const isStudentProfile = Boolean(customerData?.isStudentProfile || user?.isAnonymous);
  const profileName = user?.displayName || customerData?.name || '';
  const profileEmail = user?.email || customerData?.email || '';

  // Owner access to the catalog Cleanup panel and Desk. Controlled live via accessControl & Firestore.
  const [adminEmails, setAdminEmails] = useState([]);
  const [liveStaffAccounts, setLiveStaffAccounts] = useState(() => getStaffAccounts());

  useEffect(() => {
    let active = true;
    getAllowedAdminEmails().then((list) => {
      if (active) setAdminEmails(list);
    });

    const handleAccessChanged = () => {
      setLiveStaffAccounts(getStaffAccounts());
    };
    window.addEventListener('electrody_access_changed', handleAccessChanged);
    window.addEventListener('storage', handleAccessChanged);

    // Live real-time Firestore listener directly in AuthProvider
    let unsubStaff = null;
    try {
      unsubStaff = onSnapshot(doc(db, 'catalogControls', 'staffAccess'), (snap) => {
        if (!active) return;
        if (snap.exists()) {
          const body = snap.data();
          if (body && Array.isArray(body.accounts) && body.accounts.length > 0) {
            const sanitized = sanitizeStaffAccounts(body.accounts);
            setLiveStaffAccounts(sanitized);
          }
        }
      }, () => {});
    } catch {}

    return () => {
      active = false;
      window.removeEventListener('electrody_access_changed', handleAccessChanged);
      window.removeEventListener('storage', handleAccessChanged);
      if (typeof unsubStaff === 'function') {
        try { unsubStaff(); } catch {}
      }
    };
  }, []);

  const cleanEmail = (profileEmail || '').trim().toLowerCase();
  const isMasterOwner = cleanEmail === 'faheemabd1404@gmail.com';

  // Live staff account record (Firestore live sync first, then fallback cache)
  const staffAcc = (Array.isArray(liveStaffAccounts) && liveStaffAccounts.find((a) => (a.email || '').trim().toLowerCase() === cleanEmail)) || getStaffAccount(cleanEmail);

  // If in staff accounts, staffAcc.active is the master switch
  const isRevoked = !isMasterOwner && (staffAcc ? staffAcc.active === false : isStaffAccountRevoked(cleanEmail));

  // Check fallback admin list (only for unmanaged legacy accounts, never overrides staffAcc)
  const isListedAdmin = isMasterOwner || adminEmails.includes(cleanEmail);

  // Desk access:
  // Controlled directly by the switches in the Staff Permissions & Access Control panel!
  const canAccessDesk = Boolean(
    user && !user.isAnonymous && cleanEmail &&
      !isRevoked &&
      (isMasterOwner || (staffAcc ? Boolean(staffAcc.active && staffAcc.deskAccess) : (checkHasDeskAccess(cleanEmail) || isListedAdmin)))
  );

  // Super Admin rights (controls Cleanup tool):
  // Controlled directly by the switches in the Staff Permissions & Access Control panel!
  const isSuperAdmin = Boolean(
    user && !user.isAnonymous && cleanEmail &&
      !isRevoked &&
      (isMasterOwner || (staffAcc ? Boolean(staffAcc.active && staffAcc.superAdmin) : (checkIsSuperAdmin(cleanEmail) || isSuperAdminEmail(cleanEmail))))
  );

  // Coordinator Hub access:
  // Controlled directly by the switches in the Staff Permissions & Access Control panel!
  const rawCoordinator = cleanEmail ? getCoordinatorByEmail(cleanEmail) : null;
  const canAccessCoordinatorHub = Boolean(
    user && !user.isAnonymous && cleanEmail &&
      !isRevoked &&
      (isMasterOwner || (staffAcc ? Boolean(staffAcc.active && staffAcc.coordinatorAccess) : (rawCoordinator && checkHasCoordinatorAccess(cleanEmail))))
  );

  const isCoordinator = canAccessCoordinatorHub;
  const coordinatorProfile = isCoordinator ? rawCoordinator : null;

  // isAdmin covers desk access or super admin for backwards compatibility
  const isAdmin = canAccessDesk || isSuperAdmin;

  const value = {
    user,
    customerData,
    loading,
    authError,
    googleAvailability,
    isStudentProfile,
    displayName: profileName,
    email: profileEmail,
    isAdmin,
    canAccessDesk,
    isSuperAdmin,
    isCoordinator,
    coordinatorProfile,
    canAccessCoordinatorHub,
    adminEmails,
    clearAuthError: () => setAuthError(null),
    signInWithGoogle: handleSignIn,
    loginAsStudent,
    logOut: handleLogOut,
    saveProfile,
  };

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
