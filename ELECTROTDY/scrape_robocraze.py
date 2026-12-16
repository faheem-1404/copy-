#!/usr/bin/env python3
"""
Robocraze full-catalogue scraper -> Excel.

Robocraze is a Shopify storefront. Its robots.txt explicitly states that public
product/collection HTML is crawlable, and it publishes a products.json endpoint
plus XML sitemaps. This scraper uses those sanctioned interfaces rather than
hammering individual product pages:

  1. sitemap_products_*.xml  -> authoritative list of every product URL
  2. /products.json?limit=250 -> full structured records (SKU, price, MRP,
                                images, variants, tags, availability)
  3. /collections/<handle>   -> collection membership (optional enrichment)

Every sitemap URL is reconciled against the API results, so anything present in
the sitemap but missing from products.json is reported rather than silently lost.
That reconciliation is what makes "not leaving one out" verifiable.

Outputs:
    data/robocraze_products.xlsx   main workbook
    data/robocraze_products.json   raw structured dump (re-runnable / auditable)

Usage:
    python3 scrape_robocraze.py                 # full run
    python3 scrape_robocraze.py --limit 300     # quick smoke test
    python3 scrape_robocraze.py --no-collections
    python3 scrape_robocraze.py --delay 0.4     # be gentler
"""

import argparse
import html
import json
import os
import random
import re
import sys
import time
import urllib.parse
from datetime import datetime, timezone

import requests
from requests.adapters import HTTPAdapter
from urllib3.util.retry import Retry

BASE = "https://robocraze.com"
ROOT = os.path.dirname(os.path.abspath(__file__))
DATA_DIR = os.path.join(ROOT, "data")
JSON_OUT = os.path.join(DATA_DIR, "robocraze_products.json")
XLSX_OUT = os.path.join(DATA_DIR, "robocraze_products.xlsx")

UA = ("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36")

HEADERS = {
    "User-Agent": UA,
    "Accept": "application/json, text/xml, text/html;q=0.9,*/*;q=0.8",
    "Accept-Language": "en-IN,en;q=0.9",
}


def make_session():
    s = requests.Session()
    s.headers.update(HEADERS)
    retry = Retry(
        total=5, backoff_factor=1.2,
        status_forcelist=(429, 500, 502, 503, 504),
        allowed_methods=frozenset(["GET"]),
    )
    s.mount("https://", HTTPAdapter(max_retries=retry, pool_connections=8, pool_maxsize=8))
    return s


def polite(session, url, delay, tries=4):
    """GET with jittered backoff. Never hammers the store."""
    for attempt in range(tries):
        try:
            r = session.get(url, timeout=45)
            if r.status_code == 200:
                time.sleep(delay + random.uniform(0, 0.25))
                return r
            if r.status_code in (404, 410):
                return r
            time.sleep((2 ** attempt) + random.uniform(0, 1))
        except requests.RequestException as exc:
            if attempt == tries - 1:
                raise
            print(f"    ! {type(exc).__name__} on {url[:70]} — retrying")
            time.sleep((2 ** attempt) + random.uniform(0, 1))
    return r


# ---------------------------------------------------------------------------
# 1. Sitemap
# ---------------------------------------------------------------------------
def sitemap_locs(session, url, delay):
    """Pull every <loc> out of a sitemap or sitemap index."""
    r = polite(session, url, delay)
    if r.status_code != 200:
        return []
    return [html.unescape(m) for m in re.findall(r"<loc>(.*?)</loc>", r.text, re.S)]


def collect_sitemap_product_urls(session, delay):
    index = sitemap_locs(session, f"{BASE}/sitemap.xml", delay)
    child = [u for u in index if "sitemap_products" in u]
    urls, seen = [], set()
    print(f"[1] sitemap index: {len(child)} product sitemaps")
    for i, sm in enumerate(child, 1):
        locs = sitemap_locs(session, sm, delay)
        for u in locs:
            u = u.strip()
            if u and u not in seen:
                seen.add(u)
                urls.append(u)
        print(f"    sitemap {i}/{len(child)}: {len(locs)} urls (running total {len(urls)})")
    return urls


