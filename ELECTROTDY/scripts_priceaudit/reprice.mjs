#!/usr/bin/env node
/**
 * Repricing engine: "Robocraze quoted price + 5%, never above MRP".
 *
 * WHY THIS IS THE JOB
 * -------------------
 * The audit found 2,393 of 2,396 Robocraze-sourced products priced at EXACTLY
 * the Robocraze price (99.9% identical to the rupee). Those are re-listed at
 * cost with zero margin. Meanwhile the `markup` field is 15 on 1,071 products
 * and 0 on 2,598, and is never read by any code in src/ - so it does nothing.
 * Nothing in the storefront computes a margin. This is where margin finally
 * gets applied.
 *
 * THE RULE (owner-specified)
 * --------------------------
 *   new_price = robocraze_price * 1.05
 *   capped at the reference MRP, because a price above the printed MRP reads
 *   as a pricing error to a buyer who can see the MRP elsewhere.
 *
 *   When the 5% would exceed MRP the item falls back to MRP, which means less
 *   than 5% on that item. Those are listed explicitly rather than silently
 *   absorbing the loss.
 *
 * ROUNDING
 * --------
 * Rounding to whole rupees would leave Rs.30.45 on a shelf. Indian
 * component pricing is psychological: Rs.29 not Rs.30.45, Rs.95 not Rs.93.50.
 * So each price is rounded UP to the next clean psychological point, and the
 * rounded value is then re-checked against MRP, because rounding up is the one
 * direction that can breach the cap.
 *
 *   under Rs.100   -> nearest Rs.1 ending in 5 or 9  (e.g. 29, 45, 95)
 *   Rs.100-999      -> nearest Rs.5
 *   Rs.1,000-9,999  -> nearest Rs.10
 *   Rs.10,000+      -> nearest Rs.50
 *
 * Round UP, never down: rounding down would quietly hand back the margin this
 * whole change exists to create.
 *
 * GUARDRAILS
 * ----------
 *   - never above MRP
 *   - never below the current price where current is already lower (that is a
 *     deliberate price we do not undo blindly)
 *   - never below a Rs.5 floor, so no Rs.0.4 items appear
 *   - every change is reported with its reason and reversible from the output
 *
 * USAGE
 *   node scripts_priceaudit/reprice.mjs                 # dry run (default)
 *   node scripts_priceaudit/reprice.mjs --limit 40
 *   node scripts_priceaudit/reprice.mjs --json plan.json
 *   node scripts_priceaudit/reprice.mjs --write         # APPLY (explicit)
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
const WRITE = args.includes('--write');
const jsonAt = args.indexOf('--json');
const JSON_OUT = jsonAt >= 0 ? args[jsonAt + 1] : null;
const limitAt = args.indexOf('--limit');
const LIMIT = limitAt >= 0 ? Number(args[limitAt + 1]) : 40;

const MARGIN = 0.05;
const FLOOR = 5;
/**
 * Only components currently priced above this get the markup (owner-specified).
 *
 * Rationale: below Rs.100 a 5% target is smaller than the price itself - Rs.19
 * needs Rs.0.95 of margin, so any rounding to a shelf price destroys the
 * difference between 5% and 33%. Those are passives sold by the piece, where
 * the absolute rupees matter more than the percentage and buyers are price
 * comparing to the rupee, not to a margin sheet.
 *
 * Measured cost of this rule: Rs.2,540 of forgone margin, 0.5% of the total
 * opportunity. Cheap enough to be worth the simplicity of one rule.
 */
const MIN_PRICE_FOR_MARKUP = 100;
// Above this price, psychological rounding is what sets the final figure. Below
// it, rounding to the next Rs.1 / Rs.5 would inflate a 5% target into a 33-40%
// margin - a Rs.3 item rounded to Rs.5 is +67%. Cheapest-of-the-two is used
// instead, so a Rs.10 item goes to Rs.11 rather than Rs.15.
const PSYCH_MIN = 50;

/* ── market reference (from the Python audit, same source of truth) ───────── */
const REFERENCE = path.join(HERE, 'market_reference.json');

