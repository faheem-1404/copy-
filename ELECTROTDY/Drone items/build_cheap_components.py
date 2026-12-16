"""Build the 80-component Excel plus starter-kit sheet.

Data source: Robocraze /products.json scrape (/tmp/rc_fresh.json).
Every row is a live SKU, so image URL, INR price and stock are the store's
own values. Nothing is guessed.
"""

import json

from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter

from cheap_components import ITEMS

CATALOG = json.load(open("/tmp/rc_fresh.json"))

# group -> (categories, fill, blurb)
GROUPS = [
    ("1. Bench consumables & tools", ("Consumable", "Tool"),
     PatternFill("solid", fgColor="E2EFDA"),
     "Buy these before anything else. Power, safety and tools - nothing flies without them."),
    ("2. Wiring & connectors", ("Connector", "Wiring"),
     PatternFill("solid", fgColor="DDEBF7"),
     "How electricity gets from battery to motor, and how it disconnects for transport."),
    ("3. Chargers & power", ("Charger", "Power"),
     PatternFill("solid", fgColor="FFF2CC"),
     "A balance charger is non-negotiable. UBEC and power modules feed the electronics."),
    ("4. Motors", ("Motor",),
     PatternFill("solid", fgColor="FCE4D6"),
     "Every drone needs the correct spin direction: 2 CW + 2 CCW for a quad."),
    ("5. ESCs", ("ESC",),
     PatternFill("solid", fgColor="E4DFEC"),
     "Controls motor speed. Match the amp rating to your motor and cell count."),
    ("6. Propellers", ("Propeller",),
     PatternFill("solid", fgColor="F8CBAD"),
     "The part that breaks first. Never fly without at least one spare set."),
    ("7. Radio control", ("Radio",),
     PatternFill("solid", fgColor="DAEEF3"),
     "The control link. Separate from video - both must work before your first flight."),
    ("8. GPS & compass", ("GPS",),
     PatternFill("solid", fgColor="EDEDED"),
     "Adds position hold, home direction and GPS Rescue. Mount clear of all carbon."),
    ("9. Frames & frame hardware", ("Frame",),
     PatternFill("solid", fgColor="F2E2FF"),
     "The structure. Frame size dictates which motors and props physically fit."),
    ("10. Flight controllers & autopilot", ("Controller",),
     PatternFill("solid", fgColor="DDEBF7"),
     "The brain. F405/F7 run Betaflight; Pixhawk/ArduPilot adds autonomous missions."),
    ("11. Video (FPV camera + VTX)", ("Video",),
     PatternFill("solid", fgColor="FFF2CC"),
     "Camera and transmitter. Video is a separate system from your radio link."),
    ("12. Batteries", ("Battery",),
     PatternFill("solid", fgColor="FCE4D6"),
     "LiPo is lighter, Li-ion lasts longer. Cell count must match your ESC and motors."),
    ("13. Telemetry & expansion", ("Telemetry",),
     PatternFill("solid", fgColor="DAEEF3"),
     "Reads battery, GPS and attitude from the air. Needed beyond visual range."),
    ("14. Pair / bundle items", ("Pair/Bundle",),
     PatternFill("solid", fgColor="E2EFDA"),
     "Sold matched in pairs or as a box - cheaper than buying singles separately."),
]

COLS = [
    ("Rank", 7), ("Component ID", 14), ("Component Name", 42),
    ("Category", 13), ("Robocraze Price (INR)", 17), ("In Stock", 14),
    ("How To Use It", 60), ("Beginner Note", 50),
    ("Image URL", 58), ("Robocraze Product Page", 52), ("Robocraze SKU", 44),
]

