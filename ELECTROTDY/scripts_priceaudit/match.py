#!/usr/bin/env python3
"""
Shared matching/normalisation helpers for the price audit.

The catalogue lists the same physical part from up to four suppliers
(Robocraze, OM Robotics, Go RoBo, plus owner additions). Grouping them into
one "component" is what makes price comparison possible at all, so the key
has to be conservative: a false merge hides a real product, and a false split
makes two prices look like unrelated products.

Strategy, in order of confidence:
  1. Exact normalised name match.
  2. Part-number / model-token match. If two names share a distinctive
     alphanumeric token (HC-SR04, MG995, L293D, ESP32-C6...) they are the same
     part regardless of surrounding marketing copy. The token must look like a
     part number, not an English word, and must not be a bare unit or size.

Marketing filler, units of measure and pack quantities are stripped before
comparison, so "4WD Robot Chassis Kit (with wheels)" and "4WD Robot Car Chassis
Kit" land on the same key.
"""

import re
import unicodedata

# Units and packaging words that must not participate in identity: they are how
# the same part gets sold in different pack sizes.
UNIT_WORDS = {
    "mm", "cm", "m", "inch", "inches", "pcs", "pc", "set", "sets", "kit",
    "kits", "pair", "pairs", "pack", "packs", "box", "qty", "quantity",
    "nos", "unit", "units", "piece", "pieces", "per", "with", "and", "of",
    "for", "the", "a", "an", "to", "in", "on", "by",
}

# Marketing phrases stripped before normalisation. Kept tight on purpose.
FILLER_PHRASES = [
    r"\bideal for\b.*$",
    r"\bperfect for\b.*$",
    r"\bbest for\b.*$",
    r"\bsuitable for\b.*$",
    r"\bdesigned (?:for|to)\b.*$",
    r"\bcompatible with\b.*$",
    r"\bworks? with\b.*$",
    r"\bhigh quality\b",
    r"\bbest quality\b",
    r"\bpremium quality\b",
    r"\bsuperior quality\b",
    r"\bprofessional\b",
    r"\bnew\b",
    r"\bhot sale\b",
    r"\bfree shipping\b",
    r"\bbest price\b",
    r"\bin stock\b",
    r"\bbrand new\b",
    r"\b100% (?:original|tested|authentic)\b",
    r"\boriginal\b",
]

# Words that must never be treated as a part-number token: they collide across
# unrelated products ("pro", "kit", "mini") and would over-merge.
COMMON_WORDS = UNIT_WORDS | {
    "high", "speed", "low", "medium", "digital", "analog", "type", "module",
    "modules", "board", "boards", "sensor", "sensors", "motor", "motors",
    "driver", "drivers", "shield", "adapter", "adaptor", "connector",
    "connectors", "wire", "wires", "cable", "cables", "display", "led",
    "battery", "power", "supply", "charger", "relay", "switch", "button",
    "wireless", "serial", "digital", "analog", "ultra", "mini", "micro",
    "maxi", "pro", "plus", "super", "smart", "basic", "standard", "advanced",
    "version", "size", "color", "colour", "model", "series", "generation",
    "single", "dual", "multi", "channel", "core", "bit", "pin", "pins",
    "development", "dev", "board", "shield", "expansion", "controller",
    "regulator", "converter", "amplifier", "interface", "programmer",
    "uno", "mega", "nano", "due", "zero", "mkr", "pro", "feather",
    "original", "genuine", "oem", "compatibility",
}

_PART_NUM_CHARS = re.compile(r"^[a-z0-9]+(?:[-+/.][a-z0-9]+)*$")


def normalise_text(s):
    """Lowercase, strip accents/entities, collapse separators."""
    if not s:
        return ""
    s = unicodedata.normalize("NFKD", str(s))
    s = "".join(c for c in s if not unicodedata.combining(c))
    s = (s.replace("&amp;", " and ").replace("&", " and ")
          .replace("\u2013", "-").replace("\u2014", "-").replace("\u2019", "'")
          .replace("\u201c", '"').replace("\u201d", '"')
          .replace("\u00b0", " ").replace("\u00d7", "x"))
    s = s.lower()
    s = re.sub(r"[^a-z0-9.+/\-\s]", " ", s)
    s = re.sub(r"[-_/\\|]+", "-", s)
    s = re.sub(r"\s+", " ", s)
    return s.strip()


def strip_filler(s):
    for pat in FILLER_PHRASES:
        s = re.sub(pat, " ", s)
    return re.sub(r"\s+", " ", s).strip()


def name_key(name):
    """
    Identity key: normalised name with filler, marketing copy, units and pack
    words removed, tokens sorted. Sorting makes "NodeMCU ESP8266 Board" and
    "Board ESP8266 NodeMCU" collide, which they should.
    """
    s = strip_filler(normalise_text(name))
    toks = [t for t in s.split() if t]
    toks = [t for t in toks if t not in UNIT_WORDS]
    toks = [re.sub(r"^-+|-+$", "", t) for t in toks]
    toks = [t for t in toks if t]
    return " ".join(sorted(toks))


def part_tokens(name):
    """
    Distinctive alphanumeric part numbers found in a name.

    Returns tokens that plausibly identify a specific component, e.g.
    "hc-sr04", "mg995", "l293d", "esp32-c6", "18650", "a4988".

    A token qualifies when it contains a digit AND a letter (so "18650" and
    "hc-sr04" pass, "uno" does not), or is a well-known bare part family, and
    is not a common English/packaging word.
    """
    s = normalise_text(name)
    out = set()
    for raw in re.split(r"[\s,;()\[\]/]+", s):
        t = raw.strip("-.")
        if not t or t in COMMON_WORDS or t in UNIT_WORDS:
            continue
        if not _PART_NUM_CHARS.match(t):
            continue
        has_digit = any(c.isdigit() for c in t)
        has_alpha = any(c.isalpha() for c in t)
        if not (has_digit and has_alpha):
            continue
        # Reject bare numbers-with-letter noise like "20a", "3s2p" only when very
        # short; keep things like "l293d", "bc547", "a4988".
        if len(t) <= 2:
            continue
        out.add(t)
    return out


def variant_key(name, category):
    """
    Product-family key used to find genuine variants (pack qty, size).

    Deliberately coarser than name_key: "MG995 Servo Motor" and "MG995 Servo
    Motor (360 Degree)" should share a family so their prices can be compared
    as the same line, while still being distinct products.
    """
    s = strip_filler(normalise_text(name))
    toks = [t for t in s.split() if t and t not in UNIT_WORDS]
    parts = part_tokens(s)
    # Family = the most specific part number present, else the first 3 words.
    if parts:
        best = sorted(parts, key=lambda t: (-len(t), t))[0]
        return f"{best}"
    return " ".join(toks[:3]) if toks else normalise_text(category)