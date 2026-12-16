#!/usr/bin/env python3
import csv
import json
import os

PROJECT_ROOT = "/Users/shawn/ELECTRODY"
CSV_PATH = os.path.join(PROJECT_ROOT, "scratch", "batch_05_verified.csv")

# 1. Load CSV data
with open(CSV_PATH, "r", encoding="utf-8") as f:
    reader = csv.DictReader(f)
    csv_rows = list(reader)

print(f"Loaded {len(csv_rows)} rows from verified CSV.")

# Build lookup by Component ID
csv_lookup = {}
for r in csv_rows:
    cid = r["Component ID"].strip()
    price_str = r["Price (INR)"].strip()
    try:
        p_val = float(price_str)
        if p_val.is_integer():
            p_val = int(p_val)
    except Exception:
        p_val = None

    v_img = r["Verified Image"].strip()
    status = r["Status"].strip()
    is_gen = r.get("Is Generic", "").strip().upper() == "YES"

    csv_lookup[cid] = {
        "global_id": int(r["Global ID"]),
        "local_id": int(r["Local ID"]),
        "name": r["Name"].strip(),
        "category": r["Category"].strip(),
        "price": p_val,
        "verified_image": v_img,
        "status": status,
        "is_generic": is_gen
    }

# 2. Update unified_catalog.json files
cat_paths = [
    os.path.join(PROJECT_ROOT, "data", "unified_catalog.json"),
    os.path.join(PROJECT_ROOT, "frontend", "public", "data", "unified_catalog.json"),
    os.path.join(PROJECT_ROOT, "frontend", "dist", "data", "unified_catalog.json"),
]

updated_images_count = 0
updated_prices_count = 0
detailed_updates = []

for cpath in cat_paths:
    if not os.path.exists(cpath):
        continue
    with open(cpath, "r", encoding="utf-8") as f:
        catalog = json.load(f)

    img_count = 0
    price_count = 0
    for prod in catalog:
        pid = prod.get("id")
        if pid in csv_lookup:
            info = csv_lookup[pid]
            new_img = info["verified_image"]
            new_price = info["price"]

            # Image update
            if new_img and prod.get("image") != new_img:
                if cpath == cat_paths[0]:
                    detailed_updates.append({
                        "id": pid,
                        "name": prod.get("name"),
                        "type": "image",
                        "old": prod.get("image"),
                        "new": new_img
                    })
                prod["image"] = new_img
                img_count += 1

            # Price update
            if new_price is not None and prod.get("price") != new_price:
                if cpath == cat_paths[0]:
                    detailed_updates.append({
                        "id": pid,
                        "name": prod.get("name"),
                        "type": "price",
                        "old": prod.get("price"),
                        "new": new_price
                    })
                prod["price"] = new_price
                if "basePrice" in prod:
                    prod["basePrice"] = new_price
                price_count += 1

    with open(cpath, "w", encoding="utf-8") as f:
        json.dump(catalog, f, indent=2, ensure_ascii=False)
    print(f"✓ Updated {cpath}: {img_count} images changed, {price_count} prices changed.")

# 3. Update data/catalog_data.js
js_path = os.path.join(PROJECT_ROOT, "data", "catalog_data.js")
if os.path.exists(js_path):
    primary_cat = os.path.join(PROJECT_ROOT, "data", "unified_catalog.json")
    with open(primary_cat, "r", encoding="utf-8") as f:
        cat_data = json.load(f)
    with open(js_path, "w", encoding="utf-8") as f:
        f.write("window.__ELECTRODY_CATALOG__ = ")
        json.dump(cat_data, f, ensure_ascii=False)
        f.write(";\n")
    print(f"✓ Updated {js_path}")

# 4. Update manual_verification_batches/batch_05_person_05.json
b5_path = os.path.join(PROJECT_ROOT, "manual_verification_batches", "batch_05_person_05.json")
if os.path.exists(b5_path):
    with open(b5_path, "r", encoding="utf-8") as f:
        b5_data = json.load(f)
    b5_items = b5_data.get("items", [])
    b5_updated = 0
    for item in b5_items:
        iid = item.get("id")
        if iid in csv_lookup:
            info = csv_lookup[iid]
            item["verified_image_url"] = info["verified_image"]
            if info["price"] is not None:
                item["price"] = info["price"]
            item["status"] = info["status"]
            item["is_flagged_as_generic"] = info["is_generic"]
            b5_updated += 1
    with open(b5_path, "w", encoding="utf-8") as f:
        json.dump(b5_data, f, indent=2, ensure_ascii=False)
    print(f"✓ Updated {b5_path}: {b5_updated} items updated.")

# 5. Update manual_verification_batches/top_1200_essential_components.json
top1200_json = os.path.join(PROJECT_ROOT, "manual_verification_batches", "top_1200_essential_components.json")
if os.path.exists(top1200_json):
    with open(top1200_json, "r", encoding="utf-8") as f:
        t1200_data = json.load(f)
    t1200_updated = 0
    for item in t1200_data:
        iid = item.get("id")
        if iid in csv_lookup:
            info = csv_lookup[iid]
            item["verified_image_url"] = info["verified_image"]
            if info["price"] is not None:
                item["price"] = info["price"]
            item["status"] = info["status"]
            item["is_flagged_as_generic"] = info["is_generic"]
            t1200_updated += 1
    with open(top1200_json, "w", encoding="utf-8") as f:
        json.dump(t1200_data, f, indent=2, ensure_ascii=False)
    print(f"✓ Updated {top1200_json}: {t1200_updated} items updated.")

# 6. Update manual_verification_batches/top_1200_essential_components.csv
top1200_csv = os.path.join(PROJECT_ROOT, "manual_verification_batches", "top_1200_essential_components.csv")
if os.path.exists(top1200_csv):
    with open(top1200_csv, "r", encoding="utf-8") as f:
        r1200 = csv.DictReader(f)
        fields = r1200.fieldnames
        rows1200 = list(r1200)
    csv1200_updated = 0
    for r in rows1200:
        cid = r.get("Component ID", "").strip()
        if cid in csv_lookup:
            info = csv_lookup[cid]
            if "Verified Image" in r:
                r["Verified Image"] = info["verified_image"]
            if "Price (INR)" in r and info["price"] is not None:
                r["Price (INR)"] = str(info["price"])
            if "Status" in r:
                r["Status"] = info["status"]
            if "Is Generic" in r:
                r["Is Generic"] = "YES" if info["is_generic"] else "NO"
            csv1200_updated += 1
    with open(top1200_csv, "w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=fields)
        writer.writeheader()
        writer.writerows(rows1200)
    print(f"✓ Updated {top1200_csv}: {csv1200_updated} items updated.")

# 7. Summary
price_changes = [u for u in detailed_updates if u["type"] == "price"]
img_changes = [u for u in detailed_updates if u["type"] == "image"]
print(f"\n=======================================================")
print(f"Summary of Batch 5 Updates Applied:")
print(f"Total Components in Batch: {len(csv_lookup)}")
print(f"Price Adjustments Applied: {len(price_changes)}")
for pc in price_changes:
    print(f"  • {pc['id']} ({pc['name']}): ₹{pc['old']} -> ₹{pc['new']}")
print(f"Image Replacements Applied: {len(img_changes)}")
print(f"First 5 Image Samples:")
for ic in img_changes[:5]:
    print(f"  • {ic['id']} ({ic['name']}):")
    print(f"      New Image: {ic['new']}")
print(f"=======================================================\n")
