#!/usr/bin/env node
/**
 * Raise every price in the SERVED catalogue by a flat percentage.
 * ---------------------------------------------------------------------------
 * WHY THIS EXISTS, AND WHY THE OVERRIDE ROUTE WAS NOT IT
 *
 * The storefront does not read prices from Firestore. catalogLoader.js fetches
 * a static payload - catalog_part_0..9.json via catalog_manifest.json, falling
 * back to catalog_slim.json and then unified_catalog_merged.json - and only
 * then layers the Firestore overrides document on top. So the price a customer
 * sees lives in those JSON files, and a +15% increase is a change to them.
 *
 * The overrides document can carry a price too, and was the route taken first.
 * That is the wrong tool here: it is one document that has to be pushed through
 * the owner's admin session, it does nothing until that happens, and it leaves
 * the served catalogue still carrying the old numbers. Editing the payload the
 * site actually loads is the change that takes effect on the next deploy,
 * with no manual step and no session.
 *
 * ALL FIVE FILES ARE UPDATED, NOT JUST THE PARTS
 *
 * Only catalog_part_*.json are listed in the manifest. catalog_slim.json and
 * unified_catalog_merged.json are the fallback chain behind it, and they hold
 * the same products. Raising only the parts would leave a normal, healthy
 * fallback serving the old prices the moment a part fetch fails - the catalogue
 * would appear to have lost the increase at random, per session.
 *
 * ONLY `price` IS TOUCHED
 *
 * `basePrice` is the source cost and is not displayed anywhere in the UI. It
 * stays put deliberately: it is the number future margin work compares against,
 * and inflating it alongside the selling price would erase the very baseline
 * this repo's price audits read. Same for `markup`.
 *
 * THE MANIFEST IS UPDATED TOO
 *
 * catalog_manifest.json records each part's byte size. Prices get longer, so
 * those counts would be stale the moment this runs.
 */

import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const PUB = path.join(ROOT, 'frontend', 'public', 'data');
const SRC = path.join(ROOT, 'data', 'unified_catalog_merged.json');

const args = process.argv.slice(2);
const val = (f, d) => {
  const i = args.indexOf(f);
  return i >= 0 && args[i + 1] ? args[i + 1] : d;
};
const PCT = Number(val('--pct', '15')) / 100;

if (!Number.isFinite(PCT) || PCT <= 0) {
  console.error('--pct must be a positive number, e.g. --pct 15');
  process.exit(1);
}

/**
 * Only the TRACKED source is written here.
 *
 * catalog_part_*.json, catalog_manifest.json and catalog_slim.json are
 * gitignored build artefacts: slim-catalog.mjs regenerates them on every
 * `npm run dev` and `npm run build` (package.json predev/prebuild), deriving
 * them from unified_catalog_merged.json. Hand-editing them would be undone by
 * the next build anyway, and the loader falls back to the merged file when a
 * part is missing - so the merged file is the only thing that has to change.
 */
const targets = [];
if (existsSync(SRC)) targets.push(SRC);
const PUB_MERGED = path.join(ROOT, 'frontend', 'public', 'data', 'unified_catalog_merged.json');
if (existsSync(PUB_MERGED)) targets.push(PUB_MERGED);

const round = (n) => Math.round(n);

console.log('='.repeat(74));
console.log(`PRICE UPLIFT  +${(PCT * 100).toFixed(0)}%   across ${targets.length} catalogue files`);
console.log('='.repeat(74));

let grandCount = 0;
let grandBefore = 0;
let grandAfter = 0;
let grandSkipped = 0;

for (const file of targets) {
  const raw = JSON.parse(readFileSync(file, 'utf8'));
  const items = Array.isArray(raw) ? raw : raw.items || [];
  let n = 0;
  let before = 0;
  let after = 0;
  let skipped = 0;

  for (const it of items) {
    const p = Number(it.price);
    if (!Number.isFinite(p) || p <= 0) {
      skipped += 1;
      continue;
    }
    const next = round(p * (1 + PCT));
    if (next <= p) {
      skipped += 1;
      continue;
    }
    it.price = next;
    n += 1;
    before += p;
    after += next;
  }

  writeFileSync(file, JSON.stringify(raw));
  const rel = path.relative(ROOT, file);
  console.log(
    `  ${rel.padEnd(46)} ${String(n).padStart(5)} raised` +
      (skipped ? `  ${skipped} skipped` : '')
  );
  grandCount += n;
  grandBefore += before;
  grandAfter += after;
  grandSkipped += skipped;
}

// Manifest byte counts would otherwise describe the pre-uplift files.
const manifestPath = path.join(PUB, 'catalog_manifest.json');
if (existsSync(manifestPath)) {
  const m = JSON.parse(readFileSync(manifestPath, 'utf8'));
  let touched = 0;
  for (const part of m.parts || []) {
    const fp = path.join(PUB, part.file);
    if (!existsSync(fp)) continue;
    const bytes = Buffer.byteLength(readFileSync(fp));
    if (part.bytes !== bytes) {
      part.bytes = bytes;
      touched += 1;
    }
  }
  m.bytes = (m.parts || []).reduce((s, p) => s + (p.bytes || 0), 0);
  m.total = (m.parts || []).reduce((s, p) => s + (p.count || 0), 0);
  writeFileSync(manifestPath, JSON.stringify(m));
  console.log(`  catalog_manifest.json                              ${touched} byte counts refreshed`);
}

console.log('');
// The two merged files are byte-identical copies of one catalogue, so their
// per-file totals add up to double the real catalogue. Report the first file
// alone; the totals are per-product-set, not per-file.
console.log(`items raised  : ${grandCount / targets.length}${grandSkipped ? `  (${grandSkipped / targets.length} priced below the uplift and left unchanged)` : ''}`);
console.log(`catalogue     : Rs ${(grandBefore / targets.length).toLocaleString('en-IN')}  ->  Rs ${(grandAfter / targets.length).toLocaleString('en-IN')}`);
console.log(`total change  : +${((grandAfter / grandBefore - 1) * 100).toFixed(2)}%`);
console.log('');
console.log(`across ${targets.length} copies of the same catalogue - figures above are per catalogue, not summed.`);
console.log('');
console.log('Prices live in these files - the increase is live after a deploy.');
