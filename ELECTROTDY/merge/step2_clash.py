"""Step 2 - Clash detection between the current catalog and Robocraze.

Uses numeric-aware Jaccard (see merge_lib.tokens) because dropping numbers
produces false perfect matches, e.g. it would treat
"2 Channel 5V Relay Module" as identical to "5V 16 Channel Relay Module".

Per D1 the policy is:
  - auto-skip when J >= 0.85 AND prices are within 10%   (same product, same price)
  - flag for review when J >= 0.60
  - also flag when J >= 0.85 but prices differ > 10%      (same name, odd price)
  - everything else is free to import

Outputs merge_output/clash_review.csv (human decision queue) and
merge_output/rc_auto_skip.json (auto-resolved duplicates).
"""

import csv
import json
import sys
from collections import defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from merge_lib import OUT, jaccard, load_current, tokens

AUTO_J = 0.85
REVIEW_J = 0.60
PRICE_TOLERANCE = 0.10
PRICE_FLAG_RATIO = 1.20      # Robocraze >20% cheaper -> review

# A bare-Jaccard threshold produces too many false pairs ("2 Channel 5V Relay"
# vs "5V 16 Channel Relay" scores 0.60). Two extra signals tighten this:
#   - a shared part-number token (DHT11, HC-SR04, SX1278, PCA9685) is strong
#     evidence both listings are the same part;
#   - a numeric disagreement (2 vs 16, 5A vs 30A) is strong evidence they are not.
_PARTNUM = __import__("re").compile(
    r"^[a-z]{2,8}[-]?\d{2,6}[a-z]{0,4}$", __import__("re").I)


def partnums(text):
    """Meaningful part numbers only.

    Requires >=2 leading letters AND >=2 digits, and total length >=4, so that
    "A1 Thinker" no longer matches "Bambu Lab A1 3D Printer" (which is what a
    loose pattern did -- it treated "a1" as a shared part number).
    """
    from merge_lib import tokens as _t
    out = set()
    for w in _t(text):
        if not any(c.isdigit() for c in w):
            continue
        core = w.replace("-", "")
        letters = sum(1 for c in core if c.isalpha())
        digits = sum(1 for c in core if c.isdigit())
        if letters >= 2 and digits >= 2 and len(core) >= 4 and _PARTNUM.match(w):
            out.add(w)
    return out


def numeric_conflict(a, b):
    """True when both names carry numbers but none of them match."""
    na = {w for w in a if any(c.isdigit() for c in w)}
    nb = {w for w in b if any(c.isdigit() for c in w)}
    if not na or not nb:
        return False
    return not (na & nb)


def main():
    current = load_current()
    clean = json.loads((OUT / "robocraze_clean.json").read_text(encoding="utf-8"))
    print(f"current={len(current)}  robocraze_clean={len(clean)}")

    # inverted index: token -> current ids
    index = defaultdict(set)
    for c in current:
        for w in tokens(c["name"]):
            index[w].add(c["id"])

    cur_by_id = {c["id"]: c for c in current}

    # candidate generation (cheap): share >= 1 token, then score properly
    best_by_rc = {}
    for r in clean:
        rt = tokens(r["name"])
        if not rt:
            continue
        hits = defaultdict(int)
        for w in rt:
            for cid in index.get(w, ()):
                hits[cid] += 1
        if not hits:
            continue
        for cid in hits:
            j = jaccard(tokens(cur_by_id[cid]["name"]), rt)
            prev = best_by_rc.get(r["id"])
            if prev is None or j > prev[0]:
                best_by_rc[r["id"]] = (j, cid)

    auto_skip, review_rows, import_rows = [], [], []
    for r in clean:
        pair = best_by_rc.get(r["id"])
        if not pair:
            import_rows.append((r, None, 0.0))
            continue
        j, cid = pair
        cur = cur_by_id[cid]
        their_p, our_p = r["price"], float(cur.get("price") or 0)
        ratio = (their_p / our_p) if our_p > 0 else None
        # Robocraze is at least 20% cheaper
        cheaper = ratio is not None and their_p <= our_p * 0.80

        rt, ct = tokens(r["name"]), tokens(cur["name"])
        pn = partnums(r["name"]) & partnums(cur["name"])
        conflict = numeric_conflict(rt, ct)

        # Confidence gate. A shared part number alone is NOT enough: it must
        # also be a high-similarity pair. This stops "A1" style coincidences
        # from creating phantom clashes at J=0.10.
        same_part = bool(pn) and not conflict and j >= 0.45
        near_identical = j >= 0.85 and not conflict

        if (same_part or near_identical) and ratio is not None \
                and abs(ratio - 1) <= PRICE_TOLERANCE:
            auto_skip.append({"rc_id": r["id"], "rc_name": r["name"],
                              "current_id": cid, "current_name": cur["name"],
                              "jaccard": round(j, 3),
                              "shared_partnum": ",".join(sorted(pn)),
                              "current_price": our_p, "rc_price": their_p})
        elif (same_part or near_identical) or j >= REVIEW_J:
            if conflict:
                reason = "different_specs"
            elif cheaper:
                reason = "same_product_cheaper" if j >= AUTO_J else "much_cheaper"
            else:
                reason = "likely_same"
            review_rows.append({
                "rc_id": r["id"],
                "rc_name": r["name"],
                "rc_price": their_p,
                "current_id": cid,
                "current_name": cur["name"],
                "current_price": our_p,
                "price_delta_pct": round((their_p - our_p) / our_p * 100, 1) if our_p else "",
                "jaccard": round(j, 3),
                "shared_partnum": ",".join(sorted(pn)),
                "reason": reason,
                "decision": "",   # <-- fill: keep_current | switch_to_rc | list_both
            })
        else:
            import_rows.append((r, cid if j >= 0.35 else None, j))

    # sort review queue: biggest saving first
    def saving(row):
        try:
            return -float(row["price_delta_pct"])
        except (TypeError, ValueError):
            return 0.0

    review_rows.sort(key=saving)

    with (OUT / "clash_review.csv").open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=list(review_rows[0].keys()))
        w.writeheader()
        w.writerows(review_rows)

    (OUT / "clash_auto_skip.json").write_text(
        json.dumps(auto_skip, indent=1, ensure_ascii=False), encoding="utf-8")
    (OUT / "rc_import_candidates.json").write_text(
        json.dumps([{"id": r["id"], "name": r["name"], "price": r["price"],
                     "best_match_id": cid, "best_match_j": round(j, 3)}
                    for r, cid, j in import_rows], indent=1, ensure_ascii=False),
        encoding="utf-8")

    print(f"\nauto-skipped (same product, price within 10%): {len(auto_skip)}")
    print(f"flagged for review:                             {len(review_rows)}")
    print(f"clear to import:                                {len(import_rows)}")

    print("\ntop 12 of the review queue (biggest saving first):")
    for row in review_rows[:12]:
        print(f"  {row['price_delta_pct']:>7}%  J={row['jaccard']:.2f}  {row['reason']:<20}")
        print(f"           ours  Rs.{row['current_price']:>8,.0f}  {row['current_name'][:46]}")
        print(f"           theirs Rs.{row['rc_price']:>8,.0f}  {row['rc_name'][:46]}")


if __name__ == "__main__":
    main()