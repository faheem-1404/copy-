#!/usr/bin/env python3
"""Move every drone item into the "Drone Components" category.

The first import (step6_drone.py) filed the 80 drone parts across the existing
functional categories, so the drone list was scattered over 8 of the 11
categories and could not be browsed as one section. The owner asked for a
dedicated Drone category instead.

This is a one-off migration over data that already exists. It is idempotent and
safe to re-run: it only touches records carrying `_drone: true`.

step6_drone.py has been updated to write the same category, so a full rebuild
produces the same result and this script is not needed again.
"""

import json
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DRONE_CATEGORY = "Drone Components"

TARGETS = [
    ROOT / "merge_output/combined_catalog.json",
    ROOT / "data/unified_catalog_merged.json",
    ROOT / "frontend/public/data/unified_catalog_merged.json",
]


def main():
    apply = "--apply" in sys.argv

    for path in TARGETS:
        if not path.exists():
            print(f"  skip (missing)  {path.relative_to(ROOT)}")
            continue

        catalog = json.loads(path.read_text(encoding="utf-8"))
        drone = [p for p in catalog if p.get("_drone")]

        before = Counter(p.get("category") for p in drone)
        moved = 0
        for p in drone:
            if p.get("category") != DRONE_CATEGORY:
                p["category"] = DRONE_CATEGORY
                moved += 1

        print(f"\n{path.relative_to(ROOT)}")
        print(f"  drone records : {len(drone)}")
        print(f"  moved         : {moved}")
        if moved:
            print("  from          : " + ", ".join(
                f"{k} x{v}" for k, v in before.most_common() if k != DRONE_CATEGORY))
            missing_group = [p["id"] for p in drone if not p.get("_droneCategory")]
            if missing_group:
                print(f"  WARNING: {len(missing_group)} drone items have no "
                      f"_droneCategory: {missing_group[:5]}")

        if moved and apply:
            path.write_text(json.dumps(catalog, indent=1, ensure_ascii=False),
                            encoding="utf-8")
            print("  written")
        elif moved:
            print("  (dry run - add --apply to write)")
        else:
            print("  already up to date")

    if apply:
        print("\nDone. Reload the page; no rebuild needed (the app fetches the "
              "JSON directly in dev).")


if __name__ == "__main__":
    main()