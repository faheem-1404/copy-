#!/usr/bin/env python3
import csv
import json
import os
import re
import html as htmllib

PROJECT_ROOT = "/Users/shawn/ELECTRODY"
BATCHES_DIR = os.path.join(PROJECT_ROOT, "manual_verification_batches")
TEAMS_DIR = os.path.join(BATCHES_DIR, "team_htmls")

B2_CSV = os.path.join(PROJECT_ROOT, "scratch", "batch_02_verified.csv")
B5_CSV = os.path.join(PROJECT_ROOT, "scratch", "batch_05_verified.csv")

def load_csv(path):
    with open(path, "r", encoding="utf-8") as f:
        return list(csv.DictReader(f))

b2_rows = load_csv(B2_CSV)
b5_rows = load_csv(B5_CSV)

print(f"Loaded {len(b2_rows)} rows for Batch 2.")
print(f"Loaded {len(b5_rows)} rows for Batch 5.")

# ── 1. ENHANCE team_02 and team_05 HTMLs ───────────────────────────────────────
def enhance_team_html(team_num, rows):
    html_path = os.path.join(TEAMS_DIR, f"team_{team_num:02d}_person_{team_num:02d}.html")
    if not os.path.exists(html_path):
        return

    with open(html_path, "r", encoding="utf-8") as f:
        html = f.read()

    # 1. Ensure meta referrer is present
    if '<meta name="referrer" content="no-referrer">' not in html:
        html = html.replace('<meta charset="UTF-8">', '<meta charset="UTF-8">\n<meta name="referrer" content="no-referrer">')

    # 2. Add css for sl-preview and direct links if not present
    preview_css = """
/* Enhanced preview link styles */
.sl-preview{
  background:rgba(6,182,212,.18) !important;
  color:var(--cyan2) !important;
  border:1px solid rgba(6,182,212,.45) !important;
  font-weight:800 !important;
}
.sl-preview:hover{
  background:rgba(6,182,212,.35) !important;
  box-shadow:0 0 10px rgba(6,182,212,.3);
  transform:translateY(-1px);
}
.img-direct-btn{
  position:absolute;bottom:7px;right:7px;
  background:rgba(15,23,42,.85);color:var(--cyan2);
  border:1px solid rgba(6,182,212,.4);border-radius:var(--r4);
  padding:.2rem .45rem;font-size:.65rem;font-weight:800;
  text-decoration:none;z-index:10;backdrop-filter:blur(4px);
  transition:all .18s;display:inline-flex;align-items:center;gap:.25rem;
}
.img-direct-btn:hover{background:var(--cyan);color:#000}
"""
    if '.sl-preview' not in html:
        html = html.replace('</style>', preview_css + '\n</style>')

    # 3. Update img tag to include referrerpolicy and lazy loading
    html = re.sub(
        r'<img src="\$\{esc\(img\)\}" id="cimg-\$\{it\.gidx\}" alt="\$\{esc\(it\.name\)\}" onerror="imgErr\(\$\{it\.gidx\}\)">',
        r'<img src="${esc(img)}" id="cimg-${it.gidx}" alt="${esc(it.name)}" referrerpolicy="no-referrer" loading="lazy" onerror="imgErr(${it.gidx})">\n    <a class="img-direct-btn" href="${esc(img)}" target="_blank" rel="noreferrer noopener" onclick="event.stopPropagation()" title="Open image directly in new tab">↗ Link</a>',
        html
    )

    # 4. Add direct preview link in slinks
    old_slinks = '<div class="slinks">\n    <a class="sl sl-img"'
    new_slinks = '<div class="slinks">\n    <a class="sl sl-preview" href="${esc(img)}" target="_blank" rel="noreferrer noopener">🔗 Preview Link</a>\n    <a class="sl sl-img"'
    if 'sl-preview' not in html and old_slinks in html:
        html = html.replace(old_slinks, new_slinks)

    # 5. In URL row, add a direct open link button next to Preview button
    old_url_prev = '<button class="url-prev" onclick="previewUrl(${it.gidx})">👁 Preview</button>'
    new_url_prev = '<button class="url-prev" onclick="previewUrl(${it.gidx})">👁 Preview</button>\n      <a class="url-prev" href="${esc(img)}" target="_blank" rel="noreferrer noopener" style="text-decoration:none;display:inline-flex;align-items:center;" title="Open link directly">↗ Open</a>'
    if 'title="Open link directly"' not in html and old_url_prev in html:
        html = html.replace(old_url_prev, new_url_prev)

    # 6. Re-inject DATA with verified_image as both image and fixed_image
    data_list = []
    for r in rows:
        gid = int(r["Global ID"])
        lid = int(r["Local ID"])
        cid = r["Component ID"].strip()
        price_str = r["Price (INR)"].strip()
        try:
            p_val = float(price_str)
            if p_val.is_integer():
                p_val = int(p_val)
        except Exception:
            p_val = 0

        v_img = r["Verified Image"].strip()
        orig_img = r["Original Image"].strip()
        st = r["Status"].strip()
        is_gen = r.get("Is Generic", "").strip().upper() == "YES"
        dc = int(r["Duplicate Count"]) if r.get("Duplicate Count") else 1
        active_img = v_img if v_img else orig_img

        data_list.append({
            "gidx": gid,
            "lidx": lid,
            "id": cid,
            "name": r["Name"].strip(),
            "category": r["Category"].strip(),
            "price": p_val,
            "orig_price": p_val,
            "source": r["Source"].strip(),
            "image": active_img,
            "fixed_image": active_img,
            "original_image_csv": orig_img,
            "verified_image_csv": v_img,
            "is_generic": is_gen,
            "dup_count": dc,
            "status": st,
            "orig_status": st,
            "orig_gen": is_gen,
            "synced": False
        })

    data_json = json.dumps(data_list, ensure_ascii=False)
    data_regex = re.compile(r'const DATA = \[.*?\];', re.DOTALL)
    if data_regex.search(html):
        html = data_regex.sub(f'const DATA = {data_json};', html, count=1)

    with open(html_path, "w", encoding="utf-8") as f:
        f.write(html)
    print(f"✓ Enhanced preview links in {html_path}")

