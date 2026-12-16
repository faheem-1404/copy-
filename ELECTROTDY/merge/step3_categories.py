"""Step 3 - Category inference.

Robocraze's own product_type is unusable as a taxonomy: "No Ads" matched 264
products and 159 had it empty. So categories are inferred from the title and
the vendor/tags, then bucketed into the 11 categories the existing catalog
already uses.

Each assignment carries a confidence so a human can audit the weak tail.
"""

import json
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from merge_lib import CATEGORIES, OUT

# Ordered rules. First match wins, so specific patterns come before general ones.
# (regex, category, weight)
RULES = [
    # --- Relays & Switching -------------------------------------------------
    (r"\brelay\b|relay module|solid.state relay|optocoupler module|\bopto\b", "Relays & Switching", 3),
    (r"\bsst\b|ssr\b|triac|thyristor|\btssop|\b8in1 relay", "Relays & Switching", 2),

    # --- Displays & Indicators ---------------------------------------------
    (r"oled|\blcd\b|display module|7.?segment|dot matrix|tft|e.?ink|7inch lcd|"
     r"hmi display|camera module|lcd display|illuminat|backlight|led display",
     "Displays & Indicators", 3),
    (r"\bbuzzer\b|\bbuzzer\b|piezo|speaker|\bmic\b|microphone|audio amplifier|"
     r"sound sensor|audio|\bhifiber\b|\bvoice\b|\bring module\b",
     "Audio & Sound", 3),

    # --- Sensors & Transducers ---------------------------------------------
    (r"sensor|detector|transducer|thermistor|thermocouple|\bnc100\b|"
     r"temperature|humidity|pressure|altimeter|accelerometer|gyroscope|\bimu\b|"
     r"ultrasonic|infrared|\bpir\b|motion|magnetic|compass|load cell|"
     r"proximity|light sensor|\blux\b|gas sensor|\bmq[- ]?13\b|"
     r"current sensor|voltage sensor|hall effect|\bpotentiometer\b|\bencoder\b|"
     r"to.?f|vl53|time.of.flight|lidar|distance|emc|shock sensor|"
     r"ppm|flexiforce|fsr|weight sensor|stress",
     "Sensors & Transducers", 3),

    # --- Motors, Drivers & Robotics ----------------------------------------
    (r"brushless|\bdc motor\b|motor driver|bldc|servo|\bstepper\b|"
     r"motor mount|gearbox|\bactuator\b|motor for|\bmotors?\b|"
     r"chassis|robot arm|\bgripper\b|omni.?wheel|\bwheel\b|"
     r"quadcopter|drone|flight controller|\besc\b|propeller|"
     r"lidar scanner|robotic",
     "Motors, Drivers & Robotics", 3),
    (r"motor driver|\bdrivers?\b|optocoupler|\bpcf8574\b|\bpcf\b|\b74hc24\b|\bpcb\b",
     "Motors, Drivers & Robotics", 1),

    # --- Power Supplies & Batteries -----------------------------------------
    (r"battery|\blipo\b|li-?ion|\bli.?po\b|charger|\bubec\b|power suppl|"
     r"power module|smps|step.down|step.up|buck converter|boost converter|"
     r"dc.?dc|\bdc\b (to|dc) |adapter|\bpower\b|\bpsu\b|regulator|"
     r"charge|\b18650\b|\blm2596\b|\bmp1584\b|\bmp2313\b|voltage|"
     r"powerbank|\busb\b charger|solar",
     "Power Supplies & Batteries", 3),
    (r"switching|\bideal diode\b|reverse polarity|\bprotection module\b",
     "Power Supplies & Batteries", 1),

    # --- Wireless & Communication -------------------------------------------
    (r"lora|\blora\b|\bsx12|\brfm|\b433|\b868|\b915|\besp\b|nrf|bluetooth|"
     r"\bzigbee|\bgsm\b|\bsim\b|\brf\b|antenna|wireless|wifi|\bwifi\b|"
     r"receiver|transmitter|radio|mqtt|\b2\.4g|\b5\.8g|comm|"
     r"ethernet|\brs232\b|\brs485\b|\bcan bus\b|\busb to ttl\b|uart",
     "Wireless & Communication", 3),

    # --- Development Boards & Microcontrollers ------------------------------
    (r"dev(elopment)? ?board|\bboard\b|arduino|raspberry|\bpi\b|esp32|esp8266|"
     r"\besp\b|stm32|\bmcu\b|\bmicrocontroller\b|nodemcu|\bt-?display\s+esp|"
     r"mbed|\bpico\b|\bteensy\b|\bnucleo\b|board for|expansion board|"
     r"development|\bino\b|\buno\b|\bnano\b|mega",
     "Development Boards & Microcontrollers", 3),

    # --- Prototyping, Tools & Hardware --------------------------------------
    (r"breadboard|perfboard|prototyp|jumper|\bdupont\b|\bwire\b|\bcable\b|"
     r"solder|soldering|\bflux\b|multimeter|\bscrewdriver\b|\btool\b|\bplier\b|"
     r"hot.?glue|\bheat shrink\b|connector|\bjack\b|\bheader\b|\bhousing\b|"
     r"enclosure|\bcase\b|\bstand\b|\bholder\b|\bbracket\b|\bplate\b|"
     r"mount|\bframe\b|\bscrew|\bnut\b|\bbolt\b|\bspacer|\btag\b",
     "Prototyping, Tools & Hardware", 3),

    # --- Kits & Combos -------------------------------------------------------
    (r"\bkit\b|\bcombo\b|\bset\b|robotic arm|3d printer|\bprinter\b|"
     r"education|\bstem\b|toy|\bcar\b|\bdrone\b",
     "Kits & Combos", 3),

    # --- Electronic Components & Modules (default) --------------------------
    (r"ic\b|\bchip\b|resistor|capacitor|\bdiode\b|transistor|\bmosfet\b|"
     r"regulator|inductor|\bcrystal\b|\boscillator\b|\bconnector\b|"
     r"switch\b|\bpot\b|\btrim\b|\bmodule\b|\bpcb\b|\bbreakout\b|"
     r"adapter|\bspdx|\bpcb\b",
     "Electronic Components & Modules", 2),
]

