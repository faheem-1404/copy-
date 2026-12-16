let cache = null;
let inflight = null;

async function loadMap() {
  if (cache) return cache;
  if (inflight) return inflight;
  inflight = fetch('/data/sku_image_map.json')
    .then((r) => (r.ok ? r.json() : null))
    .then((data) => {
      cache = data && typeof data === 'object' ? data : { bySku: {}, byName: {} };
      if (!cache.bySku) cache.bySku = {};
      if (!cache.byName) cache.byName = {};
      return cache;
    })
    .catch(() => {
      cache = { bySku: {}, byName: {} };
      return cache;
    })
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

export function resolveItemImage(item, map) {
  if (!item) return '';
  if (item.image) return item.image;
  if (!map) return '';
  const sku = String(item.sku || '').trim();
  if (sku && map.bySku[sku]) return map.bySku[sku];
  const name = String(item.name || '').trim().toLowerCase();
  if (name && map.byName[name]) return map.byName[name];
  return '';
}

export function enrichOrderImages(order, map) {
  if (!order || !Array.isArray(order.items) || order.items.length === 0) return order;
  let changed = false;
  const items = order.items.map((it) => {
    if (it.image) return it;
    const image = resolveItemImage(it, map);
    if (!image) return it;
    changed = true;
    return { ...it, image };
  });
  return changed ? { ...order, items } : order;
}

export async function ensureCatalogImages() {
  return loadMap();
}

export async function enrichOrdersWithImages(list) {
  const map = await loadMap();
  if (!map || (!map.bySku && !map.byName)) return list;
  return (list || []).map((o) => enrichOrderImages(o, map));
}
