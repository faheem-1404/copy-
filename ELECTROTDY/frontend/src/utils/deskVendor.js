/**
 * Vendor master (audited Excel bills) for Desk bill analysis.
 *
 * The master is one Firestore doc (`deskVendor/master`) with a shipped seed at
 * /data/vendor_master.json as fallback, so the analysis works before any
 * upload. Matching mirrors deskMatch's token overlap: a component pasted from
 * a WhatsApp bill ("ESP32", "10K Resistor") lands on the audited row and shows
 * its bill reference + rate; a miss simply reads "not present".
 *
 * Excel parsing is a dynamic import of SheetJS so the 400 kB parser only
 * loads when a workbook is actually uploaded.
 */

import { db } from '../firebase';
import { doc, getDoc, setDoc, serverTimestamp } from 'firebase/firestore';
import { normalizeText } from './searchIndex';

export const VENDOR_SEED_URL = '/data/vendor_master.json';

function num(value) {
  const n = Number(String(value ?? '').replace(/[₹,\s]/g, ''));
  return Number.isFinite(n) ? n : 0;
}

/** Read Firestore master first, fall back to the shipped seed JSON. */
export async function loadVendorMaster() {
  try {
    const snap = await getDoc(doc(db, 'deskVendor', 'master'));
    if (snap.exists()) {
      const d = snap.data();
      if (Array.isArray(d.rows) && d.rows.length) {
        return { ...d, payable: d.payable || [], origin: 'firestore' };
      }
    }
  } catch (e) {
    console.warn('Vendor master Firestore read skipped:', e?.code || e?.message || e);
  }
  try {
    const resp = await fetch(VENDOR_SEED_URL, { cache: 'no-cache' });
    if (resp.ok) {
      const d = await resp.json();
      if (Array.isArray(d.rows)) return { ...d, origin: 'seed' };
    }
  } catch (e) {
    console.warn('Vendor master seed read failed:', e?.message || e);
  }
  return { source: '', importedAt: '', rows: [], payable: [], origin: 'none' };
}

/** Persist an uploaded/parsed master so every Desk session sees it. */
export async function saveVendorMaster(master) {
  const rows = Array.isArray(master?.rows) ? master.rows : [];
  const payload = {
    source: String(master?.source || '').slice(0, 200),
    importedAt: new Date().toISOString(),
    rowCount: rows.length,
    rows,
    payable: Array.isArray(master?.payable) ? master.payable : [],
    updatedAt: serverTimestamp(),
  };
  await setDoc(doc(db, 'deskVendor', 'master'), payload);
  return { ...payload, origin: 'firestore' };
}

function scoreRow(nameNorm, nameTokens, row) {
  const pNorm = normalizeText(row?.itemName);
  if (!pNorm) return 0;
  if (pNorm === nameNorm) return 100;
  if (pNorm.startsWith(nameNorm) || nameNorm.startsWith(pNorm)) return 80;
  const pTokens = pNorm.split(' ').filter((t) => t.length > 1);
  let hits = 0;
  for (const t of nameTokens) {
    if (pTokens.includes(t)) hits += 1;
    else if (pTokens.some((pt) => pt.includes(t) && t.length >= 4)) hits += 0.5;
  }
  const ratioA = nameTokens.length ? hits / nameTokens.length : 0;
  // Symmetric coverage: master names are short ("ESP32") while slip names can
  // be long ("ESP32 Dev Kit V1 …") — score how much of the master the item
  // covers too, otherwise the short audited row never clears the threshold.
  let hitsB = 0;
  for (const t of pTokens) {
    if (nameTokens.includes(t)) hitsB += 1;
    else if (nameTokens.some((nt) => nt.includes(t) && t.length >= 4)) hitsB += 0.5;
  }
  const ratioB = pTokens.length ? hitsB / pTokens.length : 0;
  const ratio = Math.max(ratioA, ratioB);
  if (ratio < 0.5) return 0;
  return Math.round(ratio * 60);
}

/**
 * Best audited row for a component name + every other bill it appears in.
 * @returns {{ row: object|null, score: number, occurrences: object[] }}
 */
