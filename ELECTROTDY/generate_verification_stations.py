#!/usr/bin/env python3
"""
ELECTRODY - Component Verification Station Generator
======================================================
Generates two high-density, real-time Google Sheet connected verification stations:
1. Station 1: GoRoBo Components (Strictly the GoRoBo items with original links & image mirror)
2. Station 2: Remaining Catalog Components (The rest of the master inventory)
"""

import os
import csv
import io
import json
import urllib.request
import ssl

GOOGLE_SHEET_CSV_URL = (
    "https://docs.google.com/spreadsheets/d/1yn9_hZICRT1A2R6qPVkn2UlMP-4_qHlOHdZhCGgDO-4/gviz/tq"
    "?tqx=out:csv&gid=92757017"
)

WORKSPACE_ROOT = os.path.dirname(os.path.abspath(__file__))
TEAM_HTMLS_DIR = os.path.join(WORKSPACE_ROOT, "manual_verification_batches", "team_htmls")
PUBLIC_DIR = os.path.join(WORKSPACE_ROOT, "frontend", "public")

ctx = ssl.create_default_context()
ctx.check_hostname = False
ctx.verify_mode = ssl.CERT_NONE

def fetch_sheet_rows():
    print("Fetching master catalog from Google Sheets...")
    req = urllib.request.Request(
        GOOGLE_SHEET_CSV_URL, 
        headers={"User-Agent": "Mozilla/5.0"}
    )
    with urllib.request.urlopen(req, context=ctx, timeout=15) as resp:
        content = resp.read().decode("utf-8")
    return list(csv.DictReader(io.StringIO(content)))

def build_station_html(title, badge, mode, initial_items):
    return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta name="referrer" content="no-referrer">
