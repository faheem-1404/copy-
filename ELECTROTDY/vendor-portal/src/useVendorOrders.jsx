import { db, collection, query, orderBy, limit, getDocs, doc, getDoc, onSnapshot } from './firebase';

// Haversine distance calculation (km)
function calculateDistanceKm(lat1, lng1, lat2, lng2) {
  if (!lat1 || !lng1 || !lat2 || !lng2) return Infinity;
  const R = 6371;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.asin(Math.sqrt(a));
  return R * c;
}

/** Firestore Timestamp / Date / number / string → epoch ms (0 when unknown). */
export function toMillis(value) {
  if (!value) return 0;
  if (typeof value.toMillis === 'function') return value.toMillis();
  if (value instanceof Date) return value.getTime();
  const n = Number(value);
  if (Number.isFinite(n) && value?.seconds !== undefined) return n * 1000;
  const d = new Date(value);
  return isNaN(d.getTime()) ? 0 : d.getTime();
}

async function loadVendorProfile(vendorUid) {
  const ref = doc(db, 'vendors', vendorUid);
  const snap = await getDoc(ref);
  return snap.exists() ? snap.data() : null;
}

const STATUS_ORDER = { pending: 0, ready_for_shipment: 1, completed: 2 };

function decorate(ord) {
  return {
    ...ord,
    displayDistance: '—',
    vendorNotes: ord.vendorNotes || '',
    vendorStatus: ord.vendorStatus || 'pending',
  };
}

function sortBoard(list) {
  return [...list].sort((a, b) => {
    const aOrder = STATUS_ORDER[a.vendorStatus] ?? 99;
    const bOrder = STATUS_ORDER[b.vendorStatus] ?? 99;
    if (aOrder !== bOrder) return aOrder - bOrder;
    return toMillis(b.createdAt) - toMillis(a.createdAt);
  });
}

function docList(snap) {
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

/**
 * Realtime board: single onSnapshot on the newest 200 orders, filtered to
 * orders that are unassigned or assigned to this vendor.
 */
function subscribeVendorOrders(vendor, onLoad, onErr) {
  const vendorUid = typeof vendor === 'string' ? vendor : vendor?.uid;
  const vendorEmail = (typeof vendor === 'object' ? vendor?.email : '')?.trim()?.toLowerCase();
  const q = query(collection(db, 'orders'), orderBy('createdAt', 'desc'), limit(200));
  return onSnapshot(
    q,
    (snap) => {
      const mine = docList(snap)
        .filter((ord) => {
          const assigned = (ord.vendorAssignedEmail || ord.vendorEmail || '').trim().toLowerCase();
          if (assigned) {
            if (vendorEmail && assigned === vendorEmail) return true;
            // Admin/owners can monitor all orders
            if (['faheemabd1404@gmail.com', 'faheemofficial1404@gmail.com', 'zyphravision@gmail.com'].includes(vendorEmail)) {
              return true;
            }
            return false;
          }
          return !ord.vendorId || ord.vendorId === vendorUid;
        })
        .map(decorate);
      onLoad(sortBoard(mine));
    },
    onErr
  );
}

/** One-shot fetch (kept for manual refresh / offline fallback). */
async function loadVendorOrders(vendor) {
  const vendorUid = typeof vendor === 'string' ? vendor : vendor?.uid;
  const vendorEmail = (typeof vendor === 'object' ? vendor?.email : '')?.trim()?.toLowerCase();
  const q = query(collection(db, 'orders'), orderBy('createdAt', 'desc'), limit(200));
  const snap = await getDocs(q);
  const mine = docList(snap)
    .filter((ord) => {
      const assigned = (ord.vendorAssignedEmail || ord.vendorEmail || '').trim().toLowerCase();
      if (assigned) {
        if (vendorEmail && assigned === vendorEmail) return true;
        if (['faheemabd1404@gmail.com', 'faheemofficial1404@gmail.com', 'zyphravision@gmail.com'].includes(vendorEmail)) {
          return true;
        }
        return false;
      }
      return !ord.vendorId || ord.vendorId === vendorUid;
    })
    .map(decorate);
  return sortBoard(mine);
}

export { subscribeVendorOrders, loadVendorOrders, calculateDistanceKm, loadVendorProfile };
