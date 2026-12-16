"""Weighted category classifier for the merged catalog.

Why this exists
---------------
The first pass (`step3_categories.py`) mapped Robocraze product-type labels onto
the 11 categories with a flat lookup. An audit of the merged catalog found ~398
items (11%) whose own name plainly contradicts their assigned category:

    Motors, Drivers & Robotics      -> Kits & Combos      39  (drone frames, robot kits)
    Development Boards & MCUs       -> Kits & Combos      35  (starter bundles)
    Wireless & Communication        -> Dev Boards & MCUs  21  ("ESP32 Development Board WiFi+BT")
    Development Boards & MCUs       -> Prototyping        19  (heatsinks, FFC cables)
    Sensors & Transducers           -> Kits & Combos      18  (STEM learning kits)

Scoring
-------
A flat "first regex wins" ordering is fragile: "ESP32 WiFi Development Board"
matches both a board rule and a wireless rule, and whichever happens to be
listed first silently decides the outcome for dozens of items. So every signal
carries a weight and the winner must *beat the incumbent by a margin*:

  weight 3  identity signal   - "gas sensor", "stepper motor", "breadboard"
  weight 2  strong signal     - "LCD", "battery", "WiFi", "relay", "kit"
  weight 1  weak signal       - "cable", "wire", "module"

An item moves only when  score(winner) >= MOVE_MIN_SCORE
AND              score(winner) - score(incumbent) >= MOVE_MIN_MARGIN

Anything ambiguous is left exactly where it is. A wrong "fix" costs the owner
more than an untouched misfile, so the defaults are deliberately strict.

Drone parts are never touched: they are filed under "Drone Components" by
`step6_drone.py` at the owner's request, and their names legitimately read like
motors, batteries or radios.
"""

import re

SENSOR = "Sensors & Transducers"
DISPLAY = "Displays & Indicators"
POWER = "Power Supplies & Batteries"
WIRELESS = "Wireless & Communication"
DEVBOARD = "Development Boards & Microcontrollers"
MOTOR = "Motors, Drivers & Robotics"
RELAY = "Relays & Switching"
AUDIO = "Audio & Sound"
PROTO = "Prototyping, Tools & Hardware"
KITS = "Kits & Combos"
COMPONENT = "Electronic Components & Modules"
DRONE = "Drone Components"

