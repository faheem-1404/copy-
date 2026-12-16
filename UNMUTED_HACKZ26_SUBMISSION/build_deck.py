#!/usr/bin/env python3
"""
Build UNMUTED_HACKZ26_FINAL.pptx directly on top of the official HACKZ '26
PowerPoint template (FILE A), preserving its Slide Master, layouts, dimensions,
official Slide 1 cover, HACKZ lightning logo, CSEA cloud logo, navy footer bar,
and color identity.
"""

from pathlib import Path
from PIL import Image, ImageChops
from pptx import Presentation
from pptx.util import Inches, Pt
from pptx.dml.color import RGBColor
from pptx.enum.text import PP_ALIGN, MSO_ANCHOR
from pptx.enum.shapes import MSO_SHAPE

# ---------------------------------------------------------------------------
# Paths
# ---------------------------------------------------------------------------
FILE_A = Path("/Users/shawn/Downloads/6ae8b74410837_hackz_ppt_submission_template (1).pptx")
OUT_DIR = Path("/Users/shawn/FINAL ELECTRODY! /UNMUTED_HACKZ26_SUBMISSION")
ASSETS_C = OUT_DIR / "assets/from_file_c"
PREP = OUT_DIR / "assets/prepared"
OUT_PPTX = OUT_DIR / "UNMUTED_HACKZ26_FINAL.pptx"

# Ensure crisp white-bg cropped UNMUTED logo rendered directly from PDF Page 1 (preserves PDF soft-mask)
def ensure_clean_logo():
    import pymupdf
    pdf_c = Path("/Users/shawn/Desktop/INSTAAAAA/Viral Reel Studio/UNMUTED PITCH DECK.pdf.pdf")
    dst = PREP / "unmuted_logo_clean.png"
    doc = pymupdf.open(pdf_c)
    pix = doc[0].get_pixmap(matrix=pymupdf.Matrix(4.0, 4.0))
    page_im = Image.frombytes("RGB", [pix.width, pix.height], pix.samples)
    pw, ph = page_im.size
    # Center logo region on PDF Page 1 (between "PITCH DECK" and "UNMUTED")
    crop = page_im.crop((int(pw * 0.36), int(ph * 0.28), int(pw * 0.64), int(ph * 0.68)))
    # Trim pure/near-white background cleanly
    bg_color = crop.getpixel((5, 5))
    bg = Image.new("RGB", crop.size, bg_color)
    diff = ImageChops.difference(crop, bg)
    diff = ImageChops.add(diff, diff, 2.0, -16)
    bbox = diff.getbbox()
    if bbox:
        pad = 24
        crop = crop.crop((
            max(0, bbox[0] - pad),
            max(0, bbox[1] - pad),
            min(crop.width, bbox[2] + pad),
            min(crop.height, bbox[3] + pad),
        ))
    # Normalize near-white cream background to pure white so it blends invisibly on white frames
    px = crop.load()
    for y in range(crop.height):
        for x in range(crop.width):
            r, g, b = px[x, y]
            if r > 240 and g > 240 and b > 235:
                px[x, y] = (255, 255, 255)
    crop.save(dst)
    return dst

# ---------------------------------------------------------------------------
# Official HACKZ '26 Color Identity (strictly shades/tints of FILE A colors)
# ---------------------------------------------------------------------------
NAVY        = RGBColor(0x00, 0x20, 0x60)  # Official template heading & footer navy
MIDNIGHT    = RGBColor(0x0B, 0x1A, 0x33)  # Darker navy shade (from Slide 1 cover)
ROYAL       = RGBColor(0x1F, 0x49, 0x7D)  # Official template dk2
STEEL       = RGBColor(0x4F, 0x81, 0xBD)  # Official template accent1
CYAN        = RGBColor(0x00, 0x99, 0xB8)  # HACKZ lightning teal/cyan (high contrast on white)
CYAN_BRIGHT = RGBColor(0x38, 0xCB, 0xDF)  # HACKZ lightning cyan (high contrast on dark navy)
TEAL_LIGHT  = RGBColor(0x4B, 0xAC, 0xC6)  # Official template accent5

WHITE       = RGBColor(0xFF, 0xFF, 0xFF)
BG_SLATE    = RGBColor(0xF3, 0xF6, 0xFA)  # Subtle navy tint
BG_CYAN     = RGBColor(0xE8, 0xF6, 0xF9)  # Subtle cyan tint
BG_BLUE     = RGBColor(0xEA, 0xF1, 0xFA)  # Subtle royal blue tint
BORDER      = RGBColor(0xCC, 0xD8, 0xE8)  # Subtle hairline border
BORDER_CYAN = RGBColor(0x7C, 0xCE, 0xDE)  # Cyan hairline border

INK         = RGBColor(0x0F, 0x17, 0x2A)  # Primary dark charcoal ink
BODY        = RGBColor(0x2D, 0x3A, 0x4E)  # Secondary body ink
MUTED       = RGBColor(0x5B, 0x6B, 0x82)  # Captions / metadata

FONT_MAIN   = "Arial"

# ---------------------------------------------------------------------------
# Low-level helpers
# ---------------------------------------------------------------------------
def remove_slide(prs, index):
    slide_id_list = prs.slides._sldIdLst
    sldId = slide_id_list[index]
    rId = sldId.rId
    prs.part.drop_rel(rId)
    slide_id_list.remove(sldId)


def strip_placeholders_keep_branding(slide, slide_num):
    """Keep the 5 official HACKZ template branding shapes on Slides 2..13,
    remove template instruction placeholders, and fix slide-number box width."""
    to_remove = []
    for sh in slide.shapes:
        is_hackz_logo = (sh.left.inches > 7.0 and sh.top.inches < 1.0 and sh.shape_type.name == "GROUP")
        is_csea_logo  = (sh.left.inches > 7.0 and sh.top.inches > 2.5 and sh.shape_type.name == "GROUP")
        is_footer     = (sh.top.inches > 5.0)
        if is_hackz_logo or is_csea_logo or is_footer:
            # Fix narrow slide number box on slides 10-13 so 2 digits don't wrap
            if is_footer and sh.has_text_frame and sh.left.inches > 8.0:
                sh.left = Inches(8.85)
                sh.width = Inches(0.55)
                sh.height = Inches(0.24)
                sh.text_frame.word_wrap = False
                p = sh.text_frame.paragraphs[0]
                p.alignment = PP_ALIGN.RIGHT
                if p.runs:
                    p.runs[0].text = str(slide_num)
                    p.runs[0].font.name = FONT_MAIN
                    p.runs[0].font.size = Pt(9.5)
                    p.runs[0].font.bold = True
                    p.runs[0].font.color.rgb = WHITE
                else:
                    p.text = str(slide_num)
            continue
        to_remove.append(sh)

    for sh in to_remove:
        sp = sh._element
        sp.getparent().remove(sp)


def send_branding_to_front(slide):
    """Ensure HACKZ top-right logo, CSEA bottom-right logo, and navy footer stay visible."""
    spTree = slide.shapes._spTree
    brand_elems = []
    for sh in slide.shapes:
        is_hackz_logo = (sh.left.inches > 7.0 and sh.top.inches < 1.0 and sh.shape_type.name == "GROUP")
        is_csea_logo  = (sh.left.inches > 7.0 and sh.top.inches > 2.5 and sh.shape_type.name == "GROUP")
        is_footer     = (sh.top.inches > 5.0)
        if is_hackz_logo or is_csea_logo or is_footer:
            brand_elems.append(sh._element)
    for el in brand_elems:
        spTree.remove(el)
        spTree.append(el)


def add_rect(slide, x, y, w, h, fill=None, line=None, line_pt=0.75, rounded=False):
    shape_type = MSO_SHAPE.ROUNDED_RECTANGLE if rounded else MSO_SHAPE.RECTANGLE
    sh = slide.shapes.add_shape(shape_type, Inches(x), Inches(y), Inches(w), Inches(h))
    sh.shadow.inherit = False
    if rounded:
        sh.adjustments[0] = 0.06
    if fill is not None:
        sh.fill.solid()
        sh.fill.fore_color.rgb = fill
    else:
        sh.fill.background()
    if line is not None:
        sh.line.color.rgb = line
        sh.line.width = Pt(line_pt)
    else:
        sh.line.fill.background()
    return sh


def add_arrow_right(slide, x, y, w=0.22, h=0.14, fill=CYAN):
    sh = slide.shapes.add_shape(MSO_SHAPE.RIGHT_ARROW, Inches(x), Inches(y), Inches(w), Inches(h))
    sh.shadow.inherit = False
    sh.fill.solid()
    sh.fill.fore_color.rgb = fill
    sh.line.fill.background()
    return sh


def add_arrow_down(slide, x, y, w=0.14, h=0.20, fill=CYAN):
    sh = slide.shapes.add_shape(MSO_SHAPE.DOWN_ARROW, Inches(x), Inches(y), Inches(w), Inches(h))
    sh.shadow.inherit = False
    sh.fill.solid()
    sh.fill.fore_color.rgb = fill
    sh.line.fill.background()
    return sh


def add_textbox(slide, x, y, w, h, text="", size=10, bold=False, italic=False,
                color=INK, align=PP_ALIGN.LEFT, valign=MSO_ANCHOR.TOP,
                line_spacing=1.15, margin=0.03):
    tb = slide.shapes.add_textbox(Inches(x), Inches(y), Inches(w), Inches(h))
    tf = tb.text_frame
    tf.word_wrap = True
    tf.vertical_anchor = valign
    tf.margin_left = Inches(margin)
    tf.margin_right = Inches(margin)
    tf.margin_top = Inches(margin * 0.6)
    tf.margin_bottom = Inches(margin * 0.6)
    p = tf.paragraphs[0]
    p.alignment = align
    p.line_spacing = line_spacing
    if text:
        r = p.add_run()
        r.text = text
        r.font.name = FONT_MAIN
        r.font.size = Pt(size)
        r.font.bold = bold
        r.font.italic = italic
        r.font.color.rgb = color
    return tb


