/**
 * Campus Partner & College Coordinator Configuration
 *
 * Each campus coordinator is mapped to their Google Auth email and their assigned
 * promo code(s). When an order is placed using their promo code, the coordinator
 * earns a 5% commission on the payment total.
 */

export const SUPER_ADMIN_EMAILS = [
  'faheemabd1404@gmail.com',
  'faheemofficial1404@gmail.com',
  'electrotdy@gmail.com',
];

export const COORDINATOR_LIST = [
  {
    email: 'frolicky2411@gmail.com',
    name: 'Jagadheshvar',
    role: 'VIT Hostel Coordinator',
    college: 'VIT Chennai Campus',
    shortCollege: 'VIT Chennai',
    promoCode: 'VIT001',
    promoCodes: ['VIT001'],
    commissionRate: 0.05,
    phone: '+91 733 903 0668',
  },
  {
    email: 'sscdoesbeatbox@gmail.com',
    name: 'Saicharan',
    role: 'Velammal I-Tech Coordinator',
    college: 'Velammal Institute of Technology & Engineering College',
    shortCollege: 'Velammal I-Tech',
    promoCode: 'VEL001',
    promoCodes: ['VEL001', 'VITEC001'],
    commissionRate: 0.05,
    phone: '+91 73581 95193',
  },
  {
    email: 'cshaarish@gmail.com',
    name: 'Haarish',
    role: 'Sri Sairam Coordinator',
    college: 'Sri Sairam Engineering College',
    shortCollege: 'Sri Sairam',
    promoCode: 'SAI001',
    promoCodes: ['SAI001'],
    commissionRate: 0.05,
    phone: '+91 73588 34639',
  },
  {
    email: 'rithishgr8@gmail.com',
    name: 'Rithish',
    role: 'SRM VEC Coordinator',
    college: 'SRM Institute of Science and Technology, Velachery (SRM VEC)',
    shortCollege: 'SRM VEC',
    promoCode: 'SRMV001',
    promoCodes: ['SRMV001'],
    commissionRate: 0.05,
    phone: '+91 93427 45600',
  },
  {
    email: 'ramankandhan11@gmail.com',
    name: 'Raman Kandhan',
    role: 'CIT Coordinator',
    college: 'Chennai Institute of Technology',
    shortCollege: 'CIT Chennai',
    promoCode: 'RAMAN11',
    promoCodes: ['RAMAN11', 'CIT001'],
    commissionRate: 0.05,
    phone: '+91 98400 00000',
  },
  {
    email: 'sivaneshgnanasekar183@gmail.com',
    name: 'Sivanesh',
    role: 'SRM EEC Coordinator',
    college: 'SRM Easwari Engineering College',
    shortCollege: 'SRM Easwari',
    promoCode: 'SRME001',
    promoCodes: ['SRME001'],
    commissionRate: 0.05,
    phone: '+91 72004 01913',
  },
  {
    email: 'naveensrinath.s14@gmail.com',
    name: 'Naveen',
    role: 'Saveetha Engineering Coordinator',
    college: 'Saveetha Engineering College',
    shortCollege: 'Saveetha',
    promoCode: 'SAV001',
    promoCodes: ['SAV001'],
    commissionRate: 0.05,
    phone: '+91 95000 00000',
  },
  {
    email: 'adithiayamurugan@gmail.com',
    name: 'Adithiaya',
    role: 'Campus Coordinator',
    college: 'CHECK001',
    shortCollege: 'CHECK001',
    promoCode: 'CHECK001',
    promoCodes: ['CHECK001'],
    commissionRate: 0.05,
    phone: '',
  },
  {
    email: 'faheemabd1404@gmail.com',
    name: 'Faheem Abdullah',
    role: 'Central Desk & Founder',
    college: 'ELECTRODY Central Campus Network',
    shortCollege: 'Electrody Central',
    promoCode: 'FAHEEM17',
    promoCodes: ['FAHEEM17'],
    commissionRate: 0.05,
    phone: '+91 88254 71588',
  },
  {
    email: 'faheemofficial1404@gmail.com',
    name: 'Faheem Official',
    role: 'Central Desk & Super Admin',
    college: 'ELECTRODY Central Campus Network',
    shortCollege: 'Electrody Central',
    promoCode: 'FAHEEM17',
    promoCodes: ['FAHEEM17'],
    commissionRate: 0.05,
    phone: '+91 88254 71588',
  },
  {
    email: 'hemaxfah@gmail.com',
    name: 'Hemax',
    role: 'Campus Coordinator',
    college: 'Campus Coordinator',
    shortCollege: 'Hemax',
    promoCode: 'HEMAX01',
    promoCodes: ['HEMAX01'],
    commissionRate: 0.05,
    phone: '',
  },
  {
    email: 'zyphravision@gmail.com',
    name: 'Zyphra Vision',
    role: 'Campus Coordinator',
    college: 'Campus Coordinator',
    shortCollege: 'Zyphra',
    promoCode: 'FAHEEM17',
    promoCodes: ['FAHEEM17'],
    commissionRate: 0.05,
    phone: '',
  },
];

