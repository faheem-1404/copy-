#!/usr/bin/env python3
"""
Distinctiveness model for part-number tokens.

WHY THIS EXISTS
---------------
A first pass at price matching reported "Rs.5,622 vs Rs.21, 26,671% too high"
for a Radiolink radio, by matching it against a CD4051 8-channel multiplexer.
Both contain the token "8-channel". The same failure hits every product
containing "12v", "2a", "40a", "i2c", "esp32" or "2200mah".

Generic specification tokens therefore have to be excluded before any price
comparison can be trusted. A token earns the right to identify a component
only if it is BARE (not a spec value) and RARE (appears in few products).
"""

import math
import re
from collections import Counter

from match import part_tokens, normalise_text

# --- tokens that are specification values, never identifiers ----------------
GENERIC_PATTERNS = [
    r"^\d+(\.\d+)?(v|vdc|vac|a|ma|w|mw|watt|ohm|k|m|n|u|f|uf|nf|pf|hz|khz|mhz|ghz|mm|cm|m|inch|in|l|ml|g|kg|b|kb|mb|gb|tb)$",
    r"^\d+(\.\d+)?(mah|wh|ah)$",
    r"^\d+s\d+p$",            # 3s2p battery packs
    r"^\d+x\d+$",             # 128x64
    r"^\d+(\.\d+)?x\d+(\.\d+)?$",
    r"^\d{2,}$",              # bare numbers: 18650, 2200, 40
    r"^\d+$",
]

# Standalone words that are common in electronics but identify nothing.
GENERIC_WORDS = {
    "channel", "channels", "ch", "pin", "pins", "core", "cores", "bit", "bits",
    "interface", "uart", "usb", "ttl", "smd", "tht", "dip", "soic", "qfn",
    "gpio", "pwm", "adc", "dac", "pci", "lcd", "oled", "led", "ir", "rf",
    "wifi", "wi-fi", "bluetooth", "ble", "zigbee", "lora", "nrf", "gsm", "gprs",
    "vcc", "gnd", "tx", "rx", "mosi", "miso", "sck", "sda", "scl", "on",
    "bom", "pcb", "smd-module", "module", "board", "shield", "kit", "set",
    "black", "blue", "red", "green", "white", "yellow", "orange", "purple",
    "one", "two", "three", "four", "five", "six", "ten", "type", "gen",
    "series", "model", "version", "rev", "revision", "rev2", "mk", "ii", "iii",
    "plus", "pro", "max", "mini", "micro", "ultra", "lite", "basic", "plus2",
    "maker", "uno", "duo", "zero", "nano", "mega", "due", "mkr", "portenta",
    "board", "devkit", "dev-kit", "development", "module", "stick", "board",
    "wireless", "serial", "bluetooth", "wifi", "low-power", "lowpower",
    "smart", "basic", "standard", "advanced", "combo", "combo-kit",
    "jumper", "dupont", "header", "cable", "wire", "wires", "connector",
    "charger", "adapter", "adaptor", "converter", "supply", "regulator",
    "motor", "servo", "sensor", "relay", "switch", "button", "joystick",
    "display", "screen", "camera", "buzzer", "speaker", "microphone", "mic",
    "battery", "holder", "case", "enclosure", "frame", "wheel", "chassis",
    "arm", "gripper", "robot", "robotic", "drone", "quadcopter", "car",
    "voltage", "current", "power", "temperature", "humidity", "distance",
    "level", "size", "weight", "speed", "color", "colour", "quantity",
    "inch", "cm", "mm", "degree", "radian", "shaft", "metal", "gear", "gearbox",
    "dc", "ac", "stepper", "brushless", "brushed", "micro", "mini",
    "waterproof", "shockproof", "fireproof", "industrial", "automotive",
    "diy", "maker", "stem", "stem-edu", "block", "blocks", "bit", "bits",
}


def is_generic_token(t):
    t = t.lower().strip("-.")
    if not t:
        return True
    if t in GENERIC_WORDS:
        return True
    for pat in GENERIC_PATTERNS:
        if re.match(pat, t):
            return True
    # numeric-looking prefix with a unit suffix, e.g. "12v", "3v3", "5v-3a"
    if re.match(r"^\d", t):
        # "18650" and "2200mah" are bare numbers/specs -> generic.
        # "l293d", "a4988", "bc547", "ft232" start with a digit? ft232 no.
        # Keep tokens like "3dtouch"? no, generic.
        return True
    return False


class TokenModel:
    """
    Document-frequency model over a corpus of product names.

    distinctive(t) is True only when the token is bare AND rare enough that
    seeing it on both sides of a comparison is meaningful.
    """

    def __init__(self, corpus_names, max_df_ratio=0.004, absolute_df_cap=40):
        self.df = Counter()
        self.n = 0
        for name in corpus_names:
            self.n += 1
            for t in set(part_tokens(name)):
                self.df[t] += 1
        self.max_df = max(2, min(absolute_df_cap, int(max_df_ratio * self.n)))

    def is_distinctive(self, t):
        if is_generic_token(t):
            return False
        return self.df.get(t, 0) <= self.max_df

    def idf(self, t):
        return math.log((self.n + 1) / (self.df.get(t, 0) + 1))

    def distinctive_tokens(self, name):
        """Distinctive tokens in a name, most informative first."""
        toks = [t for t in part_tokens(name) if self.is_distinctive(t)]
        toks.sort(key=lambda t: (-len(t), self.df.get(t, 10**6), t))
        return toks

    def best_token(self, name):
        toks = self.distinctive_tokens(name)
        return toks[0] if toks else None

    def score(self, name):
        """Confidence in using this name as a product identity."""
        toks = self.distinctive_tokens(name)
        if not toks:
            return 0.0
        return sum(self.idf(t) + 1.0 for t in toks)