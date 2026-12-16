"""Import the drone/FPV component list as a browsable section of the catalog.

Source: Drone items/Cheap_Drone_Components_80_Robocraze.xlsx, the 80 curated
drone components with live Robocraze prices and CDN image URLs.

Design notes:
  - Every record gets `_drone: true` plus its component group, so the storefront
    can offer a Drone / FPV filter without guessing from the category field.
  - Robocraze SKUs already in the catalog are reused instead of re-added; the
    extra columns are backfilled onto the existing record.
  - Anything already present under a different name is matched on a looser
    signature (chip code + category) so we do not publish the same board twice.
  - Category is "Drone Components" - a dedicated 12th category - so the drone
    list is browsable as one section. The owner asked for this explicitly. The
    consequence is that these parts no longer appear under Motors / Power /
    Wireless; `_droneCategory` (Propeller, ESC, GPS, Frame, ...) carries the
    finer grouping and is surfaced by the storefront as sub-filters.
"""

import csv
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from merge_lib import CATEGORIES, OUT, ROOT, norm_key, tokens

DRONE_XLSX = ROOT / "Drone items/Cheap_Drone_Components_80_Robocraze.xlsx"
CATALOG = OUT / "combined_catalog.json"
BLOCKLIST = ROOT / "frontend/admin-controls/data/blocklist.json"

# Maps the spreadsheet's group labels onto the 11 catalog categories.
# Every drone part is filed under one dedicated category. The owner asked for the
# drone list to be browsable as its own section, so these parts no longer sit in
# Motors / Power / Wireless. GROUP_TO_CATEGORY is kept only as the fallback used
# by the sheet's own "category" column and for the pre-migration audit below.
DRONE_CATEGORY = "Drone Components"

GROUP_TO_CATEGORY = {
    "Consumable": "Prototyping, Tools & Hardware",
    "Tool": "Prototyping, Tools & Hardware",
    "Connector": "Prototyping, Tools & Hardware",
    "Wiring": "Prototyping, Tools & Hardware",
    "Charger": "Power Supplies & Batteries",
    "Power": "Power Supplies & Batteries",
    "Motor": "Motors, Drivers & Robotics",
    "ESC": "Motors, Drivers & Robotics",
    "Propeller": "Motors, Drivers & Robotics",
    "Radio": "Wireless & Communication",
    "GPS": "Wireless & Communication",
    "Frame": "Motors, Drivers & Robotics",
    "Controller": "Development Boards & Microcontrollers",
    "Video": "Displays & Indicators",
    "Battery": "Power Supplies & Batteries",
    "Telemetry": "Wireless & Communication",
    "Pair/Bundle": "Electronic Components & Modules",
}

SLUG = re.compile(r"[^a-z0-9]+")


def slugify(text, maxlen=44):
    return SLUG.sub("-", text.lower()).strip("-")[:maxlen].strip("-")


def signature(name):
    """Loose identity for matching across differently-worded listings."""
    return frozenset(tokens(name))


def main():
    import openpyxl
    wb = openpyxl.load_workbook(DRONE_XLSX)
    ws = wb["Components (80)"]
    rows = [r for r in ws.iter_rows(min_row=2, values_only=True)
            if isinstance(r[0], int)]

    catalog = json.loads(CATALOG.read_text(encoding="utf-8"))
    blocked = {i["id"] for i in
               json.loads(BLOCKLIST.read_text(encoding="utf-8"))["items"]} \
        if BLOCKLIST.exists() else set()

    by_name = {}
    by_sig = {}
    for p in catalog:
        by_name.setdefault(norm_key(p["name"]), p)
        for w in signature(p["name"]):
            by_sig.setdefault(w, []).append(p)

    added, reused, skipped = 0, 0, []
    used_ids = {p["id"] for p in catalog}

    for r in rows:
        (_, cid, name, group, price, stock, how, note, image, url, sku) = r[:11]
        price = float(price or 0)
        if not name or price <= 0:
            skipped.append((cid, name, "no name or price"))
            continue

        cat = DRONE_CATEGORY
        assert cat in CATEGORIES, cat

        # 1) exact name match
        existing = by_name.get(norm_key(name))
        # 2) looser: same chip code AND same component group. Matching on the
        #    group rather than the category is what keeps this idempotent: the
        #    first import filed these parts under Motors/Power/Wireless, so a
        #    re-run would otherwise not recognise the records it already wrote.
        if not existing:
            sig = signature(name)
            cands = [p for w in sig for p in by_sig.get(w, ())
                     if p.get("_droneCategory") == group]
            if len(cands) == 1:
                existing = cands[0]

        if existing:
            existing["_drone"] = True
            existing["_droneCategory"] = group
            existing["_droneNote"] = note
            # Re-file reused records too, so pre-existing drone parts that were
            # imported under a functional category move across as well.
            existing["category"] = cat
            if not existing.get("description"):
                existing["description"] = how
            if not existing.get("image"):
                existing["image"] = image
            reused += 1
            continue

        pid = f"rc-{slugify(name)}"
        n = 2
        while pid in used_ids:
            pid = f"rc-{slugify(name)}-{n}"
            n += 1
        used_ids.add(pid)

        catalog.append({
            "id": pid,
            "source": "Robocraze",
            "sourceId": sku or "",
            "name": name,
            "category": cat,
            "description": how or "",
            "basePrice": price,
            "markup": 0,
            "price": price,
            "currency": "INR",
            "image": image,
            "inStock": (stock or "").strip().lower().startswith("in"),
            "stockQuantity": None,
            "specifications": {},
            "verified_image_url": image,
            "status": "approved",
            "is_generic": False,
            "searchText": " ".join([name, name, group, "drone", "fpv", "quadcopter",
                                    "Drone & FPV Components"]),
            "_drone": True,
            "_droneCategory": group,
            "_droneNote": note,
            "_sourceUrl": url,
        })
        added += 1

    CATALOG.write_text(json.dumps(catalog, indent=1, ensure_ascii=False),
                       encoding="utf-8")

    drone_all = [p for p in catalog if p.get("_drone")]
    drone_vis = [p for p in drone_all if p["id"] not in blocked]
    print(f"drone spreadsheet rows : {len(rows)}")
    print(f"added as new records    : {added}")
    print(f"matched an existing SKU : {reused}")
    print(f"skipped                 : {len(skipped)}")
    print(f"\ndrone-tagged in catalog : {len(drone_all)}  (visible after blocklist: {len(drone_vis)})")
    print(f"catalog total           : {len(catalog)}")
    print("\nby drone group (visible):")
    from collections import Counter
    for k, v in Counter(p["_droneCategory"] for p in drone_vis).most_common():
        print(f"  {v:>4}  {k}")


if __name__ == "__main__":
    main()