def add_bullets(slide, x, y, w, h, items, size=9.5, color=BODY, bold_prefix=True,
                bullet_char="▪ ", space_after=4, line_spacing=1.15):
    tb = slide.shapes.add_textbox(Inches(x), Inches(y), Inches(w), Inches(h))
    tf = tb.text_frame
    tf.word_wrap = True
    tf.margin_left = Inches(0.02)
    tf.margin_right = Inches(0.02)
    tf.margin_top = Inches(0.02)
    tf.margin_bottom = Inches(0.02)
    for idx, item in enumerate(items):
        p = tf.paragraphs[0] if idx == 0 else tf.add_paragraph()
        p.space_after = Pt(space_after)
        p.line_spacing = line_spacing
        if isinstance(item, tuple):
            lead, rest = item
            r0 = p.add_run()
            r0.text = bullet_char
            r0.font.name = FONT_MAIN
            r0.font.size = Pt(size)
            r0.font.bold = True
            r0.font.color.rgb = CYAN
            r1 = p.add_run()
            r1.text = lead
            r1.font.name = FONT_MAIN
            r1.font.size = Pt(size)
            r1.font.bold = True
            r1.font.color.rgb = NAVY
            r2 = p.add_run()
            r2.text = rest
            r2.font.name = FONT_MAIN
            r2.font.size = Pt(size)
            r2.font.color.rgb = color
        else:
            r0 = p.add_run()
            r0.text = bullet_char
            r0.font.name = FONT_MAIN
            r0.font.size = Pt(size)
            r0.font.bold = True
            r0.font.color.rgb = CYAN
            r1 = p.add_run()
            r1.text = item
            r1.font.name = FONT_MAIN
            r1.font.size = Pt(size)
            r1.font.color.rgb = color
    return tb


def add_header(slide, kicker, title, subtitle=None):
    """Editorial header anchored top-left, safely clear of HACKZ logo (x > 8.15)."""
    add_rect(slide, 0.48, 0.22, 0.06, 0.56, fill=CYAN)
    add_textbox(slide, 0.62, 0.18, 7.35, 0.22, kicker.upper(),
                size=8.5, bold=True, color=CYAN, margin=0.0)
    add_textbox(slide, 0.62, 0.36, 7.45, 0.38, title,
                size=20, bold=True, color=NAVY, margin=0.0)
    if subtitle:
        add_textbox(slide, 0.62, 0.74, 7.45, 0.24, subtitle,
                    size=9.5, color=MUTED, margin=0.0)
    # Crisp thin rule below header
    rule_y = 1.00 if subtitle else 0.84
    add_rect(slide, 0.48, rule_y, 7.60, 0.014, fill=BORDER)


def add_pic_fit(slide, img_path, x, y, max_w, max_h, center=True):
    """Insert image preserving exact aspect ratio inside (max_w, max_h)."""
    with Image.open(img_path) as im:
        iw, ih = im.size
    ratio = iw / ih
    box_ratio = max_w / max_h
    if ratio >= box_ratio:
        w = max_w
        h = max_w / ratio
    else:
        h = max_h
        w = max_h * ratio
    px = x + (max_w - w) / 2 if center else x
    py = y + (max_h - h) / 2 if center else y
    return slide.shapes.add_picture(str(img_path), Inches(px), Inches(py), Inches(w), Inches(h))


# ---------------------------------------------------------------------------
# Slide Builders (Slides 2..13)
# ---------------------------------------------------------------------------
def build_slide_2(slide, logo_path):
    """SLIDE 2 — TRACK AND TEAM REGISTRATION"""
    strip_placeholders_keep_branding(slide, 2)
    add_header(
        slide,
        "HACKZ '26  ·  Official Idea Submission",
        "TRACK & TEAM REGISTRATION",
        "Privacy-preserving assistive MedTech powered by on-device Edge AI"
    )

    # Left editorial column (x=0.48..6.50)
    # Track block
    add_textbox(slide, 0.48, 1.18, 5.9, 0.22, "COMPETITION TRACK", size=8.5, bold=True, color=CYAN, margin=0)
    add_textbox(slide, 0.48, 1.38, 6.0, 0.42, "Health, Privacy & MedTech Security",
                size=21, bold=True, color=NAVY, margin=0)
    add_rect(slide, 0.48, 1.86, 5.85, 0.015, fill=BORDER)

    # Registered Team block
    add_textbox(slide, 0.48, 2.00, 5.9, 0.22, "REGISTERED TEAM NAME", size=8.5, bold=True, color=CYAN, margin=0)
    tb = slide.shapes.add_textbox(Inches(0.48), Inches(2.20), Inches(5.9), Inches(0.50))
    tf = tb.text_frame
    tf.margin_left = tf.margin_top = 0
    p = tf.paragraphs[0]
    r1 = p.add_run()
    r1.text = "UNMUTED"
    r1.font.name = FONT_MAIN; r1.font.size = Pt(28); r1.font.bold = True; r1.font.color.rgb = NAVY
    r2 = p.add_run()
    r2.text = "   —   Speak Beyond Boundaries"
    r2.font.name = FONT_MAIN; r2.font.size = Pt(14); r2.font.bold = True; r2.font.color.rgb = ROYAL

    add_textbox(
        slide, 0.48, 2.70, 5.95, 0.56,
        "An AI-powered Smart Cap enabling real-time, hands-free, two-way communication between sign-language users and non-signers—processed 100% on-device with zero cloud raw-media streaming.",
        size=9.8, color=BODY, margin=0, line_spacing=1.18
    )

    # High-contrast Midnight Navy Core Thesis band (y=3.42..4.62, clear of CSEA at right)
    add_rect(slide, 0.48, 3.42, 7.62, 1.20, fill=MIDNIGHT, rounded=False)
    add_rect(slide, 0.48, 3.42, 0.08, 1.20, fill=CYAN_BRIGHT)
    add_textbox(slide, 0.72, 3.53, 7.2, 0.22, "CORE THESIS", size=8.5, bold=True, color=CYAN_BRIGHT, margin=0)
    add_textbox(
        slide, 0.72, 3.74, 7.2, 0.40,
        "An everyday cap reimagined as a $15-target, privacy-first Edge AI bridge.",
        size=14.5, bold=True, color=WHITE, margin=0
    )
    add_textbox(
        slide, 0.72, 4.16, 7.2, 0.36,
        "Translating sign language into emotionally expressive speech (Kinetic Prosody) and spoken replies into live text—without cloud surveillance or visible assistive stigma.",
        size=9.4, color=RGBColor(0xD6, 0xE4, 0xF5), margin=0
    )

    # Right identity column (x=6.65..9.50, above CSEA safe zone y<4.10)
    add_rect(slide, 6.75, 1.16, 2.70, 2.02, fill=WHITE, line=BORDER, line_pt=1.0)
    add_pic_fit(slide, logo_path, 7.15, 1.26, 1.90, 1.48)
    add_textbox(slide, 6.80, 2.78, 2.60, 0.30, "UNMUTED SMART CAP", size=10, bold=True, color=NAVY, align=PP_ALIGN.CENTER, margin=0)

    # Clean metadata footnote at bottom-left
    add_textbox(slide, 0.48, 4.74, 7.5, 0.24, "Institution: VIT Chennai   ·   Category: Assistive Edge AI & Privacy-First Wearable",
                size=8.8, bold=True, color=MUTED, margin=0)
    send_branding_to_front(slide)


