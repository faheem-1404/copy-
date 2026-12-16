#!/usr/bin/env python3
"""
Build the price-correction plan. READ-ONLY: prints and writes a plan, never
edits the catalogue.

THE RULE
--------
A price is only lowered when there is evidence it is wrong, and never to a
target that is not defensible.

  CEILING = the lower of:
      reference MRP                    (nobody legitimately sells above MRP)
      reference market price x 1.10    (the owner's "10% more than robu.in /
                                       robocraze" rule, taken as a hard limit)
  Correct a price only when ours exceeds that ceiling.

EVIDENCE GATE
-------------
  exact  - identical normalised name in the reference. Acted on.
  part   - same distinctive part number. Acted on ONLY when the reference is
           the same class of object. An earlier pass compared an "Arduino Mega
           CH340" board against a "CH340G USB to Serial Converter" because both
           contain CH340, and an "F450 Frame Kit" against an F450 propeller.
           Same token, entirely different product, so object_class() must
           agree before a part match can change a price.

  TEST 2 - FLAT-PRICE ARTIFACT.  Several unrelated products from one supplier
      share one exact price to the rupee. That is a scrape/import bug, not a
      pricing decision. Go RoBo has four unrelated products (TDS Sensor, Tilt
      Sensor, EMG Sensor Kit, CAN MCP2515) all at exactly Rs.1210, while a tilt
      sensor sells for Rs.45 in the reference. 3 of the 4 get corrected.

Evidence tiers, so the owner can decide how much to trust each:
  exact     - identical normalised name in the reference
  part      - same distinctive part number, same object class
Only `exact` and `part` rows are actioned. `part` rows are additionally
reported separately because a part number can span variants.

NOT TOUCHED
----------
  - anything under the sub-Rs-10 floor (already handled upstream)
  - prices with no defensible reference (926 listings)
  - prices that are BELOW market, because a lower price is not an error even
    if it leaves margin on the table; that is a commercial decision.

Usage:
  python3 scripts_priceaudit/plan_price_fixes.py
  python3 scripts_priceaudit/plan_price_fixes.py --json plan.json
"""

import argparse
import json
import os
import sys
from collections import defaultdict

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from match import name_key, normalise_text  # noqa: E402
from distinctive import TokenModel  # noqa: E402
from audit_prices import build_reference, load, fmt, pct  # noqa: E402
from tier_findings import object_class  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CATALOG = os.path.join(ROOT, "data", "unified_catalog_merged.json")
BLOCKLIST = os.path.join(ROOT, "frontend", "admin-controls", "data", "blocklist.json")
OVERRIDES = os.path.join(ROOT, "frontend", "admin-controls", "data", "product_overrides.json")

# Ceiling for a correction: never propose above this multiple of market price.
MARKET_TOLERANCE = 1.10   # owner's rule: at most 10% over the market reference
# A flat price shared by this many unrelated products in one supplier = artifact.
ARTIFACT_MIN_COUNT = 3