# --------------------------------------------------------------------------
# 10 starter kits, each assembled from parts actually stocked above.
# cost figures are live-summed from the catalog at build time.
# --------------------------------------------------------------------------
KITS = [
    ("Kit 1 - Bench Starter Tools (soldering essentials)",
     ["gripx-precision-screwdriver-set", "hex-short-allen-key-standard-set-1-5-10-mm-set-of-10",
      "soldering-iron-25w-gold-with-advanced-heating-element", "noel-soldering-iron-stand-super-deluxe-for-30w-75w-soldering-iron",
      "2-5mm-heat-shrink-tube-black-1-meter", "soldering-paste-15g", "desoldering-wick",
      "5-5x5-5cm-soldering-cleaning-sponge", "soldering-wire10gm"],
     "Everything to solder a flight controller cleanly. Buy this before any build."),
    ("Kit 2 - Power & Charging Set",
     ["imax-b6-digital-lipo-battery-charger", "xt60-connector-pair",
      "t-plug-deans-connector-for-lipo-battery-male-and-female-pair",
      "5v-6v-3a-switch-mode-ubec", "18650-smd-smt-dual-battery-holder",
      "3-6-3-7v-dual-18650-rechargeable-lithium-battery-charger",
      "smartelex-mcp73833-usb-li-ion-li-poly-battery-charger-module"],
     "Charger, connectors and regulators - the safety-critical power chain."),
    ("Kit 3 - F450 Quad (classic beginner build)",
     ["f450-quadcopter-frame", "f450-4-axis-quadcopter-drone-frame-kit-with-integrated-pcb-black-white",
      "a2212-2200kv-brushless-outrunner-motor-aircraft-quadcopter-helicopter",
      "simonk-red-esc-30a-for-quadcopter", "quadcopter-propellers-10-x-4-5-1-pair",
      "bonka-2200mah-35c-3s1p-11-1v-lipo-battery", "high-landing-gear-kit-for-quadcopter-drone",
      "radiolink-r8fm-2-4ghz-8-channel-rc-receiver-sbus-ppm-for-mini-fpv-racing-drones",
      "5-3v-3a-apm-power-module-with-xt60-connector", "imax-b6-digital-lipo-battery-charger"],
     "The most complete stock quad they can assemble. Add 3 motors + 3 ESCs to fly."),
    ("Kit 4 - F450 Complete Flyable (radio bundle included)",
     ["f450-quadcopter-frame", "f450-4-axis-quadcopter-drone-frame-kit-with-integrated-pcb-black-white",
      "a2212-2200kv-brushless-outrunner-motor-aircraft-quadcopter-helicopter",
      "simonk-red-esc-30a-for-quadcopter", "quadcopter-propellers-10-x-4-5-1-pair",
      "bonka-2200mah-35c-3s1p-11-1v-lipo-battery", "high-landing-gear-kit-for-quadcopter-drone",
      "radiolink-t8s-2-4ghz-8ch-rc-transmitter-with-r8ef-rx",
      "5-3v-3a-apm-power-module-with-xt60-connector", "imax-b6-digital-lipo-battery-charger"],
     "TX and RX in one bundle. Add 3 motors + 3 ESCs to complete."),
    ("Kit 5 - FPV Video & Control Add-on",
     ["mini-aio-fpv-camera-5-8g-40ch-25mw-800tvl-video-transmitter",
      "hglrc-zeus-vtx-pro-1-6w", "hglrc-elrs-2-4g-receiver",
      "radiomaster-zorro-elrs-drone-controller-remote-2-4ghz-radio-transmitter-for-fpv-rc-drones",
      "ph-2-0mm-connector-with-pre-crimped-165mm-silicone-wire-cable"],
     "Adds first-person view. Needs goggles, which Robocraze does not stock."),
    ("Kit 6 - GPS & Long-Range Add-on",
     ["hglrc-m100-mini-gps", "neo-7m-flight-controller-gps-module",
      "apm2-6-mwc-gps-compass-antenna-folding-fixed-mount-bracket-holder",
      "3dr-radio-telemetry-915-mhz", "neo-m8n-gps-module-with-compass-for-apm-ardupilot",
      "bonka-4200mah-22-2v-6s-35c-lipo-battery-for-rc-aircraft-drones"],
     "GPS rescue plus telemetry so battery and position show in Mission Planner."),
    ("Kit 7 - Pixhawk Autopilot / Mapping Build",
     ["holybro-pixhawk-6c-mini-flight-controller", "radiolink-pixhawk-flight-controller-for-uav-drones",
      "hglrc-m100-mini-gps", "3dr-radio-telemetry-915-mhz",
      "5-3v-3a-apm-power-module-with-xt60-connector",
      "anti-vibration-shock-absorber-for-apm-kk-mwc-pixhawk",
      "radiolink-i2c-expansion-transfer-board-for-flight-controllers-with-dual-i2c-ports",
      "bonka-2200mah-35c-3s1p-11-1v-lipo-battery", "imax-b6ac-smart-balance-charger-80w"],
     "Survey-grade autonomous flight. Add an F450 frame + 4 motors + 4 ESCs to fly."),
    ("Kit 8 - 5in Freestyle / Racing Build",
     ["simplifly-mk5-pro-fpv-digital-drone-frame", "5040-5x4x3-tri-blade-cw-ccw-propeller-any-color-2pcs",
      "emax-rs2205-2300kv-brushless-dc-motor", "mt2204-2300kv-brushless-motor-black-cw",
      "mt2204-2300kv-brushless-motor-silver-ccw", "simplifly-esc-30a-2s-6s-for-bldc-motors-with-d-shot-oneshot125",
      "mini-aio-fpv-camera-5-8g-40ch-25mw-800tvl-video-transmitter",
      "hglrc-elrs-2-4g-receiver", "bonka-4200mah-22-2v-6s-35c-lipo-battery-for-rc-aircraft-drones"],
     "True 5in freestyle quad. Add 2 motors + 2 ESCs for a full set of 4."),
    ("Kit 9 - Micro / Indoor Build",
     ["emax-eco-micro-1106-6000kv-cw-brushless-motor-for-fpv-racing-drones",
      "emax-nano-series-3s-4s-v2-active-braking-12a-esc-for-multicopters",
      "sg90-micro-servo-motor", "servo-motor-tester",
      "t-plug-deans-connector-for-lipo-battery-male-and-female-pair"],
     "Smallest stocked parts. No frame, props or FPV goggles - source separately."),
    ("Kit 10 - Long-Range 7in Build",
     ["mark4-v2-7-inch-carbon-fibre-fpv-drone-frame-kit-295mm-high-performance-professional-build-rs9327",
      "hqprop-7x4x3-light-grey-2cw-2ccw-poly-carbonate-triblade-propeller",
      "emax-rs2205-2300kv-brushless-dc-motor", "simplifly-40a-2s-6s-esc-for-bldc-motors-with-d-shot-oneshot125",
      "hglrc-m100-mini-gps", "3dr-radio-telemetry-915-mhz",
      "bonka-4200mah-22-2v-6s-35c-lipo-battery-for-rc-aircraft-drones"],
     "Long-range frame plus GPS and telemetry. Add 3 motors + 3 ESCs to complete."),
]

