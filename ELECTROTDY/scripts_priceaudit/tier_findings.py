#!/usr/bin/env python3
"""
Tier the price findings by how much they can be trusted.

A "different form factor" problem dominates the raw audit: a DRV8825 stepper
driver module was being compared against an aluminium heatsink for DRV8825,
because both contain the token "drv8825". Same family, completely different
object, completely different correct price. Those rows are noise.

This script re-scores every finding into tiers:

  TIER A - exact name match, price differs >10%.
           Both records are the same named product. This is either a genuine
           price error or a genuinely different SKU wearing the same name.
           Highest confidence, still needs a human eye.

  TIER B - exact name match, prices agree within 10%.
           Nothing to fix. Proves the reference is trustworthy for this name.

  TIER C - distinctive part number AND the same object class, price differs >10%.
           "HC-SR04 ultrasonic sensor module" vs "HC-SR04 ultrasonic distance
           sensor module" is the same object and the same correct price.

  TIER D - distinctive part number but a DIFFERENT object class. Not a price
           error. Reported separately so it is never mistaken for one.

Object classes are derived from the name, because the catalogue carries no
specifications (specifications is {} on all 3,669 records).
"""

import json
import os
import re
import sys
from collections import defaultdict

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from match import name_key, normalise_text  # noqa: E402
from distinctive import TokenModel  # noqa: E402
from audit_prices import build_reference, load, fmt, pct, CATALOG, ROBOCRAZE_DUMP  # noqa: E402

SAME_PCT = 10.0

# Ordered: the first pattern that matches decides the class. Most specific
# first, because "shield" and "module" coexist in many names.
CLASS_PATTERNS = [
    ("ic", r"\b(ic|integrated circuit|smd ic|dip ic|soic|to-252|datasheet|chip)\b"),
    ("heatsink", r"\bheat\s?sink\b"),
    ("bracket", r"\b(bracket|mount|holder|stand)\b"),
    ("pcb", r"\b(pcb|perf ?board|zero ?board|bread ?board|dot ?board)\b"),
    ("wire", r"\b(jumper|wire|cable|lead|header)\b"),
    ("shield", r"\bshields?\b"),
    ("motor", r"\b(motor|servo|actuator|pump|fan)\b"),
    ("sensor_module", r"\b(sensor|module|detector)\b"),
    ("connector", r"\b(connector|plug|socket|terminal|xt60|jst|xt30)\b"),
    ("regulator", r"\b(regulator|supply|adapter|adaptor|charger|converter|transformer)\b"),
    ("switch", r"\b(switch|button|relay|contactor)\b"),
    ("display", r"\b(display|oled|lcd|led|7-?segment|indicator|screen)\b"),
    ("battery", r"\b(battery|li-?po|li-?ion|18650|cell|pack)\b"),
    ("board", r"\b(board|devkit|development|kit|shield|uno|mega|nano|module)\b"),
]


def object_class(name):
    n = normalise_text(name)
    for cls, pat in CLASS_PATTERNS:
        if re.search(pat, n):
            return cls
    return "other"


def main():
    products = load(CATALOG)
    by_name, by_part, tm, rc_total = build_reference()
    cat_tm = TokenModel([p.get("name", "") for p in products])

    blocked = set()
    bl_path = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                           "frontend", "admin-controls", "data", "blocklist.json")
    if os.path.exists(bl_path):
        blocked = {i["id"] for i in load(bl_path).get("items", [])}

    tiers = defaultdict(list)

    for p in products:
        name = p.get("name", "")
        price = p.get("price")
        if not isinstance(price, (int, float)):
            continue

        k = name_key(name)
        if k in by_name:
            m = by_name[k]
            d = pct(price, m["price"])
            rec = {
                "id": p["id"], "source": p.get("source", ""), "name": name,
                "our_price": price, "market_price": m["price"], "market_title": m["title"],
                "market_mrp": m["mrp"], "delta_pct": round(d, 1),
                "blocked": p["id"] in blocked,
                "our_class": object_class(name), "ref_class": object_class(m["title"]),
                "category": p.get("category", ""),
            }
            if d is None:
                continue
            if abs(d) <= SAME_PCT:
                tiers["B_agree"].append(rec)
            else:
                tiers["A_exact_name_disagree"].append(rec)
            continue

        # part-number tier
        toks = cat_tm.distinctive_tokens(name)
        if not toks:
            continue
        ref = None
        used = None
        for t in toks:
            if t in by_part:
                cands = [r for r in by_part[t] if t in r["parts"]] or by_part[t]
                ref = min(cands, key=lambda r: r["price"])
                used = t
                break
        if not ref:
            continue
        d = pct(price, ref["price"])
        if d is None or abs(d) <= SAME_PCT:
            continue
        oc, rc_ = object_class(name), object_class(ref["title"])
        rec = {
            "id": p["id"], "source": p.get("source", ""), "name": name,
            "our_price": price, "market_price": ref["price"], "market_title": ref["title"],
            "market_mrp": ref["mrp"], "delta_pct": round(d, 1),
            "part": used, "blocked": p["id"] in blocked,
            "our_class": oc, "ref_class": rc_, "category": p.get("category", ""),
        }
        if oc == rc_:
            tiers["C_same_class"].append(rec)
        else:
            tiers["D_different_object"].append(rec)

    order = ["A_exact_name_disagree", "B_agree", "C_same_class", "D_different_object"]
    titles = {
        "A_exact_name_disagree":
            "TIER A - identical product name, prices disagree >10%   (review these first)",
        "B_agree":
            "TIER B - identical product name, prices agree within 10%   (sanity check)",
        "C_same_class":
            "TIER C - same part number AND same object class, prices disagree >10%",
        "D_different_object":
            "TIER D - same part number, DIFFERENT object class   (NOT a price error - noise)",
    }

    print("=" * 90)
    print("FINDINGS TIERS BY TRUSTWORTHINESS")
    print("=" * 90)
    for k in order:
        rows = sorted(tiers[k], key=lambda r: -abs(r["delta_pct"]))
        print(f"\n{titles[k]}")
        print(f"count: {len(rows)}")
        print("-" * 90)
        limit = 45 if k != "B_agree" else 12
        for r in rows[:limit]:
            extra = ""
            if k == "C_same_class":
                extra = f"[{r['our_class']}={r['ref_class']}]"
            if k == "D_different_object":
                extra = f"[{r['our_class']}!={r['ref_class']}]"
            print(f"{r['delta_pct']:9.1f}%  ours {fmt(r['our_price']):>11}  ref {fmt(r['market_price']):>10}"
                  f"  {r['source'][:9]:9s}{'  [HIDDEN]' if r['blocked'] else ''} {extra}")
            print(f"      ours: {r['name'][:80]}")
            print(f"      ref : {r['market_title'][:80]}")
        if len(rows) > limit:
            print(f"    ... and {len(rows)-limit} more")

    out = os.path.join(os.path.dirname(os.path.abspath(__file__)), "report_tiers.json")
    with open(out, "w", encoding="utf-8") as f:
        json.dump({k: tiers[k] for k in order}, f, indent=2, ensure_ascii=False)
    print(f"\nfull tiered findings -> {out}")


if __name__ == "__main__":
    main()