def build_slide_3(slide):
    """SLIDE 3 — TEAM DETAILS"""
    strip_placeholders_keep_branding(slide, 3)
    add_header(
        slide,
        "Team Roster  ·  UNMUTED",
        "TEAM DETAILS",
        "Complementary execution across low-power Edge AI optimization and human-centered product design"
    )

    # Top Team ID & Institution strip (clear, honest placeholder for unprovided Team ID)
    add_rect(slide, 0.48, 1.14, 2.35, 0.34, fill=NAVY)
    add_textbox(slide, 0.54, 1.18, 2.24, 0.26, "TEAM ID:  [TEAM ID — PENDING]",
                size=9, bold=True, color=WHITE, align=PP_ALIGN.CENTER, valign=MSO_ANCHOR.MIDDLE, margin=0)
    add_textbox(slide, 2.98, 1.19, 6.40, 0.26,
                "Registered Portal Name: UNMUTED   |   City: Chennai   |   Institution: VIT Chennai",
                size=9.5, bold=True, color=ROYAL, margin=0)

    # Two refined executive profile panels (side-by-side, clean left accent bars, zero email wrapping)
    members = [
        {
            "x": 0.48,
            "role_badge": "TEAM LEADER",
            "badge_fill": NAVY,
            "accent": CYAN,
            "name": "Adithiaya Murugan K S",
            "title": "Edge AI & Neural Optimization Lead",
            "college": "VIT Chennai  ·  Chennai",
            "email": "adithiayamurugan@gmail.com",
            "resp": [
                ("Core Ownership: ", "24-joint skeleton extraction & quantized Edge AI"),
                ("Hardware Target: ", "Low-power neural optimization for $15-class silicon"),
                ("Pipeline Scope: ", "Real-time inference & Kinetic Prosody physics"),
            ],
        },
        {
            "x": 5.10,
            "role_badge": "MEMBER 2",
            "badge_fill": ROYAL,
            "accent": ROYAL,
            "name": "Faheem Abdullah A",
            "title": "Full-Stack App & UX Strategy Lead",
            "college": "VIT Chennai  ·  Chennai",
            "email": "faheemabd1404@gmail.com",
            "resp": [
                ("Core Ownership: ", "Human-centered UX & dignity-first cap ergonomics"),
                ("System Scope: ", "Display UI, encrypted local link & live STT captions"),
                ("Strategy Scope: ", "Deaf-community validation & B2B2C rollout plan"),
            ],
        },
    ]

    for m in members:
        x = m["x"]
        w = 4.38
        # Clean surface with top accent rule
        add_rect(slide, x, 1.62, w, 2.58, fill=BG_SLATE, line=BORDER, line_pt=0.9)
        add_rect(slide, x, 1.62, w, 0.07, fill=m["accent"])

        # Role pill
        add_rect(slide, x + 0.18, 1.79, 1.32, 0.24, fill=m["badge_fill"])
        add_textbox(slide, x + 0.18, 1.81, 1.32, 0.20, m["role_badge"],
                    size=8, bold=True, color=WHITE, align=PP_ALIGN.CENTER, margin=0)

        # Name & Title
        add_textbox(slide, x + 0.18, 2.08, w - 0.36, 0.30, m["name"],
                    size=15, bold=True, color=NAVY, margin=0)
        add_textbox(slide, x + 0.18, 2.38, w - 0.36, 0.22, m["title"],
                    size=10, bold=True, color=CYAN, margin=0)

        # College & Email (single line guaranteed)
        add_textbox(slide, x + 0.18, 2.64, w - 0.36, 0.20, f"College: {m['college']}",
                    size=9, color=BODY, margin=0)
        add_textbox(slide, x + 0.18, 2.84, w - 0.36, 0.20, f"Email: {m['email']}",
                    size=9, bold=True, color=ROYAL, margin=0)

        # Hairline divider
        add_rect(slide, x + 0.18, 3.09, w - 0.36, 0.012, fill=BORDER)

        # Responsibilities
        add_bullets(slide, x + 0.18, 3.17, w - 0.36, 0.96, m["resp"], size=8.5, space_after=3, line_spacing=1.10)

    # Bottom Two-Brain Synergy strip (stops at x=8.15 to clear CSEA logo cleanly)
    add_rect(slide, 0.48, 4.32, 7.72, 0.66, fill=MIDNIGHT)
    add_rect(slide, 0.48, 4.32, 0.07, 0.66, fill=CYAN_BRIGHT)
    add_textbox(slide, 0.68, 4.38, 7.35, 0.20, "THE TWO-BRAIN SYNERGY", size=8.5, bold=True, color=CYAN_BRIGHT, margin=0)
    add_textbox(
        slide, 0.68, 4.58, 7.35, 0.34,
        "Edge Efficiency (Adithiaya: low-power skeleton neural networks)  +  Human Dignity & Market Strategy (Faheem: invisible wearable UX & deployment).",
        size=9.3, color=WHITE, margin=0
    )
    send_branding_to_front(slide)


def build_slide_4(slide):
    """SLIDE 4 — ISSUE ADDRESSED"""
    strip_placeholders_keep_branding(slide, 4)
    add_header(
        slide,
        "Problem Context  ·  Communication & Privacy Gap",
        "ISSUE ADDRESSED",
        "70M+ sign-language users face daily communication isolation—while cloud wearables introduce severe privacy risks"
    )

    # LEFT HERO STATISTIC COLUMN (x=0.48..3.88)
    add_rect(slide, 0.48, 1.16, 3.38, 3.74, fill=MIDNIGHT)
    add_rect(slide, 0.48, 1.16, 3.38, 0.07, fill=CYAN_BRIGHT)

    add_textbox(slide, 0.68, 1.32, 3.0, 0.22, "GLOBAL SCALE", size=8.5, bold=True, color=CYAN_BRIGHT, margin=0)
    add_textbox(slide, 0.68, 1.52, 3.0, 0.72, "70M+", size=44, bold=True, color=WHITE, margin=0)
    add_textbox(slide, 0.68, 2.24, 3.0, 0.52,
                "people worldwide use sign language as their primary voice—yet most of the world cannot understand it.",
                size=10, color=RGBColor(0xD8, 0xE6, 0xF5), margin=0, line_spacing=1.2)

    add_rect(slide, 0.68, 2.86, 2.95, 0.014, fill=ROYAL)
    add_textbox(slide, 0.68, 2.98, 3.0, 0.22, "AFFECTED USERS", size=8.5, bold=True, color=CYAN_BRIGHT, margin=0)
    affected = [
        "Deaf community relying on sign language",
        "Non-verbal & speech-impaired individuals",
        "ALS, cerebral palsy & stroke-recovery patients",
        "Non-signers in clinics, schools, banks & workplaces",
    ]
    tb = slide.shapes.add_textbox(Inches(0.68), Inches(3.22), Inches(2.98), Inches(1.30))
    tf = tb.text_frame; tf.word_wrap = True; tf.margin_left = tf.margin_top = 0
    for i, a in enumerate(affected):
        p = tf.paragraphs[0] if i == 0 else tf.add_paragraph()
        p.space_after = Pt(4); p.line_spacing = 1.12
        r0 = p.add_run(); r0.text = "▸ "; r0.font.name = FONT_MAIN; r0.font.size = Pt(8.8); r0.font.bold = True; r0.font.color.rgb = CYAN_BRIGHT
        r1 = p.add_run(); r1.text = a; r1.font.name = FONT_MAIN; r1.font.size = Pt(8.8); r1.font.color.rgb = WHITE

    add_textbox(slide, 0.68, 4.62, 3.0, 0.22, "Source: World Federation of the Deaf (WFD) / WHO",
                size=7.8, italic=True, color=RGBColor(0x9A, 0xB4, 0xD4), margin=0)

    # RIGHT EDITORIAL STACK (x=4.10..9.52, bottom-right stops above CSEA at y=4.22)
    # Section 1: The Daily Communication Barrier & Existing Gaps
    add_textbox(slide, 4.10, 1.16, 5.4, 0.24, "01  ·  EXISTING LIMITATIONS & COMMUNICATION GAP",
                size=9.5, bold=True, color=NAVY, margin=0)
    add_textbox(slide, 4.10, 1.40, 5.4, 0.36,
                "Everyday interactions remain dependent, delayed, uncomfortable, and isolating because current tools fail real-world usability:",
                size=9.3, color=BODY, margin=0)

    gaps = [
        ("Human Interpreters: ", "Costly, scarce, scheduling-dependent; intrude on private talks."),
        ("Smartphone Apps: ", "Occupy signing hands and force screen-staring over eye contact."),
        ("Smart Gloves: ", "Bulky, conspicuous, need calibration; miss upper-body context."),
        ("Big-Tech Cloud AI: ", "Billion-parameter models need ~$1,000 hardware & cloud streaming."),
    ]
    add_bullets(slide, 4.10, 1.78, 5.40, 1.28, gaps, size=8.7, space_after=3, line_spacing=1.08)

    # Divider
    add_rect(slide, 4.10, 3.16, 5.38, 0.015, fill=BORDER)

    # Section 2: Security & Privacy Concern (ISEA focus) — stops at x=8.25 to clear CSEA
    add_rect(slide, 4.10, 3.28, 4.22, 1.62, fill=BG_CYAN, line=BORDER_CYAN, line_pt=0.9)
    add_rect(slide, 4.10, 3.28, 0.07, 1.62, fill=CYAN)
    add_textbox(slide, 4.28, 3.36, 3.95, 0.22, "02  ·  PRIVACY & SECURITY CONCERN (ISEA)",
                size=9.2, bold=True, color=NAVY, margin=0)
    sec_risks = [
        ("Sensitive Dialogue Leaks: ", "Cloud cameras/mics expose confidential medical & personal speech."),
        ("Biometric Harvesting: ", "Raw hand/body landmarks transmitted over networks create tracking risks."),
        ("Bystander Capture: ", "Always-on cloud wearables risk unconsented third-party recording."),
    ]
    add_bullets(slide, 4.28, 3.61, 3.94, 1.24, sec_risks, size=8.5, space_after=3.5, line_spacing=1.10)
    send_branding_to_front(slide)


