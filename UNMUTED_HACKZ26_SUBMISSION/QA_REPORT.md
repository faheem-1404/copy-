# UNMUTED | HACKZ '26 Final Submission — QA Report

## 1. Deliverables
- **Editable PowerPoint**: `UNMUTED_HACKZ26_FINAL.pptx` (13 slides, 10.000 × 5.625 in widescreen 16:9)
- **Visual Review PDF**: `UNMUTED_HACKZ26_PREVIEW.pdf` (exported directly via Microsoft PowerPoint for macOS)
- **Visual QA Renders**: `qa_renders/slide_01.png` – `slide_13.png`
- **Source Files Preserved**: None of the three reference files (FILE A, FILE B, FILE C) were modified or overwritten.

## 2. Template Preservation Confirmation
- **Foundation**: Built directly on top of FILE A (`6ae8b74410837_hackz_ppt_submission_template (1).pptx`) using `python-pptx`, preserving its original Slide Master, 11 Slide Layouts, theme XML, and `10.000 × 5.625 in` dimensions.
- **Slide Count**: **13 slides** (Slide 14 "Important Instructions" removed; Slide 1 official HACKZ '26 cover retained 100% untouched).
- **Official Branding Retained on Slides 2–13**:
  - Top-right `HACKZ` lightning oval logo (untouched)
  - Bottom-right `CSEA` cloud logo (untouched, with content clearance verified on every slide)
  - Bottom navy footer bar (`@HACKZ Idea submission- Template`) and slide numbers `2`–`13` (widened slide-number boxes on Slides 10–13 so two-digit numbers render cleanly on one line)
- **Color Palette**: Strictly uses shades and tints of the official HACKZ template palette (Deep Navy `#002060`, Midnight Navy `#0B1A33`, Royal Blue `#1F497D`, Steel Blue `#4F81BD`, HACKZ Cyan/Teal `#0099B8`/`#38CBDF`, White/Slate tints). No unrelated theme colors introduced.

## 3. Content & Accuracy Validation
- **Core Concept Preserved**: AI-powered Smart Cap for real-time two-way communication (`Sign → Expressive Speech` and `Speech → Live Text`), ego-centric FPV camera, 24-joint skeleton Edge AI, Kinetic Prosody (`Fast/Sharp → Urgent`, `Slow/Smooth → Calm`, `Hesitation → Softer`), custom sign vocabulary, and zero-cloud privacy-first processing.
- **Honest Framing**: No invented benchmarks, accuracy %, latency numbers, certifications, clinical trials, partnerships, funding, or working-prototype claims. The `$15` Edge AI figure is explicitly framed as a design target/proposition.
- **Citations**: WFD / WHO (`70M+` global sign-language users) and ISEA privacy principles are attributed cleanly; broad academic areas (skeleton recognition, ego-centric pose estimation, quantized Edge AI, affective TTS) are explicitly labeled as research domains rather than fabricated paper citations.
- **Editability**: All titles, text blocks, tables, architecture diagrams, arrows, and Kinetic Prosody visual flows are native editable PowerPoint objects.

## 4. Visual QA Summary (Microsoft PowerPoint Render Pass)
All 13 slides were exported via Microsoft PowerPoint and visually inspected:
- **Pass 1 Issues Caught & Fixed**:
  1. Slides 2 & 6: UNMUTED logo had a black background due to PDF soft-mask separation → Fixed by rendering directly from PDF Page 1 at 4× resolution and normalizing to pure white.
  2. Slide 2: Tight gap between intro copy and Core Thesis banner → Fixed with increased vertical spacing.
  3. Slide 3: Bottom line of Team Leader card touched border → Fixed by tightening bullet phrasing and increasing card height.
  4. Slide 4: Last bullet of Section 01 touched divider rule → Fixed with tighter spacing and balanced vertical positioning.
  5. Slide 9: Bottom Security Perimeter banner wrapped to 2 lines → Fixed to a single crisp line.
  6. Global: Disabled default Office shape drop shadows for a cleaner editorial finish.
- **Pass 2 Verification**: Confirmed zero text overflow, zero logo collisions (HACKZ & CSEA), zero awkward email wrapping, and crisp visual hierarchy across all 13 slides.

## 5. Unresolved Items Flagged for Team Confirmation
1. **Missing Team ID (Slide 3)**: Neither FILE B (`unmuted-hackz26.pptx`) nor FILE C (`UNMUTED PITCH DECK.pdf.pdf`) contains the registered HACKZ portal Team ID (FILE B shows `[TEAM ID]`). Kept honestly as `[TEAM ID — PENDING]` on Slide 3 so you can type in your official portal ID before uploading.
2. **Institution Discrepancy (Slide 2 vs. Slide 3 of FILE B)**: FILE B Slide 2 listed `VIT Chennai & Saveetha Engineering College`, whereas FILE B Slide 3 listed `VIT Chennai` for both members (`Adithiaya Murugan K S` and `Faheem Abdullah A`). Resolved conservatively to `VIT Chennai` across Slides 2 and 3; update if a Saveetha Engineering College member should be added.