export function matchVendorItem(name, rows) {
  const empty = { row: null, score: 0, occurrences: [] };
  if (!name || !Array.isArray(rows) || !rows.length) return empty;
  const nameNorm = normalizeText(name);
  const nameTokens = nameNorm.split(' ').filter((t) => t.length > 1);
  if (!nameNorm) return empty;

  let best = null;
  let bestScore = 0;
  for (const row of rows) {
    const s = scoreRow(nameNorm, nameTokens, row);
    if (s > bestScore) {
      bestScore = s;
      best = row;
      if (s >= 100) break;
    }
  }
  if (bestScore < 40 || !best) return empty;

  const bNorm = normalizeText(best.itemName);
  const occurrences = rows.filter((r) => normalizeText(r.itemName) === bNorm);
  return { row: best, score: bestScore, occurrences };
}

/** Attach vendor-master reference fields onto one analysis line item. */
export function enrichItemWithVendor(item, master) {
  const { row, occurrences } = matchVendorItem(item?.name, master?.rows);
  return {
    ...item,
    vendorRef: row ? String(row.billReference || '') : '',
    vendorPrice: row ? num(row.unitPrice) : 0,
    vendorStatus: row ? String(row.status || '') : '',
    vendorQty: row ? num(row.quantity) : 0,
    vendorLineTotal: row ? num(row.lineTotal) : 0,
    vendorBillTotal: row ? num(row.billTotal) : 0,
    vendorStatedTotal: row ? num(row.vendorStatedTotal) : 0,
    vendorMathError: row ? num(row.vendorMathError) : 0,
    vendorOccurrences: occurrences.map((o) => ({
      billReference: String(o.billReference || ''),
      status: String(o.status || ''),
      quantity: num(o.quantity),
      unitPrice: num(o.unitPrice),
      lineTotal: num(o.lineTotal),
    })),
  };
}

export function enrichItemsWithVendor(items, master) {
  return (items || []).map((it) => enrichItemWithVendor(it, master));
}

/** Cost basis for profit: live quoted rate first, audited master rate next. */
export function lineUnitCost(item) {
  const quoted = num(item?.unitPrice);
  if (quoted > 0) return quoted;
  return num(item?.vendorPrice);
}

/** Line profit (website − cost) × qty; null when either side is unknown. */
export function lineProfit(item) {
  const cost = lineUnitCost(item);
  const website = num(item?.websitePrice);
  if (cost <= 0 || website <= 0) return null;
  const qty = Math.max(1, num(item?.qty) || 1);
  return (website - cost) * qty;
}

export function quoteTotals(items) {
  let cost = 0;
  let website = 0;
  let profit = 0;
  let costLines = 0;
  let websiteLines = 0;
  let profitLines = 0;
  for (const it of items || []) {
    const qty = Math.max(1, num(it?.qty) || 1);
    const unitCost = lineUnitCost(it);
    const site = num(it?.websitePrice);
    if (unitCost > 0) {
      cost += unitCost * qty;
      costLines += 1;
    }
    if (site > 0) {
      website += site * qty;
      websiteLines += 1;
    }
    const p = lineProfit(it);
    if (p !== null) {
      profit += p;
      profitLines += 1;
    }
  }
  const margin = website > 0 && profitLines ? Math.round((profit / website) * 1000) / 10 : 0;
  return { cost, website, profit, margin, costLines, websiteLines, profitLines };
}

// ── Excel parsing ──────────────────────────────────────────────────────────

function sheetObjects(XLSX, ws) {
  const grid = XLSX.utils.sheet_to_json(ws, { header: 1, blankrows: false, defval: '' });
  if (!grid.length) return [];
  // Only probe the first few rows for the header — notes like "items cost
  // 640" live further down and must not be mistaken for it.
  let headerIdx = -1;
  for (let i = 0; i < Math.min(grid.length, 5); i++) {
    if (grid[i].some((c) => /item|bill|component/i.test(String(c)))) {
      headerIdx = i;
      break;
    }
  }
  if (headerIdx === -1) headerIdx = 0;
  const header = grid[headerIdx].map((c) => String(c).trim());
  return grid.slice(headerIdx + 1).map((r) => {
    const o = {};
    header.forEach((h, i) => {
      if (h) o[h] = r[i];
    });
    return o;
  });
}

function pick(obj, patterns) {
  const keys = Object.keys(obj);
  for (const re of patterns) {
    const key = keys.find((k) => re.test(k));
    if (key !== undefined) return obj[key];
  }
  return '';
}

/**
 * Parse a vendor-bills workbook (the Master_Complete_Audit layout or any
 * sheet with Item Name / Unit Price style headers) into master shape.
 */
