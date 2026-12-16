"""Shared helpers for the Robocraze merge.

Numeric-aware tokenisation is the critical part: a naive tokeniser that drops
numbers scores "2 Channel 5V Relay Module" == "5V 16 Channel Relay Module"
at Jaccard 1.00, which would delete real products during dedupe.
"""

import json
import re
from html import unescape
from pathlib import Path

ROOT = Path("/Users/shawn/ELECTRODY")
RAW = ROOT / "data/robocraze_products.json"
CURRENT = ROOT / "data/unified_catalog.json"
CURRENT_FRONTEND = ROOT / "frontend/public/data/unified_catalog.json"
OUT = ROOT / "merge_output"

CATEGORIES = [
    "Electronic Components & Modules",
    "Sensors & Transducers",
    "Development Boards & Microcontrollers",
    "Motors, Drivers & Robotics",
    "Power Supplies & Batteries",
    "Audio & Sound",
    "Prototyping, Tools & Hardware",
    "Wireless & Communication",
    "Displays & Indicators",
    "Kits & Combos",
    "Relays & Switching",
    # The 80-item drone/FPV list is browsable as its own section, so it is a
    # real 12th category rather than being split across the functional ones.
    # Sub-grouping (Propeller, ESC, GPS, ...) lives in each item's
    # `_droneCategory` field and is surfaced by the storefront as sub-filters.
    "Drone Components",
]

STOP = {
    "for", "with", "and", "the", "a", "an", "of", "in", "to",
    "kit", "module", "board", "pack", "pcs", "piece", "set", "new",
    "high", "low", "type", "mini", "pro", "max", "plus", "ultra",
}


def norm_key(text: str) -> str:
    """Aggressive normalisation used for exact-duplicate detection."""
    return re.sub(r"[^a-z0-9]+", "", text.lower())


def tokens(text: str) -> frozenset:
    """Tokens that KEEP numbers, units and decimal specs.

    len(w) > 2 OR contains a digit -> "5v", "16", "240x320", "18650" survive.
    """
    out = set()
    for w in re.sub(r"[^a-z0-9.]+", " ", text.lower()).split():
        if w in STOP:
            continue
        if len(w) > 2 or any(c.isdigit() for c in w):
            out.add(w)
    return frozenset(out)


def strip_html(html: str) -> str:
    if not html:
        return ""
    text = re.sub(r"<br\s*/?>", "\n", html, flags=re.I)
    text = re.sub(r"</(p|li|h[1-6]|div|ul|ol)>", "\n", text, flags=re.I)
    text = re.sub(r"<li[^>]*>", "- ", text, flags=re.I)
    text = re.sub(r"<[^>]+>", "", text)
    text = unescape(text)
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r"\n\s*\n\s*", "\n", text)
    return text.strip()


def jaccard(a: frozenset, b: frozenset) -> float:
    if not a or not b:
        return 0.0
    return len(a & b) / len(a | b)


# Multipack detection: explicit wording only, and must not be a screen
# resolution (240x320) or a bare part number (SX1262, MLX90614).
_MULTIPACK = re.compile(
    r"pack\s+of\s+(\d+)"          # pack of 10
    r"|\((\d+)\s*pcs\)"            # (25 pcs)
    r"|\b(\d+)\s*pcs\b"            # 10 pcs
    r"|\b(\d+)\s*x\s*pack\b"      # 5 x pack
    r"|\bset\s+of\s+(\d+)\b",      # set of 5
    re.I,
)
_RESOLUTION = re.compile(r"\b(\d{3,4})\s*x\s*(\d{3,4})\b")


def multipack_qty(title: str):
    """Return pack quantity, or None if this is not an explicit multipack."""
    if _RESOLUTION.search(title):
        return None
    m = _MULTIPACK.search(title)
    if not m:
        return None
    for g in m.groups():
        if g:
            n = int(g)
            return n if n > 1 else None
    return None


def slugify(text: str, maxlen: int = 40) -> str:
    s = re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")
    return s[:maxlen].strip("-")


def load_raw():
    return json.loads(RAW.read_text(encoding="utf-8"))["products"]


def load_current():
    return json.loads(CURRENT.read_text(encoding="utf-8"))


def unit_price(product) -> float:
    variants = product.get("variants") or []
    if not variants:
        return 0.0
    try:
        return float(variants[0].get("price") or 0)
    except (TypeError, ValueError):
        return 0.0


def is_available(product) -> bool:
    variants = product.get("variants") or []
    return bool(variants and variants[0].get("available"))


def product_images(product):
    """All image URLs, de-duplicated, order preserved."""
    out, seen = [], set()
    for img in product.get("images") or []:
        src = img.get("src")
        if not src:
            continue
        if src.startswith("//"):
            src = "https:" + src
        if src not in seen:
            seen.add(src)
            out.append(src)
    return out