/** All college campus partner codes for catalog reference */
export const CAMPUS_CODES_CATALOG = [
  { code: 'AMS001', college: 'Aalim Muhammed Salegh College' },
  { code: 'VIT001', college: 'VIT Chennai Campus' },
  { code: 'CEG001', college: 'College of Engineering Guindy' },
  { code: 'SAV001', college: 'Saveetha Engineering College' },
  { code: 'SRME001', college: 'SRM Easwari Engineering College' },
  { code: 'CRE001', college: 'B.S. Abdur Rahman Crescent Institute' },
  { code: 'CIT001', college: 'Chennai Institute of Technology' },
  { code: 'RAMAN11', college: 'Chennai Institute of Technology (Raman Kandhan)' },
  { code: 'FAHEEM17', college: 'Electrody Central (Faheem Abdullah)' },
  { code: 'JOS001', college: "St. Joseph's College of Engineering" },
  { code: 'PEC001', college: 'Panimalar Engineering College' },
  { code: 'REC001', college: 'Rajalakshmi Engineering College' },
  { code: 'SRMV001', college: 'SRM Institute of Science and Technology, Velachery' },
  { code: 'VEL001', college: 'Velammal Engineering College & I-Tech' },
  { code: 'SAI001', college: 'Sri Sairam Engineering College' },
  { code: 'CHECK001', college: 'CHECK001' },
];

import { checkIsSuperAdmin, getStaffAccount, isStaffAccountRevoked, BANNED_EMAILS } from '../utils/accessControl';
import { doc, setDoc, onSnapshot } from 'firebase/firestore';
import { db } from '../firebase';

export function sanitizeCoordinators(list) {
  if (!Array.isArray(list)) return [];
  return list.filter((c) => {
    if (!c || !c.email) return false;
    const clean = String(c.email).trim().toLowerCase();
    return !BANNED_EMAILS.some((b) => b.toLowerCase() === clean);
  });
}

const COORD_STORAGE_KEY = 'electrody_coordinator_list_v3';
const COORD_EVENT_KEY = 'electrody_coordinators_changed';
const COORD_CHANNEL_KEY = 'electrody_coord_channel';

// Purge legacy storage from earlier builds
if (typeof window !== 'undefined') {
  try {
    localStorage.removeItem('electrody_coordinator_list');
    localStorage.removeItem('electrody_coordinator_list_v2');
  } catch {}
}

let inMemoryCoordinators = null;