# ---------------------------------------------------------------------------
# 2. products.json
# ---------------------------------------------------------------------------
def collect_api_products(session, delay, limit=None):
    products, page, per_page = [], 1, 250
    while True:
        url = f"{BASE}/products.json?limit={per_page}&page={page}"
        r = polite(session, url, delay)
        if r.status_code != 200:
            print(f"[2] products.json page {page} -> HTTP {r.status_code}, stopping")
            break
        try:
            batch = r.json().get("products", [])
        except ValueError:
            print(f"[2] page {page} was not JSON, stopping")
            break
        if not batch:
            break
        products.extend(batch)
        print(f"    page {page}: +{len(batch)} (running total {len(products)})")
        if len(batch) < per_page:
            break
        page += 1
        if limit and len(products) >= limit:
            print(f"[2] --limit {limit} reached, stopping pagination")
            break
    return products


# ---------------------------------------------------------------------------
# 3. Collection membership
# ---------------------------------------------------------------------------
def collect_collections(session, delay):
    index = sitemap_locs(session, f"{BASE}/sitemap.xml", delay)
    child = [u for u in index if "sitemap_collecti" in u]
    handles = []
    for sm in child:
        for u in sitemap_locs(session, sm, delay):
            u = u.strip()
            m = re.match(rf"{re.escape(BASE)}/collections/([^/?#]+)", u)
            if m:
                handles.append(m.group(1))
    handles = sorted(set(handles))
    print(f"[3] collections to walk: {len(handles)}")

    mapping = {}
    for i, handle in enumerate(handles, 1):
        url = f"{BASE}/collections/{handle}/products.json?limit=250"
        r = polite(session, url, delay)
        if r.status_code != 200:
            continue
        try:
            prods = r.json().get("products", [])
        except ValueError:
            continue
        for p in prods:
            h = p.get("handle")
            if h:
                mapping.setdefault(h, [])
                if handle not in mapping[h]:
                    mapping[h].append(handle)
        if i % 25 == 0 or i == len(handles):
            print(f"    collection {i}/{len(handles)} (mapped {len(mapping)} products)")
    return mapping


# ---------------------------------------------------------------------------
# Transform
# ---------------------------------------------------------------------------
def money(value):
    if value in (None, ""):
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def strip_html(raw):
    if not raw:
        return ""
    text = re.sub(r"<br\s*/?>", "\n", raw, flags=re.I)
    text = re.sub(r"</(p|div|li|h[1-6])>", "\n", text, flags=re.I)
    text = re.sub(r"<[^>]+>", "", text)
    text = html.unescape(text)
    text = re.sub(r"[ \t]+", " ", text)
    return re.sub(r"\n{3,}", "\n\n", text).strip()


def build_rows(products, collection_map):
    rows = []
    for p in products:
        handle = p.get("handle", "")
        images = [i.get("src") for i in (p.get("images") or []) if i.get("src")]
        title = p.get("title", "")
        tags = p.get("tags") or []
        cats = collection_map.get(handle, [])
        desc = strip_html(p.get("body_html"))
        options = [o.get("name") for o in (p.get("options") or [])]
        prod_url = f"{BASE}/products/{handle}"

        variants = p.get("variants") or [{}]
        for v in variants:
            price = money(v.get("price"))
            compare = money(v.get("compare_at_price"))
            discount = None
            if price is not None and compare and compare > price:
                discount = round((compare - price) / compare * 100, 2)

            variant_axes = " | ".join(
                str(v.get(f"option{i}")) for i in (1, 2, 3) if v.get(f"option{i}")
            )

            rows.append({
                "Item Code (SKU)": v.get("sku") or "",
                "Barcode": v.get("barcode") or "",
                "Product Name": title,
                "Variant Title": v.get("title") or "",
                "Variant Options": variant_axes,
                "Price (INR)": price,
                "MRP (INR)": compare,
                "Discount %": discount,
                "You Save (INR)": round(compare - price, 2) if compare and price and compare > price else None,
                "Available": "Yes" if v.get("available") else "No",
                "Vendor": p.get("vendor") or "",
                "Product Type": p.get("product_type") or "",
                "Tags": ", ".join(tags) if tags else "",
                "Categories": ", ".join(cats) if cats else "",
                "Product URL": prod_url,
                "Main Image": images[0] if images else (v.get("featured_image") or {}).get("src", ""),
                "Image Count": len(images),
                "All Image URLs": " | ".join(images),
                "Variant Image": (v.get("featured_image") or {}).get("src", ""),
                "Weight (grams)": v.get("grams"),
                "Taxable": "Yes" if v.get("taxable") else "No",
                "Requires Shipping": "Yes" if v.get("requires_shipping") else "No",
                "Variant Count": len(variants),
                "Option Axes": ", ".join(o for o in options if o),
                "Description": desc,
                "Published At": p.get("published_at") or "",
                "Created At": p.get("created_at") or "",
                "Updated At": p.get("updated_at") or "",
                "Product ID": p.get("id"),
                "Variant ID": v.get("id"),
                "Handle": handle,
            })
    return rows


