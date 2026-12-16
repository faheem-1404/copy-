#!/usr/bin/env python3
import csv
import json
import os
import re

PROJECT_ROOT = "/Users/shawn/ELECTRODY"
BATCHES_DIR = os.path.join(PROJECT_ROOT, "manual_verification_batches")
TEAMS_DIR = os.path.join(BATCHES_DIR, "team_htmls")

B2_CSV = os.path.join(PROJECT_ROOT, "scratch", "batch_02_verified.csv")
B5_CSV = os.path.join(PROJECT_ROOT, "scratch", "batch_05_verified.csv")

def load_csv(path):
    with open(path, "r", encoding="utf-8") as f:
        return list(csv.DictReader(f))

b2_rows = load_csv(B2_CSV)
b5_rows = load_csv(B5_CSV)

print(f"Loaded {len(b2_rows)} rows for Batch 2.")
print(f"Loaded {len(b5_rows)} rows for Batch 5.")

# Build combined lookup
all_verified_rows = b2_rows + b5_rows
lookup_by_cid = {}
lookup_by_gid = {}

for r in all_verified_rows:
    gid = int(r["Global ID"])
    cid = r["Component ID"].strip()
    price_str = r["Price (INR)"].strip()
    try:
        p_val = float(price_str)
        if p_val.is_integer():
            p_val = int(p_val)
    except Exception:
        p_val = 0

    v_img = r["Verified Image"].strip()
    orig_img = r["Original Image"].strip()
    status = r["Status"].strip()
    is_gen = r.get("Is Generic", "").strip().upper() == "YES"
    dup_count = int(r["Duplicate Count"]) if r.get("Duplicate Count") else 1

    item_dict = {
        "global_id": gid,
        "batch": int(r["Batch"]),
        "local_id": int(r["Local ID"]),
        "id": cid,
        "name": r["Name"].strip(),
        "category": r["Category"].strip(),
        "price": p_val,
        "source": r["Source"].strip(),
        "image": orig_img,
        "verified_image": v_img,
        "status": status,
        "is_generic": is_gen,
        "duplicate_count": dup_count,
        "review_timestamp": r.get("Review Timestamp", "")
    }
    lookup_by_cid[cid] = item_dict
    lookup_by_gid[gid] = item_dict

