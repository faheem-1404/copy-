#!/usr/bin/env python3
"""Re-file catalog items whose name contradicts their assigned category.

Run with no arguments for a dry run that writes the review CSV and changes
nothing. Add --apply to rewrite the three catalog copies in place.

Every move is recorded in merge_output/recategorisation.csv so the owner can
audit or reverse any individual decision. Drone parts are never touched - they
live in "Drone Components" by the owner's request.

Why this is not just step3_categories.py
-----------------------------------------
The original pass mapped Robocraze product-type labels onto categories with a
flat lookup table, so a "Drone Frame Kit" landed in Motors and an "ESP32
Development Board" landed in Wireless purely because of how the vendor typed
the product. See category_rules.py for the scoring model.
"""

import csv
import json
import shutil
import sys
from collections import Counter
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from category_rules import suggest_category  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "merge_output"
REVIEW = OUT / "recategorisation.csv"

TARGETS = [
    ROOT / "merge_output/combined_catalog.json",
    ROOT / "data/unified_catalog_merged.json",
    ROOT / "frontend/public/data/unified_catalog_merged.json",
]


def main():
    apply = "--apply" in sys.argv
    catalog_path = TARGETS[0]
    catalog = json.loads(catalog_path.read_text(encoding="utf-8"))

    moves = []
    for p in catalog:
        new = suggest_category(p)
        if new:
            moves.append({
                "id": p["id"],
                "from": p["category"],
                "to": new,
                "name": p["name"],
                "decision": "",
            })

    # Only (re)write the review sheet when there is something to record.
    # Writing an empty sheet on a second run silently destroyed the audit trail
    # of what had actually moved, which is the one thing this file is for.
    if moves or not REVIEW.exists():
        with REVIEW.open("w", newline="", encoding="utf-8") as f:
            w = csv.DictWriter(f, fieldnames=["id", "from", "to", "name", "decision"])
            w.writeheader()
            w.writerows(moves)
        print(f"review sheet   : {REVIEW.relative_to(ROOT)} ({len(moves)} rows)")
    else:
        print(f"review sheet   : {REVIEW.relative_to(ROOT)} unchanged "
              f"(no moves this run)")

    if not apply:
        print("\n(dry run - nothing written. rerun with --apply)")
        _report(moves, catalog)
        return

    if not moves:
        print("\nnothing to do")
        return

    for target in TARGETS:
        if not target.exists():
            print(f"  skip (missing) {target.relative_to(ROOT)}")
            continue
        data = json.loads(target.read_text(encoding="utf-8"))
        before_total = len(data)
        moved = 0
        for p in data:
            s = suggest_category(p)
            if s:
                p["category"] = s
                p["_recategorised"] = True
                moved += 1
        # The total must be identical across every copy: a re-file moves an
        # item between buckets, it never creates or drops one.
        assert len(data) == before_total, "catalog size changed!"
        target.write_text(json.dumps(data, indent=1, ensure_ascii=False),
                          encoding="utf-8")
        print(f"  wrote {target.relative_to(ROOT)}  ({moved} moved, {len(data)} total)")

    print("\nDone - no rebuild needed, the app fetches the JSON directly in dev.")
    _report(moves, catalog)


def _report(moves, catalog):
    pairs = Counter((m["from"], m["to"]) for m in moves)
    print(f"\n{'from':<36}{'to':<34}{'n'}")
    for (a, b), n in pairs.most_common():
        print(f"{a:<36}{b:<34}{n}")

    before = Counter(p["category"] for p in catalog)
    after = Counter()
    for p in catalog:
        m = next((x for x in moves if x["id"] == p["id"]), None)
        after[m["to"] if m else p["category"]] += 1
    print(f"\n{'category':<36}{'before':>8}{'after':>8}{'delta':>8}")
    for cat in sorted(set(before) | set(after)):
        b, a2 = before.get(cat, 0), after.get(cat, 0)
        print(f"{cat:<36}{b:>8}{a2:>8}{a2 - b:>+8}")
    print(f"\n{'TOTAL':<36}{sum(before.values()):>8}{sum(after.values()):>8}"
          f"{sum(after.values()) - sum(before.values()):>+8}")


if __name__ == "__main__":
    main()