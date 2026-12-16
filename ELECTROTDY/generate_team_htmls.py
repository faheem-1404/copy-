#!/usr/bin/env python3
"""
ELECTRODY – Generate Top 1200 Essential Components Dataset & 6 Verification HTML Stations
========================================================================================
1. Curates top 1200 essential, commonly used components (preserves original 800 + next 400).
2. Updates `manual_verification_batches/top_800_essential_components.json` with 1200 components.
3. Creates `manual_verification_batches/top_1200_essential_components.json`.
4. Creates `manual_verification_batches/top_1200_essential_components.csv` for direct Google Sheets import.
5. Generates 6 batch JSON files (200 components each: batch_01_person_01 to batch_06_person_06).
6. Generates 6 premium self-contained HTML stations (team_01_person_01.html to team_06_person_06.html):
   - Full dark glow UI, duplicate analysis, generic stock tags, quick search links.
   - Real-time Google Sheets Live Sync (with Webhook modal & embedded Apps Script).
   - Instant UTF-8 CSV Export for spreadsheet import.
   - Instant JSON Export.
   - LocalStorage auto-save so reviewers never lose their progress on refresh.
"""

import os
import json
import csv
import re
from collections import Counter
import html as htmllib

WORKSPACE_ROOT = os.path.dirname(os.path.abspath(__file__))
CATALOG_PATH   = os.path.join(WORKSPACE_ROOT, "data", "unified_catalog.json")
BATCHES_DIR    = os.path.join(WORKSPACE_ROOT, "manual_verification_batches")
TEAMS_DIR      = os.path.join(BATCHES_DIR, "team_htmls")

os.makedirs(BATCHES_DIR, exist_ok=True)
os.makedirs(TEAMS_DIR, exist_ok=True)

# ── 1. LOAD CATALOG AND ORIGINAL 800 ──────────────────────────────────────────
with open(CATALOG_PATH, encoding="utf-8") as f:
    catalog = json.load(f)

TOP800_FILE = os.path.join(BATCHES_DIR, "top_800_essential_components.json")
orig_800 = []
if os.path.exists(TOP800_FILE):
    with open(TOP800_FILE, encoding="utf-8") as f:
        orig_800 = json.load(f)

orig_ids = [it["id"] for it in orig_800]
orig_id_set = set(orig_ids)

# ── 2. SCORING FUNCTION FOR ESSENTIAL COMPONENTS ──────────────────────────────
SUSPICIOUS_IMAGE_PATTERNS = [
    "ICs.jpg",
    "Integrated_circuit_7400.jpg",
    "placeholder",
    "default",
    "noimage"
]

def is_generic(url):
    if not url:
        return True
    return any(p in url for p in SUSPICIOUS_IMAGE_PATTERNS)

HIGH_VALUE_CATS = {
    "Development Boards & Microcontrollers": 120,
    "Sensors & Transducers": 110,
    "Motors, Drivers & Robotics": 105,
    "Displays & Indicators": 100,
    "Wireless & Communication": 95,
    "Power Supplies & Batteries": 90,
    "Relays & Switching": 85,
    "Prototyping, Tools & Hardware": 80,
    "Kits & Combos": 75,
    "Audio & Sound": 60,
    "Electronic Components & Modules": 40
}

PRIORITY_KEYWORDS = [
    r"\barduino\b", r"\besp32\b", r"\besp8266\b", r"\bnodemcu\b", r"\braspberry\b", r"\bpico\b",
    r"\bstm32\b", r"\b8051\b", r"\batmega\b", r"\bultrasonic\b", r"\bhc-sr04\b", r"\bdht11\b",
    r"\bdht22\b", r"\bpir\b", r"\baccelerometer\b", r"\bmpu6050\b", r"\bgas sensor\b", r"\bmq-\d+\b",
    r"\bldr\b", r"\bsoil moisture\b", r"\brain sensor\b", r"\brfid\b", r"\brc522\b", r"\bgps\b",
    r"\bneo-6m\b", r"\bbluetooth\b", r"\bhc-05\b", r"\bhc-06\b", r"\bnrf24l01\b", r"\blora\b",
    r"\bsim800\b", r"\bgsm\b", r"\boled\b", r"\blcd\b", r"\b16x2\b", r"\b20x4\b", r"\b7 segment\b",
    r"\bmax7219\b", r"\btft\b", r"\bdisplay\b", r"\bservo\b", r"\bsg90\b", r"\bmg995\b", r"\bmg996\b",
    r"\bstepper\b", r"\bnema\b", r"\bbo motor\b", r"\bgear motor\b", r"\bl298n\b", r"\bl293d\b",
    r"\ba4988\b", r"\btb6600\b", r"\bwheel\b", r"\bchassis\b", r"\bbreadboard\b", r"\bjumper wire\b",
    r"\bsoldering\b", r"\bmultimeter\b", r"\b18650\b", r"\btp4056\b", r"\bbms\b", r"\blm2596\b",
    r"\bbuck\b", r"\bboost\b", r"\badapter\b", r"\bne555\b", r"\b555 timer\b", r"\blm358\b",
    r"\blm324\b", r"\b7805\b", r"\b7812\b", r"\blm317\b", r"\buln2003\b", r"\bbc547\b",
    r"\b2n2222\b", r"\birfz44n\b", r"\btip120\b", r"\b1n4007\b", r"\b1n4148\b", r"\bbuzzer\b",
    r"\brelay\b", r"\bpush button\b", r"\btactile\b", r"\bpotentiometer\b", r"\bled\b",
    r"\boptocoupler\b", r"\bpc817\b", r"\bopto\b", r"\bdiode\b", r"\btransistor\b", r"\bmosfet\b",
    r"\bregulator\b", r"\bcapacitor\b", r"\bresistor\b", r"\binductor\b", r"\bswitch\b", r"\bconnector\b",
    r"\bheader\b", r"\bterminal\b", r"\bfuse\b", r"\btransformer\b", r"\bpotentiometer\b", r"\btrimpot\b"
]
compiled_keywords = [re.compile(kw, re.IGNORECASE) for kw in PRIORITY_KEYWORDS]

def score_item(item):
    score = 0
    name = item.get("name", "")
    cat = item.get("category", "")
    source = item.get("source", "")
    score += HIGH_VALUE_CATS.get(cat, 30)
    if source == "Go RoBo":
        score += 50
    for pat in compiled_keywords:
        if pat.search(name):
            score += 25
    if (item.get("price") or 0) > 0:
        score += 10
    if not is_generic(item.get("image", "")):
        score += 15
    return score

cat_map = {c["id"]: c for c in catalog}

# Part 1: Preserve original 800 items in exact sequence
if len(orig_ids) >= 1200:
    top_1200_catalog = [cat_map[tid] for tid in orig_ids[:1200] if tid in cat_map]
else:
    part1_items = [cat_map[tid] for tid in orig_ids[:800] if tid in cat_map]
    part1_id_set = set(it["id"] for it in part1_items)
    remaining = [c for c in catalog if c["id"] not in part1_id_set]
    scored_rem = [(score_item(it), it) for it in remaining]
    scored_rem.sort(key=lambda x: x[0], reverse=True)
    part2_items = [x[1] for x in scored_rem[: 1200 - len(part1_items)]]
    top_1200_catalog = part1_items + part2_items

assert len(top_1200_catalog) == 1200, f"Expected 1200 items, got {len(top_1200_catalog)}"

# Precompute duplicate image counts across all 1200 items
img_counter_1200 = Counter((it.get("image") or "").strip() for it in top_1200_catalog)

# ── 3. BUILD FORMATTED DATASET (1200 ITEMS) ──────────────────────────────────
formatted_1200 = []
for idx, it in enumerate(top_1200_catalog, 1):
    img = (it.get("image") or it.get("verified_image_url") or "").strip()
    v_img = (it.get("verified_image_url") or img).strip()
    status = it.get("status", "pending")
    gen = is_generic(img) if not it.get("status") == "approved" else False
    dup = img_counter_1200.get(img, 1)
    formatted = {
        "global_index": idx,
        "id": it.get("id"),
        "name": it.get("name", "").replace("&#215;", "×").replace("&amp;", "&"),
        "category": it.get("category", ""),
        "price": it.get("price", 0) or 0,
        "source": it.get("source", ""),
        "image_url": img,
        "is_flagged_as_generic": gen,
        "duplicate_count": dup,
        "status": status if status in ["approved", "flagged"] else ("needs_review" if gen else "approved"),
        "verified_image_url": v_img if (not gen or status == "approved") else "",
        "reviewer_notes": "Verified real component image" if status == "approved" else ("Generic IC / Placeholder image detected" if gen else "")
    }
    formatted_1200.append(formatted)

# Save updated top_800_essential_components.json (now containing the 1200 essential components)
with open(TOP800_FILE, "w", encoding="utf-8") as f:
    json.dump(formatted_1200, f, indent=2, ensure_ascii=False)
print(f"✓ Updated {TOP800_FILE} to 1200 components.")

# Save explicit top_1200_essential_components.json
TOP1200_FILE = os.path.join(BATCHES_DIR, "top_1200_essential_components.json")
with open(TOP1200_FILE, "w", encoding="utf-8") as f:
    json.dump(formatted_1200, f, indent=2, ensure_ascii=False)
print(f"✓ Saved {TOP1200_FILE} (1200 components).")

