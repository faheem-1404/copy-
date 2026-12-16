"""Build the duplicate blocklist.

Grouping is progressive and conservative - each stage narrows what counts as
"the same product", and anything that still looks risky is held back rather
than guessed at:

  1. union-find over pairs that share a chip/part code at Jaccard >= 0.45
     (transitive, so A-B and B-C pull A and C together)
  2. split each cluster by MODIFIER signature  - 5A vs 30A, 10-pin vs 40-pin
  3. split each group by HEAD NOUN             - sensor vs sensor *holder*
  4. hold back any group whose prices spread more than PRICE_SPREAD_GUARD

Only the survivors get auto-hidden; the winner is the cheapest listing.
Held-back groups are written to merge_output/duplicate_review.csv for you.
"""

import csv
import json
import re
import sys
from collections import defaultdict
from itertools import combinations
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from merge_lib import OUT, ROOT, norm_key, tokens

# Numbers+units that make two listings genuinely different SKUs.
MODIFIERS = re.compile(
    r"\b(\d+)\s*(a|amp|amps|ma|mah|v|volt|w|watts?|kg|g|mm|cm|inch|in|mhz|ghz|kv|rpm|"
    r"pin|pins|channel|channels|ch|bit|bits|core|cores|led|leds|pixel|pack|pcs|size|"
    r"battery|cell|cells|puf|puff|smd|dip|qfn|lga|soic|poe|4g|lte|wifi|bluetooth|"
    r"degree|deg|r3|r4|mini|nano|mega|uno)\b", re.I)

# Motor rotation direction. A quad needs two CW and two CCW motors, so a CW
# listing and its CCW twin are NOT duplicates of each other.
SPIN = re.compile(r"\b(cw|clockwise|ccw|anti.?clockwise|counter.?clockwise)\b", re.I)


def spin(name):
    m = SPIN.search(name)
    if not m:
        return None
    return "ccw" if m.group(0).lower().startswith(("ccw", "anti", "counter")) else "cw"


# Board packaging that is NOT a word-boundary match above: bare "SMD"/"DIP"
# appear in names like "Uno SMD R3" and "UNO R3 SMD ATmega328P" where the
# modifier regex above only catches them when preceded by a number.
PACKAGE = re.compile(r"\b(smd|dip|soldered|un.?soldered|tht|smt)\b", re.I)

# OM Robotics ships "ARDUINO UNO SMD 240CH (compatible board)" - "240CH" is a
# typo for ATmega328's 28-pin variant / plain "240" chip count, not a channel
# rating. Left alone, the (240)(ch) match in MODIFIERS tags it as a distinct
# variant and it never joins the other UNO SMD listings.
TYPO_VARIANT = re.compile(r"\b240ch\b", re.I)

# The noun that says what the thing IS. Different head noun => different product.
# "board"/"module"/"chip"/"ic" are deliberately ABSENT: suppliers write "Uno R3
# Board", "Uno R3 Development Board" and "Uno R3 (compatible board)" for the
# same PCB, so treating those as distinct head nouns split every Arduino cluster.
# Genuine accessory nouns (case, holder, shield, kit, cable) are still present.
HEAD = re.compile(
    r"\b(holder|case|cases|cover|bracket|mount|mounting|stand|cable|cables|wire|wires|"
    r"shield|shields|kit|kits|adapter|coupler|connector|connectors|screw|screws|"
    r"nut|nuts|bag|box|strip|tape|label|probe|probes|clamp|antenna|"
    r"motor|servo|sensor|meter|display|camera|goggle|"
    r"driver|driver\s+board)\b", re.I)

# Words that mean the listing is a different thing in the same family.
# MG995 360-degree continuous rotation is NOT the same as a 180-degree servo.
# "compatible"/"original" are NOT here - they are filler, already removed above,
# and treating them as a conflict split identical boards from different sources.
FAMILY_CONFLICT = re.compile(
    r"\b(360|continuous rotation|high torque|low.?noise|metal case|waterproof|"
    r"ip65|ip67|explosion|step.?up|step.?down|boost|buck|"
    r"transmitter|receiver)\b", re.I)

PRICE_SPREAD_GUARD = 6.0
# Development boards have a legitimate price ladder: a Rs.209 clone and the
# Rs.2,380 official Arduino board are the same form factor and often the same
# listing family, but a wide spread is normal rather than a sign of different
# products. Guards for these are looser.
BOARD_SPREAD_GUARD = 20.0

