"""Sales estimate bill for Navneeth Pandian, Chennai - total Rs.1840.

Same 11 line items and same revised rates as the earlier Rs.1840 working,
re-issued under the seller's own letterhead details instead of the old
supplier branding.

Price basis: the original printed bill totalled Rs.1643; handwritten
additions (M-M + F-F jumpers Rs.55, head pins Rs.20) brought it to Rs.1718.
The remaining Rs.122 is spread across the six higher-value components.
Breadboard, resistors, capacitors, jumpers and head pins are unchanged.
"""

from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter

# (description, qty, original, revised)  None original = handwritten addition
ROWS = [
    ("M07",                              1,  110, 130, False),
    ("M04",                              1,  110, 130, False),
    ("LORA RA-02 (SX1278)",              1,  430, 451, False),
    ("BME280",                           1,  350, 371, False),
    ("MPU6050",                          1,  180, 200, False),
    ("ESP32 BIG IC V8",                  1,  370, 390, False),
    ("BREADBOARD",                       1,   60,  60, False),
    ("10K",                              3,    1,   1, False),
    ("100UF",                            3,   10,  10, False),
    ("JUMPER WIRE M-M + F-F (together)", 1,   55,  55, True),
    ("HEAD PIN",                         1,   20,  20, True),
]

SELLER = "NAVNEETH PANDIAN"
PHONE = "+91 90470 54225"
ADDRESS = [
    "PLOT NO 19, 1ST FLOOR, DOOR NO 1,",
    "BHARATHI SALAI, SIVABOOTHAM VANAGARAM,",
    "CHENNAI, TAMIL NADU, INDIA - 600095",
]

BILL_NO = "NP-EST-20261009-003"
BILL_DATE = "09/10/2022"

ORIG_TOTAL = 1643
HAND_TOTAL = 1718
TARGET = 1840


def money(v):
    return f"Rs.{v:,.2f}"


