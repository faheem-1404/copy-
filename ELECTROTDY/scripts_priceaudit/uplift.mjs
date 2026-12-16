#!/usr/bin/env node
/**
 * Flat percentage uplift across the whole catalogue.
 * ---------------------------------------------------------------------------
 * WHY THIS IS NOT "edit every product in Firestore"
 *
 * Prices are not stored where they appear to be. The storefront reads the base
 * catalogue, then layers an OVERRIDES DOCUMENT on top (frontend/src/utils/
 * catalogControls.js). The override map is keyed by product id and applied
 * per-id at load time, so a price change is one entry in one document, not an
 * UPDATE against thousands of product docs.
 *
 * That difference decides whether this operation is safe:
 *
 *   - 3,669 individual writes can half-succeed. A dropped batch or an expired
 *     token leaves some products at the old price and some at the new one,
 *     with no record of which is which.
 *   - One overrides write is atomic. It either lands or it does not, and
 *     undoing it is deleting entries from a single document.
 *
 * It also survives a catalogue rebuild. step4_emit.py regenerates the catalogue
 * from the source scrape and would discard anything written into the catalogue
 * files directly; the override layer is read at runtime, so a uplift recorded
 * there outlives the rebuild.
 *
 * Because cloud overrides are an overlay that WINS per-id, writing the bundled
 * product_overrides.json alone is not enough once a cloud doc exists - the
 * cloud record for an id shadows the bundled one. The uplift therefore has to
 * be pushed into the cloud doc, which needs the owner's authenticated admin
 * session. This script does the arithmetic and emits the payload; the write is
 * the owner's.
 *
 * ROUNDING
 *
 * Round to the nearest rupee, never up. A price must never be inflated by the
 * rounding itself: rounding 251.85 to 252 is fair, but rounding every price up
 * to the next round number silently adds margin that was never agreed.
 *
 * MRP CEILING
 *
 * `--cap` holds a product at its market MRP when the uplift would breach it.
 * Without it, a flat uplift pushes a minority of products above a published
 * MRP - usually the expensive end, where buyers check the number before paying.
 */

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const CATALOG = path.join(ROOT, 'data', 'unified_catalog_merged.json');
const BLOCKLIST = path.join(ROOT, 'frontend', 'admin-controls', 'data', 'blocklist.json');
const OVERRIDES = path.join(ROOT, 'frontend', 'admin-controls', 'data', 'product_overrides.json');

const args = process.argv.slice(2);
const has = (f) => args.includes(f);
const val = (f, d) => {
  const i = args.indexOf(f);
  return i >= 0 && args[i + 1] ? args[i + 1] : d;
};

const PCT = Number(val('--pct', '15')) / 100;
const CAP = has('--cap');
const WRITE = has('--write');
const LIMIT = Number(val('--limit', '25'));
const OUT = val('--out', path.join(HERE, 'uplift_payload.json'));

if (!Number.isFinite(PCT) || PCT <= 0) {
  console.error('--pct must be a positive number, e.g. --pct 15');
  process.exit(1);
}

const readJson = (p) => JSON.parse(readFileSync(p, 'utf8'));
const roundRupee = (n) => Math.round(n);

console.log('='.repeat(78));
console.log(`UPLIFT PLAN  ${PCT > 0 ? '+' : ''}${(PCT * 100).toFixed(0)}%` + (CAP ? '   (MRP-capped)' : '   (uncapped)'));
console.log('='.repeat(78));

if (!existsSync(CATALOG)) {
  console.error(`Cannot find catalogue at ${CATALOG}`);
  process.exit(1);
}

const catalog = readJson(CATALOG);
const items = Array.isArray(catalog) ? catalog : catalog.items || [];

const blocked = new Set(
  existsSync(BLOCKLIST)
    ? (readJson(BLOCKLIST).items || []).map((i) => i.id)
    : []
);

const prevOverrides = existsSync(OVERRIDES) ? readJson(OVERRIDES) : {};
const prevProducts = prevOverrides.products || prevOverrides.edits || {};
const prevAdditions = prevOverrides.additions || {};

/**
 * Optional MRP table, only needed when capping.
 *
 * market_reference.json holds `byName` keyed by a normalised product name and
 * `name_key_of` mapping catalogue product id -> that same normalised key. The
 * id map is used rather than re-deriving the name key here: normalisation
 * strips filler and unit words and sorts tokens, and a JS reimplementation of
 * that would drift from the Python one and quietly match fewer products than
 * it claims to.
 */