COMPILED = [(re.compile(p, re.I), cat, w) for p, cat, w in RULES]

# Precedence overrides: measured over the 830 low-confidence rows, a few
# categories were systematically winning when they should not. These run after
# scoring and move specific items to the right bucket.
OVERRIDES = [
    # Test & measurement gear is tooling, not a generic component.
    (re.compile(r"oscilloscope|\bmeter\b|multimeter|signal generator|logic analyser|"
                r"logic analyzer|\bbench\b.*(supply|tool)", re.I),
     "Prototyping, Tools & Hardware"),
    # A "power module" on a quad is power, not a motor part.
    (re.compile(r"\bpw(er)?\s*module\b|\bpm0\d\b|\bpm02\b|\bpm06\b|\buwbec\b|"
                r"current (sensor|voltage) board", re.I),
     "Power Supplies & Batteries"),
    # Breadboards are prototyping, and breadboard-power hybrids split to power.
    (re.compile(r"powerbread|breadboard power", re.I), "Power Supplies & Batteries"),
    # Robotics platforms/tools.
    (re.compile(r"\brobot arm\b|robo arm|rebot arm|\b6\+?1 dof\b|\bgripper\b|"
                r"manipulator", re.I), "Kits & Combos"),
    (re.compile(r"chassis|\btyres?\b|\bwheels?\b|omni wheel|rover", re.I),
     "Motors, Drivers & Robotics"),
    # Wireless dev boards are comms, not bare MCU boards.
    (re.compile(r"\b(esp32|wifi|bluetooth)\b.*\b(camera|cam|webcam)\b|"
                r"\besp\b.*\b(module|board)\b.*\b(wifi|ble|bluetooth)\b", re.I),
     "Wireless & Communication"),
    # Audio amplifiers / codec chips.
    (re.compile(r"\bamp\b|\bamplifier\b|\bdac\b|\bcodec\b|\bdecoder\b|\bencoder\b.*audio",
                re.I), "Audio & Sound"),
    # Assorted passives and bare ICs.
    (re.compile(r"\boscillat|\bxtal\b|\bcrystal\b|\btransistor\b|\bmosfet\b|"
                r"\bdiode\b|\bregulator\b|\bic\b|\bchip\b", re.I),
     "Electronic Components & Modules"),
    # Programming / debug adapters.
    (re.compile(r"\bst-?link\b|\bprogrammer\b|\bdebugger\b|\busb-?ttl\b|\bch34\d\b",
                re.I), "Development Boards & Microcontrollers"),
]

