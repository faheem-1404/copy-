"""Write the Robocraze scrape output to its own Excel workbook.

Robocraze (and robu.in) coverage of the 60+60 list is limited, so this is a
separate sheet rather than an overwrite. Every matched row records whether the
Robocraze product is the exact same model or just an equivalent-class part.
"""

import json

from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter

from build_drone_lists import COMPONENTS, KITS
from robo_map import CURATED

PRICES = json.load(open("/tmp/rc_prices.json"))

COLS = [
    ("Row ID", 12),
    ("Match Quality", 20),
    ("Listed Item (our list)", 50),
    ("Robocraze Product Title", 46),
    ("Robocraze Price (INR)", 16),
    ("Robocraque Stock", 14),
    ("Direct Image URL", 60),
    ("Robocraze Product Page", 52),
    ("US Price (our list)", 14),
    ("Caveat", 44),
]


def us_price(uid):
    for rows in (COMPONENTS, KITS):
        for tier, cat, name, brand, spec, price, notes in rows:
            if name and uid:
                pass
    return None


def build_name_index():
    idx = {}
    for rows, prefix in ((COMPONENTS, "CMP"), (KITS, "KIT")):
        for i, row in enumerate(rows):
            idx[f"{prefix}-{i + 1:03d}"] = (row[2], row[5], row[3])
    return idx


def main(out_path):
    idx = build_name_index()
    wb = Workbook()
    ws = wb.active
    ws.title = "Robocraze Matches"

    fill = PatternFill("solid", fgColor="1F3864")
    hf = Font(color="FFFFFF", bold=True, size=11)
    ex_fill = PatternFill("solid", fgColor="E2EFDA")
    eq_fill = PatternFill("solid", fgColor="FFF2CC")
    oos_fill = Font(color="C00000", bold=True)
    thin = Side(style="thin", color="BFBFBF")
    bd = Border(left=thin, right=thin, top=thin, bottom=thin)

    for c, (n, w) in enumerate(COLS, 1):
        cell = ws.cell(row=1, column=c, value=n)
        cell.fill, cell.font = fill, hf
        cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
        cell.border = bd
        ws.column_dimensions[get_column_letter(c)].width = w
    ws.row_dimensions[1].height = 30

    r = 1
    for uid, (handle, exact) in CURATED.items():
        r += 1
        p = PRICES[handle]
        tier, cat, price = idx[uid]
        in_stock = str(p["availability"] or "")
        caveat = ("Exact same brand and model." if exact else
                  "Robocraze equivalent - different brand/variant, same product class. "
                  "Image and price are indicative only.")
        if "OutOfStock" in in_stock:
            caveat += " Currently OUT OF STOCK on Robocraze."
        vals = [
            uid,
            "EXACT MODEL" if exact else "EQUIVALENT CLASS",
            f"{cat} - {tier}",
            p["title"],
            float(p["price_inr"]) if p["price_inr"] else None,
            in_stock.replace("http://schema.org/", ""),
            p["image"],
            p["url"],
            price,
            caveat,
        ]
        for c, v in enumerate(vals, 1):
            cell = ws.cell(row=r, column=c, value=v)
            cell.border = bd
            cell.fill = ex_fill if exact else eq_fill
            cell.alignment = Alignment(vertical="top", wrap_text=True)
            if c == 5:
                cell.number_format = '"₹"#,##0'
                cell.font = Font(bold=True)
            if c == 9:
                cell.number_format = '"$"#,##0.00'
            if c == 6 and "OutOfStock" in in_stock:
                cell.font = oos_fill
            if c == 7:
                cell.hyperlink = v
                cell.font = Font(color="0563C1", underline="single", size=9)
            if c == 8:
                cell.hyperlink = v
                cell.font = Font(color="7030A0", underline="single", size=9)
        ws.row_dimensions[r].height = 40

    # sheet 2: coverage summary
    ws2 = wb.create_sheet("Coverage & Limits")
    lines = [
        ("Robocraze / Robu.in scrape coverage", ""),
        ("", ""),
        ("Total rows in our lists", 120),
        ("Matched on Robocraze", len(CURATED)),
        ("  of which EXACT same model", sum(1 for _, e in CURATED.values() if e)),
        ("  of which EQUIVALENT class", sum(1 for _, e in CURATED.values() if not e)),
        ("NOT stocked / no match", 120 - len(CURATED)),
        ("Starter kits matched", 0),
        ("", ""),
        ("Why coverage is partial", ""),
        ("", "1. robu.in sits behind a Cloudflare JS challenge and cannot be "
             "scraped without a real browser. Only Robocraze was scraped."),
        ("", "2. Robocraze's 4,730-product catalogue is weighted to Arduino/IoT "
             "and robot parts, not modern FPV. Zero SKUs for BETAFPV, GEPRC, "
             "Tattu, Holy Stone, Eachine, HDZero, Foxeer, Walksnail, Ovonic, "
             "TrueRC, DarwinFPV."),
        ("", "3. Their DJI range is legacy (NAZA-era) plus one O3 adapter cable. "
             "No Neo / Flip / Mini / Air / Mavic / Avata / Matrice, so none of "
             "the consumer or enterprise kits could be sourced there."),
        ("", "4. No consumer toy drones at all, so Tier 1 starter kits are "
             "entirely unmatched."),
        ("", ""),
        ("Where the money goes", ""),
        ("", "Robocraze is genuinely strong for: Radiomaster radios/receivers, "
             "HGLRC GPS + VTX, SpeedyBee flight controllers, EMAX/T-Motor motors, "
             "Pixhawk autopilot, and bench consumables (XT60, heat shrink, "
             "screwdrivers, soldering irons, LiPo testers/chargers)."),
    ]
    for i, (a, b) in enumerate(lines, 1):
        ws2.cell(row=i, column=1, value=a)
        ws2.cell(row=i, column=2, value=b)
        if a and not b:
            ws2.cell(row=i, column=1).font = Font(bold=True, size=11)
        if b:
            ws2.cell(row=i, column=2).alignment = Alignment(wrap_text=True, vertical="top")
            ws2.row_dimensions[i].height = 30
    ws2.column_dimensions["A"].width = 34
    ws2.column_dimensions["B"].width = 100
    ws2["A1"].font = Font(bold=True, size=14)

    ws.freeze_panes = "A2"
    ws.auto_filter.ref = f"A1:{get_column_letter(len(COLS))}{r}"
    wb.save(out_path)
    print(f"saved {out_path} with {len(CURATED)} matched rows")


if __name__ == "__main__":
    main("Robocraze_Image_Prices.xlsx")
