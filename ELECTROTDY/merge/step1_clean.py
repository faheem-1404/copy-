"""Step 1 - Clean the raw Robocraze scrape.

Produces merge_output/robocraze_clean.json plus a rejection log.
Nothing here touches the live catalog.

Exclusions (all logged with reasons):
  - self-duplicate titles (same normalised title)
  - unavailable variants (Robocraze in_stock=false)
  - explicit multipacks (unit price is not comparable to a single unit)
  - records with no usable price or no image
"""

import json
import sys
from collections import Counter, defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from merge_lib import (CATEGORIES, OUT, is_available, load_raw, multipack_qty,
                       norm_key, product_images, slugify, strip_html, unit_price)

# Multpacks are excluded from the import. Set to False to keep them (they then
# get isMultipack/packQty flags set in step 4).
EXCLUDE_MULTIPACKS = True

# Sizes that are obviously bulk/consumable, excluded as out of scope for a
# component catalog. Tune freely.
EXCLUDE_GE_R = 2000


def main():
    OUT.mkdir(exist_ok=True)
    raw = load_raw()
    print(f"raw products: {len(raw)}")

    rejects = Counter()
    rejected_rows = []
    seen_keys = defaultdict(list)

    def reject(reason, product, extra=""):
        rejects[reason] += 1
        rejected_rows.append({
            "reason": reason,
            "title": product.get("title", ""),
            "handle": product.get("handle", ""),
            "detail": extra,
        })

    # pass 1 - cheap rejects
    survivors = []
    for p in raw:
        title = (p.get("title") or "").strip()
        if not title:
            reject("no_title", p)
            continue
        if not is_available(p):
            reject("unavailable", p)
            continue
        price = unit_price(p)
        if price <= 0:
            reject("no_price", p)
            continue
        images = product_images(p)
        if not images:
            reject("no_image", p)
            continue
        pq = multipack_qty(title)
        if EXCLUDE_MULTIPACKS and pq:
            reject("multipack", p, f"pack of {pq}")
            continue
        if " " not in title and len(title) < 4:
            reject("junk_title", p)
            continue
        survivors.append({
            "raw": p,
            "title": title,
            "price": price,
            "images": images,
            "packQty": pq,
        })

    print(f"after availability/price/image/multipack: {len(survivors)}")

    # pass 2 - self-duplicate within robocraze
    kept = []
    for row in survivors:
        key = norm_key(row["title"])
        if key in seen_keys:
            reject("self_duplicate", row["raw"], f"same as '{seen_keys[key][0][:50]}'")
            continue
        seen_keys[key].append(row["title"])
        kept.append(row)

    print(f"after self-dedupe: {len(kept)}")

    # pass 3 - build records
    records = []
    used_ids = set()
    for row in kept:
        p = row["raw"]
        base = slugify(row["title"]) or "item"
        pid = f"rc-{base}"
        n = 2
        while pid in used_ids:
            pid = f"rc-{base}-{n}"
            n += 1
        used_ids.add(pid)

        description = strip_html(p.get("body_html", ""))
        vendor = (p.get("vendor") or "").strip()
        tags = [t.strip() for t in (p.get("tags") or []) if t.strip()]

        records.append({
            "id": pid,
            "sourceId": p.get("handle", ""),
            "source": "Robocraze",
            "name": row["title"],
            "category": None,                     # filled in step 3
            "description": description,
            "basePrice": row["price"],
            "markup": 0,
            "price": row["price"],                # step 4 may adjust
            "currency": "INR",
            "image": row["images"][0],
            "inStock": True,
            "stockQuantity": None,                # unknown; not invented
            "specifications": {},
            "enabled": False,                     # not read by the app; file split is the gate
            "verified_image_url": row["images"][0],
            "status": "pending_review",
            "is_generic": False,
            "searchText": " ".join(
                [row["title"], row["title"], vendor, " ".join(tags)]).strip(),
            # provenance / merge metadata
            "_vendor": vendor,
            "_tags": tags,
            "_productType": (p.get("product_type") or "").strip(),
            "_imageUrls": row["images"],
            "_packQty": row["packQty"],
            "_sourceUrl": f"https://www.robocraze.com/products/{p.get('handle','')}",
        })

    OUT.joinpath("robocraze_clean.json").write_text(
        json.dumps(records, indent=1, ensure_ascii=False), encoding="utf-8")
    OUT.joinpath("robocraze_rejected.json").write_text(
        json.dumps(rejected_rows, indent=1, ensure_ascii=False), encoding="utf-8")

    print(f"\nwritten: {len(records)} clean records")
    print("rejections:")
    for k, v in rejects.most_common():
        print(f"  {v:>5}  {k}")
    print("\ntop vendors:")
    for k, v in Counter(r["_vendor"] for r in records).most_common(10):
        print(f"  {v:>5}  {k or '(blank)'}")
    print(f"\nwith description text: {sum(1 for r in records if r['description'])}")
    print(f"multi-image: {sum(1 for r in records if len(r['_imageUrls']) > 1)}")


if __name__ == "__main__":
    main()