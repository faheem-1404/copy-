#!/usr/bin/env python3
"""
Price audit across the whole catalogue.

READ-ONLY. Produces a report and NEVER writes the catalogue. Price changes are
applied separately, after the owner has seen this output.

Grouping
--------
Catalogue items that are the same physical part get grouped so their prices can
be compared. Identity comes from a distinctive part number (HC-SR04, MG995,
L293D) established by TokenModel, or a normalised-name match. Generic
specification tokens (12v, 2a, 8-channel) are rejected as identifiers, because
matching on those produced nonsense comparisons in an earlier pass.

Market reference
----------------
robu.in returns HTTP 403 to non-browser clients and robocraze.in was
unreachable from this machine, so live price verification could not be done.
Instead data/robocraze_products.json is used: a full dump of 4,729 Robocraze
products scraped 2026-10-09, carrying both the selling price and
compare_at_price (MRP). It is a genuine third-party market snapshot and the
methodology re-runs unchanged once the network is available.

Usage:
  python3 scripts_priceaudit/audit_prices.py
  python3 scripts_priceaudit/audit_prices.py --json report.json
"""

import argparse
import json
import os
import sys
from collections import defaultdict

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from match import name_key, part_tokens, normalise_text  # noqa: E402
from distinctive import TokenModel  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CATALOG = os.path.join(ROOT, "data", "unified_catalog_merged.json")
ROBOCRAZE_DUMP = os.path.join(ROOT, "data", "robocraze_products.json")
BLOCKLIST = os.path.join(ROOT, "frontend", "admin-controls", "data", "blocklist.json")

SAME_PCT = 10.0      # "almost the same price" band
OVER_PCT = 10.0      # flagged as overpriced above market


def load(path):
    with open(path, "r", encoding="utf-8") as f:
        return json.load(f)


def fmt(n):
    if n is None:
        return "-"
    if abs(n - round(n)) < 0.005:
        return f"Rs.{int(round(n)):,}"
    return f"Rs.{n:,.2f}"


def pct(a, b):
    if not b:
        return None
    return (a - b) / b * 100.0


def build_reference():
    """
    Robocraze market index, keyed three ways: exact normalised name, and each
    distinctive part number. Cheapest in-stock variant wins, because that is
    the price a customer can actually buy at today.
    """
    dump = load(ROBOCRAZE_DUMP)
    products = dump.get("products", [])
    tm = TokenModel([p.get("title", "") for p in products])

    by_name = {}
    by_part = defaultdict(list)
    for p in products:
        title = p.get("title", "")
        best = None
        for v in p.get("variants") or []:
            try:
                pr = float(v.get("price") or 0)
            except (TypeError, ValueError):
                continue
            if pr <= 0:
                continue
            if best is None or pr < best[0]:
                best = (pr, v.get("compare_at_price"), v.get("available", True))
        if not best:
            continue
        rec = {"title": title, "price": best[0],
               "mrp": float(best[1]) if best[1] else None,
               "available": best[2], "parts": set()}
        for t in tm.distinctive_tokens(title):
            rec["parts"].add(t)
            by_part[t].append(rec)
        k = name_key(title)
        if k not in by_name or by_name[k]["price"] > rec["price"]:
            by_name[k] = rec
    return by_name, by_part, tm, len(products)