PRODUCT_COLUMNS = [
    "Item Code (SKU)", "Product Name", "Product URL", "Price (INR)", "MRP (INR)",
    "Available", "Vendor", "Product Type", "Tags", "Categories",
    "Main Image", "Image Count", "Description", "Variant Count", "Published At",
    "Product ID", "Handle",
]


# ---------------------------------------------------------------------------
# Excel
# ---------------------------------------------------------------------------
def write_excel(products, rows, collection_map, missing, args):
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Font, PatternFill
    from openpyxl.utils import get_column_letter

    wb = Workbook()

    head_fill = PatternFill("solid", fgColor="0F7A52")
    head_font = Font(color="FFFFFF", bold=True, size=10)
    money_fmt = '#,##0.00'

    def add_sheet(title, data, columns):
        ws = wb.create_sheet(title)
        ws.append(columns)
        for c in range(1, len(columns) + 1):
            cell = ws.cell(row=1, column=c)
            cell.fill = head_fill
            cell.font = head_font
            cell.alignment = Alignment(vertical="center", wrap_text=True)
        for row in data:
            ws.append([row.get(col) for col in columns])
        ws.freeze_panes = "A2"
        ws.auto_filter.ref = ws.dimensions

        for name in columns:
            col = columns.index(name) + 1
            letter = get_column_letter(col)
            if name in ("Price (INR)", "MRP (INR)", "You Save (INR)"):
                for r in range(2, ws.max_row + 1):
                    ws[f"{letter}{r}"].number_format = money_fmt
            if name in ("Description", "Tags", "All Image URLs", "Product URL"):
                longest = max((len(str(ws.cell(row=r, column=col).value or "")) for r in range(2, min(ws.max_row, 400) + 1)), default=10)
                ws.column_dimensions[letter].width = min(60, max(12, longest * 0.55))
            elif name == "Product URL":
                for r in range(2, ws.max_row + 1):
                    c = ws[f"{letter}{r}"]
                    if c.value:
                        c.hyperlink = c.value
                        c.style = "Hyperlink"
            else:
                width = max(len(str(name)), 11)
                ws.column_dimensions[letter].width = min(38, width)
        ws.row_dimensions[1].height = 26
        return ws

    # --- Sheet 1: every variant (one row per item code) ---
    add_sheet("All Variants", rows, list(rows[0].keys()) if rows else PRODUCT_COLUMNS)

    # --- Sheet 2: one row per product ---
    seen = {}
    for r in rows:
        seen.setdefault(r["Product ID"], r)
    product_rows = [{k: seen[pid].get(k) for k in PRODUCT_COLUMNS} for pid in seen]
    add_sheet("Products", product_rows, PRODUCT_COLUMNS)

    # --- Sheet 3: collections ---
    coll_rows = [{"Product URL": f"{BASE}/products/{h}",
                  "Handle": h,
                  "Collections": ", ".join(c)}
                 for h, c in sorted(collection_map.items())]
    if coll_rows:
        add_sheet("Collections", coll_rows, ["Product URL", "Handle", "Collections"])

    # --- Sheet 4: reconciliation gaps ---
    if missing:
        ws = wb.create_sheet("Missing from API")
        ws.append(["Product URL", "Note"])
        for c in (1, 2):
            cell = ws.cell(row=1, column=c)
            cell.fill = head_fill
            cell.font = head_font
        for u in missing:
            ws.append([u, "in sitemap but absent from products.json"])
        ws.freeze_panes = "A2"
        ws.auto_filter.ref = ws.dimensions
        ws.column_dimensions["A"].width = 62
        ws.column_dimensions["B"].width = 44

    # --- Sheet 5: summary ---
    ws = wb.create_sheet("Summary", 0)
    prices = [r["Price (INR)"] for r in rows if isinstance(r["Price (INR)"], float)]
    in_stock = sum(1 for r in rows if r["Available"] == "Yes")
    with_sku = sum(1 for r in rows if r["Item Code (SKU)"])
    info = [
        ("Source", BASE),
        ("Scraped at (UTC)", datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S")),
        ("Products in sitemap", args.sitemap_count),
        ("Products from API", len(products)),
        ("Product rows exported", len(product_rows)),
        ("Variant rows exported", len(rows)),
        ("Variants with an item code", with_sku),
        ("Variants missing an item code", len(rows) - with_sku),
        ("Available variants", in_stock),
        ("Out of stock variants", len(rows) - in_stock),
        ("Lowest price (INR)", min(prices) if prices else "n/a"),
        ("Highest price (INR)", max(prices) if prices else "n/a"),
        ("Collections mapped", len(collection_map)),
        ("Sitemap URLs missing from API", len(missing)),
        ("Images captured", sum(r["Image Count"] for r in seen.values())),
    ]
    ws.append(["Metric", "Value"])
    for c in (1, 2):
        cell = ws.cell(row=1, column=c)
        cell.fill = head_fill
        cell.font = head_font
    for k, v in info:
        ws.append([k, v])
    ws.column_dimensions["A"].width = 36
    ws.column_dimensions["B"].width = 46

    del wb["Sheet"]
    wb.save(XLSX_OUT)


# ---------------------------------------------------------------------------
def main():
    ap = argparse.ArgumentParser(description="Scrape the full Robocraze catalogue to Excel.")
    ap.add_argument("--limit", type=int, default=None, help="stop after N products (smoke test)")
    ap.add_argument("--no-collections", action="store_true", help="skip collection mapping")
    ap.add_argument("--delay", type=float, default=0.5, help="seconds between requests")
    args = ap.parse_args()

    os.makedirs(DATA_DIR, exist_ok=True)
    session = make_session()
    started = time.time()

    sitemap_urls = collect_sitemap_product_urls(session, args.delay)
    args.sitemap_count = len(sitemap_urls)
    print(f"[1] total product URLs in sitemaps: {args.sitemap_count}\n")

    products = collect_api_products(session, args.delay, args.limit)
    print(f"[2] total products from API: {len(products)}\n")

    collection_map = {}
    if not args.no_collections:
        collection_map = collect_collections(session, args.delay)
        print()

    # ---- Reconciliation: sitemap vs API ----
    # Sitemap URLs percent-encode handles ("or%C2%B4n") while products.json
    # returns them decoded ("or™n"), so both sides are unquoted before
    # comparing or every such product looks like a false gap.
    api_handles = {p.get("handle") for p in products if p.get("handle")}
    sitemap_handles = set()
    for u in sitemap_urls:
        m = re.match(rf"{re.escape(BASE)}/products/([^/?#]+)", u)
        if m:
            sitemap_handles.add(urllib.parse.unquote(m.group(1).strip()))

    missing = sorted(sitemap_handles - api_handles)
    print(f"[4] reconciliation: {len(sitemap_handles)} sitemap handles, "
          f"{len(api_handles)} API handles, {len(missing)} gaps")
    if missing:
        print(f"    ! {len(missing)} products in the sitemap were NOT returned by products.json")
        for u in missing[:10]:
            print(f"      {u}")
        if len(missing) > 10:
            print(f"      ... and {len(missing) - 10} more (see 'Missing from API' sheet)")

    rows = build_rows(products, collection_map)
    print(f"\n[5] built {len(rows)} variant rows from {len(products)} products")

    with open(JSON_OUT, "w", encoding="utf-8") as fh:
        json.dump({"scraped_at": datetime.now(timezone.utc).isoformat(),
                   "source": BASE,
                   "sitemap_count": args.sitemap_count,
                   "missing_from_api": missing,
                   "products": products},
                  fh, ensure_ascii=False, indent=1)
    print(f"[6] wrote {JSON_OUT}")

    write_excel(products, rows, collection_map, missing, args)
    print(f"[7] wrote {XLSX_OUT}")
    print(f"\nDone in {time.time() - started:.1f}s")


if __name__ == "__main__":
    sys.exit(main())