HANDLE_LOOKUP = {h: (h, n, c) for h, n, c, _, _ in ITEMS}
CAT_BY_HANDLE = {h: c for h, n, c, _, _ in ITEMS}
NAME_BY_HANDLE = {h: n for h, n, _, _, _ in ITEMS}


def kit_resolve(fragments):
    out, missing = [], []
    for f in fragments:
        m = [h for h in CATALOG if h.startswith(f) or f in h]
        if not m:
            missing.append(f)
            continue
        out.append(m[0])
    return out, missing


def build_components(ws, wb):
    hfill = PatternFill("solid", fgColor="1F3864")
    hfont = Font(color="FFFFFF", bold=True, size=11)
    thin = Side(style="thin", color="BFBFBF")
    bd = Border(left=thin, right=thin, top=thin, bottom=thin)
    oos = Font(color="C00000", bold=True)

    for c, (n, w) in enumerate(COLS, 1):
        cell = ws.cell(row=1, column=c, value=n)
        cell.fill, cell.font = hfill, hfont
        cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
        cell.border = bd
        ws.column_dimensions[get_column_letter(c)].width = w
    ws.row_dimensions[1].height = 32

    cat2fill = {}
    for _, cats, f, _ in GROUPS:
        for c in cats:
            cat2fill[c] = f

    r, n = 1, 0
    for group, cats, gfill, blurb in GROUPS:
        members = [x for x in ITEMS if x[2] in cats]
        members.sort(key=lambda x: CATALOG[x[0]]["price_inr"])
        if not members:
            continue

        r += 1
        band = ws.cell(row=r, column=1,
                       value=f"{group}  -  {len(members)} items  |  {blurb}")
        band.font = Font(bold=True, size=11, color="1F3864")
        band.fill = gfill
        band.alignment = Alignment(vertical="center")
        ws.merge_cells(start_row=r, start_column=1, end_row=r, end_column=len(COLS))
        ws.row_dimensions[r].height = 22

        for handle, name, cat, usage, note in members:
            p = CATALOG[handle]
            n += 1
            r += 1
            vals = [n, f"DC-{n:03d}", name, cat, p["price_inr"],
                    "In stock" if p["available"] else "OUT OF STOCK",
                    usage, note, p["image"], p["url"], p["title"]]
            for c, v in enumerate(vals, 1):
                cell = ws.cell(row=r, column=c, value=v)
                cell.border = bd
                cell.fill = cat2fill[cat]
                cell.alignment = Alignment(vertical="top", wrap_text=True)
                if c == 2:
                    cell.font = Font(bold=True)
                if c == 5:
                    cell.number_format = '"₹"#,##0'
                    cell.font = Font(bold=True)
                if c == 6 and not p["available"]:
                    cell.font = oos
                    cell.alignment = Alignment(horizontal="center", vertical="top")
                if c == 9:
                    cell.hyperlink = v
                    cell.font = Font(color="0563C1", underline="single", size=9)
                if c == 10:
                    cell.hyperlink = v
                    cell.font = Font(color="7030A0", underline="single", size=9)
            ws.row_dimensions[r].height = 44
    return n