def build_slide_5(slide):
    """SLIDE 5 — ISSUE ADDRESSED (CONTINUED)"""
    strip_placeholders_keep_branding(slide, 5)
    add_header(
        slide,
        "Problem Reframed  ·  Why Existing Approaches Fall Short",
        "ISSUE ADDRESSED (CONTINUED)",
        "Existing workarounds force unacceptable trade-offs between dignity, affordability, and privacy"
    )

    # High-impact Midnight Navy statement banner
    add_rect(slide, 0.48, 1.14, 9.04, 1.00, fill=MIDNIGHT)
    add_rect(slide, 0.48, 1.14, 0.08, 1.00, fill=CYAN_BRIGHT)
    add_textbox(
        slide, 0.72, 1.22, 8.60, 0.42,
        "“THE PROBLEM IS NOT SILENCE — THE PROBLEM IS TRANSLATION.”",
        size=17.5, bold=True, color=WHITE, align=PP_ALIGN.CENTER, margin=0
    )
    add_textbox(
        slide, 0.72, 1.68, 4.15, 0.34,
        "NOT A LACK OF VOICE   ·   Rich sign language & emotional intent",
        size=9.5, bold=True, color=CYAN_BRIGHT, align=PP_ALIGN.RIGHT, margin=0
    )
    add_rect(slide, 4.98, 1.68, 0.02, 0.30, fill=STEEL)
    add_textbox(
        slide, 5.12, 1.68, 4.20, 0.34,
        "A LACK OF UNDERSTANDING   ·   No invisible, real-time bridge",
        size=9.5, bold=True, color=RGBColor(0xD8, 0xE6, 0xF5), align=PP_ALIGN.LEFT, margin=0
    )

    # Native Comparison Table (clean, editorial, scannable in 3 seconds)
    rows, cols = 5, 5
    tbl_shape = slide.shapes.add_table(rows, cols, Inches(0.48), Inches(2.28), Inches(9.04), Inches(1.94))
    tbl = tbl_shape.table
    col_widths = [1.84, 1.50, 1.85, 1.85, 2.00]
    for i, w in enumerate(col_widths):
        tbl.columns[i].width = Inches(w)

    headers = ["APPROACH", "HANDS-FREE?", "NATURAL DIGNITY", "COST & ACCESS", "PRIVACY & SECURITY"]
    data = [
        ["Human Interpreters", "Yes", "Third-party present in private talks", "High recurring cost; scarce & delayed", "No solitude in medical / banking talks"],
        ["Smartphone Apps", "No (hands busy)", "Breaks eye contact; screen-staring", "Free/paid apps; awkward daily use", "Cloud APIs stream raw video & audio"],
        ["Smart Gloves", "Partial (wired)", "Bulky & socially conspicuous stigma", "Expensive sensors; frequent calibration", "Misses upper-body & facial context"],
        ["UNMUTED Smart Cap\n(Proposed)", "100% Hands-Free", "Invisible everyday cap; natural eye contact", "$15-target Edge AI compute proposition", "100% on-device; zero cloud raw media"],
    ]

    for c, htext in enumerate(headers):
        cell = tbl.cell(0, c)
        cell.fill.solid()
        cell.fill.fore_color.rgb = NAVY
        cell.vertical_anchor = MSO_ANCHOR.MIDDLE
        p = cell.text_frame.paragraphs[0]
        p.alignment = PP_ALIGN.LEFT if c == 0 else PP_ALIGN.CENTER
        r = p.add_run()
        r.text = htext
        r.font.name = FONT_MAIN; r.font.size = Pt(8.5); r.font.bold = True; r.font.color.rgb = WHITE

    for r_idx, row_vals in enumerate(data, start=1):
        is_unmuted = (r_idx == 4)
        bg = BG_CYAN if is_unmuted else (WHITE if r_idx % 2 == 1 else BG_SLATE)
        for c_idx, val in enumerate(row_vals):
            cell = tbl.cell(r_idx, c_idx)
            cell.fill.solid()
            cell.fill.fore_color.rgb = bg
            cell.vertical_anchor = MSO_ANCHOR.MIDDLE
            cell.margin_left = Inches(0.08); cell.margin_right = Inches(0.06)
            cell.margin_top = Inches(0.04); cell.margin_bottom = Inches(0.04)
            p = cell.text_frame.paragraphs[0]
            p.alignment = PP_ALIGN.LEFT if c_idx == 0 else PP_ALIGN.CENTER
            r = p.add_run()
            r.text = val
            r.font.name = FONT_MAIN
            r.font.size = Pt(8.5 if not is_unmuted else 8.8)
            r.font.bold = (c_idx == 0 or is_unmuted)
            r.font.color.rgb = NAVY if is_unmuted else (INK if c_idx == 0 else BODY)

    # Bottom takeaway strip (clear of CSEA logo at right)
    add_rect(slide, 0.48, 4.38, 7.72, 0.56, fill=BG_BLUE, line=ROYAL, line_pt=1.0)
    add_rect(slide, 0.48, 4.38, 0.08, 0.56, fill=NAVY)
    add_textbox(
        slide, 0.68, 4.46, 7.40, 0.40,
        "DESIGN IMPERATIVE:  A hands-free, invisible everyday wearable delivering real-time two-way translation with 100% on-device biometric privacy.",
        size=9.5, bold=True, color=NAVY, valign=MSO_ANCHOR.MIDDLE, margin=0
    )
    send_branding_to_front(slide)


def build_slide_6(slide, cap_path, logo_path):
    """SLIDE 6 — PROPOSED SOLUTION"""
    strip_placeholders_keep_branding(slide, 6)
    add_header(
        slide,
        "Proposed Solution  ·  Wearable Assistive Edge AI",
        "PROPOSED SOLUTION: UNMUTED SMART CAP",
        "An ordinary cap transformed into a hands-free, real-time, two-way communication bridge"
    )

    # LEFT PRODUCT HERO (x=0.48..4.35)
    add_rect(slide, 0.48, 1.16, 3.85, 3.74, fill=WHITE, line=BORDER, line_pt=1.0)
    add_rect(slide, 0.48, 1.16, 3.85, 0.06, fill=CYAN)
    # Product photo
    add_pic_fit(slide, cap_path, 0.62, 1.32, 3.56, 2.38)
    # Small UNMUTED badge top-left of frame
    add_pic_fit(slide, logo_path, 0.60, 1.28, 0.52, 0.52)

    # Hardware callout strip inside bottom of hero frame
    add_rect(slide, 0.62, 3.78, 3.56, 0.98, fill=MIDNIGHT)
    add_textbox(slide, 0.74, 3.85, 3.32, 0.20, "EMBEDDED SMART CAP MODULES (PROPOSED)",
                size=8, bold=True, color=CYAN_BRIGHT, margin=0)
    add_textbox(
        slide, 0.74, 4.08, 3.32, 0.62,
        "• Discreet Ego-Centric FPV Camera under brim\n• $15-Target Edge AI Processor (CPU/NPU)\n• Directional Mic · Mini Speaker · Kill-Switch + LED",
        size=8.4, color=WHITE, margin=0, line_spacing=1.22
    )

    # RIGHT TWO-WAY COMMUNICATION EXPERIENCE (x=4.56..9.52)
    add_textbox(slide, 4.56, 1.16, 4.9, 0.22, "TWO-WAY REAL-TIME COMMUNICATION LOOP",
                size=9, bold=True, color=NAVY, margin=0)

    # Direction 1: Outgoing Sign -> Expressive Speech
    add_rect(slide, 4.56, 1.44, 4.94, 1.16, fill=BG_CYAN, line=CYAN, line_pt=1.2)
    add_rect(slide, 4.56, 1.44, 0.09, 1.16, fill=CYAN)
    add_textbox(slide, 4.78, 1.50, 4.58, 0.24, "OUTGOING  ·  SIGN  →  EXPRESSIVE SPEECH",
                size=10.5, bold=True, color=NAVY, margin=0)
    add_textbox(
        slide, 4.78, 1.76, 4.58, 0.76,
        "Brim-mounted FPV camera captures hand & upper-body signs from a first-person view. 24-joint Skeleton Edge AI + Kinetic Prosody converts gestures into emotionally natural spoken audio via the cap speaker.",
        size=9.0, color=BODY, margin=0, line_spacing=1.2
    )

    # Direction 2: Incoming Speech -> Live Text
    add_rect(slide, 4.56, 2.74, 4.94, 1.10, fill=BG_BLUE, line=ROYAL, line_pt=1.2)
    add_rect(slide, 4.56, 2.74, 0.09, 1.10, fill=ROYAL)
    add_textbox(slide, 4.78, 2.80, 4.58, 0.24, "INCOMING  ·  SPEECH  →  LIVE TEXT",
                size=10.5, bold=True, color=NAVY, margin=0)
    add_textbox(
        slide, 4.78, 3.06, 4.58, 0.70,
        "Embedded microphone captures the conversation partner's spoken reply and runs on-device Speech-to-Text (STT), delivering instant readable captions over an encrypted local display link.",
        size=9.0, color=BODY, margin=0, line_spacing=1.2
    )

    # Bottom Key Capabilities Strip (stops at x=8.25 to clear CSEA logo)
    add_textbox(slide, 4.56, 3.96, 3.65, 0.20, "KEY PROPOSED CAPABILITIES",
                size=8.3, bold=True, color=CYAN, margin=0)
    caps = [
        ("Ego-Centric & Hands-Free: ", "Zero gloves, zero handheld screens"),
        ("$15 Edge AI Target: ", "Offline skeleton inference, no cloud fees"),
        ("Custom Vocabulary: ", "Personalizable regional & user signs"),
    ]
    add_bullets(slide, 4.56, 4.17, 3.72, 0.80, caps, size=8.4, space_after=2, line_spacing=1.10)
    send_branding_to_front(slide)


