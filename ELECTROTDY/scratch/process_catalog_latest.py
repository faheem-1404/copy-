import csv
import json
import os
import re

csv_file = "/Users/shawn/ELECTRODY/manual_verification_batches/top_1200_final_v14.csv"

components = {}
with open(csv_file, 'r', encoding='utf-8-sig') as f:
    reader = csv.reader(f)
    header = next(reader)
    for row in reader:
        if len(row) < 10: continue
        comp_id = row[3].strip()
        if not comp_id or comp_id == "Component ID": continue
        
        name = row[4].strip()
        category = row[5].strip()
        
        price_str = row[6].strip()
        try:
            price = float(price_str)
        except:
            # Maybe shifted?
            try:
                price = float(row[7].strip())
            except:
                price = 0.0
                
        source = row[8] if len(row) > 8 else "OM Robotics"
        original_img = row[9] if len(row) > 9 else ""
        verified_img = row[10] if len(row) > 10 else original_img
        
        if not verified_img or verified_img.lower() == "pending" or "amazecc" in verified_img:
            verified_img = original_img

        if comp_id not in components:
            components[comp_id] = {
                "id": comp_id,
                "source": source,
                "sourceId": row[2].strip() if len(row) > 2 else "",
                "name": name,
                "category": category,
                "description": f"{category} - Industrial grade prototyping component.",
                "basePrice": price,
                "markup": 15,
                "price": price,
                "currency": "INR",
                "image": verified_img,
                "inStock": True,
                "stockQuantity": 50,
                "specifications": {},
                "enabled": True,
                "verified_image_url": verified_img,
                "status": "approved",
                "is_generic": False
            }

unique_components = list(components.values())
print(f"Total unique components from CSV: {len(unique_components)}")

def write_json(filepath, data):
    with open(filepath, 'w', encoding='utf-8') as f:
        json.dump(data, f, indent=2)

def write_js(filepath, data):
    with open(filepath, 'w', encoding='utf-8') as f:
        f.write("export const catalogData = ")
        json.dump(data, f, indent=2)
        f.write(";")

data_dir = "/Users/shawn/ELECTRODY/data"
public_dir = "/Users/shawn/ELECTRODY/frontend/public/data"

for d in [data_dir, public_dir]:
    if os.path.exists(d):
        write_json(os.path.join(d, "unified_catalog.json"), unique_components)
        write_json(os.path.join(d, "unified_catalog_all_2227.json"), unique_components)
        write_js(os.path.join(d, "catalog_data.js"), unique_components)
        
        gorobo = [c for c in unique_components if "gorobo" in c["id"].lower() or "go robo" in c["source"].lower()]
        om = [c for c in unique_components if "om" in c["id"].lower() or "om robotics" in c["source"].lower()]
        
        write_json(os.path.join(d, "gorobo_products.json"), gorobo)
        write_json(os.path.join(d, "omrobotics_products.json"), om)

print("Catalogs updated strictly from the provided list, duplicates removed.")
