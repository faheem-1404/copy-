#!/usr/bin/env python3
"""
Electrody Data Scraper & Schema Analyzer
Scrapes and extracts all catalog items and metadata from:
1. Go RoBo (https://gorobo.amazecc.com/)
2. OM Robotics (https://omrobotics.tech/shop.html)
Outputs:
- data/gorobo_products.json
- data/omrobotics_products.json
- data/unified_catalog.json
- data/elements_schema.json
- data/summary_stats.json
"""

import os
import re
import json
import time
import urllib.request
import urllib.error

DATA_DIR = os.path.join(os.path.dirname(__file__), "data")
os.makedirs(DATA_DIR, exist_ok=True)

HEADERS = {
    "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
}

def fetch_url(url):
    req = urllib.request.Request(url, headers=HEADERS)
    with urllib.request.urlopen(req, timeout=30) as resp:
        return resp.read().decode("utf-8")

def scrape_gorobo():
    print("[Go RoBo] Scraping https://gorobo.amazecc.com/...")
    html = fetch_url("https://gorobo.amazecc.com/")
    
    # Locate javascript chunk containing the product array
    chunk_matches = re.findall(r'/_next/static/chunks/([a-zA-Z0-9_\-\.]+)\.js', html)
    print(f"[Go RoBo] Found {len(chunk_matches)} chunk references in HTML")
    
    products_raw = None
    
    # First check local scratch directory if available
    scratch_files = [f"scratch/{c}.js" for c in chunk_matches if os.path.exists(f"scratch/{c}.js")]
    for path in scratch_files:
        try:
            with open(path, "r", encoding="utf-8") as f:
                content = f.read()
            if '].map((e,t)=>{var r;let o;return{id:String(t+1)' in content:
                print(f"[Go RoBo] Found catalog chunk in local file {path}")
                products_raw = content
                break
        except Exception as e:
            pass
            
    # If not found in scratch, fetch chunks online
    if not products_raw:
        for chunk in chunk_matches:
            chunk_url = f"https://gorobo.amazecc.com/_next/static/chunks/{chunk}.js"
            try:
                content = fetch_url(chunk_url)
                if '].map((e,t)=>{var r;let o;return{id:String(t+1)' in content:
                    print(f"[Go RoBo] Found catalog in remote chunk {chunk}")
                    products_raw = content
                    break
            except Exception as e:
                continue

    if not products_raw:
        raise RuntimeError("Could not find Go RoBo product catalog bundle")

    # Extract the JS array
    end_idx = products_raw.find('].map((e,t)=>{var r;let o;return{id:String(t+1)')
    pos = end_idx
    bracket_count = 1
    while pos > 0:
        pos -= 1
        if products_raw[pos] == ']':
            bracket_count += 1
        elif products_raw[pos] == '[':
            bracket_count -= 1
            if bracket_count == 0:
                start_idx = pos
                break
                
    raw_array_str = products_raw[start_idx:end_idx+1]
    
    # Format valid JSON
    json_str = re.sub(r'([{,])\s*([a-zA-Z0-9_]+):', r'\1"\2":', raw_array_str)
    json_str = re.sub(r',\s*([\]}])', r'\1', json_str)
    
    items = json.loads(json_str)
    
    # Apply Go RoBo pricing markup rule
    # o = r >= 3000 ? 150 : r >= 999 ? 70 : r >= 400 ? 50 : r >= 230 ? 35 : r >= 150 ? 20 : r >= 70 ? 15 : r >= 30 ? 7 : r >= 10 ? 3 : 1
    # price = r + o
    def calc_markup(r):
        if r >= 3000: return 150
        if r >= 999: return 70
        if r >= 400: return 50
        if r >= 230: return 35
        if r >= 150: return 20
        if r >= 70: return 15
        if r >= 30: return 7
        if r >= 10: return 3
        return 1

    processed = []
    for idx, item in enumerate(items):
        base_price = float(item.get("price", 0))
        markup = calc_markup(base_price)
        final_price = round(base_price + markup, 2)
        
        img_path = item.get("image", "")
        if img_path.startswith("/"):
            full_img = f"https://gorobo.amazecc.com{img_path}"
        else:
            full_img = img_path
            
        processed.append({
            "id": f"gorobo-{idx+1}",
            "source": "Go RoBo",
            "sourceId": str(idx + 1),
            "sourceUrl": "https://gorobo.amazecc.com/",
            "name": item.get("name", "").strip(),
            "category": item.get("category", "Uncategorized").strip(),
            "description": item.get("description", "").strip(),
            "basePrice": base_price,
            "markup": markup,
            "price": final_price,
            "currency": "INR",
            "image": full_img,
            "rawImage": img_path,
            "inStock": item.get("inStock", True),
            "stockQuantity": None, # Go RoBo only tracks boolean inStock
            "specifications": {},
            "enabled": True,
            "rawItem": item
        })

    print(f"[Go RoBo] Successfully parsed {len(processed)} products")
    return processed

