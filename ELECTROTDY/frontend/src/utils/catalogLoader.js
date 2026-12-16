/**
 * Catalog loading: progressive, chunked, with a single-file fallback.
 *
 * Why this exists
 * ---------------
 * The storefront used to do exactly this:
 *
 *   const r = await fetch('/data/unified_catalog_merged.json');
 *   const products = await r.json();
 *
 * One ~10 MB response, and nothing - no header count, no category rail, no
 * first card - could render until all of it had arrived *and* parsed. On a
 * mid-range phone that is several seconds of an empty grid, which is why the
 * catalog read as broken rather than slow.
 *
 * Three changes fix it, in order of how much they matter:
 *
 *  1. The shipped payload is `catalog_slim.json` (or its parts), not the 10 MB
 *     pipeline output. Provenance fields the browser never reads are gone.
 *  2. It is split into ~700 KB parts (see scripts/slim-catalog.mjs). The app
 *     renders from part 0 the moment it lands and appends the rest as they
 *     arrive. Nothing is lost - the parts are the same records.
 *  3. The control files (blocklist / owner overrides) resolve *concurrently*
 *     with the first batch instead of after the whole catalog, and they are
 *     only allowed to delay the parts that have not arrived yet.
 *
 * The single-file payload remains as a fallback, so a missing manifest or a
 * half-deployed `public/data` degrades to the old behaviour instead of an
 * empty shop.
 */

const MANIFEST_URL = '/data/catalog_manifest.json';
const FALLBACK_URLS = ['/data/catalog_slim.json', '/data/unified_catalog_merged.json'];

/** Same-origin check, so a manifest can never point the app at a third party. */
function partUrl(file) {
  if (typeof file !== 'string' || !/^catalog_part_\d+\.json$/.test(file)) return null;
  return `/data/${file}`;
}

/** Run `worker` over `items` with at most `limit` in flight. */
async function mapWithLimit(items, limit, worker) {
  const out = new Array(items.length);
  let cursor = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const i = cursor;
      cursor += 1;
      out[i] = await worker(items[i], i);
    }
  });
  await Promise.all(runners);
  return out;
}

async function fetchJson(url, init) {
  const resp = await fetch(url, init);
  if (!resp.ok) throw new Error(`${url} -> HTTP ${resp.status}`);
  return resp.json();
}

/** One retry: a part failing on a flaky connection should not cost the catalog. */
async function fetchPart(url, signal) {
  try {
    return await fetchJson(url, { signal });
  } catch (err) {
    if (signal?.aborted) throw err;
    return fetchJson(url, { signal });
  }
}

async function readManifest(signal) {
  const manifest = await fetchJson(MANIFEST_URL, { signal, cache: 'no-cache' });
  if (!manifest || !Array.isArray(manifest.parts) || !manifest.parts.length) return null;
  const parts = manifest.parts
    .map((p, i) => ({ ...p, index: p.index ?? i, url: partUrl(p.file) }))
    .filter((p) => p.url);
  if (!parts.length) return null;
  parts.sort((a, b) => a.index - b.index);
  return { ...manifest, parts };
}

/**
 * Streams the catalog in.
 *
 * @param {(chunk: Array, meta: {loaded:number,total:number,final:boolean}) => void} onChunk
 *        Called once per arriving batch, in catalog order, with the *new*
 *        products in that batch - not the whole catalog again. `chunk` is
 *        always the next contiguous run of the catalog, so a consumer that
 *        concatenates every chunk it is handed ends up in the right order
 *        regardless of the order the responses actually landed in.
 * @returns {Promise<Array>} every product, in catalog order.
 */
