/**
 * The checkout page opens in a separate browser tab, which means it gets a fresh
 * JS context and cannot see the catalog page's React state. The cart therefore
 * has to live in localStorage so the new tab can hydrate from it.
 *
 * Only the fields checkout needs are persisted, to keep the payload small.
 */

const CART_KEY = 'etd_cart_v1';

// Fields the checkout page renders. Everything else is dropped on persist.
const PERSISTED_FIELDS = [
  'id',
  'name',
  'price',
  'regularPrice',
  'image',
  'category',
  'inStock',
  'isPreorder',
  'isBundle',
  'fulfilmentModel',
  'preorderLabel',
  'productType',
];

const BOOLEAN_FIELDS = new Set(['inStock', 'isPreorder', 'isBundle']);
const NUMBER_FIELDS = new Set(['regularPrice']);

function sanitizeItem(item) {
  if (!item || typeof item !== 'object') return null;
  const id = item.id ?? item.sourceId;
  if (id === undefined || id === null || id === '') return null;

  const qty = Number(item.qty);
  const safeQty = Number.isFinite(qty) && qty > 0 ? Math.floor(qty) : 1;

  const clean = {};
  for (const field of PERSISTED_FIELDS) {
    const value = item[field];
    if (value === undefined || value === null) continue;
    if (BOOLEAN_FIELDS.has(field)) {
      // Keep booleans as real booleans — stringifying would make false truthy.
      clean[field] = value === true || value === 'true';
    } else if (NUMBER_FIELDS.has(field)) {
      const n = Number(value);
      if (Number.isFinite(n) && n > 0) clean[field] = n;
    } else {
      clean[field] = typeof value === 'string' ? value : String(value);
    }
  }
  clean.id = String(id);
  clean.price = Number(item.price) || 0;
  clean.qty = safeQty;
  return clean;
}

export function loadCart() {
  try {
    const raw = window.localStorage.getItem(CART_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];

    // Merge duplicate ids so qty is not lost across writes.
    const byId = new Map();
    for (const item of parsed) {
      const clean = sanitizeItem(item);
      if (!clean) continue;
      const existing = byId.get(clean.id);
      if (existing) {
        existing.qty += clean.qty;
        existing.price = clean.price || existing.price;
      } else {
        byId.set(clean.id, clean);
      }
    }
    return Array.from(byId.values());
  } catch (err) {
    console.warn('Cart read failed; starting empty.', err);
    return [];
  }
}

export function saveCart(items) {
  try {
    const clean = (Array.isArray(items) ? items : []).map(sanitizeItem).filter(Boolean);
    window.localStorage.setItem(CART_KEY, JSON.stringify(clean));
    return clean;
  } catch (err) {
    console.warn('Cart write failed.', err);
    return [];
  }
}

export function clearCart() {
  try {
    window.localStorage.removeItem(CART_KEY);
  } catch (err) {
    console.warn('Cart clear failed.', err);
  }
}

/**
 * Fires when *another* tab mutates the cart, letting the checkout tab live-update.
 */
export function subscribeToCartChanges(handler) {
  const onStorage = (event) => {
    if (event.key !== CART_KEY) return;
    handler(loadCart());
  };
  window.addEventListener('storage', onStorage);
  return () => window.removeEventListener('storage', onStorage);
}