/** Round UP to the next psychological price point. */
function roundUpPsychological(v) {
  if (!(v > 0)) return FLOOR;
  if (v < 100) {
    // next x5 or x9, whichever comes first
    const to5 = Math.ceil(v / 5) * 5;
    const to9 = Math.floor(v / 10) * 10 + 9;
    return Math.min(to5, to9);
  }
  if (v < 1000) return Math.ceil(v / 5) * 5;
  if (v < 10000) return Math.ceil(v / 10) * 10;
  return Math.ceil(v / 50) * 50;
}

/** Ceiling-safe final price for a target. Never rounds up past `cap`. */
function finalisePrice(target, cap) {
  // Under the psychological threshold, round to the next whole rupee only. The
  // next-x5/x9 step is far too coarse here: Rs.10 x 1.05 = Rs.10.50 would
  // become Rs.15, a 50% markup and a visibly padded shelf price.
  let next = target < PSYCH_MIN ? Math.ceil(target) : roundUpPsychological(target);

  if (cap != null) {
    // Strictly at or under the ceiling. "Round down to a nice number under the
    // cap" is not always possible: Rs.699 x 1.05 = Rs.734 wants Rs.740, but the
    // MRP is Rs.699, and rounding down to Rs.690 would land BELOW the 5% target
    // the owner asked for. When nothing clean fits under the cap, the cap itself
    // wins - never exceeding it - and the shortfall is reported.
    if (next > cap) {
      const stepped = cap >= PSYCH_MIN ? roundUpPsychological(cap) : Math.floor(cap);
      next = stepped <= cap ? stepped : cap;
    }
  }
  if (!(next > FLOOR)) next = FLOOR;
  return next;
}

function money(n) {
  if (n === null || n === undefined) return '-';
  const r = Math.round(n * 100) / 100;
  return 'Rs.' + r.toLocaleString('en-IN', { maximumFractionDigits: 2 });
}

