/**
 * Generate a PDF invoice for a one-off bill.
 *
 * Reuses src/invoice.css and src/config/company.js so the printed PDF is
 * pixel-identical to the in-app invoice and picks up company edits automatically.
 *
 * Usage:
 *   node scripts/generate-invoice-pdf.mjs
 *   node scripts/generate-invoice-pdf.mjs --no ETDY-2026-0002 --out /tmp/inv.pdf
 *
 * The bill is passed as JSON on --items to keep this script reusable:
 *   --items '[{"sku":"...","name":"...","qty":5,"unitPrice":2}]'
 */

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');

const CHROME_CANDIDATES = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
];

// --------------------------------------------------------------------------
// Args
// --------------------------------------------------------------------------
function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i];
    if (!key.startsWith('--')) continue;
    const name = key.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) {
      out[name] = true;
    } else {
      out[name] = next;
      i += 1;
    }
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));

const INVOICE = {
  invoiceNo: args.no || 'ETDY-2026-0001',
  date: args.date || '2026-10-08',
  status: args.status || 'PAID',
  billTo: {
    name: args.to || 'Deiva Anandh',
    address: args.address || '',
    gstin: '',
    phone: '',
    state: args.state || 'Tamil Nadu',
  },
  // GST is not charged on this bill — the shop rate already includes it.
  gstRate: Number(args.gst ?? 0),
  shipping: Number(args.shipping ?? 0),
  items: args.items
    ? JSON.parse(args.items)
    : [
        { sku: 'CAP-4N7', name: 'Ceramic Capacitor 4.7nF', qty: 5, unitPrice: 2, hsn: '' },
        { sku: 'CAP-1UF', name: 'Ceramic Capacitor 1uF', qty: 5, unitPrice: 5, hsn: '' },
        { sku: 'RES-4K7', name: 'Resistor 4.7k Ohm 1/4W', qty: 5, unitPrice: 1, hsn: '' },
        { sku: 'RES-15K', name: 'Resistor 15k Ohm 1/4W', qty: 5, unitPrice: 1, hsn: '' },
        { sku: 'RES-2K2', name: 'Resistor 2.2k Ohm 1/4W', qty: 5, unitPrice: 1, hsn: '' },
        { sku: 'MCP6002-I/P', name: 'MCP6002-I/P Dual Op-Amp 1.8V 1MHz Rail-to-Rail, DIP-8', qty: 3, unitPrice: 125, hsn: '' },
        { sku: '74HC4052', name: '74HC4052 Dual 4-Channel Analog Multiplexer/Demultiplexer, DIP-16', qty: 3, unitPrice: 50, hsn: '' },
      ],
  notes: args.notes || '',
  // Minimal bills drop the compliance boilerplate (tax IDs, bank details, terms)
  // and keep only what identifies the sale. Pass --full to include them.
  minimal: !args.full,
};

// --------------------------------------------------------------------------
// Shared helpers (mirror of InvoicePage.jsx so output matches the app)
// --------------------------------------------------------------------------
const DASH = '—';