def parse_firestore_value(field_val):
    if not isinstance(field_val, dict):
        return field_val
    if "stringValue" in field_val:
        return field_val["stringValue"]
    if "integerValue" in field_val:
        try:
            return int(field_val["integerValue"])
        except ValueError:
            return field_val["integerValue"]
    if "doubleValue" in field_val:
        try:
            return float(field_val["doubleValue"])
        except ValueError:
            return field_val["doubleValue"]
    if "booleanValue" in field_val:
        return bool(field_val["booleanValue"])
    if "timestampValue" in field_val:
        return field_val["timestampValue"]
    if "mapValue" in field_val:
        fields = field_val.get("mapValue", {}).get("fields", {})
        return {k: parse_firestore_value(v) for k, v in fields.items()}
    if "arrayValue" in field_val:
        values = field_val.get("arrayValue", {}).get("values", [])
        return [parse_firestore_value(v) for v in values]
    if "nullValue" in field_val:
        return None
    return str(field_val)

def scrape_omrobotics():
    print("[OM Robotics] Scraping Firestore database at om-electronics-a6b0b...")
    api_key = "AIzaSyC0EdIcfUU5OADGnAjR79HMjESr6HlqEgY"
    base_url = f"https://firestore.googleapis.com/v1/projects/om-electronics-a6b0b/databases/(default)/documents/components?pageSize=300&key={api_key}"
    
    all_docs = []
    page_token = None
    batch_num = 1
    
    while True:
        url = base_url + (f"&pageToken={page_token}" if page_token else "")
        req = urllib.request.Request(url, headers=HEADERS)
        try:
            with urllib.request.urlopen(req, timeout=30) as resp:
                res = json.loads(resp.read().decode("utf-8"))
        except Exception as e:
            print(f"[OM Robotics] Error fetching batch {batch_num}: {e}. Retrying in 2s...")
            time.sleep(2)
            with urllib.request.urlopen(req, timeout=30) as resp:
                res = json.loads(resp.read().decode("utf-8"))
                
        docs = res.get("documents", [])
        all_docs.extend(docs)
        page_token = res.get("nextPageToken")
        print(f"[OM Robotics] Batch {batch_num}: fetched {len(docs)} docs (Total: {len(all_docs)})")
        batch_num += 1
        if not page_token:
            break
        time.sleep(0.05)
        
    print(f"[OM Robotics] Total raw documents: {len(all_docs)}")
    
    processed = []
    for doc in all_docs:
        doc_name = doc.get("name", "")
        doc_id = doc_name.split("/")[-1] if "/" in doc_name else doc_name
        fields_raw = doc.get("fields", {})
        
        parsed_fields = {}
        for k, v in fields_raw.items():
            parsed_fields[k] = parse_firestore_value(v)
            
        name = str(parsed_fields.get("name", "") or "").strip()
        category = str(parsed_fields.get("category", "General") or "General").strip()
        description = str(parsed_fields.get("description", "") or "").strip()
        
        raw_price = parsed_fields.get("price", 0)
        try:
            price = float(raw_price) if raw_price is not None else 0.0
        except (ValueError, TypeError):
            price = 0.0
            
        raw_stock = parsed_fields.get("stock", 0)
        try:
            stock = int(raw_stock) if raw_stock is not None else 0
        except (ValueError, TypeError):
            stock = 0
            
        image = parsed_fields.get("imageUrl", "") or ""
        enabled = parsed_fields.get("enabled", True)
        specs = parsed_fields.get("specifications", {})
        if not isinstance(specs, dict):
            specs = {}
            
        in_stock = (stock > 0)
        
        processed.append({
            "id": f"om-{doc_id}",
            "source": "OM Robotics",
            "sourceId": doc_id,
            "sourceUrl": f"https://omrobotics.tech/shop.html",
            "name": name,
            "category": category,
            "description": description,
            "basePrice": price,
            "markup": 0,
            "price": price,
            "currency": "INR",
            "image": image,
            "rawImage": image,
            "inStock": in_stock,
            "stockQuantity": stock,
            "specifications": specs,
            "enabled": bool(enabled),
            "createdAt": parsed_fields.get("createdAt"),
            "updatedAt": parsed_fields.get("updatedAt"),
            "ellectraSourceId": parsed_fields.get("ellectraSourceId"),
            "ellectraPrice": parsed_fields.get("ellectraPrice"),
            "rawFields": parsed_fields
        })
        
    print(f"[OM Robotics] Successfully processed {len(processed)} items")
    return processed

