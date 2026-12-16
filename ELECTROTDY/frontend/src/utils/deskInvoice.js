/**
 * ETDY invoice HTML for the Desk Bills tab.
 *
 * Same visual contract as invoices/ETDY-2026-0001.html and
 * scripts/generate-invoice-pdf.mjs: minimal sheet, amount in words, GST row
 * when rate > 0. Rendered into a hidden iframe and printed with window.print,
 * so the browser's Save-as-PDF needs no server-side Chrome.
 */

import { isPaid } from './paymentStatus';

const DASH = '—';

function money(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return DASH;
  return `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function amountInWords(value) {
  const n = Math.floor(Number(value));
  if (!Number.isFinite(n) || n <= 0) return '';
  const ones = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten',
    'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
  const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
  const two = (num) => (num < 20 ? ones[num] : `${tens[Math.floor(num / 10)]}${num % 10 ? ` ${ones[num % 10]}` : ''}`);
  const three = (num) => {
    const h = Math.floor(num / 100);
    const rest = num % 100;
    return [h ? `${ones[h]} Hundred` : '', rest ? two(rest) : ''].filter(Boolean).join(' ');
  };
  const parts = [];
  const crore = Math.floor(n / 10000000);
  const lakh = Math.floor((n % 10000000) / 100000);
  const thousand = Math.floor((n % 100000) / 1000);
  const rest = n % 1000;
  if (crore) parts.push(`${three(crore)} Crore`);
  if (lakh) parts.push(`${two(lakh)} Lakh`);
  if (thousand) parts.push(`${two(thousand)} Thousand`);
  if (rest) parts.push(three(rest));
  return `${parts.join(' ')} Rupees Only`.trim();
}

function dateText(value) {
  const d = value?.toDate ? value.toDate() : new Date(value);
  if (Number.isNaN(d.getTime())) return DASH;
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

/** Extracted so the print stylesheet can live with the component. */
export const INVOICE_CSS = `
.inv-sheet {
  width: 210mm; min-height: 297mm; margin: 0; padding: 14mm;
  background: #fff; color: #10161d;
  font-family: Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;
  box-sizing: border-box;
}
.inv-top { display: flex; justify-content: space-between; gap: 2rem; padding-bottom: 1rem; border-bottom: 2px solid #10161d; }
.inv-brand { display: flex; gap: 0.85rem; }
.inv-brand__mark {
  width: 42px; height: 42px; border-radius: 11px; background: #0f7a52; color: #fff;
  display: grid; place-items: center; font-weight: 900; font-size: 1.25rem;
}
.inv-brand__name { margin: 0; font-size: 1.3rem; font-weight: 800; letter-spacing: -0.02em; }
.inv-brand__tag { font-size: 0.72rem; color: #5b6672; margin-top: 0.15rem; }
.inv-brand__meta { margin-top: 0.4rem; font-size: 0.72rem; line-height: 1.55; color: #5b6672; }
.inv-title { text-align: right; }
.inv-title h1 { margin: 0; font-size: 1.55rem; font-weight: 800; letter-spacing: 0.06em; text-transform: uppercase; }
.inv-title p { margin: 0.15rem 0 0; font-size: 0.72rem; color: #5b6672; letter-spacing: 0.04em; }
.inv-status {
  display: inline-block; margin-top: 0.5rem; padding: 0.2rem 0.6rem;
  border: 1px dashed #d9dee4; border-radius: 999px; font-size: 0.68rem; font-weight: 700; color: #5b6672;
}
.inv-meta {
  display: grid; grid-template-columns: 1.15fr 1fr; gap: 1.25rem;
  padding: 1.1rem 0 1.25rem; border-bottom: 1px solid #d9dee4;
}
.inv-block__label {
  font-size: 0.63rem; font-weight: 800; letter-spacing: 0.11em; text-transform: uppercase;
  color: #5b6672; margin-bottom: 0.4rem;
}
.inv-field { margin-bottom: 0.42rem; font-size: 0.78rem; }
.inv-field__k { color: #5b6672; }
.inv-field__v { font-weight: 600; }
.inv-ph { color: #b9c2cc; font-weight: 600; }
.inv-table { width: 100%; border-collapse: collapse; margin-top: 1.25rem; font-size: 0.78rem; }
.inv-table th {
  text-align: left; padding: 0.6rem 0.5rem; background: #f4f6f8;
  border-top: 1px solid #d9dee4; border-bottom: 1px solid #d9dee4;
  font-size: 0.64rem; font-weight: 800; letter-spacing: 0.07em; text-transform: uppercase; color: #5b6672;
}
.inv-table td { padding: 0.55rem 0.5rem; border-bottom: 1px solid #eef1f4; vertical-align: top; }
.inv-table .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
.inv-table .ctr { text-align: center; }
.inv-sku { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.7rem; color: #5b6672; }
.inv-bottom { display: grid; grid-template-columns: 1fr 280px; gap: 2rem; margin-top: 1.1rem; }
.inv-words {
  font-size: 0.78rem; line-height: 1.6; padding: 0.75rem 0.9rem;
  background: #f7f9fa; border: 1px solid #eef1f4; border-radius: 8px;
}
.inv-words strong { display: block; font-size: 0.63rem; letter-spacing: 0.1em; text-transform: uppercase; color: #5b6672; margin-bottom: 0.25rem; }
.inv-totals__row {
  display: flex; justify-content: space-between; gap: 1rem; padding: 0.34rem 0; font-size: 0.8rem;
}
.inv-totals__row span:first-child { color: #5b6672; }
.inv-totals__row--grand {
  margin-top: 0.4rem; padding: 0.7rem 0.75rem; background: #0f7a52; color: #fff;
  border-radius: 7px; font-weight: 800; font-size: 0.95rem;
}
.inv-totals__row--grand span:first-child { color: rgba(255,255,255,0.85); }
.inv-sign { margin-top: 1.5rem; display: flex; justify-content: flex-end; }
.inv-sign__box { text-align: center; min-width: 190px; }
.inv-sign__line { border-top: 1px solid #d9dee4; padding-top: 0.4rem; font-size: 0.75rem; font-weight: 700; }
.inv-sign__sub { font-size: 0.68rem; color: #5b6672; margin-top: 0.1rem; }
@media print {
  @page { size: A4; margin: 12mm; }
  body { margin: 0; }
  .inv-sheet { width: auto; min-height: auto; padding: 0; }
}
`;

/**
 * Build full invoice HTML document for one order.
 * @param {object} order normalised desk/checkout order
 * @param {object} opts { invoiceNo, status, placeOfSupply, payment, gstRate }
 */
export function buildInvoiceHtml(order, opts = {}) {
  const items = order.items || [];
  const gstRate = Number(opts.gstRate ?? 0);
  const invoiceNo = opts.invoiceNo || order.invoiceNo || order.reference || 'ETDY-DRAFT';
  const status = opts.status || (isPaid(order) ? 'PAID' : 'DUE');
  const total = items.reduce((s, it) => s + (Number(it.qty) || 0) * (Number(it.price ?? it.unitPrice) || 0), 0);
  const words = amountInWords(total);
  const rows = items
    .map(
      (it, i) => `<tr>
        <td class="ctr">${i + 1}</td>
        <td><span class="inv-sku">${esc(it.sku || '—')}</span></td>
        <td>${esc(it.name)}</td>
        <td class="num">${Number(it.qty) || 1}</td>
        <td class="num">${money(Number(it.price ?? it.unitPrice) || 0)}</td>
        <td class="num">${money((Number(it.qty) || 1) * (Number(it.price ?? it.unitPrice) || 0))}</td>
      </tr>`
    )
    .join('\n');

  const gstRow =
    gstRate > 0
      ? `<div class="inv-totals__row"><span>CGST @ ${gstRate / 2}%</span><span class="num">${money((total * gstRate) / 200)}</span></div>
         <div class="inv-totals__row"><span>SGST @ ${gstRate / 2}%</span><span class="num">${money((total * gstRate) / 200)}</span></div>`
      : `<div class="inv-totals__row"><span>GST</span><span class="num">Not charged</span></div>`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Invoice ${esc(invoiceNo)}</title>
<style>${INVOICE_CSS}</style>
</head>
<body>
<div class="inv-sheet">
  <header class="inv-top">
    <div class="inv-brand">
      <div class="inv-brand__mark">E</div>
      <div>
        <h2 class="inv-brand__name">ELECTRODY</h2>
        <div class="inv-brand__tag">Precision Electronics &amp; Robotics Hardware</div>
        <div class="inv-brand__meta">
          <div>Chennai, Tamil Nadu 600000</div>
          <div>+91 88254 71588 &middot; electrotdy@gmail.com</div>
        </div>
      </div>
    </div>
    <div class="inv-title">
      <h1>Tax Invoice</h1>
      <p>ORIGINAL FOR RECIPIENT</p>
      <div class="inv-status">${esc(status)}</div>
    </div>
  </header>

  <section class="inv-meta">
    <div>
      <div class="inv-block__label">Billed To</div>
      <div class="inv-field"><span class="inv-field__k">Name: </span><span class="inv-field__v">${esc(order.customerName || DASH)}</span></div>
      <div class="inv-field"><span class="inv-field__k">Phone: </span><span class="inv-field__v">${esc(order.customerMobile || DASH)}</span></div>
      <div class="inv-field"><span class="inv-field__k">Email: </span><span class="inv-field__v">${esc(order.customerEmail || DASH)}</span></div>
    </div>
    <div>
      <div class="inv-block__label">Invoice Details</div>
      <div class="inv-field"><span class="inv-field__k">Invoice No: </span><span class="inv-field__v">${esc(invoiceNo)}</span></div>
      <div class="inv-field"><span class="inv-field__k">Date: </span><span class="inv-field__v">${dateText(order.createdAt)}</span></div>
      <div class="inv-field"><span class="inv-field__k">Place of Supply: </span><span class="inv-field__v">Tamil Nadu</span></div>
      <div class="inv-field"><span class="inv-field__k">Order Ref: </span><span class="inv-field__v">${esc(order.reference || order.id || DASH)}</span></div>
    </div>
  </section>

  <table class="inv-table">
    <thead>
      <tr>
        <th style="width:26px">#</th>
        <th>SKU</th>
        <th>Description</th>
        <th class="num" style="width:40px">Qty</th>
        <th class="num" style="width:78px">Unit</th>
        <th class="num" style="width:82px">Amount</th>
      </tr>
    </thead>
    <tbody>
${rows || `<tr><td colspan="6" style="text-align:center;color:#5b6672;padding:1.5rem">No line items</td></tr>`}
    </tbody>
  </table>

  <div class="inv-bottom">
    <div class="inv-words">
      <strong>Amount in Words</strong>
      ${esc(words)}
    </div>
    <div>
      ${gstRow}
      <div class="inv-totals__row inv-totals__row--grand">
        <span>Grand Total</span><span class="num">${money(total)}</span>
      </div>
    </div>
  </div>

  <footer class="inv-sign">
    <div class="inv-sign__box">
      <div class="inv-sign__line">For ELECTRODY</div>
      <div class="inv-sign__sub">Authorised Signatory</div>
    </div>
  </footer>
</div>
</body>
</html>`;
}

/** Open the invoice in a same-origin iframe and trigger the print dialog. */
export function printInvoice(html) {
  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.style.cssText =
    'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden;';
  document.body.appendChild(iframe);
  const doc = iframe.contentDocument || iframe.contentWindow.document;
  doc.open();
  doc.write(html);
  doc.close();
  const run = () => {
    try {
      iframe.contentWindow.focus();
      iframe.contentWindow.print();
    } finally {
      // Chrome keeps the print job after the frame is removed; a short delay
      // avoids blank pages when the user cancels immediately.
      setTimeout(() => iframe.remove(), 60_000);
    }
  };
  // Give fonts/layout a beat before print so page breaks settle.
  if (doc.readyState === 'complete') setTimeout(run, 150);
  else iframe.onload = () => setTimeout(run, 150);
}

/** Next ETDY-2026-NNNN from the highest number already on the board. */
export function nextInvoiceNumber(existingOrders) {
  let max = 0;
  for (const o of existingOrders || []) {
    const m = /ETDY-2026-(\d+)/.exec(String(o.invoiceNo || ''));
    if (m) max = Math.max(max, Number(m[1]));
  }
  // Floor above the offline invoices folder (0001, 0002 already issued there).
  max = Math.max(max, 2);
  return `ETDY-2026-${String(max + 1).padStart(4, '0')}`;
}