function money(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return DASH;
  return `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function dateText(value) {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return DASH;
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

function amountInWords(value) {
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

function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function stripPlaceholder(value, prefix) {
  // company.js stores unfilled fields as "GSTIN: ____________"; treat as empty.
  if (!value) return '';
  if (value.startsWith(`${prefix}: `)) return '';
  if (/^_+$/.test(value.trim())) return '';
  return value;
}

// --------------------------------------------------------------------------
// Render
// --------------------------------------------------------------------------
function field(label, value, placeholder) {
  const shown = value || `<span class="inv-ph">${esc(placeholder || DASH)}</span>`;
  return `<div class="inv-field"><span class="inv-field__k">${esc(label)}: </span>${
    value ? `<span class="inv-field__v">${esc(value)}</span>` : shown}</div>`;
}

function renderHtml(order, { COMPANY, BANK, TERMS, TAX }) {
  const items = order.items || [];
  const rate = Number(order.gstRate ?? 0);
  const gstApplied = rate > 0;
  const minimal = Boolean(order.minimal);

  const totals = items.reduce(
    (acc, item) => {
      const qty = Number(item.qty) || 0;
      const unit = Number(item.unitPrice) || 0;
      const taxable = qty * unit;
      acc.taxable += taxable;
      acc.tax += taxable * (rate / 100);
      acc.units += qty;
      return acc;
    },
    { taxable: 0, tax: 0, units: 0 }
  );

  const shipping = Number(order.shipping) || 0;
  const grand = totals.taxable + totals.tax + shipping;
  const half = totals.tax / 2;
  const miniClass = minimal ? ' inv-sheet--mini' : '';

  const rows = items.map((item, index) => {
    const qty = Number(item.qty) || 0;
    const unit = Number(item.unitPrice) || 0;
    const taxable = qty * unit;
    const amount = taxable + taxable * (rate / 100);
    return `<tr>
        <td class="ctr">${index + 1}</td>
        <td><span class="inv-sku">${esc(item.sku || '')}</span></td>
        <td>${esc(item.name)}</td>
        ${minimal ? '' : `<td>${esc(item.hsn || DASH)}</td>`}
        <td class="num">${qty}</td>
        <td class="num">${money(unit)}</td>
        <td class="num">${money(taxable)}</td>
        ${minimal ? '' : `<td class="num">${gstApplied ? `${rate}%` : DASH}</td>`}
        <td class="num">${money(amount)}</td>
      </tr>`;
  }).join('\n');

  const gstRows = gstApplied ? `
            <div class="inv-totals__row">
              <span>${TAX.intraState ? 'CGST' : 'IGST'} @ ${rate / 2}%</span>
              <span class="num">${money(half)}</span>
            </div>
            <div class="inv-totals__row">
              <span>${TAX.intraState ? 'SGST' : ''} @ ${rate / 2}%</span>
              <span class="num">${money(half)}</span>
            </div>` : `
            <div class="inv-totals__row">
              <span>GST</span>
              <span class="num">Not charged</span>
            </div>`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Invoice ${esc(order.invoiceNo)}</title>
<style>
${CSS}
</style>
</head>
<body>
<div class="inv-wrap${miniClass}">
  <div class="inv-sheet${miniClass}">
    <header class="inv-top">
      <div class="inv-brand">
        <div class="inv-brand__mark">E</div>
        <div>
          <h2 class="inv-brand__name">${esc(COMPANY.name)}</h2>
          <div class="inv-brand__tag">${esc(COMPANY.tagline)}</div>
          <div class="inv-brand__meta">
            ${minimal ? `
            <div>${esc(COMPANY.city)}, ${esc(COMPANY.state)} ${esc(COMPANY.pincode)}</div>
            <div>${esc(COMPANY.phone)} &middot; ${esc(COMPANY.email)}</div>` : `
            <div>${esc(COMPANY.addressLine1)}</div>
            <div>${esc(COMPANY.addressLine2)}</div>
            <div>${esc(COMPANY.city)}, ${esc(COMPANY.state)} ${esc(COMPANY.pincode)}</div>
            <div>${esc(COMPANY.phone)} &middot; ${esc(COMPANY.email)}</div>`}
          </div>
        </div>
      </div>
      <div class="inv-title">
        <h1>Tax Invoice</h1>
        <p>ORIGINAL FOR RECIPIENT</p>
        <div class="inv-status">${esc(order.status || 'CONFIRMED')}</div>
      </div>
    </header>

    <section class="inv-meta">
      <div>
        <div class="inv-block__label">Billed To</div>
        <div class="inv-block__lines">
          ${field('Name', order.billTo.name)}
          ${field('Address', order.billTo.address)}
          ${minimal ? '' : field('GSTIN', order.billTo.gstin)}
          ${minimal ? '' : field('Phone', order.billTo.phone)}
        </div>
      </div>
      <div>
        <div class="inv-block__label">Invoice Details</div>
        <div class="inv-block__lines">
          ${field('Invoice No', order.invoiceNo)}
          ${field('Date', dateText(order.date))}
          ${field('Place of Supply', order.billTo.state)}
          ${field('Payment', args.payment || 'Cash')}
        </div>
      </div>
      ${minimal ? '' : `
      <div>
        <div class="inv-block__label">Company Tax Details</div>
        <div class="inv-block__lines">
          ${field('GSTIN', stripPlaceholder(COMPANY.gstin, 'GSTIN'), COMPANY.gstin.replace('GSTIN: ', ''))}
          ${field('PAN', stripPlaceholder(COMPANY.pan, 'PAN'), COMPANY.pan.replace('PAN: ', ''))}
          ${field('CIN', stripPlaceholder(COMPANY.cin, 'CIN'), COMPANY.cin.replace('CIN: ', ''))}
        </div>
      </div>`}
    </section>

    <table class="inv-table">
      <thead>
        <tr>
          <th style="width:26px">#</th>
          <th>SKU</th>
          <th>Description</th>
          ${minimal ? '' : '<th style="width:54px">HSN</th>'}
          <th class="num" style="width:40px">Qty</th>
          <th class="num" style="width:78px">Unit</th>
          ${minimal ? '' : '<th class="num" style="width:78px">Taxable</th>'}
          ${minimal ? '' : '<th class="num" style="width:62px">GST</th>'}
          <th class="num" style="width:82px">Amount</th>
        </tr>
      </thead>
      <tbody>
        ${rows}
      </tbody>
    </table>

    <div class="inv-bottom">
      <div>
        <div class="inv-words">
          <strong>Amount in Words</strong>
          ${amountInWords(grand) || DASH}
        </div>
        ${order.notes ? `<div class="inv-words" style="margin-top:0.6rem">${esc(order.notes)}</div>` : ''}
      </div>
      <div class="inv-totals">
        ${minimal ? '' : `
        <div class="inv-totals__row">
          <span>Total Units</span><span class="num">${totals.units}</span>
        </div>`}
        ${minimal ? '' : `
        <div class="inv-totals__row">
          <span>Subtotal</span><span class="num">${money(totals.taxable)}</span>
        </div>`}${gstRows}
        ${minimal ? '' : `
        <div class="inv-totals__row">
          <span>Shipping</span><span class="num">${money(shipping)}</span>
        </div>`}
        <div class="inv-totals__row inv-totals__row--grand">
          <span>Grand Total</span><span class="num">${money(grand)}</span>
        </div>
      </div>
    </div>

    <footer class="inv-foot">
      ${minimal ? '' : `
      <div class="inv-bank">
        <div><strong>Bank Details</strong></div>
        <div>Account Name: ${esc(BANK.accountName)}</div>
        <div>A/C No: <span class="inv-ph">${esc(BANK.accountNumber)}</span></div>
        <div>IFSC: <span class="inv-ph">${esc(BANK.ifsc)}</span></div>
        <div>Bank: <span class="inv-ph">${esc(BANK.bankName)}</span>, <span class="inv-ph">${esc(BANK.branch)}</span></div>
        <div>UPI: <span class="inv-ph">${esc(BANK.upiId)}</span></div>
      </div>
      <ol class="inv-terms">
        ${TERMS.map((term) => `<li>${esc(term)}</li>`).join('\n        ')}
      </ol>`}
      <div class="inv-sign">
        <div class="inv-sign__box">
          <div class="inv-sign__line">For ${esc(COMPANY.name)}</div>
          <div class="inv-sign__sub">Authorised Signatory</div>
        </div>
      </div>
    </footer>
  </div>
</div>
</body>
</html>`;
}