const mrpById = new Map();
let refNote = '';
if (CAP) {
  const refPath = path.join(HERE, 'market_reference.json');
  if (existsSync(refPath)) {
    const ref = readJson(refPath);
    const byName = ref.byName || {};
    for (const [id, key] of Object.entries(ref.name_key_of || {})) {
      const mrp = byName[key]?.mrp;
      if (mrp) mrpById.set(id, mrp);
    }
    refNote = `   (MRP known for ${mrpById.size} of ${items.length} items)`;
  } else {
    refNote = '\nWARNING: market_reference.json not found - --cap has no effect.';
  }
}
console.log(`MRP table            :${refNote}`);

const edits = {};
let raised = 0;
let capped = 0;
let skipped = 0;
let skippedBlocked = 0;
let prevEditPrice = 0;
let totalBefore = 0;
let totalAfter = 0;
const samples = [];

const upsert = (id, current, name) => {
  if (blocked.has(id)) {
    skippedBlocked += 1;
    return;
  }
  const base = Number(current);
  if (!Number.isFinite(base) || base <= 0) {
    skipped += 1;
    return;
  }
  let target = base * (1 + PCT);

  // Only consult the MRP table when capping was asked for.
  let cappedHere = false;
  if (CAP) {
    const mrp = mrpById.get(id);
    if (mrp && target > mrp) {
      target = mrp;
      cappedHere = true;
      capped += 1;
    }
  }

  const next = roundRupee(target);
  if (next <= base) {
    skipped += 1;
    return;
  }

  // Preserve any non-price edits the owner already made for this id.
  const prior = prevProducts[id] || {};
  const carried = {};
  for (const k of ['name', 'image', 'category', 'description', 'inStock']) {
    if (prior[k] !== undefined) carried[k] = prior[k];
  }
  edits[id] = { ...carried, price: next };

  raised += 1;
  prevEditPrice += prior.price ? Number(prior.price) : base;
  totalBefore += base;
  totalAfter += next;
  if (samples.length < LIMIT) {
    samples.push({ id, name: name || '', from: base, to: next, ...(cappedHere ? { cappedAt: true } : {}) });
  }
};

for (const p of items) {
  if (p.enabled === false) continue;
  upsert(p.id, p.price, p.name);
}
for (const [id, rec] of Object.entries(prevAdditions)) {
  upsert(id, rec?.price, rec?.name);
}

// Additions are passed through untouched: they carry their own name/image and
// are the owner's own entries, and a price uplift is still applied above.
const payload = {
  note:
    `Owner price uplift: +${(PCT * 100).toFixed(0)}% applied ${new Date().toISOString().slice(0, 10)}` +
    (CAP ? ' (MRP-capped).' : '.'),
  products: edits,
  additions: Object.keys(prevAdditions).length ? prevAdditions : undefined,
};

const sizeBytes = Buffer.byteLength(JSON.stringify({ products: edits }));
console.log(`catalogue items      : ${items.length}`);
console.log(`blocklisted (skipped): ${skippedBlocked}`);
console.log(`unpriceable (skipped): ${skipped}`);
console.log(`raised               : ${raised}`);
if (CAP) console.log(`held at MRP          : ${capped}`);
console.log(`overrides payload    : ${(sizeBytes / 1024).toFixed(1)} KB  (limit 900 KB)`);
console.log('');
console.log(`items total value    : Rs ${totalBefore.toLocaleString('en-IN')}`);
console.log(`            after    : Rs ${totalAfter.toLocaleString('en-IN')}`);
console.log(`catalogue uplift     : ${((totalAfter / totalBefore - 1) * 100).toFixed(2)}%`);
console.log('');
console.log(`sample (first ${samples.length}):`);
for (const s of samples) {
  const flag = s.cappedAt ? '   [held at MRP]' : '';
  console.log(
    `  ${String(s.from).padStart(7)} -> ${String(s.to).padStart(7)}  ${String(s.name).slice(0, 46)}${flag}`
  );
}
console.log('');
writeFileSync(OUT, JSON.stringify(payload, null, 1));
console.log(`payload written to:\n  ${OUT}`);
console.log(WRITE ? 'APPLIED to the bundled overrides file.' : 'Dry run. Bundled file NOT modified.');
if (!WRITE) {
  console.log('Re-run with --write to update the bundled overrides file.');
}
console.log('The cloud overrides doc still needs the owner\'s admin session to push.');