<title>{title} · ELECTRODY Verification Station</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800;900&family=JetBrains+Mono:wght@400;500;600;700&display=swap" rel="stylesheet">
<style>
*,*::before,*::after{{box-sizing:border-box;margin:0;padding:0}}
:root{{
  --bg:#070a12;--bg-card:#0e1424;--bg-card-hover:#141d33;--bg-input:#0a0f1d;
  --border:rgba(255,255,255,0.08);--border-hover:rgba(16,185,129,0.45);--border-focus:rgba(6,182,212,0.5);
  --emerald:#10b981;--emerald-light:#34d399;--emerald-glow:rgba(16,185,129,0.2);
  --cyan:#06b6d4;--cyan-light:#22d3ee;--cyan-glow:rgba(6,182,212,0.2);
  --amber:#f59e0b;--amber-light:#fbbf24;
  --rose:#f43f5e;--rose-light:#fb7185;
  --purple:#8b5cf6;
  --text-primary:#f8fafc;--text-secondary:#94a3b8;--text-muted:#64748b;
  --radius-sm:6px;--radius-md:10px;--radius-lg:16px;
  --font-sans:'Plus Jakarta Sans',sans-serif;--font-mono:'JetBrains Mono',monospace;
}}
body{{
  font-family:var(--font-sans);background:var(--bg);color:var(--text-primary);
  min-height:100vh;line-height:1.5;-webkit-font-smoothing:antialiased;
}}
.bg-mesh{{
  position:fixed;inset:0;pointer-events:none;z-index:0;
  background:
    radial-gradient(circle at 10% 0%, rgba(16,185,129,0.06) 0%, transparent 50%),
    radial-gradient(circle at 90% 10%, rgba(6,182,212,0.06) 0%, transparent 45%);
}}
.bg-grid{{
  position:fixed;inset:0;pointer-events:none;z-index:0;
  background-image:linear-gradient(to right,rgba(255,255,255,0.02) 1px,transparent 1px),linear-gradient(to bottom,rgba(255,255,255,0.02) 1px,transparent 1px);
  background-size:36px 36px;
}}
header{{
  position:sticky;top:0;z-index:100;
  background:rgba(7,10,18,0.88);backdrop-filter:blur(18px);
  border-bottom:1px solid var(--border);
}}
.header-inner{{
  max-width:1640px;margin:0 auto;padding:0 1.5rem;height:64px;
  display:flex;align-items:center;justify-content:space-between;gap:1rem;
}}
.brand-box{{display:flex;align-items:center;gap:0.75rem}}
.brand-icon{{
  width:36px;height:36px;border-radius:var(--radius-md);
  background:linear-gradient(135deg,var(--emerald),var(--cyan));
  display:flex;align-items:center;justify-content:center;font-weight:900;font-size:1.1rem;color:#000;
  box-shadow:0 0 16px var(--emerald-glow);
}}
.brand-title{{font-size:1.1rem;font-weight:800;letter-spacing:-0.02em}}
.brand-badge{{
  font-family:var(--font-mono);font-size:0.65rem;font-weight:700;
  padding:2px 8px;border-radius:999px;background:rgba(139,92,246,0.15);
  color:#c084fc;border:1px solid rgba(139,92,246,0.3);
}}
.header-actions{{display:flex;align-items:center;gap:0.6rem;flex-wrap:wrap}}
.btn{{
  font-family:var(--font-mono);font-size:0.75rem;font-weight:700;
  padding:0.45rem 0.85rem;border-radius:var(--radius-sm);
  border:1px solid var(--border);background:var(--bg-card);color:var(--text-primary);
  cursor:pointer;display:inline-flex;align-items:center;gap:0.4rem;
  transition:all 0.15s ease;
}}
.btn:hover{{background:var(--bg-card-hover);border-color:var(--border-hover);transform:translateY(-1px)}}
.btn-primary{{background:var(--emerald);color:#000;border-color:var(--emerald);box-shadow:0 0 14px var(--emerald-glow)}}
.btn-primary:hover{{background:var(--emerald-light);border-color:var(--emerald-light)}}
.btn-cyan{{background:rgba(6,182,212,0.15);color:var(--cyan-light);border-color:rgba(6,182,212,0.4)}}
.btn-cyan:hover{{background:var(--cyan);color:#000}}

.telemetry-strip{{
  background:rgba(14,20,36,0.6);border-bottom:1px solid var(--border);
  padding:0.75rem 1.5rem;position:sticky;top:64px;z-index:90;backdrop-filter:blur(14px);
}}
.telemetry-inner{{
  max-width:1640px;margin:0 auto;
  display:flex;align-items:center;justify-content:space-between;gap:1.5rem;flex-wrap:wrap;
}}
.progress-box{{flex:1;min-width:280px;display:flex;align-items:center;gap:0.75rem}}
.progress-bar-wrap{{flex:1;height:8px;background:rgba(255,255,255,0.06);border-radius:999px;overflow:hidden}}
.progress-bar-fill{{
  height:100%;width:0%;border-radius:999px;
  background:linear-gradient(90deg,var(--emerald),var(--cyan));
  transition:width 0.3s ease;box-shadow:0 0 10px var(--emerald-glow);
}}
.progress-text{{font-family:var(--font-mono);font-size:0.75rem;font-weight:700;color:var(--text-secondary);white-space:nowrap}}

.sync-status-pill{{
  font-family:var(--font-mono);font-size:0.72rem;font-weight:700;
  padding:0.25rem 0.65rem;border-radius:999px;display:flex;align-items:center;gap:0.4rem;
  background:rgba(16,185,129,0.1);border:1px solid rgba(16,185,129,0.3);color:var(--emerald-light);
}}
.live-dot{{width:6px;height:6px;border-radius:50%;background:var(--emerald);box-shadow:0 0 8px var(--emerald);animation:pulse 2s infinite}}
@keyframes pulse{{0%,100%{{opacity:1}}50%{{opacity:0.4}}}}

.stats-container{{max-width:1640px;margin:1.25rem auto 0;padding:0 1.5rem}}
.stats-grid{{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:0.75rem}}
.stat-tile{{
  background:var(--bg-card);border:1px solid var(--border);border-radius:var(--radius-md);
  padding:0.85rem 1rem;position:relative;overflow:hidden;
}}
.stat-label{{font-family:var(--font-mono);font-size:0.65rem;font-weight:700;text-transform:uppercase;color:var(--text-muted);letter-spacing:0.04em}}
.stat-value{{font-family:var(--font-mono);font-size:1.6rem;font-weight:900;color:var(--text-primary);margin-top:0.2rem}}
.stat-sub{{font-size:0.7rem;color:var(--text-secondary);margin-top:0.2rem}}

.toolbar-container{{max-width:1640px;margin:1.25rem auto 0;padding:0 1.5rem}}
.toolbar-inner{{display:flex;align-items:center;justify-content:space-between;gap:1rem;flex-wrap:wrap}}
.filter-pills{{display:flex;align-items:center;gap:0.4rem;flex-wrap:wrap}}
.filter-pill{{
  font-family:var(--font-mono);font-size:0.72rem;font-weight:700;
  padding:0.35rem 0.75rem;border-radius:999px;border:1px solid var(--border);
  background:var(--bg-card);color:var(--text-secondary);cursor:pointer;transition:all 0.15s ease;
}}
.filter-pill:hover{{color:var(--text-primary);border-color:var(--border-hover)}}
.filter-pill.active{{background:var(--emerald);color:#000;border-color:var(--emerald);box-shadow:0 0 12px var(--emerald-glow)}}

.search-input-wrap{{position:relative;min-width:260px}}
.search-input{{
  width:100%;font-family:var(--font-mono);font-size:0.75rem;
  background:var(--bg-input);border:1px solid var(--border);border-radius:var(--radius-sm);
  padding:0.45rem 0.85rem;color:var(--text-primary);outline:none;transition:border-color 0.15s;
}}
.search-input:focus{{border-color:var(--emerald);box-shadow:0 0 0 2px var(--emerald-glow)}}

main{{max-width:1640px;margin:1.25rem auto 4rem;padding:0 1.5rem;position:relative;z-index:1}}
.card-grid{{
  display:grid;grid-template-columns:repeat(auto-fill,minmax(310px,1fr));gap:1rem;
}}

.item-card{{
  background:var(--bg-card);border:1px solid var(--border);border-radius:var(--radius-md);
  padding:1rem;display:flex;flex-direction:column;justify-content:space-between;
  gap:0.75rem;transition:transform 0.2s ease,border-color 0.2s ease,box-shadow 0.2s ease;
  position:relative;overflow:hidden;
}}
.item-card:hover{{transform:translateY(-3px);border-color:var(--border-hover);box-shadow:0 12px 30px rgba(0,0,0,0.5)}}
.item-card.approved{{border-left:3px solid var(--emerald)}}
.item-card.flagged{{border-left:3px solid var(--rose)}}
.item-card.pending{{border-left:3px solid var(--amber)}}

.card-header{{display:flex;align-items:center;justify-content:space-between;gap:0.5rem}}
.sku-badge{{
  font-family:var(--font-mono);font-size:0.7rem;font-weight:700;
  padding:0.18rem 0.5rem;border-radius:var(--radius-sm);
  background:var(--bg-input);border:1px solid var(--border);color:var(--emerald-light);
  cursor:pointer;display:inline-flex;align-items:center;gap:0.3rem;
}}
.sku-badge:hover{{border-color:var(--emerald);background:var(--bg-card-hover)}}
.status-tag{{
  font-family:var(--font-mono);font-size:0.65rem;font-weight:700;
  padding:0.15rem 0.5rem;border-radius:999px;text-transform:uppercase;
}}
.status-tag.approved{{background:rgba(16,185,129,0.15);color:var(--emerald-light);border:1px solid rgba(16,185,129,0.3)}}
.status-tag.flagged{{background:rgba(244,63,94,0.15);color:var(--rose-light);border:1px solid rgba(244,63,94,0.3)}}
.status-tag.pending{{background:rgba(245,158,11,0.15);color:var(--amber-light);border:1px solid rgba(245,158,11,0.3)}}

.card-image-box{{
  width:100%;aspect-ratio:16/10;background:#ffffff;border-radius:var(--radius-sm);
  border:1px solid var(--border);overflow:hidden;display:flex;align-items:center;justify-content:center;
  padding:0.6rem;position:relative;cursor:zoom-in;
}}
.card-image-box img{{max-width:100%;max-height:100%;object-fit:contain;transition:transform 0.3s}}
.card-image-box:hover img{{transform:scale(1.08)}}
.img-broken-notice{{
  color:var(--rose-light);font-family:var(--font-mono);font-size:0.7rem;text-align:center;
  display:none;align-items:center;justify-content:center;flex-direction:column;gap:0.25rem;
}}

.card-title{{
  font-size:0.85rem;font-weight:700;color:var(--text-primary);
  line-height:1.4;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;
  min-height:2.4em;
}}
.card-meta-strip{{
  display:flex;align-items:center;justify-content:space-between;gap:0.5rem;
  font-family:var(--font-mono);font-size:0.72rem;color:var(--text-secondary);
}}
.category-pill{{
  font-size:0.65rem;font-weight:600;padding:0.1rem 0.45rem;border-radius:4px;
  background:var(--bg-input);border:1px solid var(--border);color:var(--cyan-light);
  white-space:nowrap;max-width:160px;overflow:hidden;text-overflow:ellipsis;
}}
.price-tag{{color:var(--text-primary);font-weight:800}}

.url-input-wrap{{display:flex;flex-direction:column;gap:0.35rem}}
.url-input-row{{display:flex;gap:0.35rem}}
.url-field{{
  flex:1;font-family:var(--font-mono);font-size:0.68rem;
  background:var(--bg-input);border:1px solid var(--border);border-radius:var(--radius-sm);
  padding:0.35rem 0.55rem;color:var(--text-primary);outline:none;
}}
.url-field:focus{{border-color:var(--cyan);box-shadow:0 0 0 2px var(--cyan-glow)}}
.btn-preview{{
  padding:0.35rem 0.6rem;font-family:var(--font-mono);font-size:0.68rem;font-weight:700;
  background:rgba(6,182,212,0.15);color:var(--cyan-light);border:1px solid rgba(6,182,212,0.3);
  border-radius:var(--radius-sm);cursor:pointer;
}}
.btn-preview:hover{{background:var(--cyan);color:#000}}

.search-links-row{{
  display:flex;align-items:center;gap:0.3rem;flex-wrap:wrap;
}}
.search-chip{{
  font-family:var(--font-mono);font-size:0.62rem;font-weight:700;
  padding:0.15rem 0.45rem;border-radius:3px;text-decoration:none;
  background:rgba(255,255,255,0.04);border:1px solid var(--border);color:var(--text-secondary);
  transition:all 0.15s ease;
}}
.search-chip:hover{{background:var(--bg-card-hover);color:var(--text-primary);border-color:var(--border-hover)}}
.search-chip.google{{color:#60a5fa;border-color:rgba(96,165,250,0.3)}}
.search-chip.robu{{color:#34d399;border-color:rgba(52,211,153,0.3)}}
.search-chip.amazon{{color:#fbbf24;border-color:rgba(251,191,36,0.3)}}
.search-chip.probots{{color:#c084fc;border-color:rgba(192,132,252,0.3)}}

.card-actions{{
  display:grid;grid-template-columns:1fr 1fr;gap:0.4rem;padding-top:0.5rem;
  border-top:1px solid var(--border);
}}
.action-btn{{
  font-family:var(--font-mono);font-size:0.72rem;font-weight:700;
  padding:0.4rem 0.5rem;border-radius:var(--radius-sm);cursor:pointer;
  display:flex;align-items:center;justify-content:center;gap:0.3rem;
  border:1px solid transparent;transition:all 0.15s ease;
}}
.action-btn.approve{{background:rgba(16,185,129,0.15);color:var(--emerald-light);border-color:rgba(16,185,129,0.3)}}
.action-btn.approve:hover{{background:var(--emerald);color:#000}}
.action-btn.flag{{background:rgba(244,63,94,0.12);color:var(--rose-light);border-color:rgba(244,63,94,0.3)}}
.action-btn.flag:hover{{background:var(--rose);color:#fff}}

.toast{{
  position:fixed;bottom:24px;right:24px;z-index:999;
  background:rgba(14,20,36,0.95);backdrop-filter:blur(12px);
  border:1px solid var(--emerald);border-radius:var(--radius-md);
  padding:0.75rem 1.25rem;font-family:var(--font-mono);font-size:0.8rem;
  color:var(--text-primary);box-shadow:0 10px 30px rgba(0,0,0,0.5);
  display:none;align-items:center;gap:0.5rem;animation:slideUp 0.25s ease;
}}
@keyframes slideUp{{from{{transform:translateY(20px);opacity:0}}to{{transform:translateY(0);opacity:1}}}}

.zoom-modal{{
  position:fixed;inset:0;background:rgba(5,8,15,0.85);backdrop-filter:blur(8px);
  z-index:500;display:none;align-items:center;justify-content:center;padding:2rem;cursor:zoom-out;
}}
.zoom-modal.active{{display:flex}}
.zoom-modal img{{max-width:90vw;max-height:85vh;border-radius:var(--radius-md);background:#ffffff;padding:1rem;object-fit:contain}}
</style>
</head>
<body>
<div class="bg-mesh"></div>
<div class="bg-grid"></div>

<!-- HEADER -->
<header>
  <div class="header-inner">
    <div class="brand-box">
      <div class="brand-icon">⚡</div>
      <div>
        <div class="brand-title">ELECTRODY</div>
        <div style="font-family:var(--font-mono);font-size:0.65rem;color:var(--text-muted)">COMPONENT VERIFICATION</div>
      </div>
      <span class="brand-badge">{badge}</span>
    </div>

    <div class="header-actions">
      <button class="btn btn-primary" onclick="saveLocalEdits(); showToast('💾 All verification changes saved!')">
        💾 Save Edits
      </button>
      <button class="btn btn-cyan" onclick="exportVerifiedCSV()">
        📥 Export CSV
      </button>
    </div>
  </div>
</header>

<!-- TELEMETRY & PROGRESS -->
<div class="telemetry-strip">
  <div class="telemetry-inner">
    <div class="progress-box">
      <span class="progress-text" id="progRatio">0 / 0 VERIFIED</span>
      <div class="progress-bar-wrap">
        <div class="progress-bar-fill" id="progBarFill"></div>
      </div>
      <span class="progress-text" id="progPct">0%</span>
    </div>

    <div class="sync-status-pill" id="liveSyncStatus">
      <span class="live-dot"></span>
      <span id="syncStatusText">Connecting to Google Sheet...</span>
    </div>
  </div>
</div>

<!-- STATS TILES -->
<div class="stats-container">
  <div class="stats-grid">
    <div class="stat-tile">
      <div class="stat-label">Total in Station</div>
      <div class="stat-value" id="statTotal">0</div>
      <div class="stat-sub">{badge}</div>
    </div>
    <div class="stat-tile">
      <div class="stat-label">Clean & Approved</div>
      <div class="stat-value" style="color:var(--emerald-light)" id="statApproved">0</div>
      <div class="stat-sub">Valid Photo Verified</div>
    </div>
    <div class="stat-tile">
      <div class="stat-label">Needs Replacement URL</div>
      <div class="stat-value" style="color:var(--rose-light)" id="statFlagged">0</div>
      <div class="stat-sub">Old Link / Missing Image</div>
    </div>
    <div class="stat-tile">
      <div class="stat-label">Pending Review</div>
      <div class="stat-value" style="color:var(--amber-light)" id="statPending">0</div>
      <div class="stat-sub">Awaiting Decision</div>
    </div>
  </div>
</div>

<!-- TOOLBAR -->
<div class="toolbar-container">
  <div class="toolbar-inner">
    <div class="filter-pills">
      <button class="filter-pill active" onclick="setFilter('all', this)">All Items</button>
      <button class="filter-pill" onclick="setFilter('needs_image', this)">Needs Image / Flagged</button>
      <button class="filter-pill" onclick="setFilter('approved', this)">Approved</button>
      <button class="filter-pill" onclick="setFilter('pending', this)">Pending</button>
    </div>

    <div class="search-input-wrap">
      <input type="text" id="searchBox" class="search-input" placeholder="Search by name, SKU (ETD-0001), category..." oninput="handleSearch(this.value)">
    </div>
  </div>
</div>

<!-- MAIN WORKSPACE -->
<main>
  <div class="card-grid" id="cardGrid"></div>
</main>

<div class="toast" id="toast"></div>
<div class="zoom-modal" id="zoomModal" onclick="closeZoom()">
  <img id="zoomImg" src="" alt="Zoom Preview">
</div>

<script>
const STATION_MODE = "{mode}";
const STORAGE_KEY = "electrody_station_" + STATION_MODE;

let items = {json.dumps(initial_items)};
let activeFilter = 'all';
let searchQuery = '';

function formatSku(id, gidx) {{
  if (!id) return `ETD-${{String(gidx).padStart(4, '0')}}`;
  const clean = String(id).replace(/^(om-|gorobo-)/i, '').replace(/[^a-zA-Z0-9]/g, '');
  return 'ETD-' + (clean.length > 8 ? clean.slice(0, 8).toUpperCase() : clean.toUpperCase().padStart(4, '0'));
}}

function initStation() {{
  const statusEl = document.getElementById('syncStatusText');
  
  // Merge saved local storage edits
  const saved = localStorage.getItem(STORAGE_KEY);
  if (saved) {{
    try {{
      const editsMap = JSON.parse(saved);
      items.forEach(it => {{
        if (editsMap[it.gidx]) {{
          Object.assign(it, editsMap[it.gidx]);
        }}
      }});
    }} catch (e) {{
      console.warn('Could not load local storage:', e);
    }}
  }}

  if (statusEl) {{
    statusEl.textContent = `${{items.length}} Items Loaded`;
  }}
  renderCards();
  updateStats();
}}

function saveLocalEdits() {{
  const editsMap = {{}};
  items.forEach(it => {{
    editsMap[it.gidx] = {{
      verifiedImage: it.verifiedImage,
      currentImage: it.currentImage,
      status: it.status,
      price: it.price
    }};
  }});
  localStorage.setItem(STORAGE_KEY, JSON.stringify(editsMap));
}}

function renderCards() {{
  const grid = document.getElementById('cardGrid');
  const q = searchQuery.toLowerCase().trim();

  const filtered = items.filter(it => {{
    if (activeFilter === 'approved' && it.status !== 'approved') return false;
    if (activeFilter === 'flagged' && it.status !== 'flagged') return false;
    if (activeFilter === 'pending' && it.status !== 'pending') return false;
    if (activeFilter === 'needs_image' && it.status === 'approved') return false;

    if (q) {{
      const matchName = it.name.toLowerCase().includes(q);
      const matchSku = it.sku.toLowerCase().includes(q);
      const matchCat = it.category.toLowerCase().includes(q);
      const matchId = it.id.toLowerCase().includes(q);
      if (!matchName && !matchSku && !matchCat && !matchId) return false;
    }}
    return true;
  }});

  if (filtered.length === 0) {{
    grid.innerHTML = `
      <div style="grid-column: 1 / -1; text-align: center; padding: 4rem; background: var(--bg-card); border-radius: var(--radius-md); border: 1px solid var(--border)">
        <div style="font-size: 2rem; margin-bottom: 0.5rem">🔍</div>
        <div style="font-weight: 800; font-size: 1.1rem">No matching components found</div>
        <div style="font-size: 0.8rem; color: var(--text-muted); margin-top: 0.25rem">Try adjusting your filter or search query.</div>
      </div>
    `;
    return;
  }}

  grid.innerHTML = filtered.map(it => {{
    const qTerm = encodeURIComponent(it.name.replace(/for arduino|raspberry pi|compatible|module|diy|projects/gi, '').trim());
    const displayImg = it.currentImage || it.verifiedImage || it.origImage || '';

    return `
      <div class="item-card ${{it.status}}" id="card-${{it.gidx}}">
        <!-- Top Bar -->
        <div class="card-header">
          <button class="sku-badge" onclick="copyText('${{it.sku}}')" title="Copy SKU">
            <span>#${{it.gidx}}</span> · <strong>${{it.sku}}</strong>
          </button>
          <span class="status-tag ${{it.status}}">${{it.status}}</span>
        </div>

        <!-- Image Box with GitHub Raw Mirror fallback for GoRoBo links -->
        <div class="card-image-box" onclick="openZoom('${{displayImg}}')">
          <img 
            src="${{displayImg}}" 
            alt="${{it.name}}" 
            loading="lazy" 
            onerror="if(!this.dataset.triedGithub && (this.src.includes('images/products/') || this.src.includes('gorobo.amazecc'))){{ this.dataset.triedGithub='true'; const f=this.src.split('/').pop(); this.src='https://raw.githubusercontent.com/AmazeContinuityProjects/GoRoboOld/main/public/images/products/'+f; }} else {{ this.style.display='none'; this.nextElementSibling.style.display='flex'; }}"
          >
          <div class="img-broken-notice">
            <span>⚠️ Image Preview Error</span>
            <span style="font-size: 0.6rem; color: var(--text-muted)">Search below & paste link</span>
          </div>
        </div>

        <!-- Title & Category -->
        <div>
          <h3 class="card-title" title="${{it.name}}">${{it.name}}</h3>
          <div class="card-meta-strip" style="margin-top: 0.4rem">
            <span class="category-pill" title="${{it.category}}">${{it.category}}</span>
            <span class="price-tag">₹${{it.price}}</span>
          </div>
        </div>

        <!-- Quick Search Engine Links -->
        <div class="search-links-row">
          <a href="https://www.google.com/search?tbm=isch&q=${{qTerm}}+component" target="_blank" class="search-chip google">🔍 Google</a>
          <a href="https://robu.in/?s=${{qTerm}}&post_type=product" target="_blank" class="search-chip robu">⚡ Robu</a>
          <a href="https://www.amazon.in/s?k=${{qTerm}}" target="_blank" class="search-chip amazon">📦 Amazon</a>
          <a href="https://probots.co.in/catalogsearch/result/?q=${{qTerm}}" target="_blank" class="search-chip probots">🤖 Probots</a>
        </div>

        <!-- URL Input & Actions -->
        <div class="url-input-wrap">
          <div class="url-input-row">
            <input 
              type="text" 
              id="inp-url-${{it.gidx}}" 
              class="url-field" 
              placeholder="Paste direct clean .png/.jpg link..." 
              value="${{it.verifiedImage || it.origImage || ''}}"
              onchange="updateItemUrl(${{it.gidx}}, this.value)"
            >
            <button class="btn-preview" onclick="previewImage(${{it.gidx}})">Preview</button>
          </div>

          <div class="card-actions">
            <button class="action-btn approve" onclick="approveItem(${{it.gidx}})">
              ✓ Approve
            </button>
            <button class="action-btn flag" onclick="flagItem(${{it.gidx}})">
              ✗ Flag Broken
            </button>
          </div>
        </div>
      </div>
    `;
  }}).join('');
}}

function updateItemUrl(gidx, val) {{
  const it = items.find(d => d.gidx === gidx);
  if (!it) return;
  it.verifiedImage = val.trim();
  if (val.trim()) {{
    it.currentImage = val.trim();
  }}
  saveLocalEdits();
  showToast(`Updated image URL for #${{gidx}}`);
}}

function previewImage(gidx) {{
  const inp = document.getElementById(`inp-url-${{gidx}}`);
  if (!inp || !inp.value.trim()) return showToast('⚠️ Paste an image URL first!');
  const it = items.find(d => d.gidx === gidx);
  if (it) {{
    it.verifiedImage = inp.value.trim();
    it.currentImage = inp.value.trim();
    saveLocalEdits();
    renderCards();
    showToast(`👁 Preview updated for #${{gidx}}`);
  }}
}}

function approveItem(gidx) {{
  const it = items.find(d => d.gidx === gidx);
  if (!it) return;
  const inp = document.getElementById(`inp-url-${{gidx}}`);
  if (inp && inp.value.trim()) {{
    it.verifiedImage = inp.value.trim();
    it.currentImage = inp.value.trim();
  }}
  it.status = 'approved';
  saveLocalEdits();
  renderCards();
  updateStats();
  showToast(`✓ Approved #${{gidx}}: ${{it.sku}}`);
}}

function flagItem(gidx) {{
  const it = items.find(d => d.gidx === gidx);
  if (!it) return;
  it.status = 'flagged';
  saveLocalEdits();
  renderCards();
  updateStats();
  showToast(`✗ Flagged #${{gidx}}`);
}}

function updateStats() {{
  const total = items.length;
  const approved = items.filter(d => d.status === 'approved').length;
  const flagged = items.filter(d => d.status === 'flagged').length;
  const pending = items.filter(d => d.status === 'pending').length;

  document.getElementById('statTotal').textContent = total;
  document.getElementById('statApproved').textContent = approved;
  document.getElementById('statFlagged').textContent = flagged;
  document.getElementById('statPending').textContent = pending;

  const pct = total > 0 ? Math.round((approved / total) * 100) : 0;
  document.getElementById('progPct').textContent = `${{pct}}%`;
  document.getElementById('progRatio').textContent = `${{approved}} / ${{total}} VERIFIED`;
  document.getElementById('progBarFill').style.width = `${{pct}}%`;
}}

function setFilter(filter, btn) {{
  activeFilter = filter;
  document.querySelectorAll('.filter-pill').forEach(b => b.classList.remove('active'));
  btn.classList.add('active');
  renderCards();
}}

function handleSearch(val) {{
  searchQuery = val;
  renderCards();
}}

function copyText(txt) {{
  navigator.clipboard?.writeText(txt);
  showToast(`📋 Copied: ${{txt}}`);
}}

function exportVerifiedCSV() {{
  const headers = ['Global ID', 'Component ID', 'SKU', 'Name', 'Category', 'Price (INR)', 'Verified Image', 'Status'];
  const rows = items.map(it => [
    it.gidx,
    it.id,
    it.sku,
    `"${{it.name.replace(/"/g, '""')}}"`,
    `"${{it.category}}"`,
    it.price,
    `"${{it.verifiedImage || it.currentImage || ''}}"`,
    it.status
  ]);

  const csvContent = 'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows.map(e => e.join(','))].join('\\n');
  const encodedUri = encodeURI(csvContent);
  const link = document.createElement('a');
  link.setAttribute('href', encodedUri);
  link.setAttribute('download', `${{STATION_MODE}}_verified_${{new Date().toISOString().slice(0,10)}}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  showToast('📥 Downloaded verified CSV file!');
}}

function openZoom(src) {{
  if (!src) return;
  const modal = document.getElementById('zoomModal');
  const img = document.getElementById('zoomImg');
  img.src = src;
  modal.classList.add('active');
}}
function closeZoom() {{
  document.getElementById('zoomModal').classList.remove('active');
}}

let _toastTimer;
function showToast(msg) {{
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.style.display = 'flex';
  clearTimeout(_toastTimer);
  _toastTimer = setTimeout(() => {{ t.style.display = 'none'; }}, 2400);
}}

// Initialize
initStation();
</script>
</body>
</html>
"""

def generate_all():
    rows = fetch_sheet_rows()
    print(f"Total components in master dataset: {len(rows)}")

    gorobo_items = []
    other_items = []

    for idx, r in enumerate(rows):
        gidx = int(r.get('Global ID') or (idx + 1))
        cid = r.get('Component ID') or f"etd-{gidx}"
        name = r.get('Name') or f"Component {gidx}"
        cat = r.get('Category') or "Electronic Components"
        price = float((r.get('Price (INR)') or '0').replace(',', '').strip() or '0')
        
        orig_img = (r.get('Original Image') or '').strip()
        verified_img = (r.get('Verified Image') or '').strip()
        
        is_gorobo = (r.get('Source') == 'Go RoBo') or ('gorobo-' in cid) or ('gorobo.amazecc' in orig_img)
        
        current_img = verified_img if verified_img else orig_img
        status = r.get('Status', 'pending').lower()
        if status not in ['approved', 'flagged']:
            status = 'approved' if verified_img and 'gorobo.amazecc' not in verified_img else 'pending'

        item_obj = {
            "gidx": gidx,
            "id": cid,
            "sku": f"ETD-{gidx:04d}",
            "name": name,
            "category": cat,
            "price": price,
            "origImage": orig_img,
            "verifiedImage": verified_img or orig_img,
            "currentImage": current_img,
            "status": status,
            "notes": r.get('Reviewer Notes', '')
        }

        if is_gorobo:
            gorobo_items.append(item_obj)
        else:
            other_items.append(item_obj)

    print(f"GoRoBo Components: {len(gorobo_items)}")
    print(f"Remaining Components: {len(other_items)}")

    # 1. Station 1: GoRoBo Components
    gorobo_html = build_station_html(
        title="GoRoBo Components Verification",
        badge=f"GOROBO BATCH ({len(gorobo_items)} ITEMS)",
        mode="gorobo_only",
        initial_items=gorobo_items
    )

    # 2. Station 2: Remaining Catalog
    remaining_html = build_station_html(
        title="Remaining Catalog Verification",
        badge=f"MAIN CATALOG ({len(other_items)} ITEMS)",
        mode="remaining_only",
        initial_items=other_items
    )

    # Save to manual_verification_batches/team_htmls and frontend/public
    targets = [
        (os.path.join(TEAM_HTMLS_DIR, "gorobo_220_verification.html"), gorobo_html),
        (os.path.join(PUBLIC_DIR, "gorobo_220.html"), gorobo_html),
        (os.path.join(TEAM_HTMLS_DIR, "remaining_catalog_verification.html"), remaining_html),
        (os.path.join(PUBLIC_DIR, "remaining_catalog.html"), remaining_html),
    ]

    for path, content in targets:
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w", encoding="utf-8") as f:
            f.write(content)
        print(f"  ✓ Written: {os.path.relpath(path, WORKSPACE_ROOT)}")

    print("✨ Both verification stations successfully generated and live!")

if __name__ == "__main__":
    generate_all()