# Filler wording that differs between suppliers for the SAME board. These are
# stripped before comparison, otherwise "Arduino Uno R3 Development Board",
# "ARDUINO UNO R3 DIP (compatible board)" and "Arduino Uno R3 ATmega328p
# Compaitable DIP Version" look like three different products.
# "Compaitable" (sic) appears verbatim in the Go RoBo feed.
#
# NOTE: must NOT contain model/revision codes. An earlier version stripped
# "r3" and "2560", which collapsed UNO R3 and Mega 2560 into one family and made
# the Mega look like a duplicate of the UNO.
FILLER = re.compile(
    r"\b(compaitable|compatible|compatibility|devlopment|development|"
    r"original|genuine|with|for|the|new|type|version|rev)\b", re.I)

# Board family: two different Arduino form factors are never the same product.
# Used as a hard boundary when clustering, independent of price.
FAMILY = re.compile(
    r"\b(uno|nano|mega|duino|zero|mkr|portenta|giga|leonardo|micro|pro.?mini|"
    r"uno\s*r4|r4|wroom|esp32|esp8266|pico|wiot|q\s*sbc)\b", re.I)


def base_name(name):
    """Name with filler wording removed, so suppliers' phrasings line up."""
    s = FILLER.sub(" ", name.lower())
    s = re.sub(r"[^a-z0-9.]+", " ", s)
    return re.sub(r"\s+", " ", s).strip()


def board_family(name):
    """Form-factor token, or None when the item is not a board family member."""
    m = FAMILY.search(name.lower())
    return m.group(0).replace(" ", "") if m else None


def modifiers(name):
    # Run against the raw name: "R3" / "5A" / "4 Channel" / "SMD" are real
    # differences between variants of the same board.
    s = TYPO_VARIANT.sub(" ", name.lower())
    mods = {m.group(0).replace(" ", "") for m in MODIFIERS.finditer(s)}
    mods |= {m.group(0).lower() for m in PACKAGE.finditer(s)}
    return frozenset(mods)


def head_noun(name):
    # Head noun comes from the FILLER-STRIPPED name. "board"/"module"/"chip" are
    # still meaningful head nouns, but they are not stripped by FILLER, so a
    # shield/module/kit never collapses into the bare board.
    h = {m.group(0).lower() for m in HEAD.finditer(base_name(name))}
    return frozenset(h)


def family_tokens(name):
    return frozenset(m.group(0).lower() for m in FAMILY_CONFLICT.finditer(name.lower()))


def partnums(name):
    out = set()
    for w in tokens(name):
        core = w.replace("-", "")
        letters = sum(1 for c in core if c.isalpha())
        digits = sum(1 for c in core if c.isdigit())
        if letters >= 2 and digits >= 2 and len(core) >= 4:
            out.add(w)
    return out


def jaccard(a, b):
    return len(a & b) / len(a | b) if a and b else 0.0


def similarity(a, b):
    """Jaccard on filler-stripped names, floored by the raw-name score."""
    ja, jb = tokens(base_name(a["name"])), tokens(base_name(b["name"]))
    stripped = jaccard(ja, jb)
    raw = jaccard(tokens(a["name"]), tokens(b["name"]))
    # When stripping filler makes the two names identical, that is decisive
    # evidence regardless of the raw score: "Uno R3 Board compatible" and
    # "ARDUINO UNO R3 DIP (compatible board)" reduce to near-identical bases.
    if stripped >= 0.8:
        return max(raw, 0.9)
    return max(raw, 0.9 * stripped)