function main() {
  if (!existsSync(REFERENCE)) {
    console.error('market_reference.json missing. Run: python3 scripts_priceaudit/build_reference.py');
    process.exit(1);
  }
  const ref = JSON.parse(readFileSync(REFERENCE, 'utf-8'));
  const products = JSON.parse(readFileSync(CATALOG, 'utf-8'));
  const overrides = existsSync(OVERRIDES)
    ? JSON.parse(readFileSync(OVERRIDES, 'utf-8')).products ?? {}
    : {};
  const blocked = new Set(
    existsSync(BLOCKLIST) ? JSON.parse(readFileSync(BLOCKLIST, 'utf-8')).items.map((i) => i.id) : []
  );

  const byName = ref.byName;   // normalised name -> {price, mrp}
  const byPart = ref.byPart;   // distinctive token -> {price, mrp}
  // The normalised key is precomputed per product by build_reference.py, so the
  // JS and Python definitions of "same product" can never drift apart. Doing
  // the normalisation here would risk silently matching the wrong product and
  // therefore repricing it wrongly.
  const keyOf = ref.name_key_of;

  const changes = [];
  let untouched = 0;
  let noRef = 0;
  let ownerPrice = 0;
  let belowThreshold = 0;
  const unchanged = [];
  const capped = [];

  for (const p of products) {
    const live = overrides[p.id]?.price ?? p.price;   // the price a shopper sees
    const isOverridden = overrides[p.id]?.price !== undefined;

    const hit = byName[keyOf[p.id]] ?? null;
    let match = 'exact';
    let m = hit;
    if (!m) {
      for (const t of ref.tokens_of[p.id] ?? []) {
        if (byPart[t]) { m = byPart[t]; match = `part:${t}`; break; }
      }
    }
    if (!m) { noRef += 1; continue; }

    // Threshold is judged on the price the shopper sees today, so an item
    // already carrying a corrected price is measured the same way.
    const currentPrice = Number(live);
    if (!(currentPrice >= MIN_PRICE_FOR_MARKUP)) {
      // Still counted, still reported, but never repriced: these keep today's
      // price and carry no margin.
      belowThreshold += 1;
      unchanged.push({
        id: p.id, name: p.name, category: p.category ?? '', price: currentPrice,
        market_price: m.price, reason: `below the Rs.${MIN_PRICE_FOR_MARKUP} markup floor`,
      });
      continue;
    }

    let target = m.price * (1 + MARGIN);

    // Hard ceiling: never exceed the reference MRP.
    let capReason = null;
    if (m.mrp && target > m.mrp) {
      target = m.mrp;
      capReason = `5% would exceed MRP ${money(m.mrp)}`;
    }

    const next = finalisePrice(target, m.mrp ?? null);

    // Do not undo a price the owner set lower on purpose.
    if (isOverridden) {
      ownerPrice += 1;
      if (next > Number(live)) { untouched += 1; continue; }
    }

    if (Math.abs(next - live) < 0.01) { untouched += 1; continue; }

    const rec = {
      id: p.id,
      name: p.name,
      category: p.category ?? '',
      source: p.source ?? '',
      match,
      market_price: m.price,
      mrp: m.mrp,
      old_price: Number(live),
      new_price: next,
      delta: Math.round((next - Number(live)) * 100) / 100,
      pct: Math.round(((next - Number(live)) / Number(live)) * 1000) / 10,
      net_margin_pct: Math.round(((next - m.price) / next) * 1000) / 10,
      blocked: blocked.has(p.id),
      overridden: isOverridden,
      capped: !!capReason,
      cap_reason: capReason,
    };
    changes.push(rec);
    if (capReason) capped.push(rec);
  }

  changes.sort((a, b) => b.old_price - a.old_price);

  const totalOld = changes.reduce((s, c) => s + c.old_price, 0);
  const totalNew = changes.reduce((s, c) => s + c.new_price, 0);
  const profit = changes.reduce((s, c) => s + (c.new_price - c.market_price), 0);

  console.log('='.repeat(94));
  console.log(WRITE ? 'REPRICING APPLIED' : 'REPRICING PLAN  (dry run - nothing written)');
  console.log('='.repeat(94));
  console.log(`rule             : Robocraze price x ${(MARGIN * 100).toFixed(0)}%, capped at reference MRP`);
  console.log(`applies to       : components currently priced Rs.${MIN_PRICE_FOR_MARKUP} and above`);
  console.log(`catalogue        : ${products.length} products`);
  console.log(`no market ref    : ${noRef} (left untouched, no evidence)`);
  console.log(`below Rs.${MIN_PRICE_FOR_MARKUP}      : ${belowThreshold} (no markup applied, price unchanged)`);
  console.log(`owner-set prices : ${ownerPrice} (only raised where margin was missing)`);
  console.log(`already correct  : ${untouched}`);
  console.log(`TO REPRICE       : ${changes.length}`);
  console.log(`  of which MRP-capped at <5%: ${capped.length}`);
  console.log('');
  console.log(`current list value (repriced set) : ${money(totalOld)}`);
  console.log(`new list value                    : ${money(totalNew)}`);
  console.log(`gross profit on that set          : ${money(profit)}`);
  console.log(`as % of new revenue               : ${((profit / totalNew) * 100).toFixed(1)}%`);
  console.log('');

  console.log('-'.repeat(94));
  console.log(`SAMPLE (${Math.min(LIMIT, changes.length)} highest-value of ${changes.length})`);
  console.log('-'.repeat(94));
  console.log(
    'id'.padEnd(30) + 'old'.padStart(10) + 'new'.padStart(10) + 'profit'.padStart(10) + 'net%'.padStart(7) + '  name'
  );
  for (const c of changes.slice(0, LIMIT)) {
    console.log(
      c.id.slice(0, 29).padEnd(30) +
        money(c.old_price).padStart(10) +
        money(c.new_price).padStart(10) +
        money(c.new_price - c.market_price).padStart(10) +
        `${c.net_margin_pct}%`.padStart(7) +
        '  ' + c.name.slice(0, 40) +
        (c.capped ? '  [MRP-capped]' : '')
    );
  }

  // Per-category summary, the level the owner actually browses at.
  console.log('');
  console.log('-'.repeat(94));
  console.log('BY CATEGORY');
  console.log('-'.repeat(94));
  const byCat = new Map();
  for (const c of changes) {
    const k = c.category || '(uncategorised)';
    const b = byCat.get(k) ?? { n: 0, old: 0, new: 0, profit: 0, capped: 0 };
    b.n += 1; b.old += c.old_price; b.new += c.new_price;
    b.profit += c.new_price - c.market_price;
    if (c.capped) b.capped += 1;
    byCat.set(k, b);
  }
  console.log(
    'category'.padEnd(38) + 'items'.padStart(6) + 'profit'.padStart(12) + 'net%'.padStart(7) + 'capped'.padStart(8)
  );
  for (const [k, b] of [...byCat].sort((a, c) => c[1].profit - a[1].profit)) {
    console.log(
      k.slice(0, 37).padEnd(38) +
        String(b.n).padStart(6) +
        money(b.profit).padStart(12) +
        `${((b.profit / b.new) * 100).toFixed(1)}%`.padStart(7) +
        String(b.capped).padStart(8)
    );
  }

  if (capped.length) {
    console.log('');
    console.log('-'.repeat(94));
    console.log(`MRP-CAPPED (these get less than 5% - ${capped.length} items)`);
    console.log('-'.repeat(94));
    for (const c of capped.slice(0, 20)) {
      console.log(
        `  ${money(c.market_price)} x1.05 would exceed MRP ${money(c.mrp)}  ->  priced at ${money(c.new_price)}` +
        `  (${c.net_margin_pct}% net)  ${c.name.slice(0, 42)}`
      );
    }
    if (capped.length > 20) console.log(`  ... and ${capped.length - 20} more`);
  }

  if (unchanged.length) {
    console.log('');
    console.log('-'.repeat(94));
    console.log(`NOT REPRICED - under Rs.${MIN_PRICE_FOR_MARKUP} (${unchanged.length} items, kept at today's price)`);
    console.log('-'.repeat(94));
    const buckets = new Map();
    for (const u of unchanged) {
      const b = Math.floor(u.price / 10) * 10;
      const cur = buckets.get(b) ?? { n: 0, value: 0, margin: 0 };
      cur.n += 1;
      cur.value += u.price;
      cur.margin += (u.price * (1 + MARGIN)) - u.market_price;
      buckets.set(b, cur);
    }
    console.log('  price band'.padEnd(22) + 'items'.padStart(7) + 'list value'.padStart(14) + 'margin forgone'.padStart(16));
    let tMargin = 0;
    for (const [b, v] of [...buckets].sort((a, c) => a[0] - c[0])) {
      tMargin += v.margin;
      console.log(
        `  Rs.${b}-${b + 9}`.padEnd(22) + String(v.n).padStart(7) +
          money(v.value).padStart(14) + money(v.margin).padStart(16)
      );
    }
    console.log(
      `  TOTAL`.padEnd(22) + String(unchanged.length).padStart(7) +
        money(unchanged.reduce((s, u) => s + u.price, 0)).padStart(14) + money(tMargin).padStart(16)
    );
    console.log('');
    console.log('  These earn nothing today. Raising them later means either a real cost');
    console.log('  sheet for Go RoBo / OM Robotics, or accepting a smaller absolute gain.');
  }

  if (JSON_OUT) {
    writeFileSync(
      JSON_OUT,
      JSON.stringify(
        { margin: MARGIN, floor: FLOOR, minPriceForMarkup: MIN_PRICE_FOR_MARKUP,
          totalOld, totalNew, profit, changes, unchangedBelowThreshold: unchanged },
        null, 2
      )
    );
    console.log('');
    console.log(`plan written -> ${JSON_OUT}`);
  }

  if (WRITE) {
    const byId = new Map(products.map((p) => [p.id, p]));
    for (const c of changes) {
      const p = byId.get(c.id);
      p.price = c.new_price;
      // basePrice is what the storefront renders (ProductCard destructures
      // `price` into a local named basePrice, but other views read the field),
      // so both are kept in step to avoid a stale second value.
      if (typeof p.basePrice === 'number') p.basePrice = c.new_price;
    }
    writeFileSync(CATALOG, JSON.stringify(products, null, 0));
    console.log('');
    console.log(`APPLIED ${changes.length} price changes to data/unified_catalog_merged.json`);
    console.log('Run `npm run dev` in frontend/ (or restart it) so slim-catalog.mjs rebuilds the parts.');
  } else {
    console.log('');
    console.log('(dry run: nothing written. Re-run with --write to apply.)');
  }
}

main();