let coordBroadcast = null;
if (typeof window !== 'undefined' && typeof window.BroadcastChannel === 'function') {
  try {
    coordBroadcast = new BroadcastChannel(COORD_CHANNEL_KEY);
    coordBroadcast.onmessage = (e) => {
      if (e?.data?.type === 'COORDINATORS_SYNC' && Array.isArray(e.data.coordinators)) {
        inMemoryCoordinators = e.data.coordinators;
        try {
          localStorage.setItem(COORD_STORAGE_KEY, JSON.stringify(e.data.coordinators));
        } catch {}
        window.dispatchEvent(new Event(COORD_EVENT_KEY));
      }
    };
  } catch {}
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === COORD_STORAGE_KEY && e.newValue) {
      try {
        const parsed = JSON.parse(e.newValue);
        if (Array.isArray(parsed)) {
          inMemoryCoordinators = parsed;
          window.dispatchEvent(new Event(COORD_EVENT_KEY));
        }
      } catch {}
    }
  });

  // Live real-time sync from Firestore catalogControls/coordinators and catalogControls/overrides
  try {
    onSnapshot(doc(db, 'catalogControls', 'coordinators'), (snap) => {
      if (snap.exists()) {
        const body = snap.data();
        if (body && Array.isArray(body.coordinators) && body.coordinators.length > 0) {
          const sanitized = sanitizeCoordinators(body.coordinators);
          const hadBanned = body.coordinators.length !== sanitized.length;
          inMemoryCoordinators = sanitized;
          try {
            localStorage.setItem(COORD_STORAGE_KEY, JSON.stringify(sanitized));
          } catch {}
          window.dispatchEvent(new Event(COORD_EVENT_KEY));
          window.dispatchEvent(new Event('electrody_access_changed'));

          if (hadBanned) {
            setDoc(
              doc(db, 'catalogControls', 'coordinators'),
              { coordinators: sanitized, updated: new Date().toISOString() },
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
        if (body && Array.isArray(body.coordinators) && body.coordinators.length > 0) {
          const sanitized = sanitizeCoordinators(body.coordinators);
          const hadBanned = body.coordinators.length !== sanitized.length;
          inMemoryCoordinators = sanitized;
          try {
            localStorage.setItem(COORD_STORAGE_KEY, JSON.stringify(sanitized));
          } catch {}
          window.dispatchEvent(new Event(COORD_EVENT_KEY));
          window.dispatchEvent(new Event('electrody_access_changed'));

          if (hadBanned) {
            setDoc(
              doc(db, 'catalogControls', 'overrides'),
              { coordinators: sanitized, updated: new Date().toISOString() },
              { merge: true }
            ).catch(() => {});
          }
        }
      }
    }, () => {});
  } catch {}

  const syncCoordinatorsFromServer = async () => {
    try {
      const resp = await fetch('/data/coordinators.json', { cache: 'no-store' });
      if (resp.ok) {
        const body = await resp.json();
        if (body && Array.isArray(body.coordinators) && body.coordinators.length > 0) {
          const sanitizedServer = sanitizeCoordinators(body.coordinators);
          const raw = localStorage.getItem(COORD_STORAGE_KEY);
          if (!raw) {
            inMemoryCoordinators = sanitizedServer;
            localStorage.setItem(COORD_STORAGE_KEY, JSON.stringify(sanitizedServer));
            window.dispatchEvent(new Event(COORD_EVENT_KEY));
          } else {
            try {
              const parsed = sanitizeCoordinators(JSON.parse(raw));
              if (Array.isArray(parsed)) {
                let updated = false;
                sanitizedServer.forEach((sc) => {
                  if (!parsed.some((c) => c.email.toLowerCase() === sc.email.toLowerCase())) {
                    parsed.push(sc);
                    updated = true;
                  }
                });
                if (updated) {
                  inMemoryCoordinators = parsed;
                  localStorage.setItem(COORD_STORAGE_KEY, JSON.stringify(parsed));
                  window.dispatchEvent(new Event(COORD_EVENT_KEY));
                }
              }
            } catch {}
          }
        }
      }
    } catch {}
  };
  syncCoordinatorsFromServer();
}

export function getCoordinatorList() {
  if (inMemoryCoordinators && Array.isArray(inMemoryCoordinators) && inMemoryCoordinators.length > 0) {
    inMemoryCoordinators = sanitizeCoordinators(inMemoryCoordinators);
    return inMemoryCoordinators;
  }
  try {
    const raw = typeof window !== 'undefined' ? localStorage.getItem(COORD_STORAGE_KEY) : null;
    if (!raw) {
      const sanitizedDef = sanitizeCoordinators(COORDINATOR_LIST);
      if (typeof window !== 'undefined') {
        localStorage.setItem(COORD_STORAGE_KEY, JSON.stringify(sanitizedDef));
      }
      inMemoryCoordinators = sanitizedDef;
      return sanitizedDef;
    }
    const parsed = sanitizeCoordinators(JSON.parse(raw));
    if (Array.isArray(parsed) && parsed.length > 0) {
      let modified = false;
      sanitizeCoordinators(COORDINATOR_LIST).forEach((c) => {
        if (!parsed.some((p) => p.email.toLowerCase() === c.email.toLowerCase())) {
          parsed.push({ ...c });
          modified = true;
        }
      });
      if (modified && typeof window !== 'undefined') {
        localStorage.setItem(COORD_STORAGE_KEY, JSON.stringify(parsed));
      }
      inMemoryCoordinators = sanitizeCoordinators(parsed);
      return inMemoryCoordinators;
    }
  } catch (e) {}
  inMemoryCoordinators = sanitizeCoordinators(COORDINATOR_LIST);
  return inMemoryCoordinators;
}

export function saveCoordinatorList(coordinators) {
  const sanitized = sanitizeCoordinators(coordinators);
  inMemoryCoordinators = sanitized;
  try {
    if (typeof window !== 'undefined') {
      localStorage.setItem(COORD_STORAGE_KEY, JSON.stringify(sanitized));
      window.dispatchEvent(new Event(COORD_EVENT_KEY));
      window.dispatchEvent(new Event('electrody_access_changed'));
      if (coordBroadcast) {
        coordBroadcast.postMessage({ type: 'COORDINATORS_SYNC', coordinators: sanitized });
      }
    }
  } catch (e) {}

  if (typeof fetch === 'function') {
    fetch('/api/admin/coordinators', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ coordinators: sanitized }),
    }).catch(() => {});
  }

  // Push to Firestore catalogControls/coordinators and catalogControls/overrides
  try {
    setDoc(
      doc(db, 'catalogControls', 'coordinators'),
      { coordinators, updated: new Date().toISOString() },
      { merge: true }
    ).catch(() => {});
  } catch {}

  try {
    setDoc(
      doc(db, 'catalogControls', 'overrides'),
      { coordinators, coordinatorsUpdated: new Date().toISOString() },
      { merge: true }
    ).catch(() => {});
  } catch {}
}