export async function parseVendorWorkbook(file) {
  const XLSX = await import('xlsx');
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: 'array' });

  const auditName =
    wb.SheetNames.find((n) => /audit|component|item/i.test(n)) || wb.SheetNames[0];
  const auditObjs = sheetObjects(XLSX, wb.Sheets[auditName]);
  const rows = auditObjs
    .map((o) => ({
      billReference: String(pick(o, [/bill.*ref/i, /reference/i, /^ref$/i]) || '').trim(),
      status: String(pick(o, [/^status$/i, /status/i]) || '').trim(),
      itemName: String(pick(o, [/item.*name/i, /^item$/i, /component/i]) || '').trim(),
      quantity: num(pick(o, [/quantit/i, /^qty$/i])),
      unitPrice: num(pick(o, [/unit.*price/i, /^price/i, /rate/i])),
      lineTotal: num(pick(o, [/line.*total/i])),
      billTotal: num(pick(o, [/calculated.*total/i, /bill.*total/i, /calc.*total/i])),
      vendorStatedTotal: num(pick(o, [/vendor.*stated/i, /stated.*total/i])),
      vendorMathError: num(pick(o, [/math.*error/i, /error/i])),
    }))
    .filter((r) => r.itemName);

  const payableName = wb.SheetNames.find((n) => /payable|final.*amount|amount/i.test(n));
  let payable = [];
  if (payableName) {
    payable = sheetObjects(XLSX, wb.Sheets[payableName])
      .map((o) => ({
        billReference: String(pick(o, [/bill.*ref/i, /reference/i]) || '').trim(),
        amount: num(pick(o, [/final.*payable/i, /amount/i, /payable/i])),
        notes: String(pick(o, [/notes?/i, /remark/i]) || '').trim(),
      }))
      .filter((r) => r.billReference);
  }

  if (!rows.length) {
    throw new Error('No item rows found — needs an “Item Name” column.');
  }
  return {
    source: String(file.name || 'upload.xlsx').slice(0, 200),
    importedAt: new Date().toISOString(),
    rowCount: rows.length,
    rows,
    payable,
    origin: 'firestore',
  };
}

// ── Printable vendor quote ─────────────────────────────────────────────────