def build_slide_7(slide):
    """SLIDE 7 — PROPOSED SOLUTION DETAILS (KINETIC PROSODY FOCUS)"""
    strip_placeholders_keep_branding(slide, 7)
    add_header(
        slide,
        "Core Differentiator  ·  Kinetic Prosody Technology",
        "PROPOSED SOLUTION DETAILS",
        "Moving beyond flat literal captions to preserve human emotion, urgency, and conversational intent"
    )

    # Centerpiece Differentiator Quote Band
    add_rect(slide, 0.48, 1.12, 9.04, 0.66, fill=MIDNIGHT)
    add_rect(slide, 0.48, 1.12, 0.08, 0.66, fill=CYAN_BRIGHT)
    add_textbox(
        slide, 0.70, 1.20, 8.65, 0.48,
        "“We don't convert signs into text. We convert them into spoken emotions.”",
        size=16, bold=True, color=WHITE, align=PP_ALIGN.CENTER, valign=MSO_ANCHOR.MIDDLE, margin=0
    )

    # 4-Step Horizontal Working Mechanism Sequence
    add_textbox(slide, 0.48, 1.88, 6.0, 0.22, "WORKING MECHANISM  ·  END-TO-END TRANSLATION SEQUENCE",
                size=8.8, bold=True, color=NAVY, margin=0)
    steps = [
        ("01", "FPV Capture", "Brim camera records hands from first-person view", BG_SLATE, BORDER),
        ("02", "24-Joint Skeleton", "Extracts landmarks; raw frame discarded in RAM", BG_SLATE, BORDER),
        ("03", "Kinetic Prosody", "Analyzes velocity, sharpness & hesitation physics", BG_CYAN, CYAN),
        ("04", "Expressive Output", "Real-time emotional TTS + incoming live STT text", BG_BLUE, ROYAL),
    ]
    sx = 0.48
    sw = 2.06
    for i, (num, stitle, sdesc, sbg, sbd) in enumerate(steps):
        add_rect(slide, sx, 2.12, sw, 0.96, fill=sbg, line=sbd, line_pt=1.1 if i == 2 else 0.8)
        add_rect(slide, sx, 2.12, 0.34, 0.28, fill=CYAN if i == 2 else NAVY)
        add_textbox(slide, sx, 2.14, 0.34, 0.24, num, size=8.5, bold=True, color=WHITE, align=PP_ALIGN.CENTER, margin=0)
        add_textbox(slide, sx + 0.40, 2.14, sw - 0.46, 0.26, stitle, size=9.8, bold=True, color=NAVY, margin=0)
        add_textbox(slide, sx + 0.10, 2.46, sw - 0.20, 0.56, sdesc, size=8.4, color=BODY, margin=0, line_spacing=1.15)
        if i < 3:
            add_arrow_right(slide, sx + sw + 0.04, 2.52, w=0.18, h=0.14, fill=CYAN if i >= 1 else ROYAL)
        sx += sw + 0.26

    # Bottom Split: Left = Kinetic Prosody Motion-Physics Mapping | Right = Problem-Solution Mapping (clear of CSEA)
    add_textbox(slide, 0.48, 3.22, 4.9, 0.22, "KINETIC PROSODY  ·  MOTION PHYSICS → VOCAL EXPRESSION",
                size=8.8, bold=True, color=CYAN, margin=0)

    prosody_rows = [
        ("FAST / SHARP MOTION", "High velocity & abrupt acceleration", "URGENT EXPRESSION", NAVY),
        ("SLOW / SMOOTH MOTION", "Steady, fluid trajectory", "CALM EXPRESSION", ROYAL),
        ("HESITATION / PAUSE", "Micro-pauses & damped motion", "SOFTER EXPRESSION", CYAN),
    ]
    py = 3.48
    for motion, cue, output, badge_c in prosody_rows:
        add_rect(slide, 0.48, py, 4.90, 0.44, fill=BG_SLATE, line=BORDER, line_pt=0.8)
        add_rect(slide, 0.48, py, 0.07, 0.44, fill=badge_c)
        add_textbox(slide, 0.64, py + 0.04, 1.95, 0.18, motion, size=8.6, bold=True, color=NAVY, margin=0)
        add_textbox(slide, 0.64, py + 0.22, 2.15, 0.18, cue, size=7.8, color=MUTED, margin=0)
        add_arrow_right(slide, 2.86, py + 0.16, w=0.20, h=0.12, fill=badge_c)
        add_rect(slide, 3.16, py + 0.07, 2.10, 0.30, fill=badge_c)
        add_textbox(slide, 3.16, py + 0.10, 2.10, 0.24, output, size=8.5, bold=True, color=WHITE, align=PP_ALIGN.CENTER, margin=0)
        py += 0.50

    # Right: Problem-Solution Mapping (x=5.62..8.26, clear of CSEA logo)
    add_rect(slide, 5.60, 3.22, 2.66, 1.70, fill=BG_BLUE, line=BORDER, line_pt=0.9)
    add_textbox(slide, 5.74, 3.30, 2.40, 0.22, "PROBLEM → SOLUTION", size=8.6, bold=True, color=NAVY, margin=0)
    mapping = [
        ("Interpreters → ", "Autonomous 24/7 cap"),
        ("Smartphones → ", "100% hands-free FPV"),
        ("Smart Gloves → ", "Invisible everyday cap"),
        ("$1K Cloud GPUs → ", "$15-target Edge AI"),
        ("Flat Captions → ", "Kinetic Prosody voice"),
    ]
    add_bullets(slide, 5.74, 3.55, 2.42, 1.32, mapping, size=8.3, space_after=3, line_spacing=1.10)
    send_branding_to_front(slide)


def build_slide_8(slide):
    """SLIDE 8 — SECURITY COMPONENT (ISEA PRIVACY-BY-DESIGN)"""
    strip_placeholders_keep_branding(slide, 8)
    add_header(
        slide,
        "Information Security (ISEA)  ·  Zero-Cloud Privacy-by-Design",
        "SECURITY COMPONENT",
        "Eliminating cloud surveillance surfaces through on-device compute, ephemeral RAM, and physical hardware controls"
    )

    # Top Security Guarantee Strip
    add_rect(slide, 0.48, 1.12, 9.04, 0.42, fill=MIDNIGHT)
    add_textbox(
        slide, 0.62, 1.18, 8.76, 0.30,
        "CORE SECURITY INVARIANT:   ZERO RAW VIDEO OR AUDIO EVER LEAVES THE CAP   ·   EPHEMERAL RAM ONLY",
        size=9.5, bold=True, color=CYAN_BRIGHT, align=PP_ALIGN.CENTER, valign=MSO_ANCHOR.MIDDLE, margin=0
    )

    # LEFT ZONE: Threat Identification -> Security Mechanisms (paired visual mapping)
    add_textbox(slide, 0.48, 1.66, 4.95, 0.22, "THREAT IDENTIFICATION  →  SECURITY MECHANISMS",
                size=9, bold=True, color=NAVY, margin=0)

    pairs = [
        ("Eavesdropping on Private Talk", "100% On-Device Edge AI", "Zero cloud streaming for medical or personal speech"),
        ("Biometric Landmark Harvesting", "Ephemeral RAM Buffers", "Raw frames discarded immediately post-landmarking"),
        ("Unconsented Bystander Capture", "Hardware Kill-Switch + LED", "Physical power cut to cam/mic + visible status LED"),
        ("Firmware / Model Tampering", "Signed Updates & Integrity", "Cryptographically signed firmware & model verification"),
    ]
    py = 1.94
    for threat, mech, detail in pairs:
        # Threat box (left)
        add_rect(slide, 0.48, py, 2.08, 0.64, fill=BG_SLATE, line=BORDER, line_pt=0.8)
        add_rect(slide, 0.48, py, 0.06, 0.64, fill=NAVY)
        add_textbox(slide, 0.62, py + 0.08, 1.88, 0.48, threat, size=8.6, bold=True, color=INK, valign=MSO_ANCHOR.MIDDLE, margin=0)
        # Arrow
        add_arrow_right(slide, 2.61, py + 0.25, w=0.18, h=0.13, fill=CYAN)
        # Mechanism box (right)
        add_rect(slide, 2.84, py, 2.62, 0.64, fill=BG_CYAN, line=BORDER_CYAN, line_pt=0.9)
        add_textbox(slide, 2.94, py + 0.05, 2.44, 0.22, mech, size=8.8, bold=True, color=NAVY, margin=0)
        add_textbox(slide, 2.94, py + 0.27, 2.44, 0.34, detail, size=7.9, color=BODY, margin=0, line_spacing=1.08)
        py += 0.72

    # RIGHT ZONE: Privacy & Access Control + Trust & Reliability (x=5.68..9.52; bottom stops above CSEA y=4.22)
    add_rect(slide, 5.68, 1.66, 3.84, 1.44, fill=WHITE, line=ROYAL, line_pt=1.0)
    add_rect(slide, 5.68, 1.66, 3.84, 0.28, fill=NAVY)
    add_textbox(slide, 5.80, 1.69, 3.60, 0.22, "PRIVACY & ACCESS CONTROL", size=8.8, bold=True, color=WHITE, margin=0)
    priv = [
        ("Zero Persistent Storage: ", "No raw video/audio written to disk."),
        ("Encrypted Local Link: ", "AES-128 / TLS for companion display UI."),
        ("Local Profiles Only: ", "Custom sign vocabularies stay on-device."),
        ("User-Controlled Opt-In: ", "Explicit consent required for local logs."),
    ]
    add_bullets(slide, 5.80, 2.00, 3.60, 1.04, priv, size=8.3, space_after=3, line_spacing=1.10)

    # Trust & Reliability (x=5.68..8.30 to keep CSEA completely unobstructed)
    add_rect(slide, 5.68, 3.24, 2.64, 1.56, fill=BG_BLUE, line=BORDER, line_pt=0.9)
    add_rect(slide, 5.68, 3.24, 2.64, 0.28, fill=ROYAL)
    add_textbox(slide, 5.80, 3.27, 2.44, 0.22, "TRUST & RELIABILITY", size=8.6, bold=True, color=WHITE, margin=0)
    trust = [
        "Offline operation in clinics & hospitals",
        "Signed firmware & model update checks",
        "Tamper-evident local integrity checks",
        "Low-latency offline fallback reliability",
    ]
    add_bullets(slide, 5.80, 3.58, 2.44, 1.16, trust, size=8.1, space_after=3, line_spacing=1.10)
    send_branding_to_front(slide)


