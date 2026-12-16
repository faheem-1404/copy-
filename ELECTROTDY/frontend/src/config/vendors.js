/**
 * ELECTRODY Vendor Management & Dispatch Configuration
 * Managed by faheemabd1404@gmail.com via Staff Permissions & Access Control
 *
 * Tracks all authorized suppliers/vendors, their contact details, dispatch hubs,
 * and which vendor is currently designated as the Primary Vendor to receive
 * upcoming customer orders.
 */

import { doc, setDoc, onSnapshot } from 'firebase/firestore';
import { db } from '../firebase';
import { BANNED_EMAILS } from '../utils/accessControl';

export function sanitizeVendors(list) {
  if (!Array.isArray(list)) return [];
  return list.filter((v) => {
    if (!v || !v.email) return false;
    const clean = String(v.email).trim().toLowerCase();
    return !BANNED_EMAILS.some((b) => b.toLowerCase() === clean);
  });
}

export const VENDOR_STORAGE_KEY = 'electrody_vendor_list_v2';
export const VENDOR_EVENT_KEY = 'electrody_vendors_changed';
export const VENDOR_CHANNEL_KEY = 'electrody_vendors_channel';

// Purge legacy storage
if (typeof window !== 'undefined') {
  try {
    localStorage.removeItem('electrody_vendor_list');
    localStorage.removeItem('electrody_vendor_list_v1');
  } catch {}
}

export const DEFAULT_VENDORS = [
  {
    email: 'manansurana2503@gmail.com',
    name: 'Manan Surana',
    company: 'Primary Component Partner',
    phone: '+91 98400 00000',
    location: 'Chennai Hub',
    isPrimary: true,
    active: true,
    notes: 'Primary active vendor receiving upcoming customer orders and packing requests.',
    createdAt: '2026-11-28',
  },
  {
    email: 'faheemabd1404@gmail.com',
    name: 'Faheem (Owner)',
    company: 'ELECTRODY Central',
    phone: '+91 88254 71588',
    location: 'Chennai, Tamil Nadu',
    isPrimary: false,
    active: true,
    notes: 'Master administrator supervisor account with full audit access.',
    createdAt: '2026-10-01',
  },
];

let inMemoryVendors = null;

