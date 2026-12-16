#!/usr/bin/env python3
"""
Update verified 230 product records into all catalog datasets:
- Image URL / Verified Image
- Status (approved / flagged)
- Price (INR)
- Category
- Name / SKU
"""

import os
import csv
import json
import re

WORKSPACE_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CSV_PATH = os.path.join(WORKSPACE_ROOT, "scratch", "user_verified_230.csv")

TARGET_JSON_FILES = [
    os.path.join(WORKSPACE_ROOT, "data", "unified_catalog.json"),
    os.path.join(WORKSPACE_ROOT, "data", "unified_catalog_all_2227.json"),
    os.path.join(WORKSPACE_ROOT, "frontend", "public", "data", "unified_catalog.json"),
    os.path.join(WORKSPACE_ROOT, "frontend", "public", "data", "unified_catalog_all_2227.json"),
]

# Read CSV
with open(CSV_PATH, "r", encoding="utf-8-sig") as f:
    reader = list(csv.DictReader(f))

print(f"Loaded {len(reader)} rows from {CSV_PATH}")

def normalize_name(s):
    return re.sub(r'[^a-zA-Z0-9]', '', (s or '').lower())

# Build lookup maps
by_cid = {}
by_gid = {}
by_sku = {}
by_name = {}

for row in reader:
    cid = row.get("Component ID", "").strip()
    gid = row.get("Global ID", "").strip()
    sku = row.get("SKU", "").strip()
    name = row.get("Name", "").strip()
    img = row.get("Verified Image", "").strip()
    status = row.get("Status", "approved").strip()
    price_str = row.get("Price (INR)", "").strip()
    category = row.get("Category", "").strip()

    try:
        price = float(price_str)
    except:
        price = None

    data = {
        "cid": cid,
        "gid": gid,
        "sku": sku,
        "name": name,
        "image": img,
        "status": status,
        "price": price,
        "category": category
    }

    if cid:
        by_cid[cid] = data
    if gid:
        by_gid[gid] = data
    if sku:
        by_sku[sku.upper()] = data
    if name:
        by_name[normalize_name(name)] = data

print(f"Index built: {len(by_cid)} by CID, {len(by_gid)} by GID, {len(by_sku)} by SKU, {len(by_name)} by Name.")

for file_path in TARGET_JSON_FILES:
    if not os.path.exists(file_path):
        print(f"Skipping non-existent file: {file_path}")
        continue

    with open(file_path, "r", encoding="utf-8") as f:
        products = json.load(f)

    updated_count = 0
    matched_ids = set()

    for p in products:
        p_id = str(p.get("id") or "").strip()
        p_source_id = str(p.get("sourceId") or "").strip()
        p_name_norm = normalize_name(p.get("name") or "")

        match = None
        if p_id in by_cid:
            match = by_cid[p_id]
        elif p_source_id in by_gid:
            match = by_gid[p_source_id]
        elif p_id.upper() in by_sku:
            match = by_sku[p_id.upper()]
        elif p_name_norm in by_name:
            match = by_name[p_name_norm]

        if match:
            matched_ids.add(match["cid"] or match["gid"] or match["name"])
            if match["image"]:
                p["image"] = match["image"]
                p["verified_image_url"] = match["image"]
            if match["status"]:
                p["status"] = match["status"]
            if match["price"] is not None:
                p["price"] = match["price"]
                p["basePrice"] = match["price"]
            if match["category"]:
                p["category"] = match["category"]
            updated_count += 1

    with open(file_path, "w", encoding="utf-8") as f:
        json.dump(products, f, indent=2)

    print(f"Updated {updated_count} items in {file_path} (matched {len(matched_ids)} unique updates)")

# Also update omrobotics_products.json and gorobo_products.json
for sub_name in ["omrobotics_products.json", "gorobo_products.json"]:
    for folder in [os.path.join(WORKSPACE_ROOT, "data"), os.path.join(WORKSPACE_ROOT, "frontend", "public", "data")]:
        fp = os.path.join(folder, sub_name)
        if os.path.exists(fp):
            with open(fp, "r", encoding="utf-8") as f:
                items = json.load(f)
            u_count = 0
            for item in items:
                i_id = str(item.get("id") or "").strip()
                i_norm = normalize_name(item.get("name") or "")
                match = by_cid.get(i_id) or by_name.get(i_norm)
                if match:
                    if match["image"]:
                        item["image"] = match["image"]
                        if "verified_image_url" in item or "image" in item:
                            item["verified_image_url"] = match["image"]
                    if match["price"] is not None:
                        item["price"] = match["price"]
                    if match["status"]:
                        item["status"] = match["status"]
                    u_count += 1
            with open(fp, "w", encoding="utf-8") as f:
                json.dump(items, f, indent=2)
            print(f"Updated {u_count} items in {fp}")
