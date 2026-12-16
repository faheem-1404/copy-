#!/usr/bin/env python3
"""Hide / unhide catalog components.

    python3 manage/block.py list
    python3 manage/block.py search "uno r3"          # find ids by name
    python3 manage/block.py add rc-xxx --reason "..."
    python3 manage/block.py remove rc-xxx
    python3 manage/block.py stats

The blocklist is a plain JSON file so it diffs cleanly in git. The app filters
against it at load time (frontend/src/App.jsx), so hiding an item needs no
catalog rewrite - but rerunning the emitter keeps the served JSON clean too.
"""

import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BLOCK = ROOT / "frontend/admin-controls/data/blocklist.json"
MIRROR = ROOT / "frontend/public/data/blocklist.json"
CATALOG = ROOT / "merge_output/combined_catalog.json"


def load_block():
    if BLOCK.exists():
        return json.loads(BLOCK.read_text(encoding="utf-8"))
    return {"version": 1, "updated": None, "items": []}


def save_block(block):
    block["items"] = sorted(block["items"], key=lambda i: i["id"])
    block["updated"] = "2026-10-10"
    block["note"] = "IDs hidden from the storefront. Managed by manage/block.py"
    BLOCK.write_text(json.dumps(block, indent=1, ensure_ascii=False), encoding="utf-8")
    MIRROR.parent.mkdir(parents=True, exist_ok=True)
    MIRROR.write_text(json.dumps(block, indent=1, ensure_ascii=False), encoding="utf-8")


def load_catalog():
    if CATALOG.exists():
        return json.loads(CATALOG.read_text(encoding="utf-8"))
    # fall back to the emitted file if intermediates were cleared
    merged = ROOT / "data/unified_catalog_merged.json"
    return json.loads(merged.read_text(encoding="utf-8")) if merged.exists() else []


def cmd_list(args):
    block = load_block()
    if not block["items"]:
        print("blocklist is empty")
        return
    by_id = {p["id"]: p for p in load_catalog()}
    for item in block["items"]:
        name = by_id.get(item["id"], {}).get("name", "(not in catalog)")
        print(f"  {item['id']:<34} {name[:52]:<54} {item.get('reason','')[:46]}")
    print(f"\n{len(block['items'])} hidden")


def cmd_search(args):
    q = args.query.lower()
    rows = [p for p in load_catalog()
            if q in p["name"].lower() or q in str(p.get("id", "")).lower()]
    blocked = {i["id"] for i in load_block()["items"]}
    for p in rows[: args.limit]:
        flag = "HIDDEN " if p["id"] in blocked else "       "
        print(f"  {flag}{p['id']:<36} Rs.{p['price']:>9,.0f}  {p['name'][:50]}")
    if len(rows) > args.limit:
        print(f"  ... {len(rows) - args.limit} more (use --limit)")
    print(f"\n{len(rows)} matches")


def cmd_add(args):
    block = load_block()
    if any(i["id"] == args.id for i in block["items"]):
        print(f"{args.id} is already hidden")
        return
    block["items"].append({
        "id": args.id,
        "reason": args.reason or "manual",
        "date": "2026-10-10",
        "auto": False,
    })
    save_block(block)
    print(f"hidden {args.id}  (total {len(block['items'])})")
    print("run: cd frontend && npm run build   # to rebuild the served catalog")


def cmd_remove(args):
    block = load_block()
    before = len(block["items"])
    block["items"] = [i for i in block["items"] if i["id"] != args.id]
    if len(block["items"]) == before:
        print(f"{args.id} was not hidden")
        return
    save_block(block)
    print(f"un-hidden {args.id}  (total {len(block['items'])})")
    print("run: cd frontend && npm run build")


def cmd_stats(args):
    block = load_block()
    cat = load_catalog()
    blocked = {i["id"] for i in block["items"]}
    visible = [p for p in cat if p["id"] not in blocked]
    print(f"catalog total      : {len(cat)}")
    print(f"hidden             : {len(blocked)}")
    print(f"visible            : {len(visible)}")
    auto = sum(1 for i in block["items"] if i.get("auto"))
    print(f"  auto-hidden     : {auto}")
    print(f"  hidden by hand  : {len(block['items']) - auto}")
    stale = [i["id"] for i in block["items"] if i["id"] not in {p["id"] for p in cat}]
    if stale:
        print(f"  stale (not in catalog): {len(stale)}")


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)

    sub.add_parser("list", help="show hidden items").set_defaults(fn=cmd_list)
    sub.add_parser("stats", help="counts").set_defaults(fn=cmd_stats)

    s = sub.add_parser("search", help="find ids by name")
    s.add_argument("query")
    s.add_argument("--limit", type=int, default=40)
    s.set_defaults(fn=cmd_search)

    a = sub.add_parser("add", help="hide an item")
    a.add_argument("id")
    a.add_argument("--reason", default=None)
    a.set_defaults(fn=cmd_add)

    r = sub.add_parser("remove", help="un-hide an item")
    r.add_argument("id")
    r.set_defaults(fn=cmd_remove)

    args = ap.parse_args()
    args.fn(args)