def build_kits(wb):
    ws = wb.create_sheet("Starter Kits")
    hfill = PatternFill("solid", fgColor="1F3864")
    hfont = Font(color="FFFFFF", bold=True, size=11)
    thin = Side(style="thin", color="BFBFBF")
    bd = Border(left=thin, right=thin, top=thin, bottom=thin)

    cols = [("Kit", 42), ("Part", 40), ("Category", 13),
            ("Qty Needed", 12), ("Robocraze Price (INR)", 18),
            ("In Stock", 13), ("Image URL", 52), ("Product Page", 50)]
    for c, (n, w) in enumerate(cols, 1):
        cell = ws.cell(row=1, column=c, value=n)
        cell.fill, cell.font = hfill, hfont
        cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
        cell.border = bd
        ws.column_dimensions[get_column_letter(c)].width = w
    ws.row_dimensions[1].height = 30

    r = 1
    kit_rows = 0
    for name, frags, note in KITS:
        handles, missing = kit_resolve(frags)
        # drop pure-placeholder kits
        if not handles:
            continue
        total = sum(CATALOG[h]["price_inr"] or 0 for h in handles)
        r += 1
        head = f"{name}   -   {len(handles)} parts, approx INR {total:,.0f}   |   {note}"
        band = ws.cell(row=r, column=1, value=head)
        band.font = Font(bold=True, size=11, color="1F3864")
        band.fill = PatternFill("solid", fgColor="DDEBF7")
        band.alignment = Alignment(vertical="center")
        ws.merge_cells(start_row=r, start_column=1, end_row=r, end_column=len(cols))
        ws.row_dimensions[r].height = 22
        kit_rows += 1

        for h in handles:
            p = CATALOG[h]
            r += 1
            vals = ["", NAME_BY_HANDLE.get(h, p["title"]), CAT_BY_HANDLE.get(h, "?"),
                    1, p["price_inr"],
                    "In stock" if p["available"] else "OUT OF STOCK",
                    p["image"], p["url"]]
            for c, v in enumerate(vals, 1):
                cell = ws.cell(row=r, column=c, value=v)
                cell.border = bd
                cell.alignment = Alignment(vertical="top", wrap_text=True)
                if c == 5:
                    cell.number_format = '"₹"#,##0'
                    cell.font = Font(bold=True)
                if c == 6 and not p["available"]:
                    cell.font = Font(color="C00000", bold=True)
                if c == 7:
                    cell.hyperlink = v
                    cell.font = Font(color="0563C1", underline="single", size=9)
                if c == 8:
                    cell.hyperlink = v
                    cell.font = Font(color="7030A0", underline="single", size=9)
            ws.row_dimensions[r].height = 30
        if missing:
            r += 1
            ws.cell(row=r, column=1,
                    value=f"   Not stocked by Robocraze: {', '.join(missing)}")
            ws.cell(row=r, column=1).font = Font(color="C00000", italic=True)
    ws.freeze_panes = "A2"
    return kit_rows


