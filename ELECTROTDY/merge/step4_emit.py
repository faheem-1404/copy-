"""Step 4 - emit data/robocraze_catalog.json (standalone) and the combined file.

Key design decision for reversibility: the Robocraze catalog is written to its
OWN file. Nothing in the existing catalog is modified. Reverting the whole
merge is therefore "delete the file, or point the fetch at the other file" -
there is no in-place edit to undo.

This script writes:
  data/robocraze_catalog.json          <- the new source, on its own
  data/unified_catalog_merged.json     <- current + robocraze, drop-in
  frontend/public/data/robocraze_catalog.json      (mirror)
  frontend/public/data/unified_catalog_merged.json (mirror)
"""

import csv
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from merge_lib import CATEGORIES, CURRENT, CURRENT_FRONTEND, OUT, load_current

ROOT = Path("/Users/shawn/ELECTRODY")
DEST = ROOT / "data/robocraze_catalog.json"
DEST_MERGED = ROOT / "data/unified_catalog_merged.json"
MIRROR = ROOT / "frontend/public/data"

# Fields the React app actually reads, plus provenance kept for future work.
PUBLIC_FIELDS = ["id", "source", "sourceId", "name", "category", "description",
                 "basePrice", "markup", "price", "currency", "image", "inStock",
                 "stockQuantity", "specifications", "verified_image_url",
                 "status", "is_generic", "searchText"]
META_FIELDS = ["_vendor", "_tags", "_productType", "_imageUrls", "_packQty",
               "_sourceUrl", "_categoryConfidence", "_categoryMethod"]


def main():
    clean = json.loads((OUT / "robocraze_clean.json").read_text(encoding="utf-8"))
    auto_skip = {s["rc_id"] for s in
                 json.loads((OUT / "clash_auto_skip.json").read_text(encoding="utf-8"))}

    # Honour decisions from the review CSV if the user filled any in.
    decisions = {}
    clash_csv = OUT / "clash_review.csv"
    if clash_csv.exists():
        with clash_csv.open(encoding="utf-8") as f:
            for row in csv.DictReader(f):
                d = (row.get("decision") or "").strip()
                if d:
                    decisions[row["rc_id"]] = d
    print(f"review decisions recorded: {len(decisions)}")

    # Exact-name guard. Similarity matching (step 2) is probabilistic; this is
    # deterministic. Any Robocraze item whose normalised title already exists in
    # the current catalog is dropped regardless of what step 2 concluded.
    from merge_lib import norm_key
    current_keys = {norm_key(c["name"]) for c in load_current()}

    kept, dropped = [], {"auto_skip": 0, "exact_name_dup": 0,
                         "switch_to_current": 0, "drop": 0}
    exact_log = []
    for r in clean:
        rid = r["id"]
        if rid in auto_skip:
            dropped["auto_skip"] += 1
            continue
        if norm_key(r["name"]) in current_keys:
            dropped["exact_name_dup"] += 1
            exact_log.append({"rc_id": rid, "rc_name": r["name"],
                              "rc_price": r["price"]})
            continue
        d = decisions.get(rid)
        if d == "keep_current":
            dropped["switch_to_current"] += 1
            continue
        if d == "drop":
            dropped["drop"] += 1
            continue
        rec = {k: r.get(k) for k in PUBLIC_FIELDS}
        rec.update({k: r.get(k) for k in META_FIELDS})
        rec["status"] = "approved"
        kept.append(rec)

    print(f"emitting {len(kept)} Robocraze records")
    print(f"  dropped: {dropped}")
    (OUT / "exact_name_duplicates.json").write_text(
        json.dumps(exact_log, indent=1, ensure_ascii=False), encoding="utf-8")
    for e in exact_log:
        print(f"    exact-name dup dropped: {e['rc_name'][:56]} (Rs.{e['rc_price']:,.0f})")

    # ---- standalone file -------------------------------------------------
    DEST.write_text(json.dumps(kept, indent=1, ensure_ascii=False), encoding="utf-8")
    print(f"\nwrote {DEST.relative_to(ROOT)}  ({DEST.stat().st_size:,} bytes)")

    # ---- combined file ---------------------------------------------------
    current = load_current()
    combined = list(current) + kept
    DESTRACT = OUT / "combined_catalog.json"
    DESTRACT.write_text(json.dumps(combined, indent=1, ensure_ascii=False),
                        encoding="utf-8")
    print(f"wrote merge_output/combined_catalog.json  ({len(combined):,} items)")

    # ---- mirrors for the Vite app ---------------------------------------
    MIRROR.mkdir(parents=True, exist_ok=True)
    (MIRROR / "robocraze_catalog.json").write_text(
        DEST.read_text(encoding="utf-8"), encoding="utf-8")
    (MIRROR / "unified_catalog_merged.json").write_text(
        json.dumps(combined, indent=1, ensure_ascii=False), encoding="utf-8")
    print(f"mirrored to frontend/public/data/")

    # ---- summary for humans ------------------------------------------------
    from collections import Counter
    print("\ncombined breakdown by source:")
    for k, v in Counter(x.get("source") or "(blank)" for x in combined).most_common():
        print(f"  {v:>5}  {k}")
    print("\nnew Robocraze items by category:")
    for k, v in Counter(x["category"] for x in kept).most_common():
        print(f"  {v:>5}  {k}")
    prices = [x["price"] for x in kept]
    print(f"\nprice range: Rs.{min(prices):,.0f} - Rs.{max(prices):,.0f}")


if __name__ == "__main__":
    main()