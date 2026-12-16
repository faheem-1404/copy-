import csv
import json
import os

csv_file = "/Users/shawn/ELECTRODY/manual_verification_batches/top_1200_final_v14.csv"

components = {}
with open(csv_file, 'r', encoding='utf-8-sig') as f:
    reader = csv.reader(f)
    header = next(reader)
    for row in reader:
        if len(row) < 10: continue
        comp_id = row[3].strip()
        if not comp_id or comp_id == "Component ID": continue
        
        # Determine if shifted
        try:
            # If row[6] (Category) is a number, it's shifted
            float(row[6].strip())
            is_shifted = True
        except ValueError:
            is_shifted = False
            
        if is_shifted:
            name = row[4].strip()
            category = row[5].strip()
            price_str = row[6].strip()
            source = row[7].strip()
            original_img = row[8].strip()
            verified_img = row[9].strip() if len(row) > 9 else original_img
        else:
            name = row[5].strip()
            category = row[6].strip()
            price_str = row[7].strip()
            source = row[8].strip() if len(row) > 8 else "OM Robotics"
            original_img = row[9].strip() if len(row) > 9 else ""
            verified_img = row[10].strip() if len(row) > 10 else original_img

        try:
            price = float(price_str)
        except ValueError:
            price = 0.0
            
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
        else:
            # Update image if previous was pending or amazecc
            prev_img = components[comp_id]["image"]
            if not prev_img or prev_img.lower() == "pending" or "amazecc" in prev_img:
                components[comp_id]["image"] = verified_img
                components[comp_id]["verified_image_url"] = verified_img

unique_components = list(components.values())
print(f"Total unique components from CSV: {len(unique_components)}")

# Find KSLP-RED to double check
for c in unique_components:
    if c['name'] == 'KSLP-RED':
        print("Found KSLP-RED:")
        print(json.dumps(c, indent=2))

def write_json(filepath, data):
    with open(filepath, 'w', encoding='utf-8') as f:
        json.dump(data, f, indent=2)

def write_js(filepath, data):
    with open(filepath, 'w', encoding='utf-8') as f:
        f.write("export const catalogData = ")
        json.dump(data, f, indent=2)
        f.write(";\n")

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
