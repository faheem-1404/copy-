#!/usr/bin/env python3
"""
Merge Verified Batches Script
=============================
Collects all reviewed batches (batch_01 to batch_10) and merges verified image URLs
back into the main unified_catalog.json and catalog_data.js.
"""

import os
import json
import glob

CURRENT_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.dirname(CURRENT_DIR)
DATA_DIR = os.path.join(PROJECT_ROOT, "data")
CATALOG_JSON = os.path.join(DATA_DIR, "unified_catalog.json")
CATALOG_JS = os.path.join(DATA_DIR, "catalog_data.js")

def merge_verified_batches():
    print("=" * 60)
    print("🔄 ELECTRODY: Merging Verified Batches into Production Catalog")
    print("=" * 60)

    # Find all batch files (original or _VERIFIED)
    verified_map = {} # item id -> new image url
    
    batch_files = sorted(
        glob.glob(os.path.join(CURRENT_DIR, "batch_*.json")) +
        glob.glob(os.path.join(CURRENT_DIR, "team_*.json")) +
        glob.glob(os.path.join(CURRENT_DIR, "team_htmls", "team_*.json"))
    )
    print(f"Found {len(batch_files)} batch / team files.")

    updates_found = 0
    for bf in batch_files:
        try:
            with open(bf, "r", encoding="utf-8") as f:
                data = json.load(f)
                items = data.get("items", []) if isinstance(data, dict) else data
                for item in items:
                    item_id = item.get("id")
                    v_url = (item.get("verified_image_url") or item.get("verified_image") or "").strip()
                    status = item.get("status")
                    orig_url = item.get("image_url") or item.get("original_image") or item.get("image") or ""
                    if item_id and v_url and (status == "approved" or status == "ai_replaced" or v_url != orig_url):
                        verified_map[item_id] = v_url
                        updates_found += 1
        except Exception as e:
            print(f"Warning reading {bf}: {e}")

    print(f"Total verified item image updates collected: {len(verified_map)}")

    if not os.path.exists(CATALOG_JSON):
        print(f"Error: {CATALOG_JSON} not found!")
        return

    with open(CATALOG_JSON, "r", encoding="utf-8") as f:
        catalog = json.load(f)

    applied = 0
    for prod in catalog:
        pid = prod.get("id")
        if pid in verified_map:
            new_img = verified_map[pid]
            if prod.get("image") != new_img:
                prod["image"] = new_img
                applied += 1

    print(f"Applied {applied} updated images to unified_catalog.json")

    # Save unified_catalog.json
    with open(CATALOG_JSON, "w", encoding="utf-8") as f:
        json.dump(catalog, f, indent=2, ensure_ascii=False)
    print(f"✓ Saved updated {CATALOG_JSON}")

    # Save to frontend/public/data/unified_catalog.json as well
    frontend_cat = os.path.join(PROJECT_ROOT, "frontend", "public", "data", "unified_catalog.json")
    if os.path.exists(os.path.dirname(frontend_cat)):
        with open(frontend_cat, "w", encoding="utf-8") as f:
            json.dump(catalog, f, indent=2, ensure_ascii=False)
        print(f"✓ Saved updated {frontend_cat}")

    # Save catalog_data.js
    with open(CATALOG_JS, "w", encoding="utf-8") as f:
        f.write("window.__ELECTRODY_CATALOG__ = ")
        json.dump(catalog, f, ensure_ascii=False)
        f.write(";\n")
    print(f"✓ Saved updated {CATALOG_JS}")
    print("\nAll done! The website catalog now has the verified images.")

if __name__ == "__main__":
    merge_verified_batches()
