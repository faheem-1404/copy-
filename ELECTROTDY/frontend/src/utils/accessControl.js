/**
 * ELECTRODY Access Control & Permissions Engine
 * Managed by faheemabd1404@gmail.com
 * Allows live toggling, granting, revoking, adding, and deleting staff access.
 */

import { doc, setDoc, onSnapshot } from 'firebase/firestore';
import { db } from '../firebase';

const STORAGE_KEY = 'electrody_access_control_v3';
const EVENT_KEY = 'electrody_access_changed';
const CHANNEL_KEY = 'electrody_access_channel';
export const MASTER_OWNER_EMAIL = 'faheemabd1404@gmail.com';

export const BANNED_EMAILS = [
  'sudharsonumapathy3868@gmail.com',
];

export function sanitizeStaffAccounts(list) {
  if (!Array.isArray(list)) return [];
  return list.filter((a) => {
    if (!a || !a.email) return false;
    const clean = String(a.email).trim().toLowerCase();
    return !BANNED_EMAILS.some((b) => b.toLowerCase() === clean);
  });
}

// Purge legacy storage from earlier builds so stale revoked flags do not stick
if (typeof window !== 'undefined') {
  try {
    localStorage.removeItem('electrody_access_control');
    localStorage.removeItem('electrody_access_control_v2');
  } catch {}
}

const DEFAULT_ACCOUNTS = [
  {
    email: 'faheemabd1404@gmail.com',
    name: 'Faheem (Owner)',
    role: 'Owner',
    superAdmin: true,
    deskAccess: true,
    coordinatorAccess: true,
    active: true,
  },
  {
    email: 'faheemofficial1404@gmail.com',
    name: 'Faheem Official',
    role: 'Staff',
    superAdmin: false,
    deskAccess: false,
    coordinatorAccess: false,
    active: true,
  },
  {
    email: 'electrotdy@gmail.com',
    name: 'Electrody Main',
    role: 'Admin',
    superAdmin: true,
    deskAccess: true,
    coordinatorAccess: true,
    active: true,
  },
  {
    email: 'adithiayamuruganks@gmail.com',
    name: 'Adithiya Murugan',
    role: 'Staff',
    superAdmin: false,
    deskAccess: false,
    coordinatorAccess: false,
    active: false,
  },
];

// In-memory cache for ultra-fast sync
let inMemoryAccounts = null;

// Cross-tab broadcast channel
let accessBroadcast = null;
if (typeof window !== 'undefined' && typeof window.BroadcastChannel === 'function') {
  try {
    accessBroadcast = new BroadcastChannel(CHANNEL_KEY);
    accessBroadcast.onmessage = (e) => {
      if (e?.data?.type === 'STAFF_ACCESS_SYNC' && Array.isArray(e.data.accounts)) {
        inMemoryAccounts = e.data.accounts;
        try {
          localStorage.setItem(STORAGE_KEY, JSON.stringify(e.data.accounts));
        } catch {}
        window.dispatchEvent(new Event(EVENT_KEY));
      }
    };
  } catch {}
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === STORAGE_KEY && e.newValue) {
      try {
        const parsed = JSON.parse(e.newValue);
        if (Array.isArray(parsed)) {
          inMemoryAccounts = parsed;
          window.dispatchEvent(new Event(EVENT_KEY));
        }
      } catch {}
    }
  });

  // Live real-time sync from Firestore catalogControls/staffAccess and catalogControls/overrides
  try {
    onSnapshot(doc(db, 'catalogControls', 'staffAccess'), (snap) => {
      if (snap.exists()) {
        const body = snap.data();
        if (body && Array.isArray(body.accounts) && body.accounts.length > 0) {
          const sanitized = sanitizeStaffAccounts(body.accounts);
          const hadBanned = body.accounts.length !== sanitized.length;
          inMemoryAccounts = sanitized;
          try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(sanitized));
          } catch {}
          window.dispatchEvent(new Event(EVENT_KEY));

          // If Firestore still held a purged/banned account, overwrite cloud immediately
          if (hadBanned) {
            setDoc(
              doc(db, 'catalogControls', 'staffAccess'),
              { accounts: sanitized, updated: new Date().toISOString() },
              { merge: true }
            ).catch(() => {});
          }
        }
      }
    }, () => {});
  } catch {}

  try {
    onSnapshot(doc(db, 'catalogControls', 'overrides'), (snap) => {
      if (snap.exists()) {
        const body = snap.data();
        if (body && Array.isArray(body.staffAccess) && body.staffAccess.length > 0) {
          const sanitized = sanitizeStaffAccounts(body.staffAccess);
          const hadBanned = body.staffAccess.length !== sanitized.length;
          inMemoryAccounts = sanitized;
          try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(sanitized));
          } catch {}
          window.dispatchEvent(new Event(EVENT_KEY));

          // If Firestore still held a purged/banned account, overwrite cloud immediately
          if (hadBanned) {
            setDoc(
              doc(db, 'catalogControls', 'overrides'),
              { staffAccess: sanitized, staffAccessUpdated: new Date().toISOString() },
              { merge: true }
            ).catch(() => {});
          }
        }
      }
    }, () => {});
  } catch {}

  // Background fetch to sync from staff_access.json or server API
  const syncFromServer = async () => {
    try {
      const resp = await fetch('/data/staff_access.json', { cache: 'no-store' });
      if (resp.ok) {
        const body = await resp.json();
        if (body && Array.isArray(body.accounts) && body.accounts.length > 0) {
          const sanitizedServer = sanitizeStaffAccounts(body.accounts);
          const raw = localStorage.getItem(STORAGE_KEY);
          if (!raw) {
            inMemoryAccounts = sanitizedServer;
            localStorage.setItem(STORAGE_KEY, JSON.stringify(sanitizedServer));
            window.dispatchEvent(new Event(EVENT_KEY));
          } else {
            // Reconcile any missing default super admins
            try {
              const parsed = sanitizeStaffAccounts(JSON.parse(raw));
              if (Array.isArray(parsed)) {
                let updated = false;
                sanitizedServer.forEach((serverAcc) => {
                  const idx = parsed.findIndex((a) => a.email.toLowerCase() === serverAcc.email.toLowerCase());
                  if (idx === -1) {
                    parsed.push(serverAcc);
                    updated = true;
                  }
                });
                if (updated) {
                  inMemoryAccounts = parsed;
                  localStorage.setItem(STORAGE_KEY, JSON.stringify(parsed));
                  window.dispatchEvent(new Event(EVENT_KEY));
                }
              }
            } catch {}
          }
        }
      }
    } catch {}
  };
  syncFromServer();
}