# ── 1. UPDATE TEAM HTML STATIONS ──────────────────────────────────────────────
def update_team_html(team_num, rows):
    html_path = os.path.join(TEAMS_DIR, f"team_{team_num:02d}_person_{team_num:02d}.html")
    if not os.path.exists(html_path):
        print(f"Error: {html_path} does not exist!")
        return

    with open(html_path, "r", encoding="utf-8") as f:
        html = f.read()

    # Build DATA list
    data_list = []
    for r in rows:
        gid = int(r["Global ID"])
        lid = int(r["Local ID"])
        cid = r["Component ID"].strip()
        price_str = r["Price (INR)"].strip()
        try:
            p_val = float(price_str)
            if p_val.is_integer():
                p_val = int(p_val)
        except Exception:
            p_val = 0

        v_img = r["Verified Image"].strip()
        orig_img = r["Original Image"].strip()
        st = r["Status"].strip()
        is_gen = r.get("Is Generic", "").strip().upper() == "YES"
        dc = int(r["Duplicate Count"]) if r.get("Duplicate Count") else 1

        data_list.append({
            "gidx": gid,
            "lidx": lid,
            "id": cid,
            "name": r["Name"].strip(),
            "category": r["Category"].strip(),
            "price": p_val,
            "orig_price": p_val,
            "source": r["Source"].strip(),
            "image": orig_img,
            "fixed_image": v_img if v_img else orig_img,
            "is_generic": is_gen,
            "dup_count": dc,
            "status": st,
            "orig_status": st,
            "orig_gen": is_gen,
            "synced": False
        })

    data_json = json.dumps(data_list, ensure_ascii=False)

    # Replace `const DATA = [...];`
    data_regex = re.compile(r'const DATA = \[.*?\];', re.DOTALL)
    if not data_regex.search(html):
        print(f"Error: Could not find `const DATA = ` in {html_path}")
        return

    new_html = data_regex.sub(f'const DATA = {data_json};', html, count=1)

    # Add DATA_VERSION to loadSavedProgress to invalidate stale empty caches
    version_tag = f'const DATA_VERSION = "2026-10-04_v_{team_num}";'
    if 'DATA_VERSION' not in new_html:
        new_html = new_html.replace(
            'function loadSavedProgress(){\n  try {\n    const saved = localStorage.getItem(\'electrody_team_\' + TEAM_NUM + \'_reviews\');',
            f'{version_tag}\nfunction loadSavedProgress(){{\n  try {{\n    const vKey = \'electrody_team_\' + TEAM_NUM + \'_version\';\n    if(localStorage.getItem(vKey) !== DATA_VERSION){{\n      localStorage.removeItem(\'electrody_team_\' + TEAM_NUM + \'_reviews\');\n      localStorage.setItem(vKey, DATA_VERSION);\n      return;\n    }}\n    const saved = localStorage.getItem(\'electrody_team_\' + TEAM_NUM + \'_reviews\');'
        )

    # Compute stats
    ok_c = sum(1 for d in data_list if d["status"] == "approved")
    flag_c = sum(1 for d in data_list if d["status"] == "flagged")
    gen_c = sum(1 for d in data_list if d["is_generic"] and d["status"] != "approved")
    dup_c = sum(1 for d in data_list if d["dup_count"] > 1)
    pend_c = sum(1 for d in data_list if d["status"] not in ("approved", "flagged"))
    rem_c = sum(1 for d in data_list if d["status"] != "approved")

    # Update stat values in HTML
    new_html = re.sub(r'(<div class="stat-val" id="sOk"[^>]*>)[^<]*(</div>)', rf'\g<1>{ok_c}\g<2>', new_html)
    new_html = re.sub(r'(<div class="stat-val" id="sFlag"[^>]*>)[^<]*(</div>)', rf'\g<1>{flag_c}\g<2>', new_html)
    new_html = re.sub(r'(<div class="stat-val" id="sGen"[^>]*>)[^<]*(</div>)', rf'\g<1>{gen_c}\g<2>', new_html)
    new_html = re.sub(r'(<div class="stat-val" id="sRem"[^>]*>)[^<]*(</div>)', rf'\g<1>{rem_c}\g<2>', new_html)

    # Update filter pills
    new_html = re.sub(r'<button class="fpill" onclick="applyFilter\(\'gen\',this\)"[^>]*>[^<]*</button>',
                      f'<button class="fpill" onclick="applyFilter(\'gen\',this)" style="color:var(--amber)">⚠ Generic ({gen_c})</button>', new_html)
    new_html = re.sub(r'<button class="fpill" onclick="applyFilter\(\'pending\',this\)"[^>]*>[^<]*</button>',
                      f'<button class="fpill" onclick="applyFilter(\'pending\',this)">⏳ Pending ({pend_c})</button>', new_html)
    new_html = re.sub(r'<button class="fpill" onclick="applyFilter\(\'approved\',this\)"[^>]*>[^<]*</button>',
                      f'<button class="fpill" onclick="applyFilter(\'approved\',this)" style="color:var(--green)">✅ Approved ({ok_c})</button>', new_html)
    new_html = re.sub(r'<button class="fpill" onclick="applyFilter\(\'flagged\',this\)"[^>]*>[^<]*</button>',
                      f'<button class="fpill" onclick="applyFilter(\'flagged\',this)" style="color:var(--red)">🔴 Flagged ({flag_c})</button>', new_html)

    with open(html_path, "w", encoding="utf-8") as f:
        f.write(new_html)
    print(f"✓ Updated {html_path}: {ok_c} approved, {flag_c} flagged, {pend_c} pending/review.")

update_team_html(2, b2_rows)
update_team_html(5, b5_rows)