def build_slide_9(slide):
    """SLIDE 9 — ARCHITECTURE DIAGRAM (100% NATIVE EDITABLE POWERPOINT SHAPES)"""
    strip_placeholders_keep_branding(slide, 9)
    add_header(
        slide,
        "System Engineering  ·  Hardware, Dual AI Pipelines & Security Perimeter",
        "ARCHITECTURE DIAGRAM",
        "Unified wearable hardware driving real-time Sign→Speech and Speech→Text pipelines inside an on-device perimeter"
    )

    # BAND 1: SMART CAP — WEARABLE HARDWARE LAYER (y=1.12..2.12)
    add_rect(slide, 0.48, 1.12, 9.04, 0.98, fill=BG_SLATE, line=NAVY, line_pt=1.2)
    add_rect(slide, 0.48, 1.12, 3.35, 0.24, fill=NAVY)
    add_textbox(slide, 0.58, 1.14, 3.20, 0.20, "LAYER 1  ·  SMART CAP WEARABLE HARDWARE",
                size=8, bold=True, color=WHITE, margin=0)
    add_textbox(slide, 6.20, 1.14, 3.22, 0.20, "Physical Kill-Switch  +  Visible Status LED",
                size=8, bold=True, color=CYAN, align=PP_ALIGN.RIGHT, margin=0)

    hw_nodes = [
        ("FPV Camera", "Ego-Centric", WHITE, STEEL),
        ("Microphone", "Local Audio", WHITE, STEEL),
        ("Edge AI Processor", "$15 Target · CPU/NPU", MIDNIGHT, CYAN_BRIGHT),
        ("Mini Speaker", "Expressive TTS", WHITE, STEEL),
        ("Display Interface", "Encrypted UI", WHITE, STEEL),
        ("Battery & Power", "Power Mgmt", WHITE, STEEL),
    ]
    hx = 0.62
    for idx, (ht, hs, hbg, hbd) in enumerate(hw_nodes):
        hw = 1.66 if idx == 2 else 1.32
        add_rect(slide, hx, 1.44, hw, 0.56, fill=hbg, line=hbd, line_pt=1.4 if idx == 2 else 0.9, rounded=True)
        add_textbox(slide, hx + 0.04, 1.48, hw - 0.08, 0.24, ht, size=8.4, bold=True,
                    color=WHITE if idx == 2 else NAVY, align=PP_ALIGN.CENTER, margin=0)
        add_textbox(slide, hx + 0.04, 1.72, hw - 0.08, 0.22, hs, size=7.5,
                    color=CYAN_BRIGHT if idx == 2 else MUTED, align=PP_ALIGN.CENTER, margin=0)
        hx += hw + 0.10

    # Vertical flow arrows down from Hardware to Pipeline 1
    add_arrow_down(slide, 1.20, 2.12, w=0.14, h=0.14, fill=CYAN)
    add_arrow_down(slide, 4.18, 2.12, w=0.14, h=0.14, fill=NAVY)

    # BAND 2: PIPELINE 1 — SIGN -> EXPRESSIVE SPEECH (y=2.28..3.26)
    add_rect(slide, 0.48, 2.28, 9.04, 0.96, fill=BG_CYAN, line=CYAN, line_pt=1.2)
    add_rect(slide, 0.48, 2.28, 3.65, 0.24, fill=CYAN)
    add_textbox(slide, 0.58, 2.30, 3.50, 0.20, "PIPELINE 1  ·  SIGN  →  EXPRESSIVE SPEECH (ON-DEVICE)",
                size=8, bold=True, color=WHITE, margin=0)

    p1_nodes = [
        ("1. User Signs", "Ego-Centric FPV"),
        ("2. 24-Joint CV", "Discard Raw Frame"),
        ("3. Skeleton AI", "Quantized Classifier"),
        ("4. Kinetic Prosody", "Speed · Sharpness"),
        ("5. Expressive TTS", "Natural Audio Out"),
    ]
    px = 0.62
    pw = 1.58
    for i, (pt, ps) in enumerate(p1_nodes):
        hl = (i in (2, 3))
        add_rect(slide, px, 2.60, pw, 0.54, fill=WHITE if not hl else NAVY, line=CYAN if hl else BORDER_CYAN, line_pt=1.1, rounded=True)
        add_textbox(slide, px + 0.04, 2.64, pw - 0.08, 0.22, pt, size=8.3, bold=True,
                    color=WHITE if hl else NAVY, align=PP_ALIGN.CENTER, margin=0)
        add_textbox(slide, px + 0.04, 2.86, pw - 0.08, 0.22, ps, size=7.4,
                    color=CYAN_BRIGHT if hl else BODY, align=PP_ALIGN.CENTER, margin=0)
        if i < 4:
            add_arrow_right(slide, px + pw + 0.03, 2.81, w=0.15, h=0.12, fill=CYAN)
        px += pw + 0.21

    # BAND 3: PIPELINE 2 — SPEECH -> LIVE TEXT (y=3.40..4.34)
    add_rect(slide, 0.48, 3.40, 7.72, 0.94, fill=BG_BLUE, line=ROYAL, line_pt=1.2)
    add_rect(slide, 0.48, 3.40, 3.45, 0.24, fill=ROYAL)
    add_textbox(slide, 0.58, 3.42, 3.30, 0.20, "PIPELINE 2  ·  SPEECH  →  LIVE TEXT (INCOMING)",
                size=8, bold=True, color=WHITE, margin=0)

    p2_nodes = [
        ("1. Partner Speaks", "Local Mic Input"),
        ("2. On-Device STT", "Offline Speech-to-Text"),
        ("3. Encrypted Link", "AES-128 / TLS Local"),
        ("4. Display UI", "Live Captions to Signer"),
    ]
    px2 = 0.62
    pw2 = 1.66
    for i, (pt, ps) in enumerate(p2_nodes):
        hl = (i == 1)
        add_rect(slide, px2, 3.72, pw2, 0.52, fill=ROYAL if hl else WHITE, line=ROYAL, line_pt=1.0, rounded=True)
        add_textbox(slide, px2 + 0.04, 3.76, pw2 - 0.08, 0.22, pt, size=8.2, bold=True,
                    color=WHITE if hl else NAVY, align=PP_ALIGN.CENTER, margin=0)
        add_textbox(slide, px2 + 0.04, 3.98, pw2 - 0.08, 0.20, ps, size=7.3,
                    color=RGBColor(0xD8, 0xE8, 0xFA) if hl else BODY, align=PP_ALIGN.CENTER, margin=0)
        if i < 3:
            add_arrow_right(slide, px2 + pw2 + 0.04, 3.92, w=0.16, h=0.12, fill=ROYAL)
        px2 += pw2 + 0.25

    # Cross-cutting Security Perimeter bar (bottom-left, clear of CSEA)
    add_rect(slide, 0.48, 4.46, 7.72, 0.44, fill=MIDNIGHT)
    add_rect(slide, 0.48, 4.46, 0.07, 0.44, fill=CYAN_BRIGHT)
    add_textbox(
        slide, 0.64, 4.52, 7.48, 0.30,
        "SECURITY PERIMETER:  Zero Cloud Raw Media · Ephemeral RAM · Hardware Kill-Switch · Encrypted Local Link · Signed Firmware",
        size=7.9, bold=True, color=WHITE, valign=MSO_ANCHOR.MIDDLE, margin=0
    )
    send_branding_to_front(slide)