enhance_team_html(2, b2_rows)
enhance_team_html(5, b5_rows)

# ── 2. BUILD MASTER ALL COMPONENTS PREVIEW HTML ───────────────────────────────
all_preview_components = []
for r in b2_rows:
    r["_batch"] = 2
    all_preview_components.append(r)
for r in b5_rows:
    r["_batch"] = 5
    all_preview_components.append(r)

all_preview_json = json.dumps(all_preview_components, ensure_ascii=False)

master_preview_html = f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>ELECTRODY · Verified Components HTML Preview ({len(all_preview_components)} Components)</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@300;400;500;600;700;800;900&family=JetBrains+Mono:wght@400;500;600;700&display=swap" rel="stylesheet">
<style>
*,*::before,*::after{{box-sizing:border-box;margin:0;padding:0}}
:root{{
  --bg:#060913;--bg2:#0a0f1d;--card:#0f172a;--card2:#1e293b;
  --b:rgba(255,255,255,.08);--b2:rgba(255,255,255,.16);
  --blue:#3b82f6;--blue2:#60a5fa;--cyan:#06b6d4;--cyan2:#22d3ee;
  --green:#10b981;--green2:#34d399;--red:#ef4444;--red2:#f87171;
  --amber:#f59e0b;--amber2:#fbbf24;--purple:#8b5cf6;--purple2:#a78bfa;
  --text:#f8fafc;--text2:#cbd5e1;--muted:#64748b;--muted2:#94a3b8;
  --r:14px;--r2:10px;--r3:6px;
}}
body{{
  font-family:'Plus Jakarta Sans',system-ui,sans-serif;
  background:var(--bg);color:var(--text);
  min-height:100vh;padding-bottom:5rem;
}}
header{{
  position:sticky;top:0;z-index:300;
  background:rgba(6,9,19,.94);backdrop-filter:blur(24px);
  border-bottom:1px solid var(--b);padding:1rem 2rem;
}}
.hdr-inner{{
  max-width:1720px;margin:0 auto;display:flex;align-items:center;
  justify-content:space-between;gap:1.5rem;flex-wrap:wrap;
}}
.brand{{display:flex;align-items:center;gap:.85rem}}
.logo-box{{
  width:42px;height:42px;border-radius:var(--r2);
  background:linear-gradient(135deg,var(--blue),var(--cyan));
  display:flex;align-items:center;justify-content:center;
  font-weight:900;font-size:1.1rem;color:#000;
}}
.brand-title{{font-size:1.15rem;font-weight:800;letter-spacing:-.02em}}
.brand-sub{{font-size:.75rem;color:var(--muted2);margin-top:2px}}

