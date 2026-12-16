/**
 * Firestore-backed store for the catalog controls: which products are hidden
 * and which the owner has edited.
 *
 * Why this exists
 * ---------------
 * These two sets of data used to live in JSON files that a local Vite dev-server
 * wrote to disk. That worked on the owner's laptop and nowhere else: the write
 * endpoint does not exist in a production build, so on the deployed site the
 * Cleanup panel and the product editor were simply unavailable.
 *
 * Firestore fixes both problems at once:
 *   - the data is shared, so an edit made anywhere shows up everywhere;
 *   - the security rules ARE the backend, so no write endpoint needs to be
 *     exposed on the public site and no server-side token verification has to
 *     be deployed alongside it.
 *
 * Read access is public on purpose - the storefront has to apply the hidden and
 * edited state before anyone sees a price, and that data is not secret (it is
 * in the shipped bundle anyway). WRITE access is restricted by firestore.rules
 * to the allowlisted accounts.
 */

import { doc, getDoc, setDoc } from 'firebase/firestore';
import { db } from '../firebase';

const COLLECTION = 'catalogControls';
const BLOCKLIST_DOC = 'blocklist';
const OVERRIDES_DOC = 'overrides';


/**
 * Firestore documents are capped at ~1 MiB and the blocklist is small, but a
 * future owner could add enough products to approach it. Guard rather than
 * let a write fail with an opaque permission/quota error.
 */
const MAX_BYTES = 900 * 1024;
const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes cache to prevent hammering Firestore on traffic spikes

function getCached(key) {
  try {
    const raw = sessionStorage.getItem(`etd_cache_${key}`);
    if (!raw) return null;
    const { timestamp, data } = JSON.parse(raw);
    if (Date.now() - timestamp < CACHE_TTL_MS && data) {
      return data;
    }
  } catch {
    // sessionStorage might be restricted
  }
  return null;
}

function setCached(key, data) {
  try {
    sessionStorage.setItem(`etd_cache_${key}`, JSON.stringify({ timestamp: Date.now(), data }));
  } catch {
    // ignore
  }
}

function clearControlsCache() {
  try {
    sessionStorage.removeItem(`etd_cache_${BLOCKLIST_DOC}`);
    sessionStorage.removeItem(`etd_cache_${OVERRIDES_DOC}`);
  } catch {
    // ignore
  }
}

