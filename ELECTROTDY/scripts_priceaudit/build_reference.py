#!/usr/bin/env python3
"""
Build the market reference that reprice.mjs consumes.

Emits scripts_priceaudit/market_reference.json:
  byName  normalised product name -> {price, mrp}
  byPart  distinctive part number -> {price, mrp}
  tokens_of  product id -> its distinctive tokens (so the JS side can do the
             part-number fallback without re-implementing the model)

The source of truth is data/robocraze_products.json: a full Robocraze dump of
4,729 products scraped 2026-10-09 carrying both the selling price and
compare_at_price (MRP). robu.in returns HTTP 403 to non-browser clients, so
live verification was not possible; this snapshot is the available market
reference and re-runs unchanged once the network is reachable.

Cheapest in-stock variant wins, because that is the price a customer can
actually buy at today.

Usage:
  python3 scripts_priceaudit/build_reference.py
"""

import json
import os
import sys
from collections import defaultdict

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from match import name_key  # noqa: E402
from distinctive import TokenModel  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DUMP = os.path.join(ROOT, "data", "robocraze_products.json")
CATALOG = os.path.join(ROOT, "data", "unified_catalog_merged.json")
OUT = os.path.join(ROOT, "scripts_priceaudit", "market_reference.json")


def main():
    dump = json.load(open(DUMP, encoding="utf-8"))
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
                best = (pr, v.get("compare_at_price"))
        if not best:
            continue

        price = best[0]
        mrp = float(best[1]) if best[1] else None
        toks = tm.distinctive_tokens(title)

        k = name_key(title)
        if k not in by_name or by_name[k]["price"] > price:
            by_name[k] = {"price": price, "mrp": mrp, "title": title}

        for t in toks:
            by_part[t].append({"price": price, "mrp": mrp, "title": title})

    # keep the cheapest reference per part token
    by_part_out = {}
    for t, lst in by_part.items():
        by_part_out[t] = min(lst, key=lambda r: r["price"])

    # Precompute the normalised key per catalogue product. It cannot be shipped
    # as a Python function inside JSON, and re-implementing name_key() in JS
    # would risk the two implementations drifting apart - the exact class of bug
    # that makes a price comparison silently match the wrong product.
    catalog = json.load(open(CATALOG, encoding="utf-8"))
    cat_tm = TokenModel([p.get("name", "") for p in catalog])
    tokens_of = {p["id"]: cat_tm.distinctive_tokens(p.get("name", "")) for p in catalog}
    name_key_of = {p["id"]: name_key(p.get("name", "")) for p in catalog}

    payload = {
        "generated_from": os.path.relpath(DUMP, ROOT),
        "scraped_at": dump.get("scraped_at"),
        "products": len(products),
        "byName": by_name,
        "byPart": by_part_out,
        "tokens_of": tokens_of,
        "name_key_of": name_key_of,
    }
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False)

    print(f"wrote {os.path.relpath(OUT, ROOT)}")
    print(f"  reference products : {len(products)}")
    print(f"  exact name keys    : {len(by_name)}")
    print(f"  distinctive parts  : {len(by_part_out)}")
    print(f"  catalogue tokens   : {len(tokens_of)}")
    with_mrp = sum(1 for v in by_name.values() if v["mrp"])
    print(f"  entries carrying MRP: {with_mrp}")


if __name__ == "__main__":
    main()