function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function money(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  return `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/**
 * Costing / vendor-quote sheet: every component with its audited vendor rate,
 * the website price, and the profit — the two price columns side by side.
 */
export function buildVendorQuoteHtml(items, meta = {}) {
  const totals = quoteTotals(items);
  const rows = (items || [])
    .map((it, i) => {
      const p = lineProfit(it);
      return `<tr>
        <td class="ctr">${i + 1}</td>
        <td>${esc(it.name)}${it.rawText ? `<div class="vq-raw">${esc(it.rawText)}</div>` : ''}</td>
        <td class="num">${Math.max(1, num(it.qty) || 1)}</td>
        <td class="vq-ref">${it.vendorRef ? esc(it.vendorRef) : '<span class="vq-miss">not present</span>'}</td>
        <td class="num">${money(lineUnitCost(it))}</td>
        <td class="num">${num(it.websitePrice) > 0 ? money(it.websitePrice) : '—'}</td>
        <td class="num ${p !== null && p < 0 ? 'vq-neg' : ''}">${p === null ? '—' : money(p)}</td>
      </tr>`;
    })
    .join('\n');

  const date = new Date().toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Vendor Quote${meta.title ? ` · ${esc(meta.title)}` : ''}</title>
<style>
  .vq-sheet {
    width: 210mm; min-height: 297mm; margin: 0; padding: 14mm;
    background: #fff; color: #10161d;
    font-family: Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;
    box-sizing: border-box;
  }
  .vq-top { display: flex; justify-content: space-between; gap: 2rem; padding-bottom: 1rem; border-bottom: 2px solid #10161d; }
  .vq-brand { display: flex; gap: 0.85rem; }
  .vq-mark { width: 42px; height: 42px; border-radius: 11px; background: #5B21B6; color: #fff; display: grid; place-items: center; font-weight: 900; font-size: 1.25rem; }
  .vq-name { margin: 0; font-size: 1.3rem; font-weight: 800; letter-spacing: -0.02em; }
  .vq-tag { font-size: 0.72rem; color: #5b6672; margin-top: 0.15rem; }
  .vq-meta { font-size: 0.72rem; color: #5b6672; margin-top: 0.4rem; line-height: 1.55; }
  .vq-title { text-align: right; }
  .vq-title h1 { margin: 0; font-size: 1.45rem; font-weight: 800; letter-spacing: 0.06em; text-transform: uppercase; }
  .vq-title p { margin: 0.3rem 0 0; font-size: 0.72rem; color: #5b6672; }
  .vq-note { margin-top: 0.9rem; font-size: 0.78rem; color: #5b6672; }
  .vq-table { width: 100%; border-collapse: collapse; margin-top: 1rem; font-size: 0.76rem; }
  .vq-table th {
    text-align: left; padding: 0.55rem 0.45rem; background: #f4f0ff;
    border-top: 1px solid #dcd4f0; border-bottom: 1px solid #dcd4f0;
    font-size: 0.62rem; font-weight: 800; letter-spacing: 0.06em; text-transform: uppercase; color: #5B21B6;
  }
  .vq-table td { padding: 0.5rem 0.45rem; border-bottom: 1px solid #eef1f4; vertical-align: top; }
  .vq-table .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .vq-table .ctr { text-align: center; }
  .vq-raw { font-size: 0.66rem; color: #8a93a0; margin-top: 0.15rem; }
  .vq-ref { font-size: 0.7rem; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; color: #5b6672; }
  .vq-miss { color: #b45309; font-weight: 700; font-family: inherit; }
  .vq-neg { color: #b91c1c; font-weight: 700; }
  .vq-totals { margin-top: 1.1rem; margin-left: auto; width: 300px; }
  .vq-row { display: flex; justify-content: space-between; gap: 1rem; padding: 0.34rem 0; font-size: 0.82rem; }
  .vq-row span:first-child { color: #5b6672; }
  .vq-row--grand { margin-top: 0.4rem; padding: 0.7rem 0.75rem; background: #5B21B6; color: #fff; border-radius: 7px; font-weight: 800; font-size: 0.95rem; }
  .vq-row--grand span:first-child { color: rgba(255,255,255,0.85); }
  .vq-sign { margin-top: 2rem; display: flex; justify-content: flex-end; }
  .vq-sign div { text-align: center; min-width: 190px; border-top: 1px solid #dcd4f0; padding-top: 0.4rem; font-size: 0.75rem; font-weight: 700; }
  .vq-sign small { display: block; font-weight: 500; color: #5b6672; margin-top: 0.15rem; }
  @media print { @page { size: A4; margin: 12mm; } body { margin: 0; } .vq-sheet { width: auto; min-height: auto; padding: 0; } }
</style>
</head>
<body>
<div class="vq-sheet">
  <header class="vq-top">
    <div class="vq-brand">
      <div class="vq-mark">E</div>
      <div>
        <h2 class="vq-name">ELECTRODY</h2>
        <div class="vq-tag">Precision Electronics &amp; Robotics Hardware</div>
        <div class="vq-meta">Chennai, Tamil Nadu 600000<br>+91 88254 71588 · electrotdy@gmail.com</div>
      </div>
    </div>
    <div class="vq-title">
      <h1>Vendor Quote</h1>
      <p>Costing &amp; profit sheet · ${esc(date)}</p>
    </div>
  </header>

  <p class="vq-note">
    Vendor reference from ${esc(meta.source || 'audited vendor bills master')}
    ${meta.matched != null ? ` · ${meta.matched}/${items.length} components matched` : ''}
    ${meta.note ? ` · ${esc(meta.note)}` : ''}
  </p>

  <table class="vq-table">
    <thead>
      <tr>
        <th style="width:24px">#</th>
        <th>Component</th>
        <th class="num" style="width:38px">Qty</th>
        <th style="width:120px">Vendor ref (Excel)</th>
        <th class="num" style="width:78px">Vendor ₹</th>
        <th class="num" style="width:78px">Website ₹</th>
        <th class="num" style="width:84px">Profit ₹</th>
      </tr>
    </thead>
    <tbody>
${rows || `<tr><td colspan="7" style="text-align:center;color:#5b6672;padding:1.5rem">No line items</td></tr>`}
    </tbody>
  </table>

  <div class="vq-totals">
    <div class="vq-row"><span>Vendor cost</span><span>${money(totals.cost)}</span></div>
    <div class="vq-row"><span>Website value</span><span>${money(totals.website)}</span></div>
    <div class="vq-row vq-row--grand"><span>Profit${totals.margin ? ` (${totals.margin}%)` : ''}</span><span>${money(totals.profit)}</span></div>
  </div>

  <div class="vq-sign">
    <div>For ELECTRODY<small>Desk · Vendor Quote</small></div>
  </div>
</div>
</body>
</html>`;
}