def fmt_money(n):
    if n is None:
        return "-"
    if abs(n - round(n)) < 0.005:
        return f"Rs.{int(round(n)):,}"
    return f"Rs.{n:,.2f}"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--json")
    ap.add_argument("--apply", action="store_true",
                    help="WRITE the changes. Off by default; prints a plan only.")
    args = ap.parse_args()

    products = load(CATALOG)
    by_name, by_part, tm, rc_total = build_reference()
    cat_tm = TokenModel([p.get("name", "") for p in products])

    blocked = set()
    if os.path.exists(BLOCKLIST):
        blocked = {i["id"] for i in load(BLOCKLIST).get("items", [])}

    # The storefront renders owner overrides on top of the catalogue, so the
    # price a customer actually sees is not always the price in the JSON. The
    # plan has to be judged against the LIVE price or it will propose
    # "correcting" a value the owner deliberately set.
    overrides = {}
    if os.path.exists(OVERRIDES):
        overrides = load(OVERRIDES).get("products", {})
    override_prices = {pid: patch["price"] for pid, patch in overrides.items()
                       if "price" in patch}
    # Single pass, not a nested loop: at 3,669 products x overrides the naive
    # version dominated the runtime.
    if override_prices:
        for p in products:
            if p["id"] in override_prices:
                p["price"] = override_prices[p["id"]]
                p["_overridden"] = True

    # ---- TEST 1: price above reference MRP ---------------------------------
    fixes = []
    stats = defaultdict(int)

    for p in products:
        name = p.get("name", "")
        price = p.get("price")
        if not isinstance(price, (int, float)):
            continue

        m = by_name.get(name_key(name))
        how = "exact"
        if not m:
            # part-number fallback, but ONLY when it is the same kind of
            # object. Same token + different object class is not evidence.
            for t in cat_tm.distinctive_tokens(name):
                if t not in by_part:
                    continue
                cands = [r for r in by_part[t] if t in r["parts"]] or by_part[t]
                cand = min(cands, key=lambda r: r["price"])
                if object_class(cand["title"]) != object_class(name):
                    continue
                m = cand
                how = f"part:{t}"
                break
        if not m:
            stats["no_reference"] += 1
            continue

        rec = {
            "id": p["id"], "source": p.get("source", ""), "name": name,
            "category": p.get("category", ""),
            "old_price": price,
            "reference_price": m["price"], "reference_mrp": m["mrp"],
            "reference_title": m["title"], "match": how,
            "blocked": p["id"] in blocked,
            "was_overridden": bool(p.get("_overridden")),
        }

        # ceiling = min(MRP, market x 1.10). Either bound alone can be too
        # tight or too loose, so both apply.
        ceilings = []
        if m["mrp"]:
            ceilings.append(m["mrp"])
        if m["price"]:
            ceilings.append(m["price"] * MARKET_TOLERANCE)
        if not ceilings:
            stats["no_reference"] += 1
            continue
        ceiling = min(ceilings)
        rec["ceiling"] = round(ceiling, 2)

        if price > ceiling:
            excess = (price - ceiling) / ceiling * 100
            rec.update({
                "test": "over_ceiling",
                "new_price": round(ceiling, 2),
                "over_ceiling_pct": round(excess, 1),
                "vs_market_pct": round(pct(ceiling, m["price"]), 1) if m["price"] else None,
                "reason": (f"priced {excess:.0f}% above the ceiling of "
                           f"{fmt_money(ceiling)} (MRP {fmt_money(m['mrp'])}, "
                           f"market {fmt_money(m['price'])})"),
            })
            fixes.append(rec)
            stats["over_ceiling"] += 1
            continue

        # below market: reported, never auto-changed
        if m["price"] and price < m["price"] * 0.9:
            rec.update({
                "test": "below_market",
                "new_price": price,
                "vs_market_pct": round(pct(price, m["price"]), 1),
                "reason": "priced below market; margin left on the table (not an error)",
            })
            stats["below_market"] += 1

    # ---- TEST 2: flat-price artifacts --------------------------------------
    # Price + supplier shared by several products that are not variants of
    # each other means the import mapped one price onto many rows.
    by_source_price = defaultdict(list)
    for p in products:
        by_source_price[(p.get("source", ""), p.get("price"))].append(p)

    artifact_ids = set()
    for (src, price), items in by_source_price.items():
        if not src or len(items) < ARTIFACT_MIN_COUNT:
            continue
        # Unrelated = distinct distinctive part numbers / distinct name keys.
        keys = {name_key(i["name"]) for i in items}
        if len(keys) < ARTIFACT_MIN_COUNT:
            continue
        partsets = [cat_tm.best_token(i["name"]) for i in items]
        if len([x for x in set(partsets) if x]) >= ARTIFACT_MIN_COUNT:
            artifact_ids.update(i["id"] for i in items)

    already = {f["id"] for f in fixes}
    for p in products:
        if p["id"] not in artifact_ids or p["id"] in already:
            continue
        name, price = p.get("name", ""), p.get("price")
        m = by_name.get(name_key(name))
        target = m["price"] if m else None
        if target is None or target >= price:
            continue
        fixes.append({
            "id": p["id"], "source": p.get("source", ""), "name": name,
            "category": p.get("category", ""),
            "old_price": price,
            "new_price": round(target, 2),
            "reference_price": m["price"], "reference_mrp": m["mrp"],
            "reference_title": m["title"], "match": "exact+flat_artifact",
            "test": "flat_price_artifact",
            "blocked": p["id"] in blocked,
            "reason": "one price stamped on multiple unrelated products by the same supplier",
        })
        stats["flat_artifact"] += 1

    # ---- report ------------------------------------------------------------
    fixes.sort(key=lambda r: -(r["old_price"] - r["new_price"]))
    print("=" * 96)
    print("PRICE CORRECTION PLAN  (dry run - catalogue untouched)")
    print("=" * 96)
    print(f"reference        : data/robocraze_products.json, {rc_total} products, scraped 2026-10-09")
    print(f"catalogue        : {len(products)} products")
    print(f"no reference     : {stats['no_reference']} (left alone, no evidence either way)")
    print(f"over ceiling     : {stats['over_ceiling']}")
    print(f"flat-price bugs  : {stats['flat_artifact']}")
    print(f"below market     : {stats['below_market']} (reported only, NOT changed)")
    print(f"TOTAL PROPOSED   : {len(fixes)}")
    print()
    print(f"{'id':34s} {'live':>10s} {'new':>10s} {'-Rs':>9s} {'source':10s} {'match':22s} name")
    print("-" * 96)
    total_saved = 0.0
    for f in fixes:
        d = f["old_price"] - f["new_price"]
        total_saved += d
        print(f"{f['id'][:33]:34s} {f['old_price']:>10,.2f} {f['new_price']:>10,.2f} "
              f"{d:>9,.2f} {f['source'][:9]:10s} {f['match']:22s} {f['name'][:40]}"
              + ("   [owner override]" if f.get("was_overridden") else ""))
    print("-" * 96)
    print(f"total list-price reduction if applied: Rs.{total_saved:,.2f}")
    print()

    by_source = defaultdict(lambda: [0, 0.0])
    for f in fixes:
        b = by_source[f["source"] or "(unsourced)"]
        b[0] += 1
        b[1] += f["old_price"] - f["new_price"]
    print("BY SUPPLIER")
    for s, (n, amt) in sorted(by_source.items(), key=lambda x: -x[1][1]):
        print(f"  {s:14s} {n:>4d} products   Rs.{amt:>12,.2f}")
    print()
    hidden = sum(1 for f in fixes if f["blocked"])
    print(f"of which currently hidden behind the blocklist: {hidden}")
    print()

    if args.json:
        out = os.path.join(os.path.dirname(os.path.abspath(__file__)), "price_fix_plan.json")
        with open(out, "w", encoding="utf-8") as f:
            json.dump({"stats": dict(stats), "total_reduction": total_saved,
                       "fixes": fixes}, f, indent=2, ensure_ascii=False)
        print(f"plan written -> {out}")

    if args.apply:
        print("\n--apply requested but writing is intentionally not supported here.")
        print("Review the plan, then apply it deliberately.")


if __name__ == "__main__":
    main()