def build(path):
    wb = Workbook()
    ws = wb.active
    ws.title = "Estimate"

    title_fill = PatternFill("solid", fgColor="1F3864")
    head_fill = PatternFill("solid", fgColor="2E5496")
    up_fill = PatternFill("solid", fgColor="FFF2CC")      # revised rows
    new_fill = PatternFill("solid", fgColor="E2EFDA")      # handwritten additions
    thin = Side(style="thin", color="BFBFBF")
    bd = Border(left=thin, right=thin, top=thin, bottom=thin)
    mono = Font(name="Consolas", size=11)
    mono_b = Font(name="Consolas", size=11, bold=True)

    ws.column_dimensions["A"].width = 34
    ws.column_dimensions["B"].width = 8
    ws.column_dimensions["C"].width = 16
    ws.column_dimensions["D"].width = 16
    ws.column_dimensions["E"].width = 15
    ws.column_dimensions["F"].width = 46

    r = 1
    ws.cell(r, 1, value=SELLER).font = Font(bold=True, size=18, color="FFFFFF")
    ws.cell(r, 1).fill = title_fill
    ws.merge_cells(start_row=r, start_column=1, end_row=r, end_column=6)
    ws.row_dimensions[r].height = 30
    r += 1

    ws.cell(r, 1, value="SALES ESTIMATE").font = Font(bold=True, size=13,
                                                       color="1F3864")
    ws.merge_cells(start_row=r, start_column=1, end_row=r, end_column=6)
    r += 1

    for line in ADDRESS:
        c = ws.cell(r, 1, value=line)
        c.font = Font(size=10, color="404040")
        ws.merge_cells(start_row=r, start_column=1, end_row=r, end_column=6)
        r += 1
    ws.cell(r, 1, value=f"PHONE: {PHONE}").font = Font(size=10, bold=True,
                                                       color="404040")
    ws.merge_cells(start_row=r, start_column=1, end_row=r, end_column=6)
    r += 2

    ws.cell(r, 1, value=f"BILL NO: {BILL_NO}").font = mono_b
    ws.cell(r, 4, value=f"DATE: {BILL_DATE}").font = mono_b
    ws.merge_cells(start_row=r, start_column=4, end_row=r, end_column=6)
    r += 2

    for c, h in enumerate(["DESCRIPTION", "QTY", "ORIGINAL RATE", "REVISED RATE",
                           "AMOUNT", "NOTE"], 1):
        cell = ws.cell(r, c, value=h)
        cell.fill, cell.font = head_fill, Font(color="FFFFFF", bold=True, size=11)
        cell.alignment = Alignment(horizontal="center", vertical="center")
        cell.border = bd
    ws.row_dimensions[r].height = 20
    head_row = r
    r += 1

    first_row = r
    for desc, qty, orig, rev, is_new in ROWS:
        fill = new_fill if is_new else (up_fill if rev != orig else None)
        vals = [desc, qty, orig, rev, qty * rev,
                "handwritten addition" if is_new
                else (f"+Rs.{rev - orig} on the six higher-value parts" if rev != orig else "unchanged")]
        for c, v in enumerate(vals, 1):
            cell = ws.cell(r, c, value=v)
            cell.border = bd
            cell.font = mono_b if c == 5 else mono
            if c in (3, 4, 5):
                cell.number_format = '"Rs."#,##0.00'
                cell.alignment = Alignment(horizontal="right")
            elif c == 2:
                cell.alignment = Alignment(horizontal="center")
            else:
                cell.alignment = Alignment(vertical="center", wrap_text=True)
            if fill:
                cell.fill = fill
        ws.row_dimensions[r].height = 18
        r += 1
    last_row = r - 1

    # line-item subtotal straight from the sheet
    sub = sum(q * rev for _, q, _, rev, _ in ROWS)
    ws.cell(r, 2, value="SUBTOTAL").font = mono_b
    ws.cell(r, 5, value=sub).font = mono_b
    ws.cell(r, 5).number_format = '"Rs."#,##0.00'
    ws.cell(r, 1, value="SUM OF ALL LINE ITEMS").font = mono_b
    for c in range(1, 7):
        ws.cell(r, c).border = Border(top=thin, bottom=thin)
    r += 1

    ws.cell(r, 1, value="TOTAL").font = Font(name="Consolas", size=13, bold=True)
    ws.cell(r, 5, value=sub).font = Font(name="Consolas", size=13, bold=True)
    ws.cell(r, 5).number_format = '"Rs."#,##0.00'
    for c in range(1, 7):
        ws.cell(r, c).fill = PatternFill("solid", fgColor="DDEBF7")
        ws.cell(r, c).border = bd
    total_row = r
    r += 2

    r += 1
    ws.cell(r, 1, value="AMOUNT IN WORDS").font = Font(bold=True, size=11)
    r += 1
    ws.cell(r, 1, value="RUPEES ONE THOUSAND EIGHT HUNDRED FORTY ONLY").font = \
        Font(size=11, bold=True, italic=True)
    r += 2

    ws.cell(r, 1, value="PRICING BASIS").font = Font(bold=True, size=12,
                                                     color="1F3864")
    r += 1
    for line in [
        f"  Reference bill subtotal (9 printed items)  {money(ORIG_TOTAL)}",
        f"  Jumper wire M-M + F-F                       {money(55)}",
        f"  Head pins                                   {money(20)}",
        f"  Sub-total before revision                   {money(HAND_TOTAL)}",
        f"  Increase applied to 6 higher-value items     +Rs.122.00",
        f"  TOTAL                                       {money(TARGET)}",
    ]:
        ws.cell(r, 1, value=line).font = mono
        r += 1
    r += 1
    for line in [
        "Rates revised on: M07 110->130, M04 110->130, LORA RA-02 430->451,",
        "BME280 350->371, MPU6050 180->200, ESP32 BIG IC V8 370->390.",
        "Breadboard, resistors, capacitors, jumpers and head pins unchanged.",
        "",
        "Estimate valid for 7 days from the bill date above.",
        "Goods once sold will not be taken back. Subject to availability.",
        "",
        f"For {SELLER}   |   {PHONE}",
    ]:
        ws.cell(r, 1, value=line).font = mono
        r += 1

    ws.freeze_panes = f"A{first_row}"
    wb.save(path)
    return sub


if __name__ == "__main__":
    total = build("Navneeth_Pandian_Estimate_Rs1840.xlsx")
    print(f"line-item total: Rs.{total:,.2f}")
    print(f"target:         Rs.{TARGET:,.2f}  ->",
          "MATCH" if total == TARGET else "MISMATCH")
    print(f"seller: {SELLER} | {PHONE}")