export function updateCoordinator(email, updates) {
  const list = getCoordinatorList();
  const cleanEmail = String(email || '').trim().toLowerCase();
  const updated = list.map((c) => {
    if (c.email.toLowerCase() === cleanEmail) {
      const merged = { ...c, ...updates };
      if (updates.promoCode && !updates.promoCodes) {
        merged.promoCodes = [updates.promoCode];
      }
      return merged;
    }
    return c;
  });
  saveCoordinatorList(updated);
  return updated;
}

export function addCoordinator(coordData) {
  const list = getCoordinatorList();
  const cleanEmail = String(coordData.email || '').trim().toLowerCase();
  if (!cleanEmail) return list;

  const existing = list.find((c) => c.email.toLowerCase() === cleanEmail);
  if (existing) {
    return updateCoordinator(cleanEmail, coordData);
  }

  const promo = (coordData.promoCode || '').trim().toUpperCase();
  const newCoord = {
    email: cleanEmail,
    name: coordData.name || cleanEmail.split('@')[0],
    role: coordData.role || `${coordData.shortCollege || coordData.college || 'Campus'} Coordinator`,
    college: coordData.college || 'Campus Partner',
    shortCollege: coordData.shortCollege || coordData.college || 'Campus Partner',
    promoCode: promo,
    promoCodes: promo ? [promo] : [],
    commissionRate: Number(coordData.commissionRate) || 0.05,
    phone: coordData.phone || '',
    active: true,
  };

  const updated = [newCoord, ...list];
  saveCoordinatorList(updated);
  return updated;
}

export function deleteCoordinator(email) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  const list = getCoordinatorList();
  const filtered = list.filter((c) => c.email.toLowerCase() !== cleanEmail);
  saveCoordinatorList(filtered);
  return filtered;
}

export function toggleCoordinatorActive(email) {
  const list = getCoordinatorList();
  const cleanEmail = String(email || '').trim().toLowerCase();
  const target = list.find((c) => c.email.toLowerCase() === cleanEmail);
  if (!target) return list;
  const newActive = target.active === false ? true : false;
  return updateCoordinator(cleanEmail, { active: newActive });
}

/** Checks if an email is an authorized coordinator */
export function isCoordinatorEmail(email) {
  if (!email || typeof email !== 'string') return false;
  const clean = email.trim().toLowerCase();
  if (typeof window !== 'undefined') {
    const staffAcc = getStaffAccount(clean);
    if (staffAcc) {
      return Boolean(staffAcc.active && staffAcc.coordinatorAccess);
    }
  }
  const list = getCoordinatorList();
  return list.some((c) => c.email.toLowerCase() === clean && c.active !== false);
}

/** Checks if an email is a super admin */
export function isSuperAdminEmail(email) {
  if (!email || typeof email !== 'string') return false;
  const clean = email.trim().toLowerCase();
  if (clean === 'faheemabd1404@gmail.com') return true;
  if (isStaffAccountRevoked(clean)) return false;
  if (typeof window !== 'undefined') {
    const staff = getStaffAccount(clean);
    if (staff) {
      return Boolean(staff.active && staff.superAdmin);
    }
  }
  return SUPER_ADMIN_EMAILS.some((adm) => adm.toLowerCase() === clean);
}

/** Returns coordinator configuration if email matches, or null */
export function getCoordinatorByEmail(email) {
  if (!email || typeof email !== 'string') return null;
  const clean = email.trim().toLowerCase();
  const list = getCoordinatorList();
  return list.find((c) => c.email.toLowerCase() === clean) || null;
}

/** Check if user has access to Coordinator Hub (coordinator or super-admin) */
export function hasCoordinatorAccess(email) {
  if (!email) return false;
  const clean = email.trim().toLowerCase();
  if (clean === 'faheemabd1404@gmail.com') return true;
  if (isStaffAccountRevoked(clean)) return false;
  if (typeof window !== 'undefined') {
    const staffAcc = getStaffAccount(clean);
    if (staffAcc) {
      return Boolean(staffAcc.active && staffAcc.coordinatorAccess);
    }
    return isCoordinatorEmail(clean);
  }
  return isCoordinatorEmail(clean);
}

/**
 * Calculates coordinator commission from total payment (5%)
 * Commission = 5% of Grand Total / Payment Total
 */
export function calculateCommission(paymentTotal, rate = 0.05) {
  const n = Number(paymentTotal);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.round(n * rate * 100) / 100;
}