export function getStaffAccounts() {
  if (inMemoryAccounts && Array.isArray(inMemoryAccounts) && inMemoryAccounts.length > 0) {
    inMemoryAccounts = sanitizeStaffAccounts(inMemoryAccounts);
    return inMemoryAccounts;
  }
  try {
    const raw = typeof window !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : null;
    if (!raw) {
      if (typeof window !== 'undefined') {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(DEFAULT_ACCOUNTS));
      }
      inMemoryAccounts = DEFAULT_ACCOUNTS;
      return DEFAULT_ACCOUNTS;
    }
    const parsed = sanitizeStaffAccounts(JSON.parse(raw));
    if (Array.isArray(parsed) && parsed.length > 0) {
      // Ensure master owner always exists and is active
      const hasOwner = parsed.some(
        (a) => a.email.toLowerCase() === MASTER_OWNER_EMAIL.toLowerCase()
      );
      if (!hasOwner) {
        parsed.unshift(DEFAULT_ACCOUNTS[0]);
        if (typeof window !== 'undefined') {
          localStorage.setItem(STORAGE_KEY, JSON.stringify(parsed));
        }
      }
      // Ensure all DEFAULT_ACCOUNTS exist in parsed
      let modified = false;
      DEFAULT_ACCOUNTS.forEach((def) => {
        const found = parsed.find((a) => a.email.toLowerCase() === def.email.toLowerCase());
        if (!found) {
          parsed.push({ ...def });
          modified = true;
        }
      });
      if (modified && typeof window !== 'undefined') {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(parsed));
      }
      inMemoryAccounts = sanitizeStaffAccounts(parsed);
      return inMemoryAccounts;
    }
  } catch (e) {
    console.error('[AccessControl] Error reading staff accounts:', e);
  }
  inMemoryAccounts = DEFAULT_ACCOUNTS;
  return DEFAULT_ACCOUNTS;
}

export function getStaffAccount(email) {
  if (!email) return null;
  const clean = String(email).trim().toLowerCase();
  if (BANNED_EMAILS.some((b) => b.toLowerCase() === clean)) return null;
  const accounts = getStaffAccounts();
  return accounts.find((a) => a.email.toLowerCase() === clean) || null;
}

export function saveStaffAccounts(accounts) {
  const sanitized = sanitizeStaffAccounts(accounts);
  inMemoryAccounts = sanitized;
  try {
    if (typeof window !== 'undefined') {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(sanitized));
      window.dispatchEvent(new Event(EVENT_KEY));
      if (accessBroadcast) {
        accessBroadcast.postMessage({ type: 'STAFF_ACCESS_SYNC', accounts: sanitized });
      }
    }
  } catch (e) {
    console.error('[AccessControl] Error saving staff accounts to storage:', e);
  }

  // Push to local server endpoint so other browsers / profiles receive it on disk
  if (typeof fetch === 'function') {
    fetch('/api/admin/staff-access', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ accounts: sanitized }),
    }).catch(() => {});
  }

  // Push to Firestore catalogControls/staffAccess and catalogControls/overrides so all deployed clients see updates immediately
  try {
    setDoc(
      doc(db, 'catalogControls', 'staffAccess'),
      { accounts: sanitized, updated: new Date().toISOString() },
      { merge: true }
    ).catch(() => {});
  } catch {}

  try {
    setDoc(
      doc(db, 'catalogControls', 'overrides'),
      { staffAccess: sanitized, staffAccessUpdated: new Date().toISOString() },
      { merge: true }
    ).catch(() => {});
  } catch {}
}

