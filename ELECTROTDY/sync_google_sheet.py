#!/usr/bin/env python3
"""
ELECTRODY - Google Sheets Live Synchronizer
=============================================
Pulls the master 1,200+ hardware components dataset directly from:
https://docs.google.com/spreadsheets/d/1yn9_hZICRT1A2R6qPVkn2UlMP-4_qHlOHdZhCGgDO-4/edit?gid=92757017

And synchronizes:
1. frontend/public/data/unified_catalog.json
2. data/unified_catalog.json
3. frontend/dist/data/unified_catalog.json (if built)
"""

import os
import csv
import io
import json
import urllib.request
import ssl
from datetime import datetime

GOOGLE_SHEET_CSV_URL = (
    "https://docs.google.com/spreadsheets/d/1yn9_hZICRT1A2R6qPVkn2UlMP-4_qHlOHdZhCGgDO-4/gviz/tq"
    "?tqx=out:csv&gid=92757017"
)

WORKSPACE_ROOT = os.path.dirname(os.path.abspath(__file__))
PUBLIC_DATA_JSON = os.path.join(WORKSPACE_ROOT, "frontend", "public", "data", "unified_catalog.json")
ROOT_DATA_JSON = os.path.join(WORKSPACE_ROOT, "data", "unified_catalog.json")
DIST_DATA_JSON = os.path.join(WORKSPACE_ROOT, "frontend", "dist", "data", "unified_catalog.json")

ctx = ssl.create_default_context()
ctx.check_hostname = False
ctx.verify_mode = ssl.CERT_NONE

def sync():
    print(f"[{datetime.now().strftime('%H:%M:%S')}] Connecting to Google Sheets...")
    req = urllib.request.Request(
        GOOGLE_SHEET_CSV_URL, 
        headers={"User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)"}
    )
    
    with urllib.request.urlopen(req, context=ctx, timeout=15) as resp:
        content = resp.read().decode("utf-8")
    
    reader = csv.DictReader(io.StringIO(content))
    rows = list(reader)
    print(f"[{datetime.now().strftime('%H:%M:%S')}] Received {len(rows)} component rows from Google Sheet.")
    
    products = []
    for idx, row in enumerate(rows):
        cid = row.get("Component ID") or row.get("Local ID") or f"etd-{row.get('Global ID', idx + 1)}"
        name = row.get("Name") or f"Component {cid}"
        category = row.get("Category") or "Other Components"
        
        price_str = row.get("Price (INR)", "0").replace(",", "").strip()
        try:
            price = float(price_str)
        except ValueError:
            price = 0.0
            
        verified_img = row.get("Verified Image", "").strip()
        orig_img = row.get("Original Image", "").strip()
        
        image = verified_img if verified_img and "Integrated_circuit_7400.jpg" not in verified_img else orig_img
        
        status = row.get("Status", "approved").strip().lower()
        in_stock = status != "out_of_stock"
        
        product = {
            "id": cid,
            "source": "ELECTRODY Direct",
            "sourceId": row.get("Local ID") or str(idx + 1),
            "name": name,
            "category": category,
            "description": row.get("Reviewer Notes") or f"{category} - Industrial grade prototyping component.",
            "basePrice": price,
            "markup": 15,
            "price": price,
            "currency": "INR",
            "image": image,
            "inStock": in_stock,
            "stockQuantity": 50,
            "specifications": {},
            "enabled": True,
            "verified_image_url": verified_img,
            "status": status,
            "is_generic": row.get("Is Generic", "").upper() == "YES"
        }
        products.append(product)
        
    # Write to target locations
    for path in [PUBLIC_DATA_JSON, ROOT_DATA_JSON, DIST_DATA_JSON]:
        if os.path.exists(os.path.dirname(path)):
            with open(path, "w", encoding="utf-8") as f:
                json.dump(products, f, indent=2, ensure_ascii=False)
            print(f"  ✓ Saved {len(products)} products to: {os.path.relpath(path, WORKSPACE_ROOT)}")
            
    print(f"[{datetime.now().strftime('%H:%M:%S')}] ✨ Synchronized successfully from Google Sheet!")

if __name__ == "__main__":
    sync()
