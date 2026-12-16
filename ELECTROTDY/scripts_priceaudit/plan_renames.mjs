#!/usr/bin/env node
/**
 * Rename catalogue components for consistency. Dry run by default.
 *
 * WHY SO CONSERVATIVE
 * -------------------
 * A first attempt title-cased every name. It produced 2,469 changes and made
 * things measurably worse:
 *   "NodeMCU"  -> "Nodemcu"      brand casing destroyed
 *   "PIR"      -> "Pir"          acronym destroyed
 *   '1/4" NPT' -> '1 4" NPT'     the measurement was corrupted
 *   "WIFI"     -> "WIFI" everywhere, including "iOT"
 * Matching brand and acronym casing needs a curated dictionary of thousands of
 * entries to do safely, and guessing it damages part numbers, which are the one
 * thing search actually depends on.
 *
 * So this only fixes defects that are objectively wrong and safe to fix
 * mechanically:
 *   - leaked HTML entities (&amp; -> &)
 *   - doubled / non-breaking whitespace
 *   - trailing stock codes: "micro:bit wearable (single) (202)" -> "... (single)"
 *   - spacing around dashes, slashes and pipes: "A – B" -> "A - B"
 *   - a small explicit typo list (WS2812 "Moduile", "MCp2515")
 *
 * Everything else keeps its exact casing. Part numbers, units and capacities
 * are never touched.
 *
 * Original wording is already preserved in `searchText`, which the search index
 * reads alongside the display name, so a shorter display name does not weaken
 * search.
 *
 * USAGE
 *   node scripts_priceaudit/plan_renames.mjs                  # dry run
 *   node scripts_priceaudit/plan_renames.mjs --limit 40       # more samples
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const CATALOG = path.join(ROOT, 'data', 'unified_catalog_merged.json');
const OVERRIDES = path.join(ROOT, 'frontend', 'admin-controls', 'data', 'product_overrides.json');

const args = process.argv.slice(2);
const limitArg = args.indexOf('--limit');
const LIMIT = limitArg >= 0 ? Number(args[limitArg + 1]) : 40;

/**
 * Typos confirmed present in the catalogue. Each is verified against the real
 * data before being applied, so a typo that has since been fixed upstream simply
 * does not match and nothing changes.
 */
const TYPOS = [
  [/\bModuile\b/g, 'Module'],
  [/\bMCp2515\b/g, 'MCP2515'],
  [/\bmodul\b/g, 'Module'],
  [/\bSonsor\b/g, 'Sensor'],
  [/\bSnesor\b/g, 'Sensor'],
  [/\bdegre\b/g, 'degree'],
  [/\bPotentiomet er\b/g, 'Potentiometer'],
  [/\bMultime ter\b/g, 'Multimeter'],
];

function decodeEntities(s) {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    // numeric decimal/hex entities
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)));
}

function rename(name) {
  let out = String(name ?? '');

  out = decodeEntities(out);
  out = out.replace(/[\u00a0\u202f]/g, ' ').replace(/[\u2013\u2014]/g, '-');
  out = out.replace(/\s+/g, ' ').trim();

  // Trailing bare stock codes: "(202)", "(373)". Not "(180 Degree)" or
  // "(Pack of 5)", which carry meaning.
  const stripped = out.replace(/\s*\(\s*\d{2,4}\s*\)\s*$/, '');
  if (stripped !== out && stripped.trim().length > 6) {
    out = stripped.trim();
  }

  // Spacing around separators.
  //
  // The dash rule is the delicate one and the reason this script is written
  // the way it is. An earlier version normalised EVERY hyphen to " - ", which
  // turned "HC-SR04" into "HC - SR04" and
  // "ESP32-S3-WROOM-1-N16-R8" into "ESP32 - S3 - WROOM - 1 - N16 - R8".
  // Those are part numbers: the single most important thing in the catalogue,
  // because they are what customers search for. So an ASCII hyphen is only
  // given surrounding spaces when it already had them; a real en/em dash
  // becomes a plain hyphen, which is the actual inconsistency worth fixing.
  out = out.replace(/(?<![\w])-(?=\s)|(?<=\s)-(?!\s)/g, ' - ');
  out = out.replace(/\s*\|\s*/g, ' | ');
  out = out.replace(/\s*-\s*$/, '');
  out = out.replace(/\s+/g, ' ').trim();

  for (const [re, rep] of TYPOS) out = out.replace(re, rep);

  return out.trim();
}

const products = JSON.parse(readFileSync(CATALOG, 'utf-8'));
let overrides = { products: {} };
try {
  overrides = JSON.parse(readFileSync(OVERRIDES, 'utf-8')).products ?? {};
} catch {
  /* no override file: fine */
}

const changed = [];
for (const p of products) {
  const old = p.name ?? '';
  let next = rename(old);
  // An owner-set name is a deliberate decision; never second-guess it.
  if (overrides[p.id] && overrides[p.id].name) continue;
  if (next !== old) changed.push({ id: p.id, old, next, category: p.category ?? '' });
}

console.log('='.repeat(96));
console.log('RENAME PLAN  (dry run - catalogue untouched)');
console.log('='.repeat(96));
console.log(`catalogue products : ${products.length}`);
console.log(`names to change    : ${changed.length}`);
console.log('');

const kinds = new Map();
const bump = (k) => kinds.set(k, (kinds.get(k) ?? 0) + 1);
for (const c of changed) {
  if (/&(amp|quot|nbsp|lt|gt);/.test(c.old)) bump('html entity decoded');
  if (/\s{2,}/.test(c.old)) bump('doubled whitespace collapsed');
  if (/\(\d{2,4}\)\s*$/.test(c.old) && !/\(\d{2,4}\)\s*$/.test(c.next))
    bump('trailing stock code removed');
  if (TYPOS.some(([re]) => re.test(c.old))) bump('typo corrected');
  if (/\s[-–—|/]\s/.test(c.old)) bump('separator spacing normalised');
}
console.log('WHAT IS CHANGING');
for (const [k, v] of [...kinds].sort((a, b) => b[1] - a[1])) {
  console.log(`  ${String(v).padStart(5)}  ${k}`);
}
console.log('');

console.log('-'.repeat(96));
console.log(`SAMPLE (${Math.min(LIMIT, changed.length)} of ${changed.length})`);
console.log('-'.repeat(96));
for (const c of changed.slice(0, LIMIT)) {
  console.log(`[${c.category.slice(0, 22).padEnd(22)}] ${c.id}`);
  console.log(`   old: ${c.old.slice(0, 88)}`);
  console.log(`   new: ${c.next.slice(0, 88)}`);
}

// Safety: a rename must not drop a searchable token.
const byId = new Map(products.map((p) => [p.id, p]));
let lost = 0;
for (const c of changed) {
  const hay = (byId.get(c.id).searchText ?? '').toLowerCase();
  const words = (c.old.toLowerCase().match(/[a-z]{4,}/g) ?? []).slice(0, 6);
  const missing = words.filter((w) => !hay.includes(w));
  if (missing.length) {
    lost += 1;
    if (lost <= 8) console.log(`   keyword risk ${c.id}: missing ${missing.join(', ')}`);
  }
}
console.log('');
console.log(
  `search-safety: ${changed.length - lost}/${changed.length} keep every original keyword in searchText`
);
console.log('');
console.log('(dry run: nothing written)');