# weight 3 - the product's whole identity
STRONG = {
    KITS: [r"\bkit\b", r"\bcombo\b", r"\bbundle\b", r"\bstarter\b", r"\bSTEM\b", r"\blego\b"],
    SENSOR: [r"\bgas sensor", r"\bMQ-?\d", r"\bthermistor\b", r"\bpyranometer\b",
             r"\bolfactory\b", r"\bolfactory sensor\b", r"\bultrasonic\b", r"\bPIR\b",
             r"\bphotoresistor\b", r"\bhygrometer\b", r"\banemometer\b",
             r"\baccelerometer\b", r"\bgyroscope\b", r"\bIMU\b",
             r"\btemperature sensor\b", r"\bhumidity sensor\b", r"\bproximity sensor\b",
             r"\bpressure sensor\b", r"\bsoil moisture\b", r"\bflame sensor\b",
             r"\blight sensor\b", r"\bsound sensor\b", r"\bIR sensor module\b"],
    DISPLAY: [r"\bOLED\b", r"\bTFT\b", r"\b7-?segment\b", r"\bLCD\b", r"\bdisplay\b",
              r"\bscreen\b", r"\bmonitor\b", r"\bLED\b", r"\bdot matrix\b"],
    POWER: [r"\bbattery\b", r"\bLi-?Po\b", r"\bli-?ion\b", r"\b18650\b", r"\bNiMH\b",
            r"\bLiFePO4\b", r"\bcharger\b", r"\bpower suppl", r"\bSMPS\b",
            r"\bDC-?DC converter\b", r"\bregulator\b", r"\bpower bank\b",
            r"\bcharging\b", r"\bpower suppl(y|ies)\b"],
    MOTOR: [r"\bstepper\b", r"\bservo\b", r"\bBLDC\b", r"\bgeared motor\b",
            r"\bbrushless\b", r"\bESC\b", r"\bchassis\b", r"\bl298n\b", r"\btb6612\b",
            r"\ba4988\b", r"\bdrv8825\b", r"\bNEMA\d", r"\bmotor\b", r"\bdriver module\b"],
    RELAY: [r"\brelay\b", r"\bMOSFET\b", r"\bSSR\b", r"\bcontactor\b", r"\bBC547\b",
            r"\b2N2222\b", r"\btransistor\b", r"\boptocoupler\b", r"\bthyristor\b", r"\bSCR\b"],
    AUDIO: [r"\bbuzzer\b", r"\bspeaker\b", r"\bmicrophone\b", r"\bamplifier module\b",
            r"\bMP3\b", r"\bsiren\b", r"\bheadphone\b", r"\baudio amplifier\b", r"\bhaptic\b"],
    # Platform names alone are NOT enough - "Voice Recognition Module compatible
    # with Arduino" is an audio part, not a board. A platform name only counts
    # when it is part of a board-ish phrase, so these live in MEDIUM and the
    # board words below carry the STRONG weight. "Nano" was removed entirely:
    # it matched "BME690 I2C Sensor Nano Breakout Module", a sensor.
    DEVBOARD: [r"\bdevelopment board\b", r"\bdev ?kit\b", r"\bevaluation board\b",
               r"\bsingle board computer\b", r"\bArduino Nano\b", r"\bArduino Uno\b",
               r"\bArduino Mega\b", r"\bRaspberry Pi Pico\b", r"\bMicro-?bit\b",
               r"\bNodeMCU\b", r"\bD1 Mini\b", r"\bWeAct\b", r"\bXIAO\b", r"\bSeeed XIAO\b"],
    # Only the radio technology itself counts as identity. "WiFi"/"Bluetooth"
    # are FEATURES on a board ("ESP32 WiFi Development Board"), so they are
    # MEDIUM - as STRONG they tied with "development board" and every wireless
    # dev board became an unresolvable tie that stayed uncategorised.
    WIRELESS: [r"\bLoRa\b", r"\bNRF24\b", r"\bNRF52", r"\bXBee\b", r"\bZigbee\b",
               r"\bGSM\b", r"\bGPRS\b", r"\btransceiver\b", r"\brf module\b",
               r"\bradio control\b", r"\bRC receiver\b", r"\bFPV\b", r"\bGPS\b",
               r"\bGNSS\b", r"\bantenna\b", r"\bradio\b"],
    PROTO: [r"\bbreadboard\b", r"\bperfboard\b", r"\bIC socket\b", r"\bheat ?sink\b",
            r"\bstandoff\b", r"\bheat shrink\b", r"\bterminal block\b", r"\bhex nut\b",
            r"\bduPont\b", r"\bjumper wire", r"\bsolderless\b", r"\bPCB\b", r"\bsolder\b",
            r"\bFFC cable\b", r"\bribbon cable\b", r"\bwire\b", r"\bcable\b", r"\bjumper\b",
            r"\bheader\b", r"\bconnector\b", r"\bscrew\b", r"\btool ?kit\b", r"\bmultimeter\b"],
    COMPONENT: [r"\bcapacitor\b", r"\bresistor\b", r"\bdiode\b", r"\bcrystal\b",
                r"\bvoltage regulator\b", r"\bop-?amp\b", r"\bcMOS\b"],
}