# Signals that override the whole-title match (product_type was mostly junk,
# but a few values are genuinely useful).
TYPE_HINTS = {
    "lipo batteries & chargers": "Power Supplies & Batteries",
    "breakout boards": "Electronic Components & Modules",
    "relays": "Relays & Switching",
    "buck/boost": "Power Supplies & Batteries",
    "displays & leds": "Displays & Indicators",
    "integrated circuits": "Electronic Components & Modules",
    "temperature sensors": "Sensors & Transducers",
    "motors & actuators": "Motors, Drivers & Robotics",
    "motor drivers": "Motors, Drivers & Robotics",
    "wireless modules": "Wireless & Communication",
    "communication modules": "Wireless & Communication",
    "microcontrollers": "Development Boards & Microcontrollers",
    "development boards": "Development Boards & Microcontrollers",
    "soldering": "Prototyping, Tools & Hardware",
    "resistors": "Electronic Components & Modules",
    "capacitors": "Electronic Components & Modules",
}


def classify(record):
    text = " ".join([record["name"], " ".join(record.get("_tags") or []),
                     " ".join(record.get("_imageUrls") or [])[:0]])  # images excluded
    ptype = (record.get("_productType") or "").strip().lower()

    score = Counter()
    matched_any = False

    for rx, cat, w in COMPILED:
        if rx.search(text):
            score[cat] += w
            matched_any = True

    hint = TYPE_HINTS.get(ptype)
    if hint:
        score[hint] += 2

    # Overrides are checked before the empty-score bail-out, so that items
    # matching no rule at all (e.g. an oscilloscope) still get corrected.
    for rx, forced in OVERRIDES:
        if rx.search(text):
            return forced, 0.9, "override"

    if not score:
        return "Electronic Components & Modules", 0.0, "default"

    how = "title+type" if (matched_any and hint) else ("type" if hint else "title")
    cat, top = score.most_common(1)[0]
    runner = score.most_common(2)[1][1] if len(score) > 1 else 0
    # confidence: how dominant the winner is, and whether any rule fired
    if top == 0:
        conf = 0.0
    elif top - runner >= 2:
        conf = 0.95 if len(score) == 1 else 0.85
    elif top - runner == 1:
        conf = 0.6
    else:
        conf = 0.4
    if not matched_any:
        conf = min(conf, 0.3)

    return cat, round(conf, 2), how


def main():
    clean = json.loads((OUT / "robocraze_clean.json").read_text(encoding="utf-8"))
    buckets = Counter()
    low_conf = []

    for r in clean:
        cat, conf, how = classify(r)
        r["category"] = cat
        r["_categoryConfidence"] = conf
        r["_categoryMethod"] = how
        buckets[cat] += 1
        if conf < 0.6:
            low_conf.append({"id": r["id"], "name": r["name"],
                             "assigned": cat, "confidence": conf,
                             "productType": r.get("_productType", "")})

    (OUT / "robocraze_clean.json").write_text(
        json.dumps(clean, indent=1, ensure_ascii=False), encoding="utf-8")

    # Second pass: the flat vendor-label lookup gets plenty wrong - a "Drone
    # Frame Kit" lands in Motors, an "ESP32 Development Board" in Wireless - so
    # re-file anything whose own name contradicts the bucket. Idempotent.
    from category_rules import suggest_category
    refiled = 0
    for rec in clean:
        new = suggest_category(rec)
        if new:
            rec["category"] = new
            rec["_categoryMethod"] = "recategorised from name"
            refiled += 1
    if refiled:
        buckets = Counter(r["category"] for r in clean)
        print(f"re-filed {refiled} records whose name contradicted the bucket")

    rows = ["id,name,assigned_category,confidence,method,product_type"]
    import csv
    with (OUT / "category_review.csv").open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=["id", "name", "assigned", "confidence", "productType"])
        w.writeheader()
        for x in low_conf:
            w.writerow(x)

    print(f"classified {len(clean)} records\n")
    for cat, n in buckets.most_common():
        assert cat in CATEGORIES, f"unknown category {cat}"
        print(f"  {n:>5}  {cat}")
    print(f"\nlow-confidence (<0.6) needing a human look: {len(low_conf)}")
    print(f"all categories valid: True")

    print("\nsample low-confidence assignments:")
    for x in low_conf[:10]:
        print(f"  {x['confidence']:.1f} {x['assigned'][:30]:<32} {x['name'][:46]}")


if __name__ == "__main__":
    main()