def analyze_elements(gorobo_items, om_items):
    print("[Schema Analyzer] Analyzing all data elements across both websites...")
    
    # Extract keys present in Go RoBo items
    gorobo_keys = {}
    for item in gorobo_items:
        for k, v in item.items():
            if k in ["rawItem"]:
                continue
            if k not in gorobo_keys:
                gorobo_keys[k] = {"count": 0, "types": set(), "sample": None}
            gorobo_keys[k]["count"] += 1
            gorobo_keys[k]["types"].add(type(v).__name__)
            if gorobo_keys[k]["sample"] is None and v not in [None, "", {}, []]:
                gorobo_keys[k]["sample"] = v

    # Extract keys present in OM Robotics items
    om_keys = {}
    for item in om_items:
        for k, v in item.items():
            if k in ["rawFields"]:
                continue
            if k not in om_keys:
                om_keys[k] = {"count": 0, "types": set(), "sample": None}
            om_keys[k]["count"] += 1
            om_keys[k]["types"].add(type(v).__name__)
            if om_keys[k]["sample"] is None and v not in [None, "", {}, []]:
                om_keys[k]["sample"] = v

    all_distinct_keys = sorted(list(set(list(gorobo_keys.keys()) + list(om_keys.keys()))))
    
    elements_registry = []
    
    element_descriptions = {
        "id": "Unique primary identifier assigned to each catalog product record.",
        "source": "Platform where the component listing originates (Go RoBo or OM Robotics).",
        "sourceId": "Original ID or document key from the source store's database.",
        "sourceUrl": "Live web link to the catalog / product page on the source website.",
        "name": "Full title/designation of the electronic component, dev board, or tool.",
        "category": "Taxonomy classification (e.g., Sensors, ICs, Microcontrollers, Motors, Relays).",
        "description": "Technical summary, features, and intended use-case of the item.",
        "price": "Consumer retail purchase price in Indian Rupees (INR ₹).",
        "basePrice": "Wholesale / base cost before markup algorithm is applied.",
        "markup": "Dynamic tier-based retail margin added to the component cost.",
        "currency": "Standard monetary denomination (INR ₹).",
        "image": "Resolved HTTP/HTTPS URL to the product preview photograph/graphic.",
        "rawImage": "Original raw image file path or external cloud CDN URL.",
        "inStock": "Binary availability flag indicating whether the item can be purchased immediately.",
        "stockQuantity": "Exact number of physical units currently remaining in inventory warehouse.",
        "specifications": "Key-value dictionary containing deep technical ratings (pinout, voltage, package).",
        "enabled": "Storefront visibility status toggled by site administrators.",
        "createdAt": "UTC ISO timestamp when the product was first registered in database.",
        "updatedAt": "UTC ISO timestamp when product details or stock was last modified.",
        "ellectraSourceId": "Upstream distributor/supplier integration reference ID.",
        "ellectraPrice": "Wholesale supplier benchmark price.",
    }

    g_total = len(gorobo_items)
    om_total = len(om_items)

    for key in all_distinct_keys:
        in_gorobo = key in gorobo_keys
        in_om = key in om_keys
        
        g_count = gorobo_keys[key]["count"] if in_gorobo else 0
        om_count = om_keys[key]["count"] if in_om else 0
        
        g_cov = round((g_count / g_total) * 100, 1) if g_total > 0 else 0
        om_cov = round((om_count / om_total) * 100, 1) if om_total > 0 else 0
        
        if in_gorobo and in_om:
            classification = "Common / Shared"
        elif in_gorobo:
            classification = "Go RoBo Exclusive"
        else:
            classification = "OM Robotics Exclusive"
            
        types = set()
        if in_gorobo:
            types.update(gorobo_keys[key]["types"])
        if in_om:
            types.update(om_keys[key]["types"])
            
        g_sample = gorobo_keys.get(key, {}).get("sample")
        om_sample = om_keys.get(key, {}).get("sample")
        
        elements_registry.append({
            "key": key,
            "label": key.replace("_", " ").title(),
            "classification": classification,
            "inGoRoBo": in_gorobo,
            "inOMRobotics": in_om,
            "goroboCount": g_count,
            "goroboCoverage": f"{g_cov}%",
            "omCount": om_count,
            "omCoverage": f"{om_cov}%",
            "dataTypes": sorted(list(types)),
            "description": element_descriptions.get(key, f"Field '{key}' extracted from product schema."),
            "sampleGoRoBo": g_sample,
            "sampleOMRobotics": om_sample
        })

    return elements_registry