def build_clusters(products):
    parent = {p["id"]: p["id"] for p in products}

    def find(a):
        while parent[a] != a:
            parent[a] = parent[parent[a]]
            a = parent[a]
        return a

    def union(a, b):
        ra, rb = find(a), find(b)
        if ra != rb:
            parent[rb] = ra

    def try_link(a, b):
        if find(a["id"]) == find(b["id"]):
            return
        if a["id"] == b["id"]:
            return
        # Board family is a HARD boundary at link time, not just at split time.
        # Without this, transitive closure happily chains "Mega 2560+WiFi R3"
        # through a shared ESP8266 token onto "UNO+WiFi R3" and treats a
        # different form factor as the same product.
        fa, fb = board_family(a["name"]), board_family(b["name"])
        if fa and fb and fa != fb:
            return
        # CW / CCW rotor pairs are the same motor sold in two spin directions.
        # Collapsing them would leave the catalog unable to build a quad, which
        # needs two of each.
        if spin(a["name"]) != spin(b["name"]):
            return
        if similarity(a, b) >= 0.45:
            union(a["id"], b["id"])

    # ---- stage 1: pairs sharing a chip / part code --------------------------
    index = defaultdict(list)
    for p in products:
        for code in partnums(p["name"]):
            index[code].append(p)

    for code, items in index.items():
        if not 2 <= len(items) <= 12:
            continue
        for a, b in combinations(items, 2):
            try_link(a, b)

    # ---- stage 2: filler-stripped name buckets ------------------------------
    # Some listings expose no part code at all ("ARDUINO UNO R3 DIP (compatible
    # board)" has no chip token), so stage 1 never even compares them against
    # each other. Bucketing on the filler-stripped name catches those. Same code
    # in the name => genuinely the same board family, so no size limit needed.
    by_base = defaultdict(list)
    for p in products:
        base = base_name(p["name"])
        if len(base) >= 6:
            by_base[base].append(p)

    for base, items in by_base.items():
        if len(items) < 2:
            continue
        for a, b in combinations(items, 2):
            try_link(a, b)

    # ---- stage 3: board family ----------------------------------------------
    # Every Uno-vs-Mega style mix-up lives here, and the family token is a hard
    # boundary, so link within a family only.
    by_family = defaultdict(list)
    for p in products:
        fam = board_family(p["name"])
        if fam:
            by_family[fam].append(p)

    for fam, items in by_family.items():
        if len(items) < 2:
            continue
        # No size cap here: the inverted index below is already ~O(n) to build,
        # and an earlier `> 40` guard silently skipped the whole 47-item UNO
        # family - exactly the cluster that needed catching most.
        tok_index = defaultdict(list)
        for p in items:
            for w in tokens(base_name(p["name"])):
                tok_index[w].append(p)
        seen_pairs = set()
        for p in items:
            for w in tokens(base_name(p["name"])):
                for q in tok_index[w]:
                    if q["id"] == p["id"]:
                        continue
                    key = tuple(sorted((p["id"], q["id"])))
                    if key in seen_pairs:
                        continue
                    seen_pairs.add(key)
                    try_link(p, q)

    clusters = defaultdict(list)
    for p in products:
        clusters[find(p["id"])].append(p)
    return clusters


def split_group(group):
    """Yield subgroups after variant + head-noun + family splits.

    Each split key is applied independently, which is what keeps a single
    transitive cluster from fusing an UNO R3 board together with a Cytron
    Maker UNO Plus just because both mention "uno".
    """
    out = []

    # 1. board family (UNO vs Mega vs Nano) - hard boundary
    by_family = defaultdict(list)
    for p in group:
        by_family[board_family(p["name"])].append(p)
    for _fam, fam_items in by_family.items():
        if len(fam_items) < 2:
            continue

        # 2. variant modifiers (5A vs 30A, DIP vs SMD, pin counts)
        by_mod = defaultdict(list)
        for p in fam_items:
            by_mod[modifiers(p["name"])].append(p)
        for _sig, mod_items in by_mod.items():
            if len(mod_items) < 2:
                continue

            # 3. head noun (sensor vs sensor *holder*, board vs shield)
            by_head = defaultdict(list)
            for p in mod_items:
                by_head[head_noun(p["name"])].append(p)
            for _head, head_items in by_head.items():
                if len(head_items) < 2:
                    continue

                # 4. softer family words (360 vs 180, boost vs buck)
                by_conflict = defaultdict(list)
                for p in head_items:
                    by_conflict[family_tokens(p["name"])].append(p)
                for _c, conflict_items in by_conflict.items():
                    if len(conflict_items) < 2:
                        continue
                    # 5. rotation direction (CW vs CCW) - hard boundary
                    by_spin = defaultdict(list)
                    for p in conflict_items:
                        by_spin[spin(p["name"])].append(p)
                    for _s, final in by_spin.items():
                        if len(final) > 1:
                            out.append(final)
    return out