let vendorBroadcast = null;
if (typeof window !== 'undefined' && typeof window.BroadcastChannel === 'function') {
  try {
    vendorBroadcast = new BroadcastChannel(VENDOR_CHANNEL_KEY);
    vendorBroadcast.onmessage = (e) => {
      if (e?.data?.type === 'VENDORS_SYNC' && Array.isArray(e.data.vendors)) {
        inMemoryVendors = e.data.vendors;
        try {
          localStorage.setItem(VENDOR_STORAGE_KEY, JSON.stringify(e.data.vendors));
        } catch {}
        window.dispatchEvent(new Event(VENDOR_EVENT_KEY));
      }
    };
  } catch {}
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === VENDOR_STORAGE_KEY && e.newValue) {
      try {
        const parsed = JSON.parse(e.newValue);
        if (Array.isArray(parsed)) {
          inMemoryVendors = parsed;
          window.dispatchEvent(new Event(VENDOR_EVENT_KEY));
        }
      } catch {}
    }
  });

  // Real-time listener for Firestore catalogControls/overrides (field: vendors)
  try {
    onSnapshot(doc(db, 'catalogControls', 'overrides'), (snap) => {
      if (snap.exists()) {
        const body = snap.data();
        if (body && Array.isArray(body.vendors) && body.vendors.length > 0) {
          const sanitized = sanitizeVendors(body.vendors);
          const hadBanned = body.vendors.length !== sanitized.length;
          inMemoryVendors = sanitized;
          try {
            localStorage.setItem(VENDOR_STORAGE_KEY, JSON.stringify(sanitized));
          } catch {}
          window.dispatchEvent(new Event(VENDOR_EVENT_KEY));

          if (hadBanned) {
            setDoc(
              doc(db, 'catalogControls', 'overrides'),
              { vendors: sanitized, vendorsUpdated: new Date().toISOString() },
              { merge: true }
            ).catch(() => {});
          }
        }
      }
    }, () => {});
  } catch {}

  // Also listen to catalogControls/vendors
  try {
    onSnapshot(doc(db, 'catalogControls', 'vendors'), (snap) => {
      if (snap.exists()) {
        const body = snap.data();
        if (body && Array.isArray(body.vendors) && body.vendors.length > 0) {
          const sanitized = sanitizeVendors(body.vendors);
          const hadBanned = body.vendors.length !== sanitized.length;
          inMemoryVendors = sanitized;
          try {
            localStorage.setItem(VENDOR_STORAGE_KEY, JSON.stringify(sanitized));
          } catch {}
          window.dispatchEvent(new Event(VENDOR_EVENT_KEY));

          if (hadBanned) {
            setDoc(
              doc(db, 'catalogControls', 'vendors'),
              { vendors: sanitized, updated: new Date().toISOString() },
              { merge: true }
            ).catch(() => {});
          }
        }
      }
    }, () => {});
  } catch {}

  // Fetch baseline vendors from static json
  const syncVendorsFromServer = async () => {
    try {
      const resp = await fetch('/data/vendors.json', { cache: 'no-store' });
      if (resp.ok) {
        const body = await resp.json();
        if (body && Array.isArray(body.vendors) && body.vendors.length > 0) {
          const sanitizedServer = sanitizeVendors(body.vendors);
          const raw = localStorage.getItem(VENDOR_STORAGE_KEY);
          if (!raw) {
            inMemoryVendors = sanitizedServer;
            localStorage.setItem(VENDOR_STORAGE_KEY, JSON.stringify(sanitizedServer));
            window.dispatchEvent(new Event(VENDOR_EVENT_KEY));
          } else {
            try {
              const parsed = sanitizeVendors(JSON.parse(raw));
              if (Array.isArray(parsed)) {
                let updated = false;
                sanitizedServer.forEach((sv) => {
                  if (!parsed.some((v) => v.email.toLowerCase() === sv.email.toLowerCase())) {
                    parsed.push(sv);
                    updated = true;
                  }
                });
                if (updated) {
                  inMemoryVendors = parsed;
                  localStorage.setItem(VENDOR_STORAGE_KEY, JSON.stringify(parsed));
                  window.dispatchEvent(new Event(VENDOR_EVENT_KEY));
                }
              }
            } catch {}
          }
        }
      }
    } catch {}
  };
  syncVendorsFromServer();
}

export function getVendorList() {
  if (inMemoryVendors && Array.isArray(inMemoryVendors) && inMemoryVendors.length > 0) {
    inMemoryVendors = sanitizeVendors(inMemoryVendors);
    return inMemoryVendors;
  }
  try {
    const raw = typeof window !== 'undefined' ? localStorage.getItem(VENDOR_STORAGE_KEY) : null;
    if (!raw) {
      const sanitizedDef = sanitizeVendors(DEFAULT_VENDORS);
      if (typeof window !== 'undefined') {
        localStorage.setItem(VENDOR_STORAGE_KEY, JSON.stringify(sanitizedDef));
      }
      inMemoryVendors = sanitizedDef;
      return sanitizedDef;
    }
    const parsed = sanitizeVendors(JSON.parse(raw));
    if (Array.isArray(parsed) && parsed.length > 0) {
      let modified = false;
      sanitizeVendors(DEFAULT_VENDORS).forEach((dv) => {
        if (!parsed.some((v) => v.email.toLowerCase() === dv.email.toLowerCase())) {
          parsed.push({ ...dv });
          modified = true;
        }
      });
      if (modified && typeof window !== 'undefined') {
        localStorage.setItem(VENDOR_STORAGE_KEY, JSON.stringify(parsed));
      }
      inMemoryVendors = sanitizeVendors(parsed);
      return inMemoryVendors;
    }
  } catch {}
  inMemoryVendors = sanitizeVendors(DEFAULT_VENDORS);
  return inMemoryVendors;
}