async function fromCloud(path, timeoutMs) {
  const read = getDoc(doc(db, COLLECTION, path)).then((snap) =>
    snap.exists() ? snap.data() : null
  );
  if (!timeoutMs) return read;
  // Storefront-only: an unreachable Firestore (offline, blocked network) can
  // hold a getDoc open for many seconds, and the whole catalog waited on it.
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out after ${timeoutMs}ms`)), timeoutMs);
  });
  try {
    return await Promise.race([read, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

async function fromBundled(path) {
  try {
    const resp = await fetch(`/data/${path}.json`, { cache: 'no-store' });
    if (!resp.ok) return null;
    return await resp.json();
  } catch {
    return null;
  }
}

/**
 * Read the hidden-products list: Firestore first, then the file bundled with the
 * build.
 *
 * The fallback matters more than it looks. Firestore starts empty, so on the
 * very first visit after this ships the cloud copy has nothing in it - and the
 * 200+ products already hidden live in the bundled file. Without this, the first
 * "hide" would read an empty list, append one item and write that back,
 * silently un-hiding everything else. Returning the *effective* list means a
 * write always carries the full state forward.
 *
 * `cloudTimeoutMs` is for the storefront only. Callers that read in order to
 * write (admin panel, product editor) must NOT pass it: they need the real
 * cloud state, never a bundled stand-in.
 */
export async function loadBlocklist({ cloudTimeoutMs } = {}) {
  // Storefront reads check the short-term cache first to withstand traffic surges
  if (cloudTimeoutMs) {
    const cached = getCached(BLOCKLIST_DOC);
    if (cached) return cached;
  }

  let bundled = null;
  // Start the bundled read now so a cloud miss costs no extra round trip.
  const bundledPromise = fromBundled(BLOCKLIST_DOC);
  let cloud = null;
  try {
    cloud = await fromCloud(BLOCKLIST_DOC, cloudTimeoutMs);
    // An empty cloud list is indistinguishable from "never initialised" and
    // would silently un-hide every product in the bundled file. Treat it as
    // missing so the storefront can never regress to showing everything.
    if (cloud && Array.isArray(cloud.items) && cloud.items.length) {
      bundled = await bundledPromise;

      // Merge by id rather than letting the cloud list replace the bundled one.
      const merged = new Map();
      for (const item of bundled?.items ?? []) {
        if (item && item.id) merged.set(item.id, item);
      }
      // Cloud wins per id: it carries the most recent reason and date.
      for (const item of cloud.items) {
        if (item && item.id) merged.set(item.id, item);
      }
      const result = { items: [...merged.values()], source: 'firestore' };
      if (cloudTimeoutMs) setCached(BLOCKLIST_DOC, result);
      return result;
    }
    if (cloud && Array.isArray(cloud.items)) {
      console.warn('[catalogControls] blocklist doc exists but is empty - using bundled');
    }
  } catch (err) {
    console.warn('[catalogControls] blocklist cloud read failed:', err?.message);
  }
  bundled = bundled ?? (await bundledPromise);
  const items = bundled && Array.isArray(bundled.items) ? bundled.items : [];
  const fallbackResult = { items, source: bundled ? 'bundled' : 'none' };
  if (cloudTimeoutMs) setCached(BLOCKLIST_DOC, fallbackResult);
  return fallbackResult;
}

/** Read the owner's edits and added products: cloud layered over the bundled file. */
export async function loadOverrides({ cloudTimeoutMs } = {}) {
  // Storefront reads check the short-term cache first to withstand traffic surges
  if (cloudTimeoutMs) {
    const cached = getCached(OVERRIDES_DOC);
    if (cached) return cached;
  }

  const pick = (d) => ({
    products: d?.products && typeof d.products === 'object' ? d.products : {},
    additions: d?.additions && typeof d.additions === 'object' ? d.additions : {},
  });
  // The bundled file is always read: it is the seed the cloud doc was built
  // from, and the only place a product that predates Firestore still lives.
  // Fetched once, in parallel with the cloud read.
  const cloudPromise = fromCloud(OVERRIDES_DOC, cloudTimeoutMs);
  cloudPromise.catch(() => {}); // handled below; avoid an unhandled-rejection warning
  const bundledRaw = await fromBundled(OVERRIDES_DOC);
  const bundled = pick(bundledRaw);
  // Older bundled files called the edit map "products"; newer ones "edits".
  const bundledEdits = bundledRaw?.edits;
  if (bundledEdits && typeof bundledEdits === 'object' && !Object.keys(bundled.products).length) {
    bundled.products = bundledEdits;
  }

  let cloud = null;
  try {
    cloud = await cloudPromise;
  } catch (err) {
    console.warn('[catalogControls] overrides cloud read failed:', err?.message);
  }
  if (!cloud) {
    const fallbackResult = { ...bundled, source: 'bundled' };
    if (cloudTimeoutMs) setCached(OVERRIDES_DOC, fallbackResult);
    return fallbackResult;
  }

  // Once a cloud doc exists it wins wholesale, so a doc written without the
  // "additions" field would hide every bundled owner-added product forever,
  // with no later write able to recover them. Fall back per section, so an
  // empty or absent section can never silently drop real products.
  //
  // PER-ID, NOT PER-SECTION. A section-level fallback was still too coarse:
  // once the cloud held ANY addition, every bundled addition was discarded
  // wholesale. Editing product_overrides.json then changed nothing at all, and
  // the storefront kept showing the stale cloud price - the "I edited it but
  // the main site did not change" report. Cloud is an overlay: each id it
  // mentions wins, every id only it knows about is kept. Per-id field merge so
  // a cloud record missing one field does not blank it out.
  const mergeSection = (section) => {
    const cloudSection =
      cloud[section] && typeof cloud[section] === 'object' ? cloud[section] : {};
    const bundledSection = bundled[section];
    const out = { ...bundledSection };
    for (const [id, rec] of Object.entries(cloudSection)) {
      out[id] =
        out[id] && typeof out[id] === 'object' && rec && typeof rec === 'object'
          ? { ...out[id], ...rec }
          : rec;
    }
    return out;
  };

  const result = {
    products: mergeSection('products'),
    additions: mergeSection('additions'),
    source: 'firestore',
  };
  if (cloudTimeoutMs) setCached(OVERRIDES_DOC, result);
  return result;
}

/** Build a Firebase-friendly copy: strip undefined and non-plain values. */
function sanitise(value) {
  const out = Array.isArray(value) ? [] : {};
  for (const [key, val] of Object.entries(value)) {
    if (val === undefined || val === null) continue;
    if (typeof val === 'object') out[key] = sanitise(val);
    else if (['string', 'number', 'boolean'].includes(typeof val)) out[key] = val;
  }
  return out;
}

/** Persist the hidden-products list. Throws on permission/size failure. */
export async function saveBlocklist(items) {
  const payload = { items: sanitise(items || []) };
  const size = new Blob([JSON.stringify(payload)]).size;
  if (size > MAX_BYTES) {
    throw new Error(`blocklist is ${Math.round(size / 1024)} KB - too large to store`);
  }
  await setDoc(doc(db, COLLECTION, BLOCKLIST_DOC), payload, { merge: true });
  clearControlsCache();
  return payload.items.length;
}

/** Persist the owner's edits and additions. Throws on failure. */
export async function saveOverrides({ products, additions }) {
  // Only sections that actually hold something are written. With merge:true an
  // empty map would still overwrite a populated one, which is how the
  // additions field got wiped and an owner-added product silently vanished
  // from the storefront.
  const payload = {};
  if (products && Object.keys(products).length) payload.products = sanitise(products);
  if (additions && Object.keys(additions).length) payload.additions = sanitise(additions);
  if (!Object.keys(payload).length) {
    // Deliberately a no-op rather than an empty write: "nothing to save" must
    // never mean "erase everything that was there".
    return 0;
  }
  const size = new Blob([JSON.stringify(payload)]).size;
  if (size > MAX_BYTES) {
    throw new Error(`product edits are ${Math.round(size / 1024)} KB - too large to store`);
  }
  await setDoc(doc(db, COLLECTION, OVERRIDES_DOC), payload, { merge: true });
  clearControlsCache();
  return Object.keys(payload.products || {}).length + Object.keys(payload.additions || {}).length;
}