# weight 2 - strong but the product could plausibly sit elsewhere too
MEDIUM = {
    KITS: [r"\bcombo\b", r"\bpack of\b", r"\bset of\b", r"\bcomplete set\b"],
    SENSOR: [r"\bsensor\b", r"\bdetector\b", r"\btransducer\b", r"\bmodule\b.*\bIR\b"],
    DISPLAY: [r"\bindicator\b", r"\bbacklight\b", r"\bpanel\b"],
    POWER: [r"\bbattery\b", r"\bjack\b", r"\bconnector\b.*\bbattery\b", r"\bpsu\b"],
    MOTOR: [r"\brobot\b", r"\bactuator\b", r"\bdifferential drive\b"],
    RELAY: [r"\bswitch\b", r"\bdriver\b"],
    AUDIO: [r"\bsound\b", r"\bhorn\b"],
    DEVBOARD: [r"\bArduino\b", r"\bRaspberry Pi\b", r"\bESP32\b", r"\bESP8266\b",
               r"\bESP-?\d", r"\bSTM32\b", r"\bATmega\b", r"\bATtiny\b", r"\bPIC1\d",
               r"\bMicrobit\b", r"\bTeensy\b", r"\bRP2040\b", r"\bJetson\b"],
    WIRELESS: [r"\bWiFi\b", r"\bWi-Fi\b", r"\bBluetooth\b", r"\bwireless\b",
               r"\bEthernet\b", r"\b2\.4G\b", r"\bLTE\b", r"\bSMA\b", r"\btelemetry\b"],
    PROTO: [r"\bconnector\b", r"\bcase\b", r"\benclosure\b", r"\bbracket\b", r"\bholder\b",
            r"\bstand-?off\b", r"\bwire\b"],
    COMPONENT: [r"\bmodule\b", r"\bIC\b", r"\bchip\b", r"\btransistor\b"],
}

# weight 1 - alone never enough to move an item
WEAK = {
    COMPONENT: [r"\bmodule\b", r"\bboard\b", r"\bunit\b"],
    PROTO: [r"\bcable\b", r"\bwire\b", r"\bconnector\b"],
    DEVBOARD: [r"\bboard\b"],
    DISPLAY: [r"\bpanel\b"],
    POWER: [r"\bpower\b"],
}

MOVE_MIN_SCORE = 3
MOVE_MIN_MARGIN = 1

_ALL = [
    (STRONG, 3), (MEDIUM, 2), (WEAK, 1),
]

_COMPILED = None


def _compile():
    global _COMPILED
    if _COMPILED is None:
        _COMPILED = [
            (cat, re.compile(pat, re.I), w)
            for table, w in _ALL
            for cat, pats in table.items()
            for pat in pats
        ]
    return _COMPILED


def score_categories(name, description=""):
    """Return {category: weight} for a product's name + description.

    A category scores the *best* signal that matched it, not the sum. Summing
    let a single generic word score twice across the MEDIUM and WEAK tables
    ("module" is both), which reached the move threshold on its own and pulled
    "BME690 Sensor Nano Breakout Module" into Electronic Components.

    Pass the description only when you deliberately want it counted - see
    `suggest_category` for why the default is name-only.
    """
    text = f"{name or ''} {description or ''}"
    best = {}
    for cat, rx, w in _compile():
        if rx.search(text) and w > best.get(cat, 0):
            best[cat] = w
    return best


def suggest_category(product):
    """Category this product looks like, or None to leave it alone.

    The NAME is the only text used. Descriptions were tried first and were a
    disaster: vendor copy mentions the ecosystem constantly, so "MQ-135 gas
    sensor module for Arduino" scored Arduino+board = Development Boards and
    proposed moving 111 sensors into Dev Boards. A product's own name is what
    states what the product is; descriptions state what it plugs into.
    """
    current = product.get("category")
    # Drone parts are deliberately filed under Drone Components.
    if product.get("_drone") or current == DRONE:
        return None

    scores = score_categories(product.get("name"))
    if not scores:
        return None

    # Sort rather than max(): on a tie max() takes whichever key happens to be
    # first in the dict, which made the result depend on regex table order.
    ranked = sorted(scores.items(), key=lambda kv: (-kv[1], kv[0]))
    best_cat, best_score = ranked[0]

    # A tie means two categories explain the name equally well. That is exactly
    # the case where a move is most likely to be wrong, so leave it alone.
    if len(ranked) > 1 and ranked[1][1] == best_score:
        return None

    if best_score < MOVE_MIN_SCORE:
        return None
    if best_cat == current:
        return None

    current_score = scores.get(current, 0)
    if best_score - current_score < MOVE_MIN_MARGIN:
        return None

    return best_cat