export function saveVendorList(vendors) {
  const sanitized = sanitizeVendors(vendors);
  inMemoryVendors = sanitized;
  try {
    if (typeof window !== 'undefined') {
      localStorage.setItem(VENDOR_STORAGE_KEY, JSON.stringify(sanitized));
      window.dispatchEvent(new Event(VENDOR_EVENT_KEY));
      if (vendorBroadcast) {
        vendorBroadcast.postMessage({ type: 'VENDORS_SYNC', vendors: sanitized });
      }
    }
  } catch (e) {
    console.error('[Vendors] Error saving vendor list:', e);
  }

  // Push to local server endpoint if available
  if (typeof fetch === 'function') {
    fetch('/api/admin/vendors', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ vendors: sanitized }),
    }).catch(() => {});
  }

  // Sync to Firestore catalogControls/overrides (field: vendors)
  try {
    setDoc(
      doc(db, 'catalogControls', 'overrides'),
      { vendors, vendorsUpdated: new Date().toISOString() },
      { merge: true }
    ).catch(() => {});
  } catch {}

  // Sync to Firestore catalogControls/vendors
  try {
    setDoc(
      doc(db, 'catalogControls', 'vendors'),
      { vendors, updated: new Date().toISOString() },
      { merge: true }
    ).catch(() => {});
  } catch {}
}

export function updateVendor(email, updates) {
  const list = getVendorList();
  const cleanEmail = String(email || '').trim().toLowerCase();
  const updated = list.map((v) => {
    if (v.email.toLowerCase() === cleanEmail) {
      return { ...v, ...updates };
    }
    // If setting a new primary vendor, remove primary flag from others
    if (updates.isPrimary === true && v.email.toLowerCase() !== cleanEmail) {
      return { ...v, isPrimary: false };
    }
    return v;
  });
  saveVendorList(updated);
  return updated;
}

export function addVendor(vendorData) {
  const list = getVendorList();
  const cleanEmail = String(vendorData.email || '').trim().toLowerCase();
  if (!cleanEmail) return list;

  const existing = list.find((v) => v.email.toLowerCase() === cleanEmail);
  if (existing) {
    return updateVendor(cleanEmail, vendorData);
  }

  const newVendor = {
    email: cleanEmail,
    name: vendorData.name || cleanEmail.split('@')[0],
    company: vendorData.company || 'Component Partner',
    phone: vendorData.phone || '',
    location: vendorData.location || 'Hub Location',
    isPrimary: Boolean(vendorData.isPrimary),
    active: vendorData.active !== false,
    notes: vendorData.notes || '',
    createdAt: new Date().toISOString().split('T')[0],
  };

  let updated = [...list, newVendor];
  if (newVendor.isPrimary) {
    updated = updated.map((v) => (v.email.toLowerCase() === cleanEmail ? v : { ...v, isPrimary: false }));
  }
  saveVendorList(updated);
  return updated;
}

export function deleteVendor(email) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  // Protect master owner
  if (cleanEmail === 'faheemabd1404@gmail.com') return getVendorList();

  const list = getVendorList();
  const filtered = list.filter((v) => v.email.toLowerCase() !== cleanEmail);
  // Ensure there is at least one primary vendor remaining
  if (filtered.length > 0 && !filtered.some((v) => v.isPrimary)) {
    filtered[0].isPrimary = true;
  }
  saveVendorList(filtered);
  return filtered;
}

export function toggleVendorActive(email) {
  const list = getVendorList();
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (cleanEmail === 'faheemabd1404@gmail.com') return list;

  const target = list.find((v) => v.email.toLowerCase() === cleanEmail);
  if (!target) return list;
  const newActive = target.active === false ? true : false;
  return updateVendor(cleanEmail, { active: newActive });
}

export function setPrimaryVendor(email) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  const list = getVendorList();
  const updated = list.map((v) => ({
    ...v,
    isPrimary: v.email.toLowerCase() === cleanEmail,
  }));
  saveVendorList(updated);
  return updated;
}

/** Returns the active primary vendor designated to receive incoming orders */
export function getPrimaryVendor() {
  const list = getVendorList();
  const primary = list.find((v) => v.isPrimary && v.active !== false);
  if (primary) return primary;
  const firstActive = list.find((v) => v.active !== false);
  return firstActive || DEFAULT_VENDORS[0];
}

/** Check if email is an approved active vendor */
export function isApprovedVendorEmail(email) {
  if (!email || typeof email !== 'string') return false;
  const clean = email.trim().toLowerCase();
  const list = getVendorList();
  return list.some((v) => v.email.toLowerCase() === clean && v.active !== false);
}