.stats-row{{
  max-width:1720px;margin:1.5rem auto 1rem;padding:0 2rem;
  display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:1rem;
}}
.stat-card{{
  background:var(--card);border:1px solid var(--b);border-radius:var(--r);
  padding:1rem 1.25rem;display:flex;flex-direction:column;gap:.3rem;
}}
.stat-lbl{{font-size:.72rem;font-weight:700;color:var(--muted2);text-transform:uppercase;letter-spacing:.05em}}
.stat-val{{font-size:1.65rem;font-weight:900;font-family:'JetBrains Mono',monospace}}
.stat-sub{{font-size:.7rem;color:var(--muted)}}

.toolbar-wrap{{
  max-width:1720px;margin:0 auto 1.5rem;padding:0 2rem;
  display:flex;gap:1rem;align-items:center;justify-content:space-between;flex-wrap:wrap;
}}
.filter-pills{{display:flex;gap:.5rem;flex-wrap:wrap}}
.pill{{
  padding:.45rem .85rem;border-radius:20px;font-size:.78rem;font-weight:700;
  background:var(--card2);border:1px solid var(--b);color:var(--text2);
  cursor:pointer;transition:all .18s;
}}
.pill:hover{{border-color:var(--b2);color:#fff}}
.pill.active{{background:var(--blue);color:#fff;border-color:var(--blue);box-shadow:0 0 12px rgba(59,130,246,.4)}}
.pill.p-b2.active{{background:var(--purple);border-color:var(--purple);box-shadow:0 0 12px rgba(139,92,246,.4)}}
.pill.p-b5.active{{background:var(--cyan);border-color:var(--cyan);color:#000;box-shadow:0 0 12px rgba(6,182,212,.4)}}
.pill.p-ok.active{{background:var(--green);border-color:var(--green);color:#000;box-shadow:0 0 12px rgba(16,185,129,.4)}}
.pill.p-flag.active{{background:var(--red);border-color:var(--red);box-shadow:0 0 12px rgba(239,68,68,.4)}}

.search-box{{
  display:flex;align-items:center;gap:.6rem;background:var(--card);
  border:1px solid var(--b);border-radius:24px;padding:.45rem 1rem;min-width:280px;
}}
.search-box input{{
  background:transparent;border:none;outline:none;color:#fff;
  font-size:.82rem;font-weight:600;width:100%;
}}

main{{max-width:1720px;margin:0 auto;padding:0 2rem}}
.grid{{
  display:grid;grid-template-columns:repeat(auto-fill,minmax(330px,1fr));gap:1.25rem;
}}
.card{{
  background:var(--card);border:1px solid var(--b);border-radius:var(--r);
  overflow:hidden;display:flex;flex-direction:column;transition:all .22s;
  position:relative;
}}
.card:hover{{border-color:var(--b2);transform:translateY(-2px);box-shadow:0 12px 24px rgba(0,0,0,.45)}}
.card.c-ok{{border-color:rgba(16,185,129,.35)}}
.card.c-ok:hover{{border-color:var(--green)}}
.card.c-flag{{border-color:rgba(239,68,68,.35)}}
.card.c-flag:hover{{border-color:var(--red)}}

.card-top{{padding:.75rem 1rem;display:flex;align-items:center;justify-content:space-between;border-bottom:1px solid var(--b)}}
.card-id{{font-family:'JetBrains Mono',monospace;font-size:.75rem;font-weight:800;color:var(--muted2)}}
.card-batch-tag{{font-size:.65rem;font-weight:800;padding:.15rem .45rem;border-radius:4px;text-transform:uppercase}}
.tag-b2{{background:rgba(139,92,246,.2);color:var(--purple2);border:1px solid rgba(139,92,246,.3)}}
.tag-b5{{background:rgba(6,182,212,.2);color:var(--cyan2);border:1px solid rgba(6,182,212,.3)}}

.card-preview-area{{
  width:100%;height:190px;background:#05070f;display:flex;align-items:center;
  justify-content:center;position:relative;overflow:hidden;border-bottom:1px solid var(--b);
}}
.card-preview-area img{{
  max-width:88%;max-height:88%;object-fit:contain;transition:transform .3s;
}}
.card-preview-area:hover img{{transform:scale(1.08)}}
.img-overlay-bar{{
  position:absolute;bottom:8px;left:8px;right:8px;
  display:flex;align-items:center;justify-content:space-between;
}}
.badge-replaced{{
  font-size:.62rem;font-weight:800;padding:.2rem .45rem;border-radius:4px;
  background:rgba(16,185,129,.9);color:#000;letter-spacing:.03em;
}}
.badge-same{{
  font-size:.62rem;font-weight:800;padding:.2rem .45rem;border-radius:4px;
  background:rgba(100,116,139,.65);color:#fff;
}}
.open-link-btn{{
  padding:.22rem .55rem;background:rgba(6,182,212,.9);color:#000;
  border-radius:var(--r3);font-size:.65rem;font-weight:800;text-decoration:none;
  display:inline-flex;align-items:center;gap:.25rem;transition:all .18s;
}}
.open-link-btn:hover{{background:#fff;transform:translateY(-1px)}}

.card-info{{padding:1rem;display:flex;flex-direction:column;gap:.6rem;flex:1}}
.card-name{{font-size:.9rem;font-weight:700;line-height:1.35;min-height:2.4em}}
.card-meta-row{{display:flex;align-items:center;justify-content:space-between;gap:.5rem}}
.card-cat{{
  font-size:.68rem;font-weight:600;padding:.15rem .5rem;border-radius:var(--r3);
  background:rgba(255,255,255,.05);color:var(--text2);
  white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:65%;
}}
.card-price{{
  font-family:'JetBrains Mono',monospace;font-size:.85rem;font-weight:900;
  color:var(--green2);background:rgba(16,185,129,.1);padding:.15rem .45rem;
  border-radius:var(--r3);border:1px solid rgba(16,185,129,.25);
}}

.card-url-box{{
  background:rgba(0,0,0,.35);border:1px solid var(--b);border-radius:var(--r3);
  padding:.45rem .65rem;font-family:'JetBrains Mono',monospace;font-size:.68rem;
  color:var(--muted2);word-break:break-all;display:flex;align-items:center;
  justify-content:space-between;gap:.5rem;
}}
.card-url-box a{{color:var(--cyan2);text-decoration:none;font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}}
.card-url-box a:hover{{text-decoration:underline}}

.card-status-bar{{
  margin-top:auto;display:flex;align-items:center;justify-content:space-between;
  padding-top:.5rem;border-top:1px solid var(--b);
}}
.status-pill{{
  font-size:.7rem;font-weight:800;padding:.2rem .55rem;border-radius:12px;
  text-transform:uppercase;letter-spacing:.04em;
}}
.status-pill.st-ok{{background:rgba(16,185,129,.18);color:var(--green2);border:1px solid rgba(16,185,129,.35)}}
.status-pill.st-flag{{background:rgba(239,68,68,.18);color:var(--red2);border:1px solid rgba(239,68,68,.35)}}
.status-pill.st-pend{{background:rgba(245,158,11,.18);color:var(--amber2);border:1px solid rgba(245,158,11,.35)}}

/* Zoom Modal */
#zoomModal{{
  display:none;position:fixed;inset:0;background:rgba(0,0,0,.92);backdrop-filter:blur(10px);
  z-index:999;align-items:center;justify-content:center;padding:2rem;cursor:zoom-out;
}}
#zoomModal.active{{display:flex}}
#zoomModal img{{max-width:92vw;max-height:88vh;object-fit:contain;border-radius:12px;box-shadow:0 24px 60px rgba(0,0,0,.8)}}
</style>
</head>
<body>

<header>
  <div class="hdr-inner">
    <div class="brand">
      <div class="logo-box">ET</div>
      <div>
        <div class="brand-title">ELECTRODY · Component Preview Station</div>
        <div class="brand-sub">Visual verification of all components with direct links from verified CSV datasets</div>
      </div>
    </div>
    <div style="display:flex;gap:.75rem;align-items:center;">
      <a href="team_02_person_02.html" class="pill p-b2" style="text-decoration:none;">👤 Open Team 02 Station</a>
      <a href="team_05_person_05.html" class="pill p-b5" style="text-decoration:none;">👤 Open Team 05 Station</a>
    </div>
  </div>
</header>

<div class="stats-row">
  <div class="stat-card">
    <div class="stat-lbl">Total Components</div>
    <div class="stat-val" id="statTotal">{len(all_preview_components)}</div>
    <div class="stat-sub">Batch 02 (#201–400) + Batch 05 (#801–1000)</div>
  </div>
  <div class="stat-card">
    <div class="stat-lbl">Approved Photos</div>
    <div class="stat-val" id="statApproved" style="color:var(--green)">0</div>
    <div class="stat-sub">Valid component images</div>
  </div>
  <div class="stat-card">
    <div class="stat-lbl">Flagged Bad / Missing</div>
    <div class="stat-val" id="statFlagged" style="color:var(--red)">0</div>
    <div class="stat-sub">Marked for replacement</div>
  </div>
  <div class="stat-card">
    <div class="stat-lbl">Images Replaced</div>
    <div class="stat-val" id="statReplaced" style="color:var(--cyan2)">0</div>
    <div class="stat-sub">Direct CSV replacement links</div>
  </div>
</div>

<div class="toolbar-wrap">
  <div class="filter-pills">
    <button class="pill active" onclick="setFilter('all', this)">All ({len(all_preview_components)})</button>
    <button class="pill p-b2" onclick="setFilter('b2', this)">Batch 02 ({len(b2_rows)})</button>
    <button class="pill p-b5" onclick="setFilter('b5', this)">Batch 05 ({len(b5_rows)})</button>
    <button class="pill p-ok" onclick="setFilter('approved', this)">Approved Only</button>
    <button class="pill p-flag" onclick="setFilter('flagged', this)">Flagged Only</button>
    <button class="pill" onclick="setFilter('replaced', this)">Replaced Photos Only</button>
  </div>
  <div class="search-box">
    <span>🔍</span>
    <input type="text" id="searchInput" placeholder="Search by name, ID, category…" oninput="renderGrid()">
  </div>
</div>

<main>
  <div class="grid" id="previewGrid"></div>
</main>

<div id="zoomModal" onclick="closeZoom()"><img id="zoomImg" src="" alt="Full preview"></div>

<script>
const RAW_DATA = {all_preview_json};
let activeFilter = 'all';

function esc(str){{
  return (str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}}

function openZoom(src){{
  const m = document.getElementById('zoomModal');
  document.getElementById('zoomImg').src = src;
  m.classList.add('active');
}}
function closeZoom(){{
  document.getElementById('zoomModal').classList.remove('active');
}}

function setFilter(f, btn){{
  activeFilter = f;
  document.querySelectorAll('.filter-pills .pill').forEach(p => p.classList.remove('active'));
  if(btn) btn.classList.add('active');
  renderGrid();
}}

function renderGrid(){{
  const q = (document.getElementById('searchInput').value || '').toLowerCase().trim();
  const grid = document.getElementById('previewGrid');

  const filtered = RAW_DATA.filter(it => {{
    const name = (it['Name'] || '').toLowerCase();
    const cid = (it['Component ID'] || '').toLowerCase();
    const cat = (it['Category'] || '').toLowerCase();
    const gid = String(it['Global ID']);
    if(q && !name.includes(q) && !cid.includes(q) && !cat.includes(q) && !gid.includes(q)) return false;

    const b = it._batch;
    const st = (it['Status'] || '').toLowerCase();
    const isReplaced = (it['Verified Image'] || '').trim() !== (it['Original Image'] || '').trim();

    if(activeFilter === 'b2') return b === 2;
    if(activeFilter === 'b5') return b === 5;
    if(activeFilter === 'approved') return st === 'approved';
    if(activeFilter === 'flagged') return st === 'flagged';
    if(activeFilter === 'replaced') return isReplaced;
    return true;
  }});

  if(!filtered.length){{
    grid.innerHTML = '<div style="grid-column:1/-1;text-align:center;padding:4rem;color:var(--muted2);font-weight:700;font-size:1.1rem;">No components match the selected filter.</div>';
    return;
  }}

  grid.innerHTML = filtered.map(it => {{
    const gid = it['Global ID'];
    const lid = it['Local ID'];
    const b = it._batch;
    const cid = it['Component ID'];
    const name = it['Name'];
    const cat = it['Category'];
    const price = it['Price (INR)'];
    const origImg = (it['Original Image'] || '').trim();
    const vImg = (it['Verified Image'] || '').trim();
    const st = (it['Status'] || 'pending').toLowerCase();
    const isReplaced = vImg && vImg !== origImg;
    const previewUrl = vImg || origImg;

    let cardClass = 'card';
    if(st === 'approved') cardClass += ' c-ok';
    else if(st === 'flagged') cardClass += ' c-flag';

    let stBadge = '<span class="status-pill st-pend">⏳ Pending</span>';
    if(st === 'approved') stBadge = '<span class="status-pill st-ok">✓ Approved</span>';
    else if(st === 'flagged') stBadge = '<span class="status-pill st-flag">⚑ Flagged Bad</span>';

    const bTag = b === 2 ? '<span class="card-batch-tag tag-b2">Batch 02</span>' : '<span class="card-batch-tag tag-b5">Batch 05</span>';
    const repBadge = isReplaced 
      ? '<span class="badge-replaced">📸 Replaced Link</span>' 
      : '<span class="badge-same">Source Link</span>';

    return `
<div class="${{cardClass}}">
  <div class="card-top">
    <span class="card-id">#${{lid}} &middot; G#${{gid}}</span>
    <div style="display:flex;gap:.4rem;align-items:center;">
      ${{bTag}}
      ${{stBadge}}
    </div>
  </div>

  <div class="card-preview-area" onclick="openZoom('${{esc(previewUrl)}}')">
    <img src="${{esc(previewUrl)}}" alt="${{esc(name)}}" referrerpolicy="no-referrer" loading="lazy" onerror="this.style.opacity=.35">
    <div class="img-overlay-bar">
      ${{repBadge}}
      <a class="open-link-btn" href="${{esc(previewUrl)}}" target="_blank" rel="noreferrer noopener" onclick="event.stopPropagation()">
        ↗ Open Link
      </a>
    </div>
  </div>

  <div class="card-info">
    <div class="card-name" title="${{esc(name)}}">${{esc(name)}}</div>
    <div class="card-meta-row">
      <span class="card-cat" title="${{esc(cat)}}">${{esc(cat)}}</span>
      <span class="card-price">₹${{price}}</span>
    </div>

    <div class="card-url-box">
      <span style="color:var(--muted);font-weight:700;">Link:</span>
      <a href="${{esc(previewUrl)}}" target="_blank" rel="noreferrer noopener" title="${{esc(previewUrl)}}">
        ${{esc(previewUrl)}}
      </a>
    </div>
  </div>
</div>`;
  }}).join('');

  // Update stats
  const okCount = RAW_DATA.filter(d => (d['Status']||'').toLowerCase() === 'approved').length;
  const flagCount = RAW_DATA.filter(d => (d['Status']||'').toLowerCase() === 'flagged').length;
  const repCount = RAW_DATA.filter(d => (d['Verified Image']||'').trim() !== (d['Original Image']||'').trim()).length;

  document.getElementById('statApproved').textContent = okCount;
  document.getElementById('statFlagged').textContent = flagCount;
  document.getElementById('statReplaced').textContent = repCount;
}}

renderGrid();
</script>
</body>
</html>
"""

all_preview_path = os.path.join(TEAMS_DIR, "all_components_preview.html")
with open(all_preview_path, "w", encoding="utf-8") as f:
    f.write(master_preview_html)
print(f"✓ Created Master Preview Station: {all_preview_path}")

print("\n🎉 ALL ENHANCEMENTS APPLIED!")
