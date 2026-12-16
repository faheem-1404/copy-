"""PDF sales estimate for Navneeth Pandian, Chennai - total Rs.1840.

Same 11 line items and revised rates as Navneeth_Pandian_Estimate_Rs1840.xlsx.
Outputs a print-ready A4 PDF (this is the deliverable - the .py is just the
generator).
"""

from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.platypus import (BaseDocTemplate, Frame, KeepTogether,
                                PageTemplate, Paragraph, Spacer, Table,
                                TableStyle)

# (description, qty, original rate, revised rate, is_handwritten_addition)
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
ADDRESS_LINES = [
    "PLOT NO 19, 1ST FLOOR, DOOR NO 1,",
    "BHARATHI SALAI, SIVABOOTHAM VANAGARAM,",
    "CHENNAI, TAMIL NADU, INDIA - 600095",
]
BILL_NO = "NP-EST-20261009-003"
BILL_DATE = "09/10/2022"

ORIG_TOTAL = 1643
HAND_TOTAL = 1718
TARGET = 1840

NAVY = colors.HexColor("#1F3864")
BLUE = colors.HexColor("#2E5496")
PALE = colors.HexColor("#DDEBF7")
AMBER = colors.HexColor("#FFF2CC")
MINT = colors.HexColor("#E2EFDA")
GREY = colors.HexColor("#595959")
RULE = colors.HexColor("#BFBFBF")


def money(v):
    return f"Rs.{v:,.2f}"


def styles():
    ss = getSampleStyleSheet()
    return {
        "seller": ParagraphStyle("seller", parent=ss["Normal"], fontName="Helvetica-Bold",
                                 fontSize=18, textColor=colors.white, alignment=TA_CENTER,
                                 spaceAfter=0),
        "sub": ParagraphStyle("sub", parent=ss["Normal"], fontName="Helvetica-Bold",
                              fontSize=11.5, textColor=NAVY, alignment=TA_CENTER),
        "addr": ParagraphStyle("addr", parent=ss["Normal"], fontName="Helvetica",
                               fontSize=8.6, textColor=GREY, alignment=TA_CENTER),
        "meta": ParagraphStyle("meta", parent=ss["Normal"], fontName="Helvetica-Bold",
                               fontSize=9.4, textColor=colors.black),
        "sec": ParagraphStyle("sec", parent=ss["Normal"], fontName="Helvetica-Bold",
                              fontSize=9.6, textColor=NAVY, spaceBefore=2, spaceAfter=3),
        "note": ParagraphStyle("note", parent=ss["Normal"], fontName="Helvetica",
                               fontSize=8.2, textColor=GREY, leading=10.6),
        "words": ParagraphStyle("words", parent=ss["Normal"], fontName="Helvetica-BoldOblique",
                                fontSize=10.2, textColor=colors.black),
    }


def header_block(s):
    out = []
    t = Table([[Paragraph(SELLER, s["seller"])]], colWidths=[176 * mm])
    t.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, -1), NAVY),
        ("TOPPADDING", (0, 0), (-1, -1), 7),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 7),
    ]))
    out.append(t)
    out.append(Spacer(1, 4))

    out.append(Paragraph("SALES ESTIMATE", s["sub"]))
    for line in ADDRESS_LINES:
        out.append(Paragraph(line, s["addr"]))
    out.append(Paragraph(f"PHONE: {PHONE}", s["addr"]))
    out.append(Spacer(1, 8))

    meta = Table([[Paragraph(f"BILL NO: {BILL_NO}", s["meta"]),
                   Paragraph(f"DATE: {BILL_DATE}", s["meta"])]],
                 colWidths=[100 * mm, 76 * mm])
    meta.setStyle(TableStyle([
        ("LINEBELOW", (0, 0), (-1, -1), 0.8, NAVY),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
        ("ALIGN", (1, 0), (1, 0), "RIGHT"),
    ]))
    out.append(meta)
    out.append(Spacer(1, 9))
    return out


def item_table(s):
    head = ["DESCRIPTION", "QTY", "ORIGINAL RATE", "REVISED RATE", "AMOUNT"]
    data = [head]
    for desc, qty, orig, rev, is_new in ROWS:
        data.append([desc, str(qty), money(orig), money(rev), money(qty * rev)])

    sub = sum(q * rev for _, q, _, rev, _ in ROWS)
    data.append(["SUM OF ALL LINE ITEMS", "", "", "SUBTOTAL", money(sub)])

    t = Table(data, colWidths=[72 * mm, 14 * mm, 30 * mm, 30 * mm, 30 * mm],
              repeatRows=1)
    style = [
        ("BACKGROUND", (0, 0), (-1, 0), BLUE),
        ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
        ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
        ("FONTSIZE", (0, 0), (-1, 0), 8.8),
        ("FONTNAME", (0, 1), (-1, -1), "Helvetica"),
        ("FONTSIZE", (0, 1), (-1, -1), 8.8),
        ("ALIGN", (1, 1), (-1, -1), "RIGHT"),
        ("ALIGN", (1, 0), (1, 0), "CENTER"),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("TOPPADDING", (0, 0), (-1, -1), 4),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
        ("GRID", (0, 0), (-1, -1), 0.4, RULE),
        ("BACKGROUND", (0, len(data) - 1), (-1, len(data) - 1), PALE),
        ("FONTNAME", (0, len(data) - 1), (-1, len(data) - 1), "Helvetica-Bold"),
        ("LINEABOVE", (0, len(data) - 1), (-1, len(data) - 1), 0.8, NAVY),
    ]
    # highlight revised and handwritten rows
    idx = 1
    for desc, qty, orig, rev, is_new in ROWS:
        if is_new:
            style.append(("BACKGROUND", (0, idx), (-1, idx), MINT))
        elif rev != orig:
            style.append(("BACKGROUND", (0, idx), (-1, idx), AMBER))
        idx += 1
    t.setStyle(TableStyle(style))
    return t, sub