def build_slide_10(slide, skel_path):
    """SLIDE 10 — TECHNICAL APPROACH"""
    strip_placeholders_keep_branding(slide, 10)
    add_header(
        slide,
        "Engineering Stack & Methodology  ·  8-Stage Pipeline",
        "TECHNICAL APPROACH",
        "Skeleton-first quantized Edge AI achieving real-time efficiency on $15-class low-power hardware"
    )

    # LEFT VISUAL PANEL: 24-Joint Skeleton Illustration (x=0.48..3.52)
    add_rect(slide, 0.48, 1.14, 3.04, 3.76, fill=WHITE, line=BORDER, line_pt=1.0)
    add_rect(slide, 0.48, 1.14, 3.04, 0.06, fill=CYAN)
    add_pic_fit(slide, skel_path, 0.58, 1.26, 2.84, 1.98)
    add_rect(slide, 0.58, 3.30, 2.84, 1.48, fill=BG_SLATE)
    add_textbox(slide, 0.68, 3.36, 2.66, 0.22, "DATA & EVALUATION STRATEGY", size=8.4, bold=True, color=NAVY, margin=0)
    de_items = [
        ("Dataset: ", "Ego-centric, emotion-labeled sign gestures & custom vocab"),
        ("Evaluation: ", "Planned end-to-end latency, gesture/STT accuracy, thermal & battery profiling, deaf-school trials"),
    ]
    add_bullets(slide, 0.68, 3.60, 2.66, 1.14, de_items, size=8.0, space_after=3, line_spacing=1.10)

    # RIGHT TOP: Technology Stack & Core Algorithms (side-by-side)
    add_rect(slide, 3.72, 1.14, 2.82, 1.62, fill=BG_SLATE, line=BORDER, line_pt=0.9)
    add_textbox(slide, 3.84, 1.22, 2.60, 0.22, "1. TECHNOLOGY STACK", size=8.8, bold=True, color=NAVY, margin=0)
    stack = [
        "Embedded FPV Camera + Local Mic",
        "$15-Class Edge AI SoC (CPU/NPU)",
        "24-Joint Skeleton CV Extractor",
        "Quantized Lite Sign→Speech & STT",
        "Kinetic Prosody + Expressive TTS",
    ]
    add_bullets(slide, 3.84, 1.46, 2.60, 1.26, stack, size=8.3, space_after=3, line_spacing=1.10)

    add_rect(slide, 6.70, 1.14, 2.82, 1.62, fill=BG_CYAN, line=BORDER_CYAN, line_pt=0.9)
    add_textbox(slide, 6.82, 1.22, 2.60, 0.22, "2. CORE ALGORITHMS", size=8.8, bold=True, color=NAVY, margin=0)
    algos = [
        "Ego-centric hand & upper-body tracking",
        "Skeleton-first quantized classification",
        "Motion-physics prosody scoring (speed, intensity, hesitation)",
        "Few-shot custom user gesture tuning",
    ]
    add_bullets(slide, 6.82, 1.46, 2.60, 1.26, algos, size=8.3, space_after=3, line_spacing=1.10)

    # RIGHT BOTTOM: 8-Stage Implementation Methodology (2x4 structured infographic, clear of CSEA)
    add_textbox(slide, 3.72, 2.88, 5.70, 0.22, "3. EIGHT-STAGE IMPLEMENTATION METHODOLOGY",
                size=8.8, bold=True, color=NAVY, margin=0)

    stages = [
        ("01", "Computer Vision", "FPV gesture capture"),
        ("02", "Ego-Centric FPV", "First-person calibration"),
        ("03", "24-Joint Edge AI", "On-device landmarks"),
        ("04", "Sign → Speech", "Lite real-time TTS"),
        ("05", "Speech → Text", "On-device STT engine"),
        ("06", "Kinetic Prosody", "Emotion & intent physics"),
        ("07", "Custom Dataset", "Ego-centric sign corpus"),
        ("08", "Wearable PCB", "Compact cap integration"),
    ]
    for idx, (num, st, sd) in enumerate(stages):
        row = idx // 4
        col = idx % 4
        # Row 2 stops before CSEA (only slightly narrower or shifted left)
        w = 1.38 if row == 0 else 1.10
        gap = 0.09 if row == 0 else 0.06
        x = 3.72 + col * (w + gap)
        y = 3.14 + row * 0.90
        bg = BG_CYAN if num in ("03", "06") else WHITE
        bd = CYAN if num in ("03", "06") else BORDER
        add_rect(slide, x, y, w, 0.78, fill=bg, line=bd, line_pt=1.0 if num in ("03", "06") else 0.8)
        add_rect(slide, x, y, 0.28, 0.22, fill=CYAN if num in ("03", "06") else NAVY)
        add_textbox(slide, x, y + 0.02, 0.28, 0.18, num, size=7.5, bold=True, color=WHITE, align=PP_ALIGN.CENTER, margin=0)
        add_textbox(slide, x + 0.06, y + 0.26, w - 0.10, 0.22, st, size=8.0 if row == 0 else 7.4, bold=True, color=NAVY, margin=0)
        add_textbox(slide, x + 0.06, y + 0.48, w - 0.10, 0.26, sd, size=7.2 if row == 0 else 6.8, color=MUTED, margin=0, line_spacing=1.05)

    send_branding_to_front(slide)


def build_slide_11(slide, chip_path):
    """SLIDE 11 — FEASIBILITY AND VIABILITY"""
    strip_placeholders_keep_branding(slide, 11)
    add_header(
        slide,
        "Engineering Viability & Scale  ·  From Prototype to B2B2C Rollout",
        "FEASIBILITY AND VIABILITY",
        "Built on proven edge primitives, targeted $15 compute efficiency, and structured risk mitigation"
    )

    # LEFT COLUMN: Hardware Module Visual + 3 Feasibility Pillars (x=0.48..3.34)
    add_rect(slide, 0.48, 1.14, 2.86, 3.76, fill=WHITE, line=BORDER, line_pt=1.0)
    add_pic_fit(slide, chip_path, 0.56, 1.20, 2.70, 1.48)
    add_rect(slide, 0.58, 2.74, 2.66, 2.06, fill=BG_SLATE)
    add_textbox(slide, 0.68, 2.80, 2.48, 0.22, "THREE FEASIBILITY PILLARS", size=8.4, bold=True, color=NAVY, margin=0)
    pillars = [
        ("Technical: ", "Established CV, skeleton tracking, quantized Edge AI & STT/TTS."),
        ("Data: ", "Expandable custom ego-centric sign & emotion-labeled dataset."),
        ("Implementation: ", "Modular $15-target edge compute & custom PCB miniaturization."),
    ]
    add_bullets(slide, 0.68, 3.04, 2.48, 1.72, pillars, size=8.1, space_after=4, line_spacing=1.10)

    # RIGHT TOP: Structured Challenges -> Risk Mitigation Matrix
    add_textbox(slide, 3.54, 1.14, 5.95, 0.22, "POTENTIAL CHALLENGES  →  ENGINEERED RISK MITIGATION",
                size=8.8, bold=True, color=NAVY, margin=0)

    tbl_sh = slide.shapes.add_table(4, 2, Inches(3.54), Inches(1.40), Inches(5.98), Inches(1.74))
    tbl = tbl_sh.table
    tbl.columns[0].width = Inches(2.58)
    tbl.columns[1].width = Inches(3.40)

    for c, h in enumerate(["CHALLENGE", "PROPOSED MITIGATION"]):
        cell = tbl.cell(0, c)
        cell.fill.solid(); cell.fill.fore_color.rgb = NAVY
        cell.vertical_anchor = MSO_ANCHOR.MIDDLE
        p = cell.text_frame.paragraphs[0]
        r = p.add_run(); r.text = h; r.font.name = FONT_MAIN; r.font.size = Pt(8.3); r.font.bold = True; r.font.color.rgb = WHITE

    risk_rows = [
        ("Ego-centric lighting & occlusion", "24-joint skeleton landmarks remain invariant to background & lighting"),
        ("Regional sign-language dialects", "Custom sign vocabulary + few-shot user-level gesture tuning"),
        ("Wearable battery & thermals", "Lightweight quantized models on low-power edge silicon"),
    ]
    for r_i, (ch, mit) in enumerate(risk_rows, 1):
        bg = WHITE if r_i % 2 == 1 else BG_SLATE
        for c_i, val in enumerate((ch, mit)):
            cell = tbl.cell(r_i, c_i)
            cell.fill.solid(); cell.fill.fore_color.rgb = bg
            cell.vertical_anchor = MSO_ANCHOR.MIDDLE
            cell.margin_left = Inches(0.08); cell.margin_right = Inches(0.06)
            p = cell.text_frame.paragraphs[0]
            r = p.add_run(); r.text = val
            r.font.name = FONT_MAIN; r.font.size = Pt(8.3)
            r.font.bold = (c_i == 0); r.font.color.rgb = NAVY if c_i == 0 else BODY

    # RIGHT BOTTOM: 4-Stage Scalability Roadmap (stops at x=8.26 to clear CSEA)
    add_textbox(slide, 3.54, 3.28, 4.70, 0.22, "SCALABILITY & DEPLOYMENT ROADMAP",
                size=8.8, bold=True, color=CYAN, margin=0)

    roadmap = [
        ("PHASE 1", "Hardware", "Custom PCB & compact cap integration", NAVY),
        ("PHASE 2", "AI Scale", "Larger sign vocab & dialect datasets", ROYAL),
        ("PHASE 3", "Validation", "Deaf schools, NGOs & rehab trials", CYAN),
        ("PHASE 4", "B2B2C", "Institutions & individual rollout", MIDNIGHT),
    ]
    rx = 3.54
    rw = 1.12
    for i, (ph, rt, rd, rc) in enumerate(roadmap):
        add_rect(slide, rx, 3.54, rw, 1.32, fill=BG_SLATE, line=BORDER, line_pt=0.8)
        add_rect(slide, rx, 3.54, rw, 0.26, fill=rc)
        add_textbox(slide, rx, 3.56, rw, 0.22, ph, size=7.6, bold=True, color=WHITE, align=PP_ALIGN.CENTER, margin=0)
        add_textbox(slide, rx + 0.06, 3.86, rw - 0.12, 0.22, rt, size=8.6, bold=True, color=NAVY, align=PP_ALIGN.CENTER, margin=0)
        add_textbox(slide, rx + 0.06, 4.10, rw - 0.12, 0.70, rd, size=7.6, color=BODY, align=PP_ALIGN.CENTER, margin=0, line_spacing=1.10)
        rx += rw + 0.08
    send_branding_to_front(slide)