// --------------------------------------------------------------------------
// Main
// --------------------------------------------------------------------------
async function findChrome() {
  const { access } = await import('node:fs/promises');
  for (const candidate of CHROME_CANDIDATES) {
    try {
      await access(candidate);
      return candidate;
    } catch { /* keep looking */ }
  }
  throw new Error('No Chrome/Chromium/Edge binary found.');
}

let CSS = '';
const config = await import(join(ROOT, 'src/config/company.js'));
const { COMPANY, BANK, TAX, TERMS } = config;
CSS = await readFile(join(ROOT, 'src/invoice.css'), 'utf8');

const html = renderHtml(INVOICE, { COMPANY, BANK, TAX, TERMS });

const outPath = resolve(args.out || join(ROOT, '..', 'invoices', `${INVOICE.invoiceNo}.pdf`));
await mkdir(dirname(outPath), { recursive: true });

const htmlPath = join(dirname(outPath), `${INVOICE.invoiceNo}.html`);
await writeFile(htmlPath, html, 'utf8');

const chrome = await findChrome();
await execFileAsync(chrome, [
  '--headless',
  '--disable-gpu',
  '--no-sandbox',
  // Wide viewport so the print stylesheet gets a desktop layout, and no scaling
  // so A4 measurements in the CSS resolve to true millimetres.
  '--window-size=1240,1754',
  '--force-device-scale-factor=1',
  '--no-pdf-header-footer',
  '--print-to-pdf-no-header',
  `--print-to-pdf=${outPath}`,
  `file://${htmlPath}`,
], { maxBuffer: 1024 * 1024 * 32 });

// Report what was actually billed so the numbers can be checked at a glance.
const subtotal = INVOICE.items.reduce((s, i) => s + i.qty * i.unitPrice, 0);
console.log(`PDF  ${outPath}`);
console.log(`HTML ${htmlPath}`);
console.log('');
console.log(`Invoice No : ${INVOICE.invoiceNo}`);
console.log(`Date       : ${dateText(INVOICE.date)}`);
console.log(`Billed To  : ${INVOICE.billTo.name}`);
console.log(`GST rate   : ${INVOICE.gstRate}%`);
console.log(`Items      : ${INVOICE.items.length}`);
console.log(`Subtotal   : ${money(subtotal)}`);
console.log(`Grand Total: ${money(subtotal + (subtotal * INVOICE.gstRate) / 100 + INVOICE.shipping)}`);