export function updateStaffAccount(email, updates) {
  const accounts = getStaffAccounts();
  const cleanEmail = String(email || '').trim().toLowerCase();
  
  // Protect master owner from being revoked or deleted
  if (cleanEmail === MASTER_OWNER_EMAIL.toLowerCase() && updates.active === false) {
    return accounts;
  }

  const updated = accounts.map((acc) => {
    if (acc.email.toLowerCase() === cleanEmail) {
      const merged = { ...acc, ...updates };
      if (typeof updates.superAdmin === 'boolean') {
        merged.role = updates.superAdmin ? 'Super Admin' : 'Staff';
      }
      return merged;
    }
    return acc;
  });

  saveStaffAccounts(updated);
  return updated;
}

export function addStaffAccount({ email, name, role = 'Staff', superAdmin = false, deskAccess = true, coordinatorAccess = false }) {
  const accounts = getStaffAccounts();
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!cleanEmail) return accounts;

  const existing = accounts.find((a) => a.email.toLowerCase() === cleanEmail);
  if (existing) {
    return updateStaffAccount(cleanEmail, { active: true, superAdmin, deskAccess, coordinatorAccess, role: superAdmin ? 'Super Admin' : role });
  }

  const newAcc = {
    email: cleanEmail,
    name: name || cleanEmail.split('@')[0],
    role: superAdmin ? 'Super Admin' : role,
    superAdmin: Boolean(superAdmin),
    deskAccess: Boolean(deskAccess),
    coordinatorAccess: Boolean(coordinatorAccess),
    active: true,
  };

  const updated = [...accounts, newAcc];
  saveStaffAccounts(updated);
  return updated;
}

export function deleteStaffAccount(email) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (cleanEmail === MASTER_OWNER_EMAIL.toLowerCase()) return getStaffAccounts();

  const accounts = getStaffAccounts();
  const filtered = accounts.filter((a) => a.email.toLowerCase() !== cleanEmail);
  saveStaffAccounts(filtered);
  return filtered;
}

/** Check if email exists in staff accounts and is marked inactive/revoked */
export function isStaffAccountRevoked(email) {
  if (!email) return false;
  const clean = String(email).trim().toLowerCase();
  if (BANNED_EMAILS.some((b) => b.toLowerCase() === clean)) return false;
  if (clean === MASTER_OWNER_EMAIL.toLowerCase()) return false;
  const acc = getStaffAccount(clean);
  if (acc && acc.active === false) return true;
  return false;
}

/** Check if email is active and has superAdmin permission */
export function checkIsSuperAdmin(email) {
  if (!email) return false;
  const clean = String(email).trim().toLowerCase();
  if (BANNED_EMAILS.some((b) => b.toLowerCase() === clean)) return false;
  if (clean === MASTER_OWNER_EMAIL.toLowerCase()) return true;

  const acc = getStaffAccount(clean);
  if (acc) {
    return Boolean(acc.active && acc.superAdmin);
  }
  const def = DEFAULT_ACCOUNTS.find((a) => a.email.toLowerCase() === clean);
  if (def && def.superAdmin && def.active) return true;
  return false;
}

/** Check if email is active and has Desk access */
export function checkHasDeskAccess(email) {
  if (!email) return false;
  const clean = String(email).trim().toLowerCase();
  if (BANNED_EMAILS.some((b) => b.toLowerCase() === clean)) return false;
  if (clean === MASTER_OWNER_EMAIL.toLowerCase()) return true;

  const acc = getStaffAccount(clean);
  if (acc) {
    return Boolean(acc.active && acc.deskAccess);
  }
  const def = DEFAULT_ACCOUNTS.find((a) => a.email.toLowerCase() === clean);
  if (def && def.deskAccess && def.active) return true;
  return false;
}

/** Check if email is active and has Coordinator Hub access */
export function checkHasCoordinatorAccess(email) {
  if (!email) return false;
  const clean = String(email).trim().toLowerCase();
  if (BANNED_EMAILS.some((b) => b.toLowerCase() === clean)) return false;
  if (clean === MASTER_OWNER_EMAIL.toLowerCase()) return true;

  const acc = getStaffAccount(clean);
  if (acc) {
    return Boolean(acc.active && acc.coordinatorAccess);
  }
  const def = DEFAULT_ACCOUNTS.find((a) => a.email.toLowerCase() === clean);
  if (def && def.coordinatorAccess && def.active) return true;
  return false;
}