def total_box(s, sub):
    t = Table([["TOTAL", money(sub)]], colWidths=[140 * mm, 36 * mm])
    t.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, -1), PALE),
        ("FONTNAME", (0, 0), (-1, -1), "Helvetica-Bold"),
        ("FONTSIZE", (0, 0), (-1, -1), 12),
        ("ALIGN", (1, 0), (1, 0), "RIGHT"),
        ("BOX", (0, 0), (-1, -1), 0.8, NAVY),
        ("TOPPADDING", (0, 0), (-1, -1), 6),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
    ]))
    return t


def basis_block(s):
    rows = [
        ["Reference bill subtotal (9 printed items)", money(ORIG_TOTAL)],
        ["Jumper wire M-M + F-F", money(55)],
        ["Head pins", money(20)],
        ["Sub-total before revision", money(HAND_TOTAL)],
        ["Increase applied to 6 higher-value items", "+Rs.122.00"],
        ["TOTAL", money(TARGET)],
    ]
    t = Table(rows, colWidths=[120 * mm, 40 * mm])
    t.setStyle(TableStyle([
        ("FONTNAME", (0, 0), (-1, -2), "Helvetica"),
        ("FONTNAME", (0, -1), (-1, -1), "Helvetica-Bold"),
        ("FONTSIZE", (0, 0), (-1, -1), 8.4),
        ("ALIGN", (1, 0), (-1, -1), "RIGHT"),
        ("LINEABOVE", (0, -1), (-1, -1), 0.6, NAVY),
        ("TOPPADDING", (0, 0), (-1, -1), 1.6),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 1.6),
    ]))
    return t


def build(path):
    s = styles()
    doc = BaseDocTemplate(path, pagesize=A4,
                          leftMargin=17 * mm, rightMargin=17 * mm,
                          topMargin=14 * mm, bottomMargin=16 * mm,
                          title=f"Sales Estimate {BILL_NO}",
                          author=SELLER, subject="Sales Estimate")

    def footer(canvas, docu):
        canvas.saveState()
        canvas.setFont("Helvetica", 7.4)
        canvas.setFillColor(GREY)
        canvas.setStrokeColor(RULE)
        canvas.line(17 * mm, 13 * mm, A4[0] - 17 * mm, 13 * mm)
        canvas.drawString(17 * mm, 9 * mm,
                          f"For {SELLER}  |  {PHONE}")
        canvas.drawRightString(A4[0] - 17 * mm, 9 * mm, "Page 1")
        canvas.restoreState()

    # zero frame padding so tables sized to doc.width (176mm) sit flush
    frame = Frame(doc.leftMargin, doc.bottomMargin,
                  doc.width, doc.height, id="body",
                  leftPadding=0, rightPadding=0,
                  topPadding=0, bottomPadding=0)
    doc.addPageTemplates([PageTemplate(id="std", frames=[frame],
                                       onPage=footer)])

    story = []
    story += header_block(s)
    tbl, sub = item_table(s)
    story.append(tbl)
    story.append(Spacer(1, 5))
    story.append(total_box(s, sub))
    story.append(Spacer(1, 11))

    story.append(Paragraph("AMOUNT IN WORDS", s["sec"]))
    story.append(Paragraph("RUPEES ONE THOUSAND EIGHT HUNDRED FORTY ONLY", s["words"]))
    story.append(Spacer(1, 10))

    story.append(Paragraph("PRICING BASIS", s["sec"]))
    story.append(basis_block(s))
    story.append(Spacer(1, 8))

    for line in [
        "Rates revised on: M07 110-&gt;130, M04 110-&gt;130, LORA RA-02 430-&gt;451,",
        "BME280 350-&gt;371, MPU6050 180-&gt;200, ESP32 BIG IC V8 370-&gt;390.",
        "Breadboard, resistors, capacitors, jumpers and head pins unchanged.",
    ]:
        story.append(Paragraph(line, s["note"]))

    story.append(Spacer(1, 9))
    terms = Table(
        [[Paragraph("Estimate valid for 7 days from the bill date. "
                    "Goods once sold will not be taken back. "
                    "Subject to availability.", s["note"])]],
        colWidths=[176 * mm])
    terms.setStyle(TableStyle([
        ("BOX", (0, 0), (-1, -1), 0.4, RULE),
        ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#F2F2F2")),
        ("LEFTPADDING", (0, 0), (-1, -1), 6),
        ("RIGHTPADDING", (0, 0), (-1, -1), 6),
        ("TOPPADDING", (0, 0), (-1, -1), 5),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
    ]))
    story.append(terms)

    doc.build(story)
    return sub


if __name__ == "__main__":
    out = "Navneeth_Pandian_Estimate_Rs1840.pdf"
    total = build(out)
    print(f"wrote {out}")
    print(f"total: Rs.{total:,.2f}  ->", "MATCH" if total == TARGET else "MISMATCH")