# Save master CSV ready for Google Sheets import
CSV_PATH = os.path.join(BATCHES_DIR, "top_1200_essential_components.csv")
with open(CSV_PATH, "w", encoding="utf-8-sig", newline="") as f:
    writer = csv.writer(f)
    writer.writerow([
        "Global ID", "Batch", "Local ID", "Component ID", "Name",
        "Category", "Price (INR)", "Source", "Original Image",
        "Verified Image", "Status", "Is Generic", "Duplicate Count", "Reviewer Notes"
    ])
    for item in formatted_1200:
        gidx = item["global_index"]
        bnum = ((gidx - 1) // 200) + 1
        lidx = ((gidx - 1) % 200) + 1
        writer.writerow([
            gidx,
            bnum,
            lidx,
            item["id"],
            item["name"],
            item["category"],
            item["price"],
            item["source"],
            item["image_url"],
            item["verified_image_url"],
            item["status"],
            "YES" if item["is_flagged_as_generic"] else "NO",
            item["duplicate_count"],
            item["reviewer_notes"]
        ])
print(f"✓ Saved Master CSV for Google Sheets: {CSV_PATH}")

# ── 4. CREATE 6 BATCH JSON FILES (200 ITEMS EACH) ─────────────────────────────
BATCH_SIZE = 200
NUM_TEAMS  = 6

for b in range(NUM_TEAMS):
    start = b * BATCH_SIZE
    end   = start + BATCH_SIZE
    batch_items = formatted_1200[start:end]
    for bi, item in enumerate(batch_items, 1):
        item["batch_number"] = b + 1
        item["batch_index"]  = bi

    bfn = f"batch_{b+1:02d}_person_{b+1:02d}.json"
    bp  = os.path.join(BATCHES_DIR, bfn)
    with open(bp, "w", encoding="utf-8") as f:
        json.dump({
            "batch_id": b + 1,
            "assigned_person": f"Person {b+1}",
            "total_items": len(batch_items),
            "global_range": f"Items #{start + 1} to #{end}",
            "instructions": "Verify each component photo. Use the HTML station or Google Sheets to verify and apply direct image URLs.",
            "items": batch_items
        }, f, indent=2, ensure_ascii=False)
    print(f"✓ Saved batch JSON {bfn} (Items #{start+1}–#{end})")

# Clean up any old batch files (batch 07 to 10)
for old_b in range(7, 15):
    old_p = os.path.join(BATCHES_DIR, f"batch_{old_b:02d}_person_{old_b:02d}.json")
    if os.path.exists(old_p):
        os.remove(old_p)
        print(f"  Removed obsolete {old_p}")

# ── 5. GOOGLE APPS SCRIPT READY-TO-USE CODE ──────────────────────────────────
APPS_SCRIPT_CODE = """/**
 * ELECTRODY — Google Sheets Verification Sync Web App
 * Paste this into Google Sheets: Extensions > Apps Script
 * Deploy: Deploy > New Deployment > Web app > Execute as: Me > Who has access: Anyone
 */
function doPost(e) {
  var lock = LockService.getScriptLock();
  lock.tryLock(15000);
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sheet = ss.getActiveSheet();
    var data = JSON.parse(e.postData.contents);
    var items = Array.isArray(data) ? data : (data.items || [data]);
    
    // Auto-create bold headers if sheet is empty
    if (sheet.getLastRow() === 0) {
      sheet.appendRow([
        "Global ID", "Batch", "Local ID", "Component ID", "Name",
        "Category", "Price (INR)", "Source", "Original Image",
        "Verified Image", "Status", "Is Generic", "Duplicate Count",
        "Reviewer Notes", "Last Updated"
      ]);
      sheet.getRange(1, 1, 1, 15)
        .setFontWeight("bold")
        .setBackground("#0f172a")
        .setFontColor("#f8fafc");
      sheet.setFrozenRows(1);
    }
    
    // Index existing rows by Global ID (Column 1)
    var lastRow = sheet.getLastRow();
    var idMap = {};
    if (lastRow > 1) {
      var ids = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
      for (var r = 0; r < ids.length; r++) {
        idMap[String(ids[r][0])] = r + 2;
      }
    }
    
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      var gidx = String(it.global_index || it.gidx || "");
      var row = idMap[gidx];
      var rowData = [
        it.global_index || it.gidx || "",
        it.batch || "",
        it.local_index || it.lidx || "",
        it.id || "",
        it.name || "",
        it.category || "",
        it.price || 0,
        it.source || "",
        it.original_image || it.image || "",
        it.verified_image || it.fixed_image || it.image || "",
        it.status || "pending",
        it.is_generic ? "YES" : "NO",
        it.dup_count || 1,
        it.reviewer_notes || "",
        new Date().toISOString()
      ];
      
      if (row) {
        sheet.getRange(row, 1, 1, rowData.length).setValues([rowData]);
      } else {
        sheet.appendRow(rowData);
        idMap[gidx] = sheet.getLastRow();
      }
    }
    
    return ContentService.createTextOutput(JSON.stringify({ status: "success", count: items.length }))
      .setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService.createTextOutput(JSON.stringify({ status: "error", error: err.toString() }))
      .setMimeType(ContentService.MimeType.JSON);
  } finally {
    lock.releaseLock();
  }
}

function doGet(e) {
  return ContentService.createTextOutput(JSON.stringify({ status: "ok", app: "ELECTRODY Verifier Sync" }))
    .setMimeType(ContentService.MimeType.JSON);
}
"""

# Save Google Apps Script code to standalone file for easy user access
with open(os.path.join(BATCHES_DIR, "google_apps_script.js"), "w", encoding="utf-8") as f:
    f.write(APPS_SCRIPT_CODE)
print(f"✓ Saved Google Apps Script to {os.path.join(BATCHES_DIR, 'google_apps_script.js')}")

# ── 6. SHARED CSS FOR THE 6 VERIFICATION STATIONS ─────────────────────────────
SHARED_CSS = """
*,*::before,*::after{box-sizing:border-box;margin:0;padding:0}
:root{
  --bg:#05080f;--bg2:#090d18;--bg3:#0f1623;
  --card:#0e1525;--card2:#141f33;--card3:#192540;
  --b:rgba(255,255,255,.07);--b2:rgba(255,255,255,.13);--b3:rgba(255,255,255,.2);
  --blue:#3b82f6;--blue2:#60a5fa;--blue3:#93c5fd;
  --purple:#8b5cf6;--purple2:#a78bfa;
  --cyan:#06b6d4;--cyan2:#22d3ee;
  --green:#10b981;--green2:#34d399;
  --red:#ef4444;--red2:#f87171;
  --amber:#f59e0b;--amber2:#fbbf24;
  --pink:#ec4899;--rose:#f43f5e;
  --text:#f1f5f9;--text2:#cbd5e1;--muted:#64748b;--muted2:#94a3b8;
  --gblue:rgba(59,130,246,.18);--gpurple:rgba(139,92,246,.15);
  --ggreen:rgba(16,185,129,.18);--gred:rgba(239,68,68,.18);
  --gamber:rgba(245,158,11,.18);--gcyan:rgba(6,182,212,.15);
  --r:14px;--r2:10px;--r3:7px;--r4:5px;
}
html{scroll-behavior:smooth;-webkit-font-smoothing:antialiased}
body{
  font-family:'Plus Jakarta Sans',system-ui,sans-serif;
  background:var(--bg);color:var(--text);
  min-height:100vh;overflow-x:hidden;
}
body::before{
  content:'';position:fixed;inset:0;pointer-events:none;z-index:0;
  background:
    radial-gradient(ellipse 1000px 700px at 5% 0%,rgba(59,130,246,.055) 0%,transparent 65%),
    radial-gradient(ellipse 700px 600px at 95% 100%,rgba(139,92,246,.055) 0%,transparent 65%),
    radial-gradient(ellipse 500px 400px at 50% 55%,rgba(6,182,212,.03) 0%,transparent 60%);
}
body::after{
  content:'';position:fixed;inset:0;pointer-events:none;z-index:0;opacity:.025;
  background-image:linear-gradient(rgba(255,255,255,.5) 1px,transparent 1px),linear-gradient(90deg,rgba(255,255,255,.5) 1px,transparent 1px);
  background-size:40px 40px;
}

/* ─ HEADER ─ */
header{
  position:sticky;top:0;z-index:300;
  background:rgba(5,8,15,.92);backdrop-filter:blur(28px) saturate(200%);
  border-bottom:1px solid var(--b);
}
.hdr{
  max-width:1700px;margin:0 auto;padding:0 2rem;
  display:flex;align-items:center;justify-content:space-between;
  gap:1rem;height:68px;
}
.logo{display:flex;align-items:center;gap:.875rem}
.logo-icon{
  width:40px;height:40px;border-radius:11px;flex-shrink:0;
  background:linear-gradient(135deg,#1d4ed8,#7c3aed);
  display:flex;align-items:center;justify-content:center;
  font-weight:900;font-size:1rem;color:#fff;letter-spacing:-.03em;
  box-shadow:0 0 24px rgba(124,58,237,.5);
}
.logo-text{display:flex;flex-direction:column}
.logo-main{font-size:1.05rem;font-weight:800;letter-spacing:-.03em;
  background:linear-gradient(135deg,#fff,#94a3b8);-webkit-background-clip:text;-webkit-text-fill-color:transparent}
.logo-sub{font-size:.68rem;font-weight:600;color:var(--muted2);letter-spacing:.04em;text-transform:uppercase;margin-top:.05rem}
.team-badge{
  display:flex;align-items:center;gap:.5rem;
  background:linear-gradient(135deg,rgba(59,130,246,.15),rgba(139,92,246,.15));
  border:1px solid rgba(139,92,246,.3);border-radius:9999px;
  padding:.35rem 1rem;font-size:.78rem;font-weight:800;
  letter-spacing:.04em;color:var(--purple2);
  box-shadow:0 0 20px rgba(139,92,246,.2);
}
.hdr-btns{display:flex;align-items:center;gap:.5rem;flex-wrap:wrap}
.hbtn{
  font-family:inherit;font-size:.78rem;font-weight:700;
  padding:.42rem 1rem;border-radius:var(--r3);border:none;cursor:pointer;
  transition:all .2s;display:flex;align-items:center;gap:.35rem;
}
.hbtn-sheet{background:linear-gradient(135deg,#047857,#059669);color:#fff;box-shadow:0 0 16px rgba(5,150,105,.3)}
.hbtn-sheet:hover{transform:translateY(-2px);box-shadow:0 6px 20px rgba(5,150,105,.5)}
.hbtn-csv{background:linear-gradient(135deg,#0284c7,#0369a1);color:#fff}
.hbtn-csv:hover{transform:translateY(-2px);box-shadow:0 6px 20px rgba(2,132,199,.4)}
.hbtn-export{background:rgba(255,255,255,.08);color:var(--text);border:1px solid var(--b2)}
.hbtn-export:hover{background:rgba(255,255,255,.15);transform:translateY(-2px)}
.hbtn-auto{background:linear-gradient(135deg,#7c3aed,#ec4899);color:#fff}
.hbtn-auto:hover{transform:translateY(-2px);box-shadow:0 6px 20px rgba(139,92,246,.4)}
.hbtn-reset{background:rgba(239,68,68,.15);color:var(--red2);border:1px solid rgba(239,68,68,.3)}
.hbtn-reset:hover{background:rgba(239,68,68,.25)}

/* ─ PROGRESS ─ */
.prog-bar-wrap{
  background:rgba(9,13,24,.85);backdrop-filter:blur(16px);
  border-bottom:1px solid var(--b);padding:.6rem 2rem;
  position:sticky;top:68px;z-index:200;
}
.prog-inner{
  max-width:1700px;margin:0 auto;
  display:grid;grid-template-columns:1fr auto auto;align-items:center;gap:1.25rem;
}
.prog-track{height:7px;border-radius:9999px;background:rgba(255,255,255,.06);overflow:hidden}
.prog-fill{
  height:100%;border-radius:9999px;
  background:linear-gradient(90deg,var(--blue),var(--purple),var(--cyan),var(--green));
  background-size:300% 100%;
  animation:progShimmer 3s linear infinite;
  transition:width .4s cubic-bezier(.4,0,.2,1);
  box-shadow:0 0 14px rgba(59,130,246,.6);
}
@keyframes progShimmer{0%{background-position:100% 0}100%{background-position:0% 0}}
.prog-txt{
  font-size:.75rem;font-weight:700;color:var(--muted2);
  font-family:'JetBrains Mono',monospace;white-space:nowrap;
}
.sheet-sync-badge{
  font-size:.72rem;font-weight:700;padding:.25rem .75rem;border-radius:9999px;
  background:rgba(255,255,255,.05);border:1px solid var(--b2);
  display:flex;align-items:center;gap:.35rem;cursor:pointer;transition:all .2s;
}
.sheet-sync-badge.online{background:rgba(16,185,129,.15);border-color:rgba(16,185,129,.4);color:var(--green2)}
.sheet-sync-badge.offline{color:var(--muted2)}
.sheet-sync-badge:hover{transform:scale(1.03)}

/* ─ STATS STRIP ─ */
.stats-wrap{max-width:1700px;margin:1.5rem auto 0;padding:0 2rem}
.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:.875rem}
.stat{
  background:linear-gradient(135deg,var(--card),var(--card2));
  border:1px solid var(--b);border-radius:var(--r);padding:1.1rem 1.25rem;
  position:relative;overflow:hidden;transition:transform .2s,border-color .2s;
}
.stat:hover{transform:translateY(-2px);border-color:var(--b2)}
.stat-ico{font-size:1.6rem;margin-bottom:.35rem;display:block}
.stat-lbl{font-size:.67rem;font-weight:700;text-transform:uppercase;letter-spacing:.09em;color:var(--muted2)}
.stat-val{font-size:2.1rem;font-weight:900;line-height:1;margin-top:.15rem}
.stat-sub{font-size:.68rem;color:var(--muted);margin-top:.3rem}

/* ─ TOOLBAR ─ */
.toolbar-wrap{max-width:1700px;margin:1.25rem auto 0;padding:0 2rem}
.toolbar{display:flex;align-items:center;gap:.55rem;flex-wrap:wrap}
.fpill{
  font-size:.75rem;font-weight:700;padding:.35rem .9rem;border-radius:9999px;
  border:1px solid var(--b2);background:rgba(255,255,255,.04);color:var(--muted2);
  cursor:pointer;transition:all .18s;white-space:nowrap;display:flex;align-items:center;gap:.35rem;
}
.fpill:hover{background:rgba(255,255,255,.09);color:var(--text)}
.fpill.fa{background:var(--blue);color:#fff;border-color:var(--blue);box-shadow:0 0 14px var(--gblue)}
.fpill.fw{background:var(--amber);color:#000;border-color:var(--amber);box-shadow:0 0 14px var(--gamber)}
.fpill.fr{background:var(--red);color:#fff;border-color:var(--red)}
.fpill.fg{background:var(--green);color:#000;border-color:var(--green);box-shadow:0 0 14px var(--ggreen)}
.fpill.fd{background:var(--purple);color:#fff;border-color:var(--purple);box-shadow:0 0 14px var(--gpurple)}
.srchbox{
  margin-left:auto;display:flex;align-items:center;gap:.5rem;
  background:rgba(255,255,255,.04);border:1px solid var(--b2);
  border-radius:9999px;padding:.35rem 1rem;transition:border-color .2s;
}
.srchbox:focus-within{border-color:var(--blue);box-shadow:0 0 0 3px var(--gblue)}
.srchbox input{
  background:none;border:none;outline:none;color:var(--text);
  font-family:inherit;font-size:.82rem;width:210px;
}
.srchbox input::placeholder{color:var(--muted)}

/* ─ GRID ─ */
main{max-width:1700px;margin:1.5rem auto 5rem;padding:0 2rem;position:relative;z-index:1}
#grid{
  display:grid;
  grid-template-columns:repeat(5,minmax(0,1fr));
  gap:1rem;
}
@media(max-width:1450px){#grid{grid-template-columns:repeat(4,minmax(0,1fr))}}
@media(max-width:1150px){#grid{grid-template-columns:repeat(3,minmax(0,1fr))}}
@media(max-width:850px){#grid{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(max-width:550px){#grid{grid-template-columns:1fr}}

/* ─ CARD ─ */
.card{
  background:linear-gradient(145deg,var(--card),var(--card2));
  border:1px solid var(--b);border-radius:var(--r);
  display:flex;flex-direction:column;gap:.8rem;padding:1.15rem;
  transition:transform .22s,border-color .22s,box-shadow .22s;
  position:relative;overflow:hidden;
  animation:fadeUp .4s cubic-bezier(.16,1,.3,1) both;
}
.card:hover{transform:translateY(-4px) scale(1.005);border-color:var(--b3);box-shadow:0 16px 48px rgba(0,0,0,.5)}
.card::before{
  content:'';position:absolute;top:0;left:0;right:0;height:2px;border-radius:var(--r) var(--r) 0 0;
}
.card.c-ok::before{background:linear-gradient(90deg,var(--green),var(--cyan))}
.card.c-flag::before{background:linear-gradient(90deg,var(--red),var(--rose))}
.card.c-dup::before{background:linear-gradient(90deg,var(--purple),var(--pink))}
.card.c-gen::before{background:linear-gradient(90deg,var(--amber),var(--orange))}
.card.c-ok{border-left:3px solid var(--green)}
.card.c-flag{border-left:3px solid var(--red)}
.card.c-gen{border-left:3px solid var(--amber)}
.card.c-dup{border-left:3px solid var(--purple)}
@keyframes fadeUp{from{opacity:0;transform:translateY(16px)}to{opacity:1;transform:translateY(0)}}

/* ─ CARD HEADER ─ */
.chdr{display:flex;justify-content:space-between;align-items:flex-start;gap:.5rem}
.cidx{
  font-family:'JetBrains Mono',monospace;font-size:.67rem;font-weight:600;
  background:rgba(255,255,255,.07);color:var(--muted2);padding:.15rem .45rem;border-radius:4px;
  white-space:nowrap;
}
.badges{display:flex;flex-wrap:wrap;gap:.3rem;justify-content:flex-end}
.bdg{
  font-size:.62rem;font-weight:800;text-transform:uppercase;letter-spacing:.04em;
  padding:.15rem .5rem;border-radius:9999px;white-space:nowrap;display:flex;align-items:center;gap:.2rem;
}
.bdg-ok{background:rgba(16,185,129,.18);color:var(--green2);border:1px solid rgba(16,185,129,.3)}
.bdg-flag{background:rgba(239,68,68,.18);color:var(--red2);border:1px solid rgba(239,68,68,.3)}
.bdg-gen{background:rgba(245,158,11,.18);color:var(--amber2);border:1px solid rgba(245,158,11,.3)}
.bdg-pend{background:rgba(255,255,255,.06);color:var(--muted2);border:1px solid var(--b)}
.bdg-dup{background:rgba(139,92,246,.2);color:var(--purple2);border:1px solid rgba(139,92,246,.35)}
.bdg-uniq{background:rgba(16,185,129,.1);color:var(--green2);border:1px solid rgba(16,185,129,.2)}
.bdg-synced{background:rgba(6,182,212,.18);color:var(--cyan2);border:1px solid rgba(6,182,212,.35)}

/* ─ IMAGE AREA ─ */
.img-box{
  width:100%;height:178px;background:linear-gradient(145deg,#070b14,#0b1120);
  border-radius:var(--r2);border:1px solid rgba(255,255,255,.05);
  display:flex;align-items:center;justify-content:center;overflow:hidden;
  position:relative;cursor:zoom-in;transition:border-color .2s;
}
.img-box:hover{border-color:rgba(255,255,255,.2)}
.img-box img{max-width:88%;max-height:88%;object-fit:contain;transition:transform .35s cubic-bezier(.4,0,.2,1)}
.img-box:hover img{transform:scale(1.12)}
.img-tag{
  position:absolute;font-size:.6rem;font-weight:800;padding:.15rem .45rem;
  border-radius:4px;letter-spacing:.04em;pointer-events:none;
}
.tag-gen{top:7px;left:7px;background:rgba(245,158,11,.92);color:#000}
.tag-dup{top:7px;right:7px;background:rgba(139,92,246,.92);color:#fff}
.tag-broken{
  position:absolute;inset:0;display:none;align-items:center;justify-content:center;
  flex-direction:column;gap:.5rem;color:var(--muted);font-size:.8rem;
}

/* ─ COMPONENT INFO ─ */
.cname{font-size:.92rem;font-weight:700;line-height:1.38;min-height:2.5em;
  display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.cmeta{display:flex;justify-content:space-between;align-items:center;gap:.5rem}
.ccat{
  font-size:.65rem;font-weight:600;padding:.12rem .45rem;border-radius:var(--r4);
  background:rgba(139,92,246,.14);color:var(--purple2);max-width:55%;
  white-space:nowrap;overflow:hidden;text-overflow:ellipsis;
}
.price-box-wrap{
  display:inline-flex;align-items:center;gap:.25rem;
  background:rgba(16,185,129,.12);border:1px solid rgba(16,185,129,.35);
  border-radius:var(--r3);padding:.22rem .5rem;transition:all .2s;
}
.price-box-wrap:focus-within{
  border-color:var(--green);box-shadow:0 0 0 3px var(--ggreen);background:rgba(16,185,129,.22);
}
.price-lbl-txt{font-size:.65rem;font-weight:700;color:var(--muted2);text-transform:uppercase;letter-spacing:.04em}
.price-sym{color:var(--green2);font-weight:900;font-size:.85rem}
.price-inp{
  width:72px;background:transparent;border:none;outline:none;
  color:#fff;font-family:'JetBrains Mono',monospace;font-size:.82rem;font-weight:800;
}
.price-inp.dirty{color:var(--amber2)}

/* ─ DUP ROW ─ */
.dup-row{
  display:flex;align-items:center;gap:.5rem;padding:.45rem .65rem;
  border-radius:var(--r3);font-size:.72rem;font-weight:700;
}
.dup-row.dup-bad{background:rgba(139,92,246,.12);border:1px solid rgba(139,92,246,.25);color:var(--purple2)}
.dup-row.dup-good{background:rgba(16,185,129,.09);border:1px solid rgba(16,185,129,.2);color:var(--green2)}
.dup-check{
  width:18px;height:18px;border-radius:50%;display:inline-flex;align-items:center;
  justify-content:center;font-size:.7rem;flex-shrink:0;font-weight:900;
}
.dup-check.yes{background:var(--green2);color:#000}
.dup-check.no{background:rgba(139,92,246,.8);color:#fff}

/* ─ URL REPLACE ─ */
.url-wrap{display:flex;flex-direction:column;gap:.4rem}
.url-lbl{font-size:.65rem;font-weight:800;text-transform:uppercase;letter-spacing:.07em;color:var(--muted);display:flex;align-items:center;gap:.35rem}
.url-lbl span{display:inline-block;width:6px;height:6px;border-radius:50%;background:var(--cyan);box-shadow:0 0 6px var(--cyan)}
.url-row{display:flex;gap:.4rem;align-items:stretch}
.url-inp{
  flex:1;font-family:'JetBrains Mono',monospace;font-size:.7rem;
  background:rgba(0,0,0,.35);border:1px solid var(--b2);
  border-radius:var(--r3);padding:.42rem .65rem;color:#e2e8f0;
  transition:border-color .2s,box-shadow .2s;
}
.url-inp:focus{outline:none;border-color:var(--blue);box-shadow:0 0 0 3px var(--gblue)}
.url-inp.dirty{border-color:var(--cyan);box-shadow:0 0 0 2px var(--gcyan)}
.url-prev{
  padding:.42rem .65rem;background:rgba(6,182,212,.14);color:var(--cyan2);
  border:1px solid rgba(6,182,212,.3);border-radius:var(--r3);
  font-size:.72rem;font-weight:800;cursor:pointer;white-space:nowrap;
  transition:all .18s;
}
.url-prev:hover{background:rgba(6,182,212,.25);transform:translateY(-1px)}

/* ─ SEARCH LINKS ─ */
.slinks{display:flex;gap:.35rem;flex-wrap:wrap}
.sl{
  font-size:.68rem;font-weight:700;padding:.25rem .55rem;border-radius:var(--r4);
  text-decoration:none;transition:all .18s;border:1px solid transparent;
  display:inline-flex;align-items:center;gap:.25rem;cursor:pointer;
}
.sl-img{background:rgba(59,130,246,.12);color:var(--blue2);border-color:rgba(59,130,246,.25)}
.sl-img:hover{background:rgba(59,130,246,.25);transform:translateY(-1px)}
.sl-shop{background:rgba(245,158,11,.12);color:var(--amber2);border-color:rgba(245,158,11,.25)}
.sl-shop:hover{background:rgba(245,158,11,.25);transform:translateY(-1px)}
.sl-wiki{background:rgba(16,185,129,.12);color:var(--green2);border-color:rgba(16,185,129,.25)}
.sl-wiki:hover{background:rgba(16,185,129,.25);transform:translateY(-1px)}
.sl-goog{background:rgba(139,92,246,.12);color:var(--purple2);border-color:rgba(139,92,246,.25)}
.sl-goog:hover{background:rgba(139,92,246,.25);transform:translateY(-1px)}
.sl-yt{background:rgba(239,68,68,.12);color:var(--red2);border-color:rgba(239,68,68,.25)}
.sl-yt:hover{background:rgba(239,68,68,.25);transform:translateY(-1px)}

/* ─ ACTION BUTTONS ─ */
.cactions{display:grid;grid-template-columns:1fr 1fr;gap:.45rem;margin-top:auto}
.abtn{
  font-family:inherit;padding:.5rem;font-size:.77rem;font-weight:800;
  border-radius:var(--r3);border:1px solid transparent;cursor:pointer;
  display:flex;align-items:center;justify-content:center;gap:.3rem;
  transition:all .15s;
}
.abtn-ok{background:rgba(16,185,129,.12);color:var(--green2);border-color:rgba(16,185,129,.3)}
.abtn-ok:hover{background:rgba(16,185,129,.22)}
.abtn-ok.on{background:var(--green);color:#000;border-color:var(--green);box-shadow:0 0 16px var(--ggreen)}
.abtn-bad{background:rgba(239,68,68,.12);color:var(--red2);border-color:rgba(239,68,68,.3)}
.abtn-bad:hover{background:rgba(239,68,68,.22)}
.abtn-bad.on{background:var(--red);color:#fff;border-color:var(--red);box-shadow:0 0 14px var(--gred)}
.abtn-fix{grid-column:1/-1;background:rgba(6,182,212,.12);color:var(--cyan2);border-color:rgba(6,182,212,.3)}
.abtn-fix:hover{background:rgba(6,182,212,.22)}

/* ─ ZOOM MODAL ─ */
#zoom{
  position:fixed;inset:0;background:rgba(0,0,0,.94);z-index:9999;
  display:flex;align-items:center;justify-content:center;
  cursor:zoom-out;opacity:0;pointer-events:none;
  transition:opacity .25s;backdrop-filter:blur(12px);
}
#zoom.on{opacity:1;pointer-events:all}
#zoom img{max-width:90vw;max-height:90vh;object-fit:contain;border-radius:12px;box-shadow:0 0 80px rgba(0,0,0,.8)}

/* ─ GOOGLE SHEETS MODAL ─ */
.modal-backdrop{
  position:fixed;inset:0;background:rgba(0,0,0,.85);z-index:9000;
  display:flex;align-items:center;justify-content:center;padding:1.5rem;
  opacity:0;pointer-events:none;transition:opacity .25s;backdrop-filter:blur(10px);
}
.modal-backdrop.on{opacity:1;pointer-events:all}
.modal-box{
  background:linear-gradient(145deg,#0d1527,#131e38);
  border:1px solid rgba(255,255,255,.12);border-radius:18px;
  max-width:760px;width:100%;max-height:90vh;overflow-y:auto;
  box-shadow:0 24px 70px rgba(0,0,0,.8);display:flex;flex-direction:column;gap:1.25rem;padding:2rem;
}
.mhdr{display:flex;justify-content:space-between;align-items:center}
.mtitle{font-size:1.25rem;font-weight:800;color:#fff;display:flex;align-items:center;gap:.5rem}
.mclose{background:none;border:none;color:var(--muted2);font-size:1.6rem;cursor:pointer;transition:color .2s}
.mclose:hover{color:#fff}
.minfo{font-size:.84rem;color:var(--text2);line-height:1.6}
.fg{display:flex;flex-direction:column;gap:.4rem}
.fg label{font-size:.78rem;font-weight:700;color:var(--muted2);text-transform:uppercase;letter-spacing:.05em}
.inp-row{display:flex;gap:.5rem}
.minp{
  flex:1;background:rgba(0,0,0,.45);border:1px solid var(--b2);border-radius:var(--r3);
  padding:.55rem .9rem;color:#fff;font-family:'JetBrains Mono',monospace;font-size:.8rem;
}
.minp:focus{outline:none;border-color:var(--blue);box-shadow:0 0 0 3px var(--gblue)}
.mbtn{
  font-family:inherit;font-size:.82rem;font-weight:700;padding:.55rem 1.15rem;
  border-radius:var(--r3);border:none;cursor:pointer;transition:all .18s;
  display:inline-flex;align-items:center;justify-content:center;gap:.4rem;
}
.mbtn-save{background:var(--blue);color:#fff}
.mbtn-save:hover{background:var(--blue2)}
.mbtn-sync{background:linear-gradient(135deg,#10b981,#059669);color:#fff}
.mbtn-sync:hover{transform:translateY(-1px);box-shadow:0 4px 16px rgba(16,185,129,.4)}
.mbtn-test{background:rgba(255,255,255,.08);color:var(--text);border:1px solid var(--b2)}
.mbtn-test:hover{background:rgba(255,255,255,.15)}
.fg-toggle{
  display:flex;align-items:center;justify-content:space-between;gap:1rem;
  background:rgba(255,255,255,.03);border:1px solid var(--b);border-radius:var(--r2);padding:.75rem 1rem;
}
.toggle-lbl{display:flex;align-items:center;gap:.5rem;cursor:pointer;font-size:.82rem;font-weight:700}
.status-indicator{font-size:.78rem;font-weight:800;color:var(--muted2);font-family:'JetBrains Mono',monospace}
.status-indicator.connected{color:var(--green2)}
.m-actions{display:flex;gap:.75rem;flex-wrap:wrap}
.m-script-box{
  background:rgba(0,0,0,.5);border:1px solid var(--b);border-radius:var(--r2);padding:1rem;
  display:flex;flex-direction:column;gap:.6rem;
}
.s-hdr{display:flex;justify-content:space-between;align-items:center;font-size:.76rem;font-weight:700;color:var(--muted2)}
.s-copy{
  background:rgba(59,130,246,.15);border:1px solid rgba(59,130,246,.3);color:var(--blue2);
  padding:.25rem .6rem;border-radius:var(--r4);cursor:pointer;font-size:.72rem;font-weight:700;
}
.s-copy:hover{background:rgba(59,130,246,.3)}
.m-script-box pre{
  max-height:180px;overflow-y:auto;background:rgba(0,0,0,.6);border-radius:var(--r3);padding:.75rem;
  font-family:'JetBrains Mono',monospace;font-size:.72rem;color:#cbd5e1;line-height:1.5;
}

/* ─ TOAST ─ */
#toast{
  position:fixed;bottom:1.5rem;right:1.5rem;z-index:9998;
  background:var(--card3);border:1px solid var(--b2);border-radius:var(--r2);
  padding:.75rem 1.25rem;font-size:.85rem;font-weight:700;max-width:380px;
  transform:translateY(80px);opacity:0;transition:all .3s cubic-bezier(.16,1,.3,1);
  box-shadow:0 12px 48px rgba(0,0,0,.6);display:flex;align-items:center;gap:.6rem;
}
#toast.show{transform:translateY(0);opacity:1}

/* ─ EMPTY STATE ─ */
.empty{grid-column:1/-1;text-align:center;padding:5rem 2rem;color:var(--muted)}
.empty-ico{font-size:3.5rem;display:block;margin-bottom:1rem}
.empty-txt{font-size:1.1rem;font-weight:600}

/* ─ INSTRUCTIONS BANNER ─ */
.instr{max-width:1700px;margin:1.25rem auto 0;padding:0 2rem}
.instr-inner{
  background:linear-gradient(135deg,rgba(59,130,246,.08),rgba(139,92,246,.08));
  border:1px dashed rgba(139,92,246,.3);border-radius:var(--r);
  padding:1rem 1.5rem;font-size:.82rem;line-height:1.65;color:var(--text2);
}
.instr-inner strong{color:var(--text)}

@media(max-width:768px){
  .hdr{padding:0 1rem;height:auto;padding-top:.75rem;padding-bottom:.75rem;flex-wrap:wrap}
  .stats-wrap,.toolbar-wrap,.instr,main{padding:0 1rem}
  #grid{grid-template-columns:1fr}
  .srchbox input{width:130px}
}
"""

# ── 7. JAVASCRIPT LOGIC FOR THE 6 VERIFICATION STATIONS ───────────────────────
JS_LOGIC = """
let db = DATA.map(d => ({...d}));
let curFilter = 'all', curSearch = '';
const SUSPICIOUS = ['ICs.jpg','Integrated_circuit_7400.jpg','placeholder','default','noimage'];

function isGen(url){ return !url || SUSPICIOUS.some(p => url.includes(p)); }
function esc(s){ return String(s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }
function catEmoji(c){
  const m={'Development Boards & Microcontrollers':'🖥️','Sensors & Transducers':'📡',
    'Motors, Drivers & Robotics':'⚙️','Displays & Indicators':'💡','Wireless & Communication':'📶',
    'Power Supplies & Batteries':'🔋','Relays & Switching':'🔌','Prototyping, Tools & Hardware':'🔧',
    'Kits & Combos':'📦','Audio & Sound':'🔊','Electronic Components & Modules':'⚡'};
  return (m[c]||'🔩')+' '+c;
}

// ── Restore local progress from localStorage ──
function loadSavedProgress(){
  try {
    const saved = localStorage.getItem('electrody_team_' + TEAM_NUM + '_reviews');
    if (saved) {
      const map = JSON.parse(saved);
      db.forEach(it => {
        if (map[it.gidx]) {
          Object.assign(it, map[it.gidx]);
        }
      });
    }
  } catch(e) {}
}

function saveLocalProgress(){
  try {
    const map = {};
    db.forEach(it => {
      if (it.status !== 'pending' || it.fixed_image !== it.image || it.synced || it.price !== it.orig_price) {
        map[it.gidx] = {
          status: it.status,
          fixed_image: it.fixed_image,
          price: it.price,
          is_generic: it.is_generic,
          synced: it.synced
        };
      }
    });
    localStorage.setItem('electrody_team_' + TEAM_NUM + '_reviews', JSON.stringify(map));
  } catch(e) {}
}

function visible(){
  return db.filter(it => {
    const ms = curSearch && !it.name.toLowerCase().includes(curSearch.toLowerCase());
    if(ms) return false;
    if(curFilter==='all') return true;
    if(curFilter==='gen') return it.is_generic && it.status!=='approved';
    if(curFilter==='dup') return it.dup_count > 1;
    if(curFilter==='pending') return it.status!=='approved' && it.status!=='flagged';
    if(curFilter==='approved') return it.status==='approved';
    if(curFilter==='flagged') return it.status==='flagged';
    return true;
  });
}

function render(){
  const items = visible();
  const g = document.getElementById('grid');
  if(!items.length){
    g.innerHTML = '<div class="empty"><span class="empty-ico">🔍</span><div class="empty-txt">No components match.</div></div>';
    return;
  }
  g.innerHTML = items.map((it, i) => {
    const img    = it.fixed_image || it.image || '';
    const isDup  = it.dup_count > 1;
    const isGen2 = it.is_generic;
    const st     = it.status;

    let cc = '';
    if(st==='approved') cc='c-ok';
    else if(st==='flagged') cc='c-flag';
    else if(isGen2) cc='c-gen';
    else if(isDup) cc='c-dup';

    let sbdg = '';
    if(st==='approved') sbdg='<span class="bdg bdg-ok">✓ Approved</span>';
    else if(st==='flagged') sbdg='<span class="bdg bdg-flag">✗ Flagged</span>';
    else if(isGen2) sbdg='<span class="bdg bdg-gen">⚠ Generic</span>';
    else sbdg='<span class="bdg bdg-pend">Pending</span>';

    let dbdg = isDup ? `<span class="bdg bdg-dup">⊗ ${it.dup_count}× DUP</span>` : '<span class="bdg bdg-uniq">✔ Unique</span>';
    let syncBdg = it.synced ? '<span class="bdg bdg-synced">☁ Synced</span>' : '';

    let dupRow = '';
    if(isDup){
      dupRow = `<div class="dup-row dup-bad">
        <span class="dup-check no">✕</span>
        <span>Image shared by <strong>${it.dup_count}</strong> items — needs unique photo</span>
      </div>`;
    } else {
      dupRow = `<div class="dup-row dup-good">
        <span class="dup-check yes">✓</span>
        <span>Image is unique to this component</span>
      </div>`;
    }

    const qEnc  = encodeURIComponent(it.name + ' ' + it.category + ' electronics');
    const delay = Math.min(i * 0.02, 1.2).toFixed(3);

    let imgSrc = img;
    if (img.startsWith('/images/products/')) {
      imgSrc = '../../images/products/' + img.split('/').pop();
    }

    return `
<div class="card ${cc}" id="crd-${it.gidx}" style="animation-delay:${delay}s">
  <div class="chdr">
    <span class="cidx">#${it.lidx} &middot; G#${it.gidx}</span>
    <div class="badges" id="bdgs-${it.gidx}">${sbdg}${dbdg}${syncBdg}</div>
  </div>

  <div class="img-box" onclick="openZoom('${esc(imgSrc)}')">
    ${isGen2 ? '<div class="img-tag tag-gen">⚠ GENERIC STOCK</div>' : ''}
    ${isDup ? `<div class="img-tag tag-dup">×${it.dup_count} SHARED</div>` : ''}
    <img src="${esc(imgSrc)}" id="cimg-${it.gidx}" alt="${esc(it.name)}" referrerpolicy="no-referrer" loading="lazy" onerror="imgErr(${it.gidx})">
    <div class="tag-broken" id="ierr-${it.gidx}"><span>🔴 Broken Image</span></div>
  </div>

  ${dupRow}

  <div class="cname" title="${esc(it.name)}">${esc(it.name)}</div>
  <div class="cmeta">
    <span class="ccat">${catEmoji(it.category)}</span>
    <div class="price-box-wrap" title="Edit Price in ₹">
      <span class="price-lbl-txt">Price:</span>
      <span class="price-sym">₹</span>
      <input type="number" class="price-inp" id="price-${it.gidx}"
        value="${it.price || 0}" min="0" step="1" placeholder="0"
        onchange="priceChange(${it.gidx}, this.value)"
        oninput="this.classList.add('dirty')">
    </div>
  </div>

  <div class="url-wrap">
    <div class="url-lbl"><span></span> Replace Image URL:</div>
    <div class="url-row">
      <input type="text" class="url-inp" id="url-${it.gidx}"
        value="${esc(img)}"
        placeholder="Paste genuine image URL…"
        onchange="urlChange(${it.gidx}, this.value)"
        oninput="this.classList.add('dirty')">
      <button class="url-prev" onclick="previewUrl(${it.gidx})">👁 Preview</button>
    </div>
  </div>

  <div class="slinks">
    <a class="sl sl-img" href="https://www.google.com/search?tbm=isch&q=${qEnc}" target="_blank" rel="noopener">🖼 Google Img</a>
    <a class="sl sl-shop" href="https://www.google.com/search?q=${qEnc}+site:robu.in+OR+site:quartzcomponents.com+OR+site:rhydolabz.com+OR+site:evelta.com" target="_blank" rel="noopener">🛒 Shop</a>
    <a class="sl sl-wiki" href="https://en.wikipedia.org/w/index.php?search=${encodeURIComponent(it.name)}" target="_blank" rel="noopener">📖 Wiki</a>
    <a class="sl sl-goog" href="https://www.google.com/search?q=${qEnc}" target="_blank" rel="noopener">🔍 Web</a>
    <a class="sl sl-yt" href="https://www.youtube.com/results?search_query=${qEnc}" target="_blank" rel="noopener">▶ YT</a>
  </div>

  <div class="cactions">
    <button class="abtn abtn-ok${st==='approved'?' on':''}" id="bok-${it.gidx}" onclick="doApprove(${it.gidx})">✓ Approve</button>
    <button class="abtn abtn-bad${st==='flagged'?' on':''}" id="bbad-${it.gidx}" onclick="doFlag(${it.gidx})">⚑ Flag Bad</button>
    <button class="abtn abtn-fix" onclick="doApproveWithUrl(${it.gidx})">🔗 Apply URL & Approve</button>
  </div>
</div>`;
  }).join('');
  updateStats();
}

function imgErr(idx){
  const img = document.getElementById('cimg-' + idx);
  const err = document.getElementById('ierr-' + idx);
  if(img) {
    const src = img.getAttribute('src') || '';
    if(src.includes('images/products/') && !img.dataset.retried){
      img.dataset.retried = '1';
      const fname = src.split('/').pop();
      img.src = 'https://raw.githubusercontent.com/AmazeContinuityProjects/GoRoboOld/main/public/images/products/' + fname;
      return;
    }
    img.style.display = 'none';
  }
  if(err) err.style.display = 'flex';
}

function updateStats(){
  const ok   = db.filter(d => d.status === 'approved').length;
  const flag = db.filter(d => d.status === 'flagged').length;
  const gen  = db.filter(d => d.is_generic && d.status !== 'approved').length;
  const dup  = db.filter(d => d.dup_count > 1).length;
  const rem  = db.filter(d => d.status !== 'approved').length;
  ss('sOk', ok); ss('sFlag', flag); ss('sGen', gen); ss('sDup', dup); ss('sRem', rem);
  const pct = Math.round(ok / db.length * 100);
  const pf = document.getElementById('pFill');
  if(pf) pf.style.width = pct + '%';
  const pt = document.getElementById('pTxt');
  if(pt) pt.textContent = `${ok} / ${db.length} reviewed (${pct}%)`;
}
function ss(id, v){ const el = document.getElementById(id); if(el) el.textContent = v; }

function doApprove(idx){
  const it = db.find(d => d.gidx === idx); if(!it) return;
  const pinp = document.getElementById('price-' + idx);
  if(pinp){ it.price = parseFloat(pinp.value) || 0; }
  it.status = 'approved'; it.is_generic = false;
  saveLocalProgress();
  refreshCard(idx);
  toast('✅ Approved: ' + it.name.substring(0, 36));
  triggerAutoSync(it);
}

function doFlag(idx){
  const it = db.find(d => d.gidx === idx); if(!it) return;
  const pinp = document.getElementById('price-' + idx);
  if(pinp){ it.price = parseFloat(pinp.value) || 0; }
  it.status = 'flagged';
  saveLocalProgress();
  refreshCard(idx);
  toast('🔴 Flagged: ' + it.name.substring(0, 36));
  triggerAutoSync(it);
}

function doApproveWithUrl(idx){
  const it = db.find(d => d.gidx === idx); if(!it) return;
  const pinp = document.getElementById('price-' + idx);
  if(pinp){ it.price = parseFloat(pinp.value) || 0; }
  const u = (document.getElementById('url-' + idx) || {}).value || '';
  if(!u.trim()) return toast('⚠️ Paste a valid image URL first!');
  it.fixed_image = u.trim();
  it.status = 'approved';
  it.is_generic = false;
  const img = document.getElementById('cimg-' + idx);
  if(img){ img.style.display = ''; img.src = u.trim(); }
  saveLocalProgress();
  refreshCard(idx);
  toast('🔗 Image URL & Price applied & approved!');
  triggerAutoSync(it);
}

function priceChange(idx, v){
  const it = db.find(d => d.gidx === idx);
  if(!it) return;
  const p = parseFloat(v) || 0;
  it.price = p;
  saveLocalProgress();
  toast(`💰 Price updated to ₹${p}`);
  triggerAutoSync(it);
}

function urlChange(idx, v){
  const it = db.find(d => d.gidx === idx);
  if(it){ it.fixed_image = v.trim(); saveLocalProgress(); }
}

function previewUrl(idx){
  const it = db.find(d => d.gidx === idx); if(!it) return;
  const u = (document.getElementById('url-' + idx) || {}).value || '';
  it.fixed_image = u.trim();
  const img = document.getElementById('cimg-' + idx);
  if(img){ img.style.display = ''; img.src = u.trim(); }
  const err = document.getElementById('ierr-' + idx);
  if(err) err.style.display = 'none';
  toast('👁 Image preview updated');
}

function refreshCard(idx){
  const card = document.getElementById('crd-' + idx); if(!card) return;
  const it = db.find(d => d.gidx === idx); if(!it) return;
  const isDup = it.dup_count > 1;

  let cc = '';
  let sbdg = '';
  if(it.status === 'approved'){ cc = 'c-ok'; sbdg = '<span class="bdg bdg-ok">✓ Approved</span>'; }
  else if(it.status === 'flagged'){ cc = 'c-flag'; sbdg = '<span class="bdg bdg-flag">✗ Flagged</span>'; }
  else if(it.is_generic){ cc = 'c-gen'; sbdg = '<span class="bdg bdg-gen">⚠ Generic</span>'; }
  else sbdg = '<span class="bdg bdg-pend">Pending</span>';

  const dbdg = isDup ? `<span class="bdg bdg-dup">⊗ ${it.dup_count}× DUP</span>` : '<span class="bdg bdg-uniq">✔ Unique</span>';
  const syncBdg = it.synced ? '<span class="bdg bdg-synced">☁ Synced</span>' : '';

  card.className = 'card ' + cc;
  const bdgs = document.getElementById('bdgs-' + idx);
  if(bdgs) bdgs.innerHTML = sbdg + dbdg + syncBdg;
  const bok = document.getElementById('bok-' + idx);
  if(bok) bok.className = 'abtn abtn-ok' + (it.status === 'approved' ? ' on' : '');
  const bbad = document.getElementById('bbad-' + idx);
  if(bbad) bbad.className = 'abtn abtn-bad' + (it.status === 'flagged' ? ' on' : '');
  updateStats();
}

function autoFlag(){
  let n = 0;
  db.forEach(it => {
    if(it.status === 'approved') return;
    if(isGen(it.image)){ it.status = 'flagged'; it.is_generic = true; n++; }
  });
  saveLocalProgress();
  render();
  toast(`⚡ Auto-flagged ${n} generic placeholder images`);
}

function resetAll(){
  if(!confirm('Reset all decisions in this batch to initial state?')) return;
  localStorage.removeItem('electrody_team_' + TEAM_NUM + '_reviews');
  db.forEach(it => {
    it.status = it.orig_status;
    it.is_generic = it.orig_gen;
    it.fixed_image = it.image;
    it.price = it.orig_price;
    it.synced = false;
  });
  render();
  toast('🔄 Reset all cards to initial state');
}

function applyFilter(f, btn){
  curFilter = f;
  document.querySelectorAll('.fpill').forEach(b => b.className = 'fpill');
  if(btn){
    const cls = {all:'fa', gen:'fw', flagged:'fr', approved:'fg', dup:'fd', pending:'fa'}[f] || 'fa';
    btn.classList.add(cls);
  }
  render();
}

function applySearch(){
  curSearch = document.getElementById('sinp').value;
  render();
}

// ── EXPORT TO CSV (FOR SPREADSHEETS) ──
function exportCSV(){
  const headers = ['Global ID', 'Batch', 'Local ID', 'Component ID', 'Name', 'Category', 'Price (INR)', 'Source', 'Original Image', 'Verified Image', 'Status', 'Is Generic', 'Duplicate Count', 'Review Timestamp'];
  const rows = db.map(it => [
    it.gidx,
    TEAM_NUM,
    it.lidx,
    `"${(it.id||'').replace(/"/g, '""')}"`,
    `"${(it.name||'').replace(/"/g, '""')}"`,
    `"${(it.category||'').replace(/"/g, '""')}"`,
    it.price || 0,
    `"${(it.source||'').replace(/"/g, '""')}"`,
    `"${(it.image||'').replace(/"/g, '""')}"`,
    `"${(it.fixed_image||it.image||'').replace(/"/g, '""')}"`,
    it.status,
    it.is_generic ? 'YES' : 'NO',
    it.dup_count,
    new Date().toISOString()
  ]);
  const csvContent = '\\uFEFF' + [headers.join(','), ...rows.map(r => r.join(','))].join('\\r\\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `team_${String(TEAM_NUM).padStart(2,'0')}_verified.csv`;
  a.click();
  a.remove();
  toast('📊 Exported CSV for Google Sheets / Excel!');
}

// ── EXPORT TO JSON ──
function exportJSON(){
  const out = db.map(it => ({
    global_idx: it.gidx,
    local_idx: it.lidx,
    id: it.id,
    name: it.name,
    category: it.category,
    price: it.price,
    source: it.source,
    original_image: it.image,
    verified_image: it.fixed_image || it.image,
    status: it.status,
    is_generic: it.is_generic,
    is_duplicate: it.dup_count > 1,
    dup_count: it.dup_count
  }));
  const blob = new Blob([JSON.stringify(out, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = TEAM_FILENAME;
  a.click();
  a.remove();
  toast('⬇ Exported ' + TEAM_FILENAME);
}

// ── GOOGLE SHEETS LIVE SYNC ──
const DEFAULT_GS_URL = 'https://script.google.com/macros/s/AKfycbxYSEsVgpRDMeeoVmFF9SR6peJfbtxKpKcfxHXpwCpIUWnP1aDukSviQ8VUP4wnO91QZA/exec';

function getGsUrl(){
  return (localStorage.getItem('electrody_gs_url') || DEFAULT_GS_URL).trim();
}
function isGsAuto(){
  const s = localStorage.getItem('electrody_gs_auto');
  return s === null ? true : s === 'true';
}

function openSheetModal(){
  const m = document.getElementById('gsModal');
  document.getElementById('gsUrlInput').value = getGsUrl();
  document.getElementById('gsAutoToggle').checked = isGsAuto();
  updateModalStatus();
  m.classList.add('on');
}
function closeGsModal(e){
  if(e && e.target !== document.getElementById('gsModal') && !e.target.classList.contains('mclose')) return;
  document.getElementById('gsModal').classList.remove('on');
}

function saveGsUrl(){
  const u = (document.getElementById('gsUrlInput').value || '').trim();
  localStorage.setItem('electrody_gs_url', u);
  updateModalStatus();
  toast(u ? '✅ Google Apps Script URL saved!' : 'URL cleared.');
}

function toggleGsAuto(val){
  localStorage.setItem('electrody_gs_auto', val ? 'true' : 'false');
  toast(val ? '⚡ Live auto-sync enabled!' : 'Auto-sync turned off.');
}

function updateModalStatus(){
  const u = getGsUrl();
  const ind = document.getElementById('gsStatusInd');
  const badge = document.getElementById('sheetSyncBadge');
  if(u){
    if(ind){ ind.textContent = '● Connected to Sheet'; ind.className = 'status-indicator connected'; }
    if(badge){ badge.innerHTML = '● Google Sheet: Connected'; badge.className = 'sheet-sync-badge online'; }
  } else {
    if(ind){ ind.textContent = '○ Not Connected'; ind.className = 'status-indicator'; }
    if(badge){ badge.innerHTML = '○ Google Sheet: Not Linked'; badge.className = 'sheet-sync-badge offline'; }
  }
}

function triggerAutoSync(item){
  if(!isGsAuto()) return;
  const u = getGsUrl();
  if(!u) return;
  syncItemToSheet(item, false);
}

function syncItemToSheet(it, notify=true){
  const u = getGsUrl();
  if(!u){
    if(notify) toast('⚠️ Please enter Google Apps Script URL in settings first!');
    return;
  }
  const payload = {
    global_index: it.gidx,
    batch: TEAM_NUM,
    local_index: it.lidx,
    id: it.id,
    name: it.name,
    category: it.category,
    price: it.price,
    source: it.source,
    original_image: it.image,
    verified_image: it.fixed_image || it.image,
    status: it.status,
    is_generic: it.is_generic,
    dup_count: it.dup_count,
    reviewer_notes: it.reviewer_notes || ''
  };

  fetch(u, {
    method: 'POST',
    mode: 'no-cors',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  }).then(() => {
    it.synced = true;
    saveLocalProgress();
    refreshCard(it.gidx);
    if(notify) toast('☁️ Synced to Google Sheet!');
  }).catch(e => {
    console.error(e);
    if(notify) toast('❌ Sheet sync error: ' + e.message);
  });
}

function syncAllToSheet(){
  const u = getGsUrl();
  if(!u) return toast('⚠️ Please set your Google Apps Script URL first!');
  const reviewed = db.filter(d => d.status !== 'pending' || d.fixed_image !== d.image);
  const targets = reviewed.length ? reviewed : db;
  toast(`🚀 Syncing ${targets.length} items to Google Sheet...`);

  const payload = targets.map(it => ({
    global_index: it.gidx,
    batch: TEAM_NUM,
    local_index: it.lidx,
    id: it.id,
    name: it.name,
    category: it.category,
    price: it.price,
    source: it.source,
    original_image: it.image,
    verified_image: it.fixed_image || it.image,
    status: it.status,
    is_generic: it.is_generic,
    dup_count: it.dup_count,
    reviewer_notes: it.reviewer_notes || ''
  }));

  fetch(u, {
    method: 'POST',
    mode: 'no-cors',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  }).then(() => {
    targets.forEach(it => it.synced = true);
    saveLocalProgress();
    render();
    toast(`✅ All ${targets.length} items synced to Google Sheet!`);
  }).catch(e => {
    toast('❌ Sync error: ' + e.message);
  });
}

function testSheetConnection(){
  const u = getGsUrl();
  if(!u) return toast('⚠️ Enter a Web App URL first!');
  toast('Connecting to Google Apps Script...');
  fetch(u, { method: 'POST', mode: 'no-cors', body: JSON.stringify({ action: 'ping' }) })
    .then(() => toast('✅ Connection test sent successfully!'))
    .catch(e => toast('❌ Failed: ' + e.message));
}

function copyScriptCode(){
  const txt = document.getElementById('scriptCodeText').innerText;
  navigator.clipboard.writeText(txt).then(() => {
    toast('📋 Apps Script code copied to clipboard!');
  });
}

function openZoom(src){
  const m = document.getElementById('zoom');
  document.getElementById('zimg').src = src;
  m.classList.add('on');
}
function closeZoom(){
  document.getElementById('zoom').classList.remove('on');
}

let _tt;
function toast(msg){
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(_tt);
  _tt = setTimeout(() => t.classList.remove('show'), 2600);
}

// ── INITIALIZE ──
loadSavedProgress();
render();
updateModalStatus();
"""

# ── 8. HTML PAGE TEMPLATE GENERATOR ──────────────────────────────────────────
def make_html(team_num, items, global_start, img_counter_all):
    n     = len(items)
    g_end = global_start + n - 1
    gen_c = sum(1 for it in items if is_generic(it.get("image_url", "")))
    dup_c = sum(1 for it in items if img_counter_all.get(it.get("image_url", ""), 1) > 1)
    fn    = f"team_{team_num:02d}_verified.json"

    data = []
    for i, it in enumerate(items):
        img = (it.get("image_url") or "").strip()
        nm  = it.get("name", "")
        cat = it.get("category", "")
        gen = it.get("is_flagged_as_generic", False)
        dc  = it.get("duplicate_count", 1)
        st  = it.get("status", "pending")
        data.append({
            "gidx":        global_start + i,
            "lidx":        i + 1,
            "id":          it.get("id", ""),
            "name":        nm,
            "category":    cat,
            "price":       it.get("price", 0) or 0,
            "orig_price":  it.get("price", 0) or 0,
            "source":      it.get("source", ""),
            "image":       img,
            "fixed_image": it.get("verified_image_url") or img,
            "is_generic":  gen,
            "dup_count":   dc,
            "status":      st,
            "orig_status": st,
            "orig_gen":    gen,
            "synced":      False
        })

    data_js = json.dumps(data, ensure_ascii=False)
    apps_script_escaped = htmllib.escape(APPS_SCRIPT_CODE)

    return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>ELECTRODY · Team {team_num:02d} · Image Verification Station · {n} Components</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@300;400;500;600;700;800;900&family=JetBrains+Mono:wght@400;500;600&display=swap" rel="stylesheet">
<style>{SHARED_CSS}</style>
</head>
<body>

<!-- Zoom Modal -->
<div id="zoom" onclick="closeZoom()"><img id="zimg" src="" alt="Full view"></div>

<!-- Google Sheets Sync Modal -->
<div id="gsModal" class="modal-backdrop" onclick="closeGsModal(event)">
  <div class="modal-box" onclick="event.stopPropagation()">
    <div class="mhdr">
      <div class="mtitle">📊 Google Sheets Live Sync Setup</div>
      <button class="mclose" onclick="closeGsModal()">&times;</button>
    </div>
    <div class="mbody">
      <p class="minfo">
        Link this verification station directly to your shared Google Sheet. When connected, approvals, flags, and replaced image URLs update your spreadsheet in real-time!
      </p>

      <div class="fg">
        <label>Google Apps Script Web App URL:</label>
        <div class="inp-row">
          <input type="url" id="gsUrlInput" class="minp" placeholder="https://script.google.com/macros/s/.../exec">
          <button class="mbtn mbtn-save" onclick="saveGsUrl()">Save URL</button>
        </div>
      </div>

      <div class="fg-toggle">
        <label class="toggle-lbl">
          <input type="checkbox" id="gsAutoToggle" onchange="toggleGsAuto(this.checked)">
          <span>⚡ Live Sync: Auto-update Google Sheet on every Approve / Flag</span>
        </label>
        <div class="status-indicator" id="gsStatusInd">○ Not Connected</div>
      </div>

      <div class="m-actions">
        <button class="mbtn mbtn-sync" onclick="syncAllToSheet()">🚀 Sync Entire Batch ({n} Items) Now</button>
        <button class="mbtn mbtn-test" onclick="testSheetConnection()">🧪 Test Connection</button>
      </div>

      <div class="m-script-box">
        <div class="s-hdr">
          <span>📜 Google Apps Script (Paste in Google Sheets > Extensions > Apps Script):</span>
          <button class="s-copy" onclick="copyScriptCode()">📋 Copy Script</button>
        </div>
        <pre><code id="scriptCodeText">{apps_script_escaped}</code></pre>
      </div>
    </div>
  </div>
</div>

<!-- Toast -->
<div id="toast"></div>

<header>
  <div class="hdr">
    <div class="logo">
      <div class="logo-icon">ET</div>
      <div class="logo-text">
        <div class="logo-main">ELECTRODY · Verification Station</div>
        <div class="logo-sub">Team {team_num:02d} of {NUM_TEAMS} · Items #{global_start}–#{g_end} · {n} components</div>
      </div>
    </div>
    <div class="team-badge">👤 TEAM {team_num:02d} / {NUM_TEAMS:02d}</div>
    <div class="hdr-btns">
      <a class="hbtn hbtn-sheet" href="https://docs.google.com/spreadsheets/d/1yn9_hZICRT1A2R6qPVkn2UlMP-4_qHlOHdZhCGgDO-4/edit?usp=sharing" target="_blank" rel="noopener" style="text-decoration:none;">📊 Open Google Sheet</a>
      <button class="hbtn hbtn-sheet" onclick="openSheetModal()">⚙️ Sync Settings</button>
      <button class="hbtn hbtn-csv" onclick="exportCSV()">📑 Export CSV</button>
      <button class="hbtn hbtn-export" onclick="exportJSON()">⬇ Export JSON</button>
      <button class="hbtn hbtn-auto" onclick="autoFlag()">⚡ Auto-Flag Generic</button>
      <button class="hbtn hbtn-reset" onclick="resetAll()">↺ Reset</button>
    </div>
  </div>
</header>

<div class="prog-bar-wrap">
  <div class="prog-inner">
    <div class="prog-track"><div class="prog-fill" id="pFill" style="width:0%"></div></div>
    <span class="prog-txt" id="pTxt">0 / {n} reviewed (0%)</span>
    <div class="sheet-sync-badge offline" id="sheetSyncBadge" onclick="openSheetModal()">○ Google Sheet: Not Linked</div>
  </div>
</div>

<div class="stats-wrap">
  <div class="stats">
    <div class="stat">
      <span class="stat-ico">📦</span>
      <div class="stat-lbl">Batch Total</div>
      <div class="stat-val" id="sTot">{n}</div>
      <div class="stat-sub">Assigned components</div>
    </div>
    <div class="stat">
      <span class="stat-ico">✅</span>
      <div class="stat-lbl">Approved</div>
      <div class="stat-val" id="sOk" style="color:var(--green)">0</div>
      <div class="stat-sub">Verified photos</div>
    </div>
    <div class="stat">
      <span class="stat-ico">⚠️</span>
      <div class="stat-lbl">Generic Stock</div>
      <div class="stat-val" id="sGen" style="color:var(--amber)">{gen_c}</div>
      <div class="stat-sub">Placeholder photos</div>
    </div>
    <div class="stat">
      <span class="stat-ico">🔀</span>
      <div class="stat-lbl">Duplicate Images</div>
      <div class="stat-val" id="sDup" style="color:var(--purple2)">{dup_c}</div>
      <div class="stat-sub">Shared across catalog</div>
    </div>
    <div class="stat">
      <span class="stat-ico">🔴</span>
      <div class="stat-lbl">Flagged Bad</div>
      <div class="stat-val" id="sFlag" style="color:var(--red)">0</div>
      <div class="stat-sub">Needs replacement</div>
    </div>
    <div class="stat">
      <span class="stat-ico">⏳</span>
      <div class="stat-lbl">Remaining</div>
      <div class="stat-val" id="sRem" style="color:var(--muted2)">{n}</div>
      <div class="stat-sub">Left to review</div>
    </div>
  </div>
</div>

<div class="instr">
  <div class="instr-inner" style="line-height:1.8;">
    <strong>📋 Standard Verification Procedure:</strong><br>
    <strong>1. Check Google Images:</strong> Click <strong>🖼 Google Img</strong> on the card & check if our current image matches what the real component looks like.<br>
    <strong>2. If Photo Matches &amp; Accurate:</strong> Click <strong>✓ Approve</strong>.<br>
    <strong>3. If Photo is Wrong / Missing / Not Present:</strong> Find the correct photo on Google Images &rarr; <em>Right-click &rarr; Copy image address</em> &rarr; Paste into the URL box &rarr; Click <strong>👁 Preview</strong> to verify &rarr; Click <strong>🔗 Apply URL &amp; Approve</strong>.<br>
    <strong>4. If Duplicate Found (tagged <code>×N SHARED</code>):</strong> Click <strong>⚑ Flag Bad</strong> (or replace with unique photo and approve).<br>
    <strong>5. Verify Price:</strong> Check the <code>PRICE: ₹ [   ]</code> box and correct it if 0 or wrong.<br>
    <strong>6. Live Sheet Check:</strong> Open the <a href="https://docs.google.com/spreadsheets/d/1yn9_hZICRT1A2R6qPVkn2UlMP-4_qHlOHdZhCGgDO-4/edit?usp=sharing" target="_blank" rel="noopener" style="color:var(--cyan2);font-weight:700;text-decoration:underline;">Live Google Sheet</a> to verify that your respective components are getting updated in real-time!
  </div>
</div>

<div class="toolbar-wrap">
  <div class="toolbar">
    <button class="fpill fa" onclick="applyFilter('all',this)">All ({n})</button>
    <button class="fpill" onclick="applyFilter('gen',this)" style="color:var(--amber)">⚠ Generic ({gen_c})</button>
    <button class="fpill" onclick="applyFilter('dup',this)" style="color:var(--purple2)">🔀 Duplicates ({dup_c})</button>
    <button class="fpill" onclick="applyFilter('pending',this)">⏳ Pending</button>
    <button class="fpill" onclick="applyFilter('approved',this)" style="color:var(--green)">✅ Approved</button>
    <button class="fpill" onclick="applyFilter('flagged',this)" style="color:var(--red)">🔴 Flagged</button>
    <div class="srchbox">
      <span>🔍</span>
      <input type="text" id="sinp" placeholder="Search component name…" oninput="applySearch()">
    </div>
  </div>
</div>

<main><div id="grid"></div></main>

<script>
const TEAM_NUM = {team_num};
const TEAM_FILENAME = "{fn}";
const DATA = {data_js};
{JS_LOGIC}
</script>
</body>
</html>"""

# ── 9. GENERATE THE 6 PROPERLY WORKING HTMLS ──────────────────────────────────
idx = 0
for team in range(1, NUM_TEAMS + 1):
    chunk = formatted_1200[idx: idx + BATCH_SIZE]
    html  = make_html(team, chunk, idx + 1, img_counter_1200)
    out   = os.path.join(TEAMS_DIR, f"team_{team:02d}_person_{team:02d}.html")
    with open(out, "w", encoding="utf-8") as f:
        f.write(html)
    gen_c = sum(1 for it in chunk if it.get("is_flagged_as_generic", False))
    dup_c = sum(1 for it in chunk if it.get("duplicate_count", 1) > 1)
    print(f"✓ Team {team:02d} #{idx+1}–#{idx+BATCH_SIZE} ({len(chunk)} items) [Generic:{gen_c} Dup:{dup_c}] → {out}")
    idx += BATCH_SIZE

# Remove any old obsolete team HTMLs (teams 07 through 10)
for old_team in range(7, 15):
    old_html = os.path.join(TEAMS_DIR, f"team_{old_team:02d}_person_{old_team:02d}.html")
    if os.path.exists(old_html):
        os.remove(old_html)
        print(f"  Removed obsolete {old_html}")

print(f"\n✅ All 6 HTML Verification Stations regenerated in {TEAMS_DIR}/")
print(f"   Total components covered: {idx} / 1200")