def build_slide_12(slide):
    """SLIDE 12 — IMPACT AND BENEFITS"""
    strip_placeholders_keep_branding(slide, 12)
    add_header(
        slide,
        "Human, Societal & Economic Value  ·  Global Accessibility",
        "IMPACT AND BENEFITS",
        "Restoring spontaneous dignity, private healthcare access, and affordable inclusion for 70M+ signers"
    )

    # LEFT: 3-Tier Target Beneficiaries Ladder (x=0.48..4.56)
    add_textbox(slide, 0.48, 1.14, 4.0, 0.22, "TARGET BENEFICIARIES  ·  MULTI-TIER REACH",
                size=8.8, bold=True, color=NAVY, margin=0)

    tiers = [
        ("PRIMARY MARKET", "70M+ Deaf signers, non-verbal individuals, and patients with ALS, cerebral palsy, or stroke-related speech loss.", NAVY, BG_BLUE),
        ("SECONDARY MARKET", "Schools for the deaf, special-education institutions, hospitals, rehabilitation centers, NGOs & disability programs.", ROYAL, BG_SLATE),
        ("TERTIARY MARKET", "Corporate inclusion programs and public-service desks (banks, airports, hospitals) plus multilingual translation.", CYAN, BG_CYAN),
    ]
    ty = 1.42
    for title, desc, accent, bg in tiers:
        add_rect(slide, 0.48, ty, 4.06, 1.04, fill=bg, line=BORDER, line_pt=0.9)
        add_rect(slide, 0.48, ty, 0.09, 1.04, fill=accent)
        add_textbox(slide, 0.68, ty + 0.10, 3.74, 0.22, title, size=9.2, bold=True, color=NAVY, margin=0)
        add_textbox(slide, 0.68, ty + 0.34, 3.74, 0.64, desc, size=8.6, color=BODY, margin=0, line_spacing=1.18)
        ty += 1.16

    # RIGHT TOP: High-Contrast Measurable Benefits KPI Strip (x=4.76..9.52)
    add_rect(slide, 4.76, 1.14, 4.76, 1.24, fill=MIDNIGHT)
    add_rect(slide, 4.76, 1.14, 4.76, 0.06, fill=CYAN_BRIGHT)
    add_textbox(slide, 4.94, 1.26, 4.40, 0.20, "MEASURABLE EXPECTED BENEFITS (DESIGN TARGETS)",
                size=8.2, bold=True, color=CYAN_BRIGHT, margin=0)

    # Metric 1
    add_textbox(slide, 4.94, 1.50, 2.10, 0.42, "$15 vs $1K", size=21, bold=True, color=WHITE, margin=0)
    add_textbox(slide, 4.94, 1.94, 2.10, 0.36, "Target edge-compute cost vs big-tech GPU hardware", size=7.8, color=RGBColor(0xD0, 0xE2, 0xF5), margin=0)
    add_rect(slide, 7.12, 1.54, 0.015, 0.72, fill=STEEL)
    # Metric 2
    add_textbox(slide, 7.26, 1.50, 2.12, 0.42, "100% Local", size=21, bold=True, color=CYAN_BRIGHT, margin=0)
    add_textbox(slide, 7.26, 1.94, 2.12, 0.36, "Zero-cloud raw-media privacy & offline readiness", size=7.8, color=RGBColor(0xD0, 0xE2, 0xF5), margin=0)

    # RIGHT BOTTOM: Immediate, Societal/Economic & Long-Term Impact (clear of CSEA at x=8.26)
    impacts = [
        ("IMMEDIATE IMPACT", "Replaces costly interpreters, handheld tablets, and conspicuous gloves with an invisible cap for spontaneous daily dialogue."),
        ("SOCIETAL & ECONOMIC IMPACT", "Enables confidential hospital/banking interactions, workplace inclusion, and emotional dignity via Kinetic Prosody."),
        ("LONG-TERM POTENTIAL", "Scalable toward multilingual sign-to-speech translation and a B2B2C standard for privacy-first assistive Edge AI."),
    ]
    iy = 2.52
    for idx, (ititle, idesc) in enumerate(impacts):
        w = 4.76 if idx < 2 else 3.52  # Row 3 clears CSEA logo cleanly
        add_rect(slide, 4.76, iy, w, 0.74, fill=WHITE, line=BORDER, line_pt=0.8)
        add_rect(slide, 4.76, iy, 0.06, 0.74, fill=CYAN if idx == 1 else NAVY)
        add_textbox(slide, 4.92, iy + 0.06, w - 0.24, 0.20, ititle, size=8.6, bold=True, color=NAVY, margin=0)
        add_textbox(slide, 4.92, iy + 0.26, w - 0.24, 0.44, idesc, size=8.2, color=BODY, margin=0, line_spacing=1.12)
        iy += 0.82
    send_branding_to_front(slide)


def build_slide_13(slide):
    """SLIDE 13 — RESEARCH AND REFERENCES"""
    strip_placeholders_keep_branding(slide, 13)
    add_header(
        slide,
        "Prior Work, Gaps & Differentiation  ·  Verified Sources",
        "RESEARCH AND REFERENCES",
        "Bridging compute cost, ego-centric data, emotional prosody, and on-device privacy gaps"
    )

    # TOP ROW: 2-column synthesis (Existing Solutions & Research Areas vs. Gaps & Differentiation)
    # Left column: Existing Solutions + Broad Research Foundations
    add_rect(slide, 0.48, 1.14, 4.40, 2.34, fill=BG_SLATE, line=BORDER, line_pt=0.9)
    add_rect(slide, 0.48, 1.14, 4.40, 0.28, fill=NAVY)
    add_textbox(slide, 0.60, 1.17, 4.18, 0.22, "EXISTING SOLUTIONS & RESEARCH FOUNDATIONS",
                size=8.6, bold=True, color=WHITE, margin=0)
    left_items = [
        ("Existing Solutions: ", "Human interpreters, handheld smartphone apps, wired sensor smart gloves, and ~$1,000 cloud/GPU vision systems."),
        ("Skeleton Recognition (Research Area): ", "24-joint hand & upper-body landmark action/sign recognition literature."),
        ("Ego-Centric Vision (Research Area): ", "First-person camera hand-pose estimation and wearable CV studies."),
        ("Edge AI & Affective TTS (Research Area): ", "Quantized low-power neural inference and expressive speech prosody synthesis."),
    ]
    add_bullets(slide, 0.60, 1.48, 4.16, 1.94, left_items, size=8.3, space_after=4, line_spacing=1.12)

    # Right column: Identified Research Gaps -> UNMUTED Differentiation
    add_rect(slide, 5.06, 1.14, 4.46, 2.34, fill=BG_CYAN, line=BORDER_CYAN, line_pt=1.0)
    add_rect(slide, 5.06, 1.14, 4.46, 0.28, fill=CYAN)
    add_textbox(slide, 5.18, 1.17, 4.24, 0.22, "RESEARCH GAPS  →  UNMUTED DIFFERENTIATION",
                size=8.6, bold=True, color=WHITE, margin=0)
    right_items = [
        ("Gap — Cost & Cloud Exposure: ", "Existing vision models need expensive GPUs & cloud video upload → UNMUTED targets $15 offline Edge AI."),
        ("Gap — Ego-Centric Emotion Data: ", "Scarce first-person, emotion-labeled sign datasets → UNMUTED builds a specialized ego-centric dataset."),
        ("Gap — Flat Literal Output: ", "Text-only translation strips human tone → Kinetic Prosody maps motion physics to expressive speech."),
        ("Gap — Assistive Stigma: ", "Conspicuous gloves/tablets → Invisible everyday Smart Cap with hardware kill-switch."),
    ]
    add_bullets(slide, 5.18, 1.48, 4.24, 1.94, right_items, size=8.3, space_after=4, line_spacing=1.12)

    # BOTTOM BAND: Credible Sources & References (stops at x=8.26 to clear CSEA)
    add_rect(slide, 0.48, 3.62, 7.78, 1.32, fill=WHITE, line=NAVY, line_pt=1.0)
    add_rect(slide, 0.48, 3.62, 0.08, 1.32, fill=NAVY)
    add_textbox(slide, 0.68, 3.70, 7.45, 0.22, "CREDIBLE SOURCES & REFERENCE DOMAINS",
                size=8.8, bold=True, color=NAVY, margin=0)
    refs = [
        ("Primary Statistic: ", "World Federation of the Deaf (WFD) & World Health Organization (WHO) — Global Deafness & Sign Language Users (70M+ worldwide)."),
        ("Security Framework: ", "Information Security Education & Awareness (ISEA) — Privacy-by-Design & On-Device Data Minimization Principles."),
        ("Technical Literature Domains: ", "IEEE / CVPR research bodies on Skeleton-Based Sign & Action Recognition, Ego-Centric Hand Pose Estimation, and Quantized Edge AI (broad foundations; specific papers to be cited during prototyping)."),
    ]
    add_bullets(slide, 0.68, 3.94, 7.44, 0.96, refs, size=8.0, space_after=3, line_spacing=1.10)
    send_branding_to_front(slide)


# ---------------------------------------------------------------------------
# Main Build
# ---------------------------------------------------------------------------
def main():
    logo_path = ensure_clean_logo()
    cap_path  = PREP / "smart_cap_navy.jpg"
    skel_path = PREP / "skeleton_24joint.jpg"
    chip_path = PREP / "smart_cap_chip.png"

    prs = Presentation(str(FILE_A))
    assert len(prs.slides) == 14, f"Expected 14 slides in FILE A, got {len(prs.slides)}"

    # Remove Slide 14 (Important Instructions) -> exactly 13 slides
    remove_slide(prs, 13)
    assert len(prs.slides) == 13

    # Slide 1: untouched official HACKZ '26 cover!
    # Slides 2..13: build natively on top of official template slides
    build_slide_2(prs.slides[1], logo_path)
    build_slide_3(prs.slides[2])
    build_slide_4(prs.slides[3])
    build_slide_5(prs.slides[4])
    build_slide_6(prs.slides[5], cap_path, logo_path)
    build_slide_7(prs.slides[6])
    build_slide_8(prs.slides[7])
    build_slide_9(prs.slides[8])
    build_slide_10(prs.slides[9], skel_path)
    build_slide_11(prs.slides[10], chip_path)
    build_slide_12(prs.slides[11])
    build_slide_13(prs.slides[12])

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    prs.save(str(OUT_PPTX))
    print(f"SUCCESS: Saved {OUT_PPTX} ({len(prs.slides)} slides)")


if __name__ == "__main__":
    main()
