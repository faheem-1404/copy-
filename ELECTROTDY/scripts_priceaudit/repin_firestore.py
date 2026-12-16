#!/usr/bin/env python3
"""
Re-price the Firestore overrides pins by a flat percentage.

WHY THIS EXISTS
---------------
Prices reach the storefront through an overrides document layered over the
static catalogue (frontend/src/utils/catalogControls.js). The override layer
is a per-id overlay and the cloud copy WINS, so any product carrying a pin
keeps showing its pinned price no matter what the catalogue says.

A +15% uplift that only edits the catalogue therefore leaves every pinned
product on its old price - 18 of them here, including the OLED every
customer sees first. The site looks unchanged and the uplift looks broken.

THE PINS ARE RAISED, NOT RESET
-------------------------------
Setting a pin back to the catalogue price would undo deliberate pricing. The
Arduino Uno is pinned at Rs300 against a catalogue price of Rs2,668; that is
a loss-leader, not a stale number. Resetting it would jump the price by
almost 9x overnight. So each pin is multiplied by the same percentage as the
catalogue, which keeps every product's relative discount exactly as set and
still gives the 15% everywhere.

READS WORK, WRITES DO NOT
-------------------------
The overrides document is world-readable, so this script can read it. Writes
return HTTP 403: Firestore rules correctly require an authenticated admin
session and this repo holds no service account. The script therefore only
produces a payload. Apply it from the admin panel's "Price uplift" tab, which
writes with the owner's own session.

Usage:
    python3 scripts_priceaudit/repin_firestore.py [--pct 15] [--out FILE]
"""

import argparse
import json
import urllib.request

KEY = "AIzaSyD-RRccBcfu5RCMh_x8b95QlKQDFywwXMU"
PROJECT = "zyphravision---1"
DOC = "overrides"
COLLECTION = "catalogControls"
URL = (
    f"https://firestore.googleapis.com/v1/projects/{PROJECT}"
    f"/databases/(default)/documents/{COLLECTION}/{DOC}?key={KEY}"
)

# Editable fields; anything else on a record is carried across untouched.
SCALARS = {
    "stringValue": str,
    "doubleValue": float,
    "integerValue": int,
    "booleanValue": bool,
    "nullValue": lambda _: None,
}


def unwrap(value):
    """Firestore REST wraps every value: {"stringValue": "x"} -> "x".

    Branches on the type tag explicitly. A dict of coerced values, or a
    dict.get() with conversions in the arguments, evaluates the conversion
    for every branch and raises ValueError on a string field such as an id.
    """
    if not isinstance(value, dict) or len(value) != 1:
        return value
    tag, raw = next(iter(value.items()))
    conv = SCALARS.get(tag)
    return conv(raw) if conv else raw


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--pct", type=float, default=15.0, help="percentage to raise pins by")
    ap.add_argument("--out", default="scripts_priceaudit/repin_payload.json")
    args = ap.parse_args()

    factor = 1 + args.pct / 100.0

    with urllib.request.urlopen(URL, timeout=30) as r:
        doc = json.load(r)

    pins = doc.get("fields", {}).get("products", {}).get("mapValue", {}).get("fields", {})
    if not pins:
        raise SystemExit("no pins found in the overrides document")

    out = {}
    changed = []
    for pid, rec in sorted(pins.items()):
        fields = rec.get("mapValue", {}).get("fields", {})
        price = unwrap(fields.get("price", {}))
        if not isinstance(price, (int, float)) or price <= 0:
            continue
        new_price = max(round(price * factor), price + 1)
        # Carry every other field across so a write cannot blank out a
        # renamed item or a replaced image.
        out[pid] = {
            k: (new_price if k == "price" else unwrap(v)) for k, v in fields.items()
        }
        if new_price != price:
            changed.append((pid, price, new_price))

    payload = {
        "note": (
            f"Firestore overrides pins re-priced +{args.pct:g}% on 2026-10-18. "
            "Each pin raised by the same percentage as the catalogue rather than "
            "reset to the catalogue price, so deliberate bargains survive (Arduino "
            "Uno goes 300 -> 345, not 2668). Non-price fields preserved verbatim."
        ),
        "products": out,
    }
    with open(args.out, "w") as fh:
        json.dump(payload, fh, indent=1)

    print(f"pins read from Firestore : {len(pins)}")
    print(f"pins in payload          : {len(out)}")
    print(f"pins whose price changed : {len(changed)}")
    print()
    print(f"{'product':34s}{'was':>8}{'now':>8}")
    print("-" * 52)
    for pid, a, b in changed:
        print(f"{pid[:33]:34s}{a:>8.0f}{b:>8.0f}")
    print()
    print(f"payload -> {args.out}")
    print("Apply it from the admin panel: Price uplift tab.")


if __name__ == "__main__":
    main()