# ── 2. UPDATE BATCH JSON FILES ────────────────────────────────────────────────
def update_batch_json(bnum):
    bpath = os.path.join(BATCHES_DIR, f"batch_{bnum:02d}_person_{bnum:02d}.json")
    if not os.path.exists(bpath):
        return
    with open(bpath, "r", encoding="utf-8") as f:
        bdata = json.load(f)

    updated = 0
    for item in bdata.get("items", []):
        iid = item.get("id")
        if iid in lookup_by_cid:
            info = lookup_by_cid[iid]
            item["verified_image_url"] = info["verified_image"]
            item["price"] = info["price"]
            item["status"] = info["status"]
            item["is_flagged_as_generic"] = info["is_generic"]
            updated += 1

    with open(bpath, "w", encoding="utf-8") as f:
        json.dump(bdata, f, indent=2, ensure_ascii=False)
    print(f"✓ Updated {bpath}: {updated} items.")

update_batch_json(2)
update_batch_json(5)

# ── 3. UPDATE TOP 1200 MASTER FILES ───────────────────────────────────────────
t1200_json = os.path.join(BATCHES_DIR, "top_1200_essential_components.json")
if os.path.exists(t1200_json):
    with open(t1200_json, "r", encoding="utf-8") as f:
        t1200 = json.load(f)
    t_updated = 0
    for item in t1200:
        iid = item.get("id")
        if iid in lookup_by_cid:
            info = lookup_by_cid[iid]
            item["verified_image_url"] = info["verified_image"]
            item["price"] = info["price"]
            item["status"] = info["status"]
            item["is_flagged_as_generic"] = info["is_generic"]
            t_updated += 1
    with open(t1200_json, "w", encoding="utf-8") as f:
        json.dump(t1200, f, indent=2, ensure_ascii=False)
    print(f"✓ Updated {t1200_json}: {t_updated} items.")

t1200_csv = os.path.join(BATCHES_DIR, "top_1200_essential_components.csv")
if os.path.exists(t1200_csv):
    with open(t1200_csv, "r", encoding="utf-8") as f:
        r1200 = list(csv.DictReader(f))
        fieldnames = list(r1200[0].keys())

    csv_updated = 0
    for r in r1200:
        cid = r.get("Component ID", "").strip()
        if cid in lookup_by_cid:
            info = lookup_by_cid[cid]
            if "Verified Image" in r:
                r["Verified Image"] = info["verified_image"]
            if "Price (INR)" in r:
                r["Price (INR)"] = str(info["price"])
            if "Status" in r:
                r["Status"] = info["status"]
            if "Is Generic" in r:
                r["Is Generic"] = "YES" if info["is_generic"] else "NO"
            csv_updated += 1

    with open(t1200_csv, "w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=fieldnames)
        writer.writeheader()
        writer.writerows(r1200)
    print(f"✓ Updated {t1200_csv}: {csv_updated} items.")

# ── 4. UPDATE CATALOG FILES ───────────────────────────────────────────────────
cat_paths = [
    os.path.join(PROJECT_ROOT, "data", "unified_catalog.json"),
    os.path.join(PROJECT_ROOT, "frontend", "public", "data", "unified_catalog.json"),
    os.path.join(PROJECT_ROOT, "frontend", "dist", "data", "unified_catalog.json"),
]

for cpath in cat_paths:
    if not os.path.exists(cpath):
        continue
    with open(cpath, "r", encoding="utf-8") as f:
        cat = json.load(f)

    img_c = 0
    price_c = 0
    for prod in cat:
        pid = prod.get("id")
        if pid in lookup_by_cid:
            info = lookup_by_cid[pid]
            new_img = info["verified_image"]
            new_price = info["price"]
            if new_img and prod.get("image") != new_img:
                prod["image"] = new_img
                img_c += 1
            if new_price and prod.get("price") != new_price:
                prod["price"] = new_price
                if "basePrice" in prod:
                    prod["basePrice"] = new_price
                price_c += 1

    with open(cpath, "w", encoding="utf-8") as f:
        json.dump(cat, f, indent=2, ensure_ascii=False)
    print(f"✓ Updated {cpath}: {img_c} images, {price_c} prices changed.")

# Update catalog_data.js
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

print("\n🎉 ALL BATCH 2 & BATCH 5 DATA APPLIED SUCCESSFULLY!")