export async function loadCatalogParts(onChunk, { signal, firstBatch = 2, concurrency = 6 } = {}) {
  const manifest = await readManifest(signal);
  const total = manifest.total || manifest.parts.length;

  // Every part carries the exact product count it holds. That is what lets a
  // part which finishes out of order still know where in the catalog it belongs.
  // Without it, order cannot be reconstructed, so the loader refuses the
  // manifest rather than rendering the catalog shuffled.
  const hasCounts = manifest.parts.every((p) => Number.isInteger(p.count) && p.count > 0);
  if (!hasCounts) throw new Error('catalog manifest is missing per-part counts');

  const offsets = [];
  let cursor = 0;
  for (const part of manifest.parts) {
    offsets.push(cursor);
    cursor += part.count;
  }
  if (cursor !== total) throw new Error(`catalog manifest counts sum to ${cursor}, total says ${total}`);

  // Slots are filled by part index, then handed out as a contiguous prefix. The
  // trailing parts are fetched six at a time and finish in completion order, and
  // "featured" sorting is the catalog's own order - so appending as they land
  // would scramble the grid. Filling by index and emitting only the unbroken
  // prefix keeps both the paint early and the order correct.
  const slots = new Array(total);
  let filledTo = 0;

  const drain = () => {
    let end = filledTo;
    while (end < total && slots[end] !== undefined) end += 1;
    if (end === filledTo) return; // still a hole; wait for the part that fills it
    const chunk = slots.slice(filledTo, end);
    // Consumed slots are left in place rather than trimmed off: parts fetched
    // out of order have already written *past* filledTo, and truncating to
    // filledTo would delete exactly those. The objects are shared with the
    // consumer anyway, so holding the slots costs one pointer each.
    filledTo = end;
    onChunk(chunk, { loaded: filledTo, total, final: filledTo >= total });
  };

  // Part 0 (plus one more, to double the first paint's product count at almost
  // no extra latency) is awaited one at a time so the grid renders the instant
  // it lands. Everything after that streams in behind it.
  const head = manifest.parts.slice(0, Math.max(1, firstBatch));
  const rest = manifest.parts.slice(head.length);

  await mapWithLimit(
    head.map((part, i) => ({ part, i })),
    1, // deliberately serial: part 1 must not delay the paint of part 0
    async ({ part, i }) => {
      const chunk = await fetchPart(part.url, signal);
      if (!Array.isArray(chunk) || chunk.length !== part.count) {
        throw new Error(`catalog part ${i} does not match its manifest count`);
      }
      for (let k = 0; k < chunk.length; k += 1) slots[offsets[i] + k] = chunk[k];
      drain();
    }
  );

  await mapWithLimit(
    rest.map((part, i) => ({ part, i: i + head.length })),
    concurrency,
    async ({ part, i }) => {
      const chunk = await fetchPart(part.url, signal);
      if (!Array.isArray(chunk) || chunk.length !== part.count) {
        throw new Error(`catalog part ${i} does not match its manifest count`);
      }
      for (let k = 0; k < chunk.length; k += 1) slots[offsets[i] + k] = chunk[k];
      drain();
    }
  );

  if (filledTo < total) throw new Error(`catalog incomplete: ${filledTo}/${total} products`);
  return slots;
}

/** Last-resort path: the pre-sharding single-file payload, oldest name last. */
export async function loadCatalogSingle(onChunk, { signal } = {}) {
  let lastErr;
  for (const url of FALLBACK_URLS) {
    try {
      const products = await fetchJson(url, { signal });
      if (!Array.isArray(products)) throw new Error(`${url} is not an array`);
      onChunk(products, { loaded: products.length, total: products.length, final: true });
      return products;
    } catch (err) {
      if (signal?.aborted) throw err;
      lastErr = err;
      console.warn(`[catalogLoader] ${url} unavailable:`, err.message);
    }
  }
  throw lastErr || new Error('no catalog source available');
}

/**
 * Load the catalog, preferring the sharded path.
 *
 * `onChunk` is the same progressive callback either way, so the caller has one
 * code path: it appends what arrives and knows nothing about sharding.
 */
export async function loadCatalog(onChunk, options = {}) {
  try {
    return await loadCatalogParts(onChunk, options);
  } catch (err) {
    if (options.signal?.aborted) throw err;
    // No manifest, or a part failed. The single file still exists and is the
    // same data, so fall back rather than showing a partly-loaded shop.
    console.warn('[catalogLoader] sharded load failed, using single-file catalog:', err.message);
    return loadCatalogSingle(onChunk, options);
  }
}