def main():
    print("=== Electrody Scraping & Processing Pipeline ===")
    
    # 1. Scrape Go RoBo
    gorobo_items = scrape_gorobo()
    with open(os.path.join(DATA_DIR, "gorobo_products.json"), "w", encoding="utf-8") as f:
        json.dump(gorobo_items, f, indent=2, ensure_ascii=False)
    print(f"Saved {len(gorobo_items)} items to data/gorobo_products.json")
    
    # 2. Scrape OM Robotics
    om_items = scrape_omrobotics()
    with open(os.path.join(DATA_DIR, "omrobotics_products.json"), "w", encoding="utf-8") as f:
        json.dump(om_items, f, indent=2, ensure_ascii=False)
    print(f"Saved {len(om_items)} items to data/omrobotics_products.json")
    
    # 3. Analyze Schema Elements
    elements_schema = analyze_elements(gorobo_items, om_items)
    with open(os.path.join(DATA_DIR, "elements_schema.json"), "w", encoding="utf-8") as f:
        json.dump(elements_schema, f, indent=2, ensure_ascii=False)
    print(f"Saved {len(elements_schema)} schema elements to data/elements_schema.json")
    
    # 4. Create Unified Catalog
    unified_items = []
    
    # Filter enabled items from OM Robotics, same as their shop.html
    om_enabled = [it for it in om_items if it.get("enabled", True)]
    print(f"[OM Robotics] {len(om_enabled)} enabled products out of {len(om_items)} total")
    
    for item in gorobo_items:
        clean = {k: v for k, v in item.items() if k not in ["rawItem"]}
        unified_items.append(clean)
        
    for item in om_enabled:
        clean = {k: v for k, v in item.items() if k not in ["rawFields"]}
        unified_items.append(clean)
        
    with open(os.path.join(DATA_DIR, "unified_catalog.json"), "w", encoding="utf-8") as f:
        json.dump(unified_items, f, indent=2, ensure_ascii=False)
    print(f"Saved {len(unified_items)} unified items to data/unified_catalog.json")
    
    # 5. Summary Stats
    gorobo_cats = sorted(list(set(it["category"] for it in gorobo_items if it.get("category"))))
    om_cats = sorted(list(set(it["category"] for it in om_enabled if it.get("category"))))
    
    g_prices = [it["price"] for it in gorobo_items if it.get("price", 0) > 0]
    om_prices = [it["price"] for it in om_enabled if it.get("price", 0) > 0]
    
    stats = {
        "timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "totalItems": len(unified_items),
        "goroboTotal": len(gorobo_items),
        "omRoboticsTotal": len(om_items),
        "omRoboticsEnabled": len(om_enabled),
        "elementsTotal": len(elements_schema),
        "sharedElements": sum(1 for e in elements_schema if e["classification"] == "Common / Shared"),
        "goroboExclusive": sum(1 for e in elements_schema if e["classification"] == "Go RoBo Exclusive"),
        "omExclusive": sum(1 for e in elements_schema if e["classification"] == "OM Robotics Exclusive"),
        "goroboCategories": gorobo_cats,
        "omRoboticsCategories": om_cats,
        "goroboPriceRange": {
            "min": min(g_prices) if g_prices else 0,
            "max": max(g_prices) if g_prices else 0,
            "avg": round(sum(g_prices)/len(g_prices), 2) if g_prices else 0
        },
        "omPriceRange": {
            "min": min(om_prices) if om_prices else 0,
            "max": max(om_prices) if om_prices else 0,
            "avg": round(sum(om_prices)/len(om_prices), 2) if om_prices else 0
        },
    }
    
    with open(os.path.join(DATA_DIR, "summary_stats.json"), "w", encoding="utf-8") as f:
        json.dump(stats, f, indent=2, ensure_ascii=False)
    print(f"Saved summary stats to data/summary_stats.json")
    print("=== Scraping & Processing Complete! ===")

if __name__ == "__main__":
    main()