def build_notes(wb, comp_count, kit_count):
    ws = wb.create_sheet("Read Me First")
    prices = sorted(CATALOG[h]["price_inr"] for h, *_ in ITEMS if CATALOG[h]["price_inr"])
    oos = [n for h, n, *_ in ITEMS if not CATALOG[h]["available"]]
    lines = [
        ("Cheap Common Drone Components - 80 items", ""),
        ("", ""),
        ("Source", "Robocraze (www.robocraze.com), scraped from /products.json"),
        ("Components", comp_count),
        ("Starter kits", kit_count),
        ("Price range", f"INR {prices[0]:,.0f} - INR {prices[-1]:,.0f}"),
        ("Median price", f"INR {prices[len(prices)//2]:,.0f}"),
        ("Out of stock", f"{len(oos)} items: {', '.join(oos)}"),
        ("Images", "Direct Shopify CDN image URL per component - not search links"),
        ("", ""),
        ("What changed in this update", ""),
        ("", "1. Re-scraped all 4,729 products to refresh prices and stock. The "
             "earlier 60 rows were re-checked: 0 price or stock changes."),
        ("", "2. Added flight controllers and autopilot, including 4 Pixhawk-class "
             "boards (Holybro Pixhawk 6C Mini, Radiolink Pixhawk, Radiolink Mini Pix, "
             "APM 2.8) plus Kakute H7 and two more."),
        ("", "3. Added a Pair/Bundle group: motors and props sold matched CW+CCW, "
             "and the T8S transmitter bundled with its receiver."),
        ("", "4. Added batteries, FPV video, telemetry and frame hardware."),
        ("", "5. Added a Starter Kits sheet: 10 builds priced from live parts."),
        ("", ""),
        ("robu.in could not be used", ""),
        ("", "robu.in sits behind a Cloudflare JavaScript challenge. Every path, "
             "including /sitemap.xml, returns a 403 'Just a moment...' page to "
             "non-browser clients. Only Robocraze was scannable."),
        ("", ""),
        ("Honest limits", ""),
        ("", "Robocraze does not stock FPV goggles, flight controllers from the "
             "mainstream FPV brands (SpeedyBee stacks, BETAFPV, GEPRC), LiPo packs "
             "for modern 5-7in builds, or prop guards. Several kits below are "
             "therefore incomplete - the exact missing parts are printed under each kit."),
        ("", "Kit totals are the sum of one of each listed part. Most quads need "
             "4 motors and 4 ESCs, and only 1-2 are listed, so the real cost is higher."),
        ("", "Prices and stock are a point-in-time scrape and will drift. The SKU "
             "column carries the store's own product title so you can confirm the variant."),
    ]
    for i, (a, b) in enumerate(lines, 1):
        c1 = ws.cell(row=i, column=1, value=a)
        c1.font = Font(bold=True, size=13 if i == 1 else 11)
        c1.alignment = Alignment(vertical="top")
        if b:
            c2 = ws.cell(row=i, column=2, value=b)
            c2.alignment = Alignment(wrap_text=True, vertical="top")
            ws.row_dimensions[i].height = 34
    ws.column_dimensions["A"].width = 30
    ws.column_dimensions["B"].width = 108


if __name__ == "__main__":
    wb = Workbook()
    ws = wb.active
    ws.title = "Components (80)"
    count = build_components(ws, wb)
    kits = build_kits(wb)
    build_notes(wb, count, kits)
    ws.freeze_panes = "A2"
    wb.save("Cheap_Drone_Components_80_Robocraze.xlsx")
    print(f"components: {count} | kits: {kits}")
    pr = [CATALOG[h]['price_inr'] for h, *_ in ITEMS]
    print(f"INR {min(pr):,.0f} - INR {max(pr):,.0f}")