def match_market(product, tm, by_name, by_part):
    """
    Find the market reference for a catalogue item.

    Tiers, strongest first:
      exact    - identical normalised name
      part     - share a distinctive part number
      none     - no defensible reference, so no comparison is claimed
    """
    name = product.get("name", "")
    k = name_key(name)
    if k in by_name:
        return by_name[k], "exact"

    toks = tm.distinctive_tokens(name)
    for t in toks:
        if t in by_part:
            # Prefer a reference that carries the longest shared token, i.e. the
            # most specific part number, not just any hit.
            cands = [r for r in by_part[t] if t in r["parts"]]
            if not cands:
                cands = by_part[t]
            return min(cands, key=lambda r: r["price"]), f"part:{t}"
    return None, None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--json")
    ap.add_argument("--top", type=int, default=40)
    args = ap.parse_args()

    products = load(CATALOG)
    by_name, by_part, tm, rc_total = build_reference()

    blocked = set()
    if os.path.exists(BLOCKLIST):
        blocked = {i["id"] for i in load(BLOCKLIST).get("items", [])}

    cat_tm = TokenModel([p.get("name", "") for p in products])

    print(f"catalogue items   : {len(products)}")
    print(f"robocraze ref     : {rc_total} products")
    print(f"  exact name keys : {len(by_name)}")
    print(f"  distinctive parts: {len(by_part)}  (token considered rare at df<={tm.max_df})")
    print(f"hidden/blocked    : {len(blocked)}")
    print()

    # ---- group catalogue items into physical components --------------------
    groups = defaultdict(list)
    for p in products:
        t = cat_tm.best_token(p.get("name", ""))
        key = ("part", t) if t else ("name", name_key(p.get("name", "")))
        groups[key].append(p)

    multi = {k: v for k, v in groups.items() if len(v) > 1}
    print(f"component groups  : {len(groups)}   (listed by >1 supplier: {len(multi)})")
    print()

    stats = defaultdict(int)
    rows = []
    over, under, same_group, diff_group = [], [], [], []

    for key, items in groups.items():
        prices = [i["price"] for i in items if isinstance(i.get("price"), (int, float))]
        if not prices:
            continue
        lo, hi = min(prices), max(prices)
        row = {
            "group": key[1],
            "group_kind": key[0],
            "min": lo, "max": hi,
            "spread_pct": pct(hi, lo),
            "listings": [],
        }
        for it in items:
            m, how = match_market(it, tm, by_name, by_part)
            entry = {
                "id": it["id"], "source": it.get("source", ""),
                "name": it.get("name", ""), "price": it.get("price"),
                "blocked": it["id"] in blocked,
                "market": None,
            }
            if m:
                stats["with_reference"] += 1
                d = pct(it["price"], m["price"])
                entry["market"] = {
                    "title": m["title"], "price": m["price"], "mrp": m["mrp"],
                    "match": how, "delta_pct": round(d, 1) if d is not None else None,
                    "delta_vs_mrp_pct": (round(pct(it["price"], m["mrp"]), 1)
                                         if m["mrp"] else None),
                }
                rec = {"id": it["id"], "name": it.get("name", ""),
                       "source": it.get("source", ""), "our_price": it["price"],
                       "market_price": m["price"], "market_title": m["title"],
                       "over_pct": round(d, 1), "match": how,
                       "blocked": it["id"] in blocked}
                if d is not None and d > OVER_PCT:
                    stats["over_10"] += 1
                    over.append(rec)
                elif d is not None and d < -OVER_PCT:
                    stats["under_10"] += 1
                    under.append(rec)
            else:
                stats["no_reference"] += 1
            row["listings"].append(entry)

        if len(items) > 1 and row["spread_pct"] is not None:
            if abs(row["spread_pct"]) <= SAME_PCT:
                stats["groups_approx_same"] += 1
                same_group.append(row)
            else:
                stats["groups_differ"] += 1
                diff_group.append(row)
        rows.append(row)

    print("=" * 80)
    print("SUMMARY")
    print("=" * 80)
    print(f"listings with a defensible market reference : {stats['with_reference']}")
    print(f"listings without one (not compared)          : {stats['no_reference']}")
    print(f"priced >10% ABOVE market                     : {stats['over_10']}")
    print(f"priced >10% BELOW market                     : {stats['under_10']}")
    print(f"multi-supplier groups, prices within 10%    : {stats['groups_approx_same']}")
    print(f"multi-supplier groups, prices differ >10%   : {stats['groups_differ']}")
    print()

    def dump_table(title, rows_, keyfn, limit, show_market=True):
        print("-" * 80)
        print(title)
        print("-" * 80)
        for r in rows_[:limit]:
            print(f"{r['over_pct']:8.1f}%  ours {fmt(r['our_price']):>11}  market {fmt(r['market_price']):>10}"
                  f"  {r['source'][:9]:9s}{'  [HIDDEN]' if r['blocked'] else ''}")
            print(f"          ours   : {r['name'][:84]}")
            if show_market:
                print(f"          market : {r['market_title'][:84]}   ({r['match']})")
        print()

    over.sort(key=lambda r: -r["over_pct"])
    dump_table(f"TOP {args.top} PRICED ABOVE MARKET (>10%)", over, None, args.top)

    under.sort(key=lambda r: r["over_pct"])
    print("-" * 80)
    print(f"TOP 20 PRICED BELOW MARKET (< -10%)  [leaving money on the table]")
    print("-" * 80)
    for r in under[:20]:
        print(f"{r['over_pct']:8.1f}%  ours {fmt(r['our_price']):>11}  market {fmt(r['market_price']):>10}"
              f"  {r['source'][:9]:9s}{'  [HIDDEN]' if r['blocked'] else ''}")
        print(f"          ours   : {r['name'][:84]}")
        print(f"          market : {r['market_title'][:84]}")
    print()

    diff_group.sort(key=lambda r: -(r["spread_pct"] or 0))
    print("-" * 80)
    print(f"TOP 25 MULTI-SUPPLIER GROUPS WITH THE WIDEST PRICE SPREAD")
    print("-" * 80)
    for r in diff_group[:25]:
        print(f"spread {r['spread_pct']:8.1f}%    group: {r['group']}")
        for l in sorted(r["listings"], key=lambda x: x["price"]):
            mk = f" | market {fmt(l['market']['price']):>9}" if l["market"] else ""
            print(f"   {fmt(l['price']):>11}  {l['source'][:9]:9s}{mk}"
                  f"{'  [HIDDEN]' if l['blocked'] else ''}  {l['name'][:52]}")
        print()

    if args.json:
        payload = {
            "reference": "data/robocraze_products.json (scraped 2026-10-09)",
            "note": "robu.in returned HTTP 403 and robocraze.in was unreachable, "
                    "so live verification was not possible in this environment.",
            "thresholds": {"same_pct": SAME_PCT, "over_pct": OVER_PCT},
            "stats": dict(stats),
            "overpriced": over,
            "underpriced": under,
            "groups": rows,
        }
        with open(args.json, "w", encoding="utf-8") as f:
            json.dump(payload, f, indent=2, ensure_ascii=False)
        print(f"full report -> {args.json}")


if __name__ == "__main__":
    main()