def main():
    combined = json.loads((OUT / "combined_catalog.json").read_text(encoding="utf-8"))
    print(f"catalog: {len(combined)} products")

    clusters = build_clusters(combined)
    multi = [v for v in clusters.values() if len(v) > 1]
    print(f"clusters (shared part code, J>=0.45): {len(multi)}")

    hide = []          # entries for the blocklist
    held = []          # for the review csv
    for cluster in multi:
        for group in split_group(cluster):
            prices = [p["price"] for p in group]
            spread = (max(prices) / min(prices)) if min(prices) > 0 else 999
            guard = (BOARD_SPREAD_GUARD
                     if any(board_family(p["name"]) for p in group)
                     else PRICE_SPREAD_GUARD)
            if spread > guard:
                held.append((group, spread))
                continue
            # Prefer a drone-tagged listing as the survivor: it carries the
            # _drone / _droneCategory fields and the curated description, and a
            # plain supplier listing of the same part does not. Otherwise
            # cheapest wins, so a stale overpriced SKU never survives.
            drone_candidates = [p for p in group if p.get("_drone")]
            pool = drone_candidates if drone_candidates else group
            keep = min(pool, key=lambda p: p["price"])
            for p in group:
                if p["id"] == keep["id"]:
                    continue
                hide.append({
                    "id": p["id"],
                    "name": p["name"],
                    "price": p["price"],
                    "source": p.get("source") or "",
                    "keep_id": keep["id"],
                    "keep_name": keep["name"],
                    "keep_price": keep["price"],
                })

    # ---- exact-normalised-name guard (deterministic, independent of the above)
    seen = {}
    for p in combined:
        seen.setdefault(norm_key(p["name"]), []).append(p)
    already = {h["id"] for h in hide}
    for key, items in seen.items():
        if len(items) < 2:
            continue
        keep = min(items, key=lambda p: p["price"])
        for p in items:
            if p["id"] != keep["id"] and p["id"] not in already:
                hide.append({
                    "id": p["id"], "name": p["name"], "price": p["price"],
                    "source": p.get("source") or "",
                    "keep_id": keep["id"], "keep_name": keep["name"],
                    "keep_price": keep["price"],
                })
                already.add(p["id"])

    print(f"\nauto-hide candidates: {len(hide)}")
    print(f"held for manual review: {len(held)} groups "
          f"({sum(len(g) for g, _ in held)} products)")

    # ---- write blocklist -----------------------------------------------------
    block_path = ROOT / "frontend/admin-controls/data/blocklist.json"
    existing = {"items": []}
    if block_path.exists():
        existing = json.loads(block_path.read_text(encoding="utf-8"))
    prior = {i["id"]: i for i in existing.get("items", [])}

    for h in hide:
        if h["id"] not in prior:
            prior[h["id"]] = {
                "id": h["id"],
                "reason": f"duplicate of {h['keep_id']} "
                          f"({h['keep_name'][:60]}, Rs.{h['keep_price']:,.0f})",
                "date": "2026-10-10",
                "auto": True,
            }
    block = {"version": 1, "updated": "2026-10-10",
             "note": "IDs hidden from the storefront. Managed by manage/block.py",
             "items": sorted(prior.values(), key=lambda i: i["id"])}
    block_path.write_text(json.dumps(block, indent=1, ensure_ascii=False), encoding="utf-8")
    print(f"\nwrote {block_path.relative_to(ROOT)}: {len(block['items'])} ids")

    (OUT / "duplicate_review.csv").write_text("", encoding="utf-8")
    with (OUT / "duplicate_review.csv").open("w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["reason", "price", "id", "name", "source", "decision"])
        for group, spread in held:
            for p in sorted(group, key=lambda x: x["price"]):
                w.writerow([f"spread {spread:.1f}x", p["price"], p["id"],
                            p["name"], p.get("source") or "", ""])

    # ---- mirror blocklist into the vite public dir ---------------------------
    mirror = ROOT / "frontend/public/data/blocklist.json"
    mirror.write_text(json.dumps(block, indent=1, ensure_ascii=False), encoding="utf-8")
    print(f"mirrored to {mirror.relative_to(ROOT)}")

    prices = [p["price"] for p in combined]
    remaining = len(combined) - len(prior)
    print(f"\ncatalog after hiding: {remaining} (from {len(combined)})")


if __name__ == "__main__":
    main()