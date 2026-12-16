import { useState, useMemo, useRef, useEffect, useCallback } from 'react';
import { 
  FileSpreadsheet, 
  Upload, 
  Download, 
  ShoppingBag, 
  MessageSquare, 
  ArrowLeft, 
  Zap, 
  Check, 
  AlertCircle, 
  Trash2, 
  RotateCcw, 
  Search, 
  SlidersHorizontal,
  Sparkles,
  Layers,
  HelpCircle,
  ArrowRight,
  ShieldCheck,
  CheckCircle2,
  X,
  Camera,
  FileText
} from 'lucide-react';
import { formatSku, extractSpecs } from '../utils/specExtractor';
import { processBOMText } from '../utils/bomMatcherEngine';
import { PRIMARY_WHATSAPP, appendDeskList, whatsappLink } from '../utils/contacts';
import { buildInvoiceHtml, printInvoice } from '../utils/deskInvoice';
import { compressImage } from '../utils/compressImage';
import { useAuth } from '../context/AuthContext';
import { db } from '../firebase';
import {
  collection,
  getDocs,
  limit,
  orderBy,
  query,
  where,
} from 'firebase/firestore';

function formatINR(amount) {
  if (amount === undefined || amount === null || isNaN(amount)) return '₹0';
  return '₹' + Number(amount).toLocaleString('en-IN');
}

const SAMPLE_PROJECTS = [
  {
    name: 'IoT Weather & Air Node',
    badge: 'IoT Stack',
    bomText: `2x ESP32 WROOM DEVIKIT V1 30 Pins\n2x DHT11 Temperature and Humidity Sensor\n2x MQ-135 Air Quality Gas Sensor\n2x 0.96 Inch I2C OLED Display 128x64\n2x TP4056 Micro USB Lithium Battery Charging Module\n2x 1 Cell 18650 Rechargeable Li-ion Battery\n1x Male to Female Jumper Wires – 40 PCS`
  },
  {
    name: 'Autonomous Robotic Vehicle',
    badge: 'Robotics',
    bomText: `1x Arduino Uno R3 ATmega328p\n1x L298N Dual H-Bridge Motor Driver Module\n4x 100 RPM BO Motor for Robotic Car\n4x BO Wheel for Robotic Car\n1x HC-SR04 Ultrasonic Distance Sensor Module\n1x SG90 Tower Pro Micro Servo Motor 9g\n1x 2 Cell 18650 Battery with Holder\n1x Female to Female Jumper Wires`
  },
  {
    name: 'Quadcopter Drone Avionics',
    badge: 'Avionics',
    bomText: `1x APM 2.8 Flight Controller\n1x GPS NEO-6M Module\n4x 30A SimonK Brushless ESC\n4x 1000KV A2212 Brushless Motor\n1x 11.1V 2200mAh 3S LiPo Battery\n1x XT60 Connector Set Male & Female`
  },
  {
    name: 'Power Lab Regulator Suite',
    badge: 'Power Electronics',
    bomText: `3x XL6009 DC-DC Step Up Boost Converter\n3x LM2596 Step Down DC-DC Buck Converter\n5x Mini360 ADJ MP1584 Buck Converter\n2x 5V Powerbank Charging Module\n10x 6x6x5 Tactile push button switch`
  }
];

export default function BOMMatcherPage({
  catalog = [],
  onBackToCatalog,
  onAddMultipleToCart,
  showToast
}) {
  const [inputText, setInputText] = useState('');
  const [matchedItems, setMatchedItems] = useState([]);
  const [hasProcessed, setHasProcessed] = useState(false);
  const [batchMultiplier, setBatchMultiplier] = useState(1);
  const [isProcessing, setIsProcessing] = useState(false);
  // True when the text was edited after the last match run (see effect below).
  const [staleResults, setStaleResults] = useState(false);
  const [activePickerIdx, setActivePickerIdx] = useState(null);
  const [pickerSearchQuery, setPickerSearchQuery] = useState('');
  const fileInputRef = useRef(null);
  const imageInputRef = useRef(null);

  // 1–3 photo extraction (bills / notebooks / screenshots → BOM text)
  const [imageFiles, setImageFiles] = useState([]);
  const [extracting, setExtracting] = useState(false);

  // Make Bill modal (print-only ETDY invoice for verified lines)
  const [billOpen, setBillOpen] = useState(false);
  const [billName, setBillName] = useState('');
  const [billPhone, setBillPhone] = useState('');
  const [billBusy, setBillBusy] = useState(false);

  const { user, isAdmin } = useAuth();

  // Execute match on all lines using high-precision engine.
  // Deferred by a frame on purpose: React batches setState, so matching inside
  // the click handler meant the "Matching Parts..." state was set and cleared
  // before anything painted, and a long BOM froze the button with no feedback.
  // Matching is deliberate: it runs ONLY from the Match button (or the two
  // explicit entry points below). Loading a file, an image extraction or a
  // paste fills the box and stops there — nothing maps until Match is pressed,
  // so the user always sees the text they are about to match first.
  const executeMatch = useCallback((rawText) => {
    if (!catalog || catalog.length === 0) return;

    const text = rawText !== undefined ? rawText : inputText;
    if (!text || !text.trim()) {
      setMatchedItems([]);
      setHasProcessed(false);
      setStaleResults(false);
      return;
    }
    setIsProcessing(true);

    const run = () => {
      const results = processBOMText(text, catalog);
      setMatchedItems(results);
      setHasProcessed(true);
      setStaleResults(false);
      setIsProcessing(false);
    };

    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => requestAnimationFrame(run));
    } else {
      setTimeout(run, 0);
    }
  }, [catalog, inputText]);

  // Edit the text after a run and the results below no longer describe it.
  // The sticky bar surfaces this so stale numbers are never mistaken for live ones.
  useEffect(() => {
    if (hasProcessed) setStaleResults(true);
  }, [inputText]); // eslint-disable-line react-hooks/exhaustive-deps

  // The site header is a fixed 70px row on desktop but wraps to two rows on
  // phones, so the sticky bar's offset is measured rather than hard-coded.
  const [stickyTop, setStickyTop] = useState(70);
  useEffect(() => {
    const measure = () => {
      const header = document.querySelector('.site-header');
      setStickyTop(header ? header.offsetHeight + 8 : 70);
    };
    measure();
    window.addEventListener('resize', measure);
    // Header reflows once search placeholders/fonts settle.
    const t = window.setTimeout(measure, 600);
    return () => {
      window.removeEventListener('resize', measure);
      window.clearTimeout(t);
    };
  }, []);

  // File Upload
  const handleFileUpload = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (evt) => {
      const text = evt.target.result;
      setInputText(text);
      // Deliberately NOT matched here — press "Match BOM Components" to run it.
      showToast?.(`Loaded ${file.name} — press Match BOM Components to map it.`, '📄');
    };
    reader.readAsText(file);
  };

  // Upload 1–3 photos at once (a bill split across pages, a notebook page,
  // a rate-list screenshot), compress them locally, then run ONE Gemini call
  // that merges every line item into a single BOM text.
  const handleImageUpload = async (e) => {
    const files = Array.from(e.target.files || []).filter((f) => f.type.startsWith('image/'));
    if (e.target) e.target.value = '';
    if (!files.length) return;
    const picked = files.slice(0, 3);
    if (files.length > 3) showToast?.('Max 3 images per extraction — using the first 3.', '⚠️');
    setExtracting(true);
    try {
      const compressed = [];
      for (const f of picked) compressed.push(await compressImage(f));
      setImageFiles(compressed);
      await extractFromImages(compressed);
    } catch (err) {
      showToast?.(err?.message || 'Could not read those images.', '⚠️');
      setExtracting(false);
    }
  };

  const extractFromImages = async (files) => {
    setExtracting(true);
    try {
      let idToken = '';
      try {
        if (user && !user.isAnonymous) idToken = await user.getIdToken();
      } catch {
        // No token — the endpoint answers 401 with a clear message below.
      }
      const resp = await fetch('/api/analyze', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
        },
        body: JSON.stringify({
          images: files.map((f) => ({ dataUrl: f.dataUrl, mimeType: f.mimeType })),
          message: 'Parts list for the BOM Matcher — extract every line item.',
        }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(data.error || `Extraction failed (HTTP ${resp.status}).`);
      if (!data.items?.length) {
        throw new Error(data.notes || 'No line items found in those images — try clearer photos.');
      }
      const lines = data.items.map((it) => `${Math.max(1, Number(it.qty) || 1)}x ${it.name}`);
      const full = inputText.trim() ? `${inputText.trim()}\n${lines.join('\n')}` : lines.join('\n');
      setInputText(full);
      showToast?.(
        `Extracted ${lines.length} line${lines.length === 1 ? '' : 's'} from ${files.length} image${files.length === 1 ? '' : 's'} — press Match BOM Components to map them`,
        '📸'
      );
    } catch (err) {
      showToast?.(err?.message || 'Image extraction failed.', '⚠️');
    } finally {
      setExtracting(false);
    }
  };

  // Quantity updates
  const handleUpdateItemQty = (idx, newQty) => {
    setMatchedItems(prev => {
      const updated = [...prev];
      updated[idx] = { ...updated[idx], qty: Math.max(1, parseInt(newQty, 10) || 1) };
      return updated;
    });
  };

  // Remove line
  const handleRemoveLine = (idx) => {
    setMatchedItems(prev => prev.filter((_, i) => i !== idx));
    showToast?.('Line removed from BOM', '🗑️');
  };

  // Swap alternative product
  const handleSwapProduct = (lineIdx, newProduct) => {
    setMatchedItems(prev => {
      const updated = [...prev];
      updated[lineIdx] = {
        ...updated[lineIdx],
        matchedProduct: newProduct,
        confidence: 'exact'
      };
      return updated;
    });
    setActivePickerIdx(null);
    setPickerSearchQuery('');
    showToast?.(`Selected: ${newProduct.name.slice(0, 24)}...`, '✓');
  };

  // Filtered Picker Catalog
  const filteredPickerCatalog = useMemo(() => {
    if (!pickerSearchQuery.trim()) return catalog.slice(0, 25);
    const q = pickerSearchQuery.toLowerCase();
    return catalog.filter(p => 
      (p.name && p.name.toLowerCase().includes(q)) || 
      (p.id && p.id.toLowerCase().includes(q)) || 
      (p.category && p.category.toLowerCase().includes(q))
    ).slice(0, 30);
  }, [catalog, pickerSearchQuery]);

  // Financial Calculations
  const calculations = useMemo(() => {
    let subtotal = 0;
    let totalUnits = 0;
    let matchedCount = 0;
    let missingCount = 0;

    matchedItems.forEach(item => {
      const effectiveQty = item.qty * batchMultiplier;
      totalUnits += effectiveQty;
      if (item.matchedProduct) {
        matchedCount++;
        subtotal += ((item.matchedProduct.price || 0) * effectiveQty);
      } else {
        missingCount++;
      }
    });

    const qualifiesFreeShipping = subtotal >= 4000;

    return {
      subtotal,
      totalUnits,
      matchedCount,
      missingCount,
      qualifiesFreeShipping,
    };
  }, [matchedItems, batchMultiplier]);

  // ── Make Bill: print-only ETDY invoice for the verified (matched) lines ──
  const billableItems = useMemo(() => matchedItems.filter((i) => i.matchedProduct), [matchedItems]);
  const canMakeBill = billableItems.length > 0;

  // Results are shown as two separate blocks (matched vs missing/RFQ) but every
  // entry keeps its ORIGINAL index in matchedItems — the qty/picker/remove
  // handlers are index-based, so partitioning must not renumber them.
  const matchedEntries = useMemo(
    () => matchedItems.map((item, idx) => [item, idx]).filter(([item]) => Boolean(item.matchedProduct)),
    [matchedItems]
  );
  const missingEntries = useMemo(
    () => matchedItems.map((item, idx) => [item, idx]).filter(([item]) => !item.matchedProduct),
    [matchedItems]
  );

  /**
   * Next invoice number. Store admins read the real sequence from Firestore
   * (same ETDY-2026-NNNN board as the Desk bills tab); everyone else gets a
   * collision-free BOM stamp — coordinators can no longer scan the orders
   * collection, which is gated to granted orders only.
   */
  const nextBomInvoiceNo = async () => {
    if (isAdmin) {
      try {
        let max = 0;
        for (const col of ['orders', 'deskOrders']) {
          const snap = await getDocs(
            query(collection(db, col), where('invoiceNo', '>=', ''), orderBy('invoiceNo', 'desc'), limit(1))
          );
          snap.forEach((d) => {
            const m = /ETDY-2026-(\d+)/.exec(String(d.data().invoiceNo || ''));
            if (m) max = Math.max(max, Number(m[1]));
          });
        }
        max = Math.max(max, 2);
        return `ETDY-2026-${String(max + 1).padStart(4, '0')}`;
      } catch {
        // Rules/network hiccup — fall through to the offline-style stamp.
      }
    }
    const d = new Date();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0');
    const mi = String(d.getMinutes()).padStart(2, '0');
    return `ETDY-2026-B${mm}${dd}-${hh}${mi}`;
  };

  const submitMakeBill = async () => {
    const name = billName.trim();
    if (!name) {
      showToast?.('Enter the customer name for the invoice.', '⚠️');
      return;
    }
    if (!canMakeBill || billBusy) return;
    setBillBusy(true);
    try {
      const items = billableItems.map((i) => ({
        name: i.matchedProduct.name,
        sku: formatSku(i.matchedProduct.id),
        qty: i.qty * batchMultiplier,
        price: Number(i.matchedProduct.price) || 0,
      }));
      const invoiceNo = await nextBomInvoiceNo();
      const order = {
        origin: 'bom',
        reference: `BOM-${Date.now().toString(36).toUpperCase().slice(-6)}`,
        customerName: name,
        customerMobile: billPhone.trim(),
        customerEmail: '',
        items,
        paymentStatus: 'due',
        createdAt: new Date(),
      };
      const html = buildInvoiceHtml(
        { ...order, invoiceNo },
        { invoiceNo, status: 'DUE', gstRate: 0 }
      );
      printInvoice(html);
      showToast?.(`Invoice ${invoiceNo} sent to print / PDF`, '🧾');
      setBillOpen(false);
    } catch (err) {
      showToast?.(err?.message || 'Could not build the invoice.', '⚠️');
    } finally {
      setBillBusy(false);
    }
  };

  // Escape closes the bill modal.
  useEffect(() => {
    if (!billOpen) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') setBillOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [billOpen]);

  // 1-Click Add All to Cart
  const handleAddAllToCart = () => {
    const valid = matchedItems.filter(i => i.matchedProduct);
    if (valid.length === 0) return;

    valid.forEach(i => {
      onAddMultipleToCart(i.matchedProduct, i.qty * batchMultiplier);
    });

    showToast?.(`Added ${valid.length} items (${calculations.totalUnits} units) to Cart!`, '🛒');
  };

  // Send WhatsApp RFQ Quote
  const handleSendWhatsAppQuote = () => {
    let msg = `*ELECTRODY — B2B BILL OF MATERIALS (BOM) QUOTATION REQUEST*\n`;
    msg += `Batch Multiplier: ${batchMultiplier}x | Total Line Items: ${matchedItems.length}\n`;
    msg += `-------------------------------------------\n`;

    matchedItems.forEach((item, i) => {
      const effectiveQty = item.qty * batchMultiplier;
      if (item.matchedProduct) {
        const sku = formatSku(item.matchedProduct.id);
        const lineTotal = item.matchedProduct.price * effectiveQty;
        msg += `${i + 1}. [${sku}] ${item.matchedProduct.name}\n   • Qty: ${effectiveQty} units @ ₹${item.matchedProduct.price} = ₹${lineTotal.toLocaleString('en-IN')}\n`;
      } else {
        msg += `${i + 1}. ${item.rawQuery}\n   • Qty: ${effectiveQty} units (Custom Sourcing)\n`;
      }
    });

    msg += `-------------------------------------------\n`;
    msg += `*Estimated Total:* ₹${calculations.subtotal.toLocaleString('en-IN')}\n\n`;
    msg += `Please confirm live warehouse stock and dispatch ETA.`;

    window.open(`${whatsappLink(PRIMARY_WHATSAPP.phone)}?text=${encodeURIComponent(appendDeskList(msg))}`, '_blank', 'noopener,noreferrer');
  };

  // Export CSV
  const handleExportBOMCSV = () => {
    const headers = ['Line #', 'Requested Item', 'Matched SKU', 'Matched Component Name', 'Category', 'Quantity', 'Unit Price (INR)', 'Line Total (INR)', 'Status'];
    const rows = matchedItems.map((item, idx) => {
      const effectiveQty = item.qty * batchMultiplier;
      if (item.matchedProduct) {
        return [
          idx + 1,
          `"${item.rawQuery.replace(/"/g, '""')}"`,
          formatSku(item.matchedProduct.id),
          `"${item.matchedProduct.name.replace(/"/g, '""')}"`,
          `"${item.matchedProduct.category || ''}"`,
          effectiveQty,
          item.matchedProduct.price,
          item.matchedProduct.price * effectiveQty,
          'In Stock'
        ];
      }
      return [
        idx + 1,
        `"${item.rawQuery.replace(/"/g, '""')}"`,
        'RFQ',
        'Custom Sourcing Needed',
        'Pending Review',
        effectiveQty,
        'RFQ',
        'RFQ',
        'Direct Desk Quote'
      ];
    });

    const csvContent = 'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `ELECTRODY_BOM_Quotation_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    showToast?.('BOM CSV downloaded!', '📥');
  };

  return (
    <div className="bom-page-wrapper">
      {/* ── Top Bar Navigation ── */}
      <div className="bom-top-bar">
        <div className="store-container bom-top-inner">
          <button type="button" className="btn-back-nav" onClick={onBackToCatalog}>
            <ArrowLeft size={16} />
            <span>Back to Storefront</span>
          </button>
        </div>
      </div>

      <div className="store-container" style={{ paddingBottom: '4rem' }}>
        {/* ── Clean Hero Card ── */}
        <div className="bom-hero-card">
          <div className="bom-tag">
            <FileSpreadsheet size={15} />
            <span>Automated Sourcing</span>
          </div>
          <h1 className="bom-title">Bill of Materials (BOM) Sourcing Suite</h1>
          <p className="bom-subtitle">
            Paste your components list or choose a project template. Our engine instantly maps your parts to verified in-stock items with live wholesale pricing and 1-click checkout.
          </p>

          {/* 3-Step Process Indicator */}
          <div className="bom-steps-row">
            <div className="bom-step-chip">
              <span className="step-num">1</span>
              <span>Paste Parts / CSV</span>
            </div>
            <span className="step-arrow">→</span>
            <div className="bom-step-chip">
              <span className="step-num">2</span>
              <span>Parametric Catalog Matching</span>
            </div>
            <span className="step-arrow">→</span>
            <div className="bom-step-chip">
              <span className="step-num">3</span>
              <span>1-Click Cart & WhatsApp PO</span>
            </div>
          </div>
        </div>

        {/* ── BOM Workspace Grid (Input & Summary) ── */}
        <div className="bom-workspace-grid">
          {/* Left Panel: Input & Templates */}
          <div className="bom-input-panel">
            <div className="bom-panel-header">
              <span className="panel-title">1. Provide Parts List</span>

              <div className="flex items-center gap-2 flex-wrap">
                <input
                  type="file"
                  ref={fileInputRef}
                  onChange={handleFileUpload}
                  accept=".csv,.txt"
                  style={{ display: 'none' }}
                />
                <button
                  type="button"
                  className="btn-upload-csv"
                  onClick={() => fileInputRef.current?.click()}
                  title="Upload CSV File"
                >
                  <Upload size={13} />
                  <span>Upload CSV</span>
                </button>
                <input
                  type="file"
                  ref={imageInputRef}
                  onChange={handleImageUpload}
                  accept="image/*"
                  multiple
                  style={{ display: 'none' }}
                />
                <button
                  type="button"
                  className="btn-upload-csv"
                  onClick={() => imageInputRef.current?.click()}
                  disabled={extracting}
                  title="Extract parts from 1–3 photos at once (bills, notebooks, screenshots)"
                >
                  <Camera size={13} />
                  <span>{extracting ? 'Extracting…' : 'Upload Images'}</span>
                </button>
              </div>
            </div>

            {/* Attached photos being / already extracted into the textarea */}
            {imageFiles.length > 0 && (
              <div className="bom-image-thumbs" role="status">
                <span className="bom-thumbs-label">
                  {extracting ? 'Extracting…' : `${imageFiles.length} image${imageFiles.length === 1 ? '' : 's'} attached`}
                </span>
                {imageFiles.map((f, i) => (
                  <span key={`${f.name}-${i}`} className="bom-image-thumb" title={f.name}>
                    <img src={f.dataUrl} alt={f.name} />
                    <button
                      type="button"
                      className="bom-thumb-x"
                      aria-label={`Detach image ${i + 1}`}
                      onClick={() => setImageFiles((prev) => prev.filter((_, j) => j !== i))}
                    >
                      &times;
                    </button>
                  </span>
                ))}
                <button type="button" className="bom-thumbs-clear" onClick={() => setImageFiles([])}>
                  Clear
                </button>
              </div>
            )}

            {/* Presets */}
            <div className="bom-preset-section">
              <span className="preset-label">Quick Load Project Presets:</span>
              <div className="preset-chips-grid">
                {SAMPLE_PROJECTS.map((proj, idx) => (
                  <button
                    key={idx}
                    type="button"
                    className="preset-chip-btn"
                    onClick={() => {
                      // Presets only fill the box — the match itself stays on the
                      // explicit Match button (see executeMatch note at the top).
                      setInputText(proj.bomText);
                    }}
                  >
                    <span className="preset-badge">{proj.badge}</span>
                    <span className="preset-name">{proj.name}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* Textarea */}
            <div className="bom-textarea-wrapper">
              <div className="textarea-top-info">
                <span>Enter parts lines (e.g. <code>5x ESP32</code> or <code>10, L298N</code>):</span>
                <button 
                  type="button" 
                  className="clear-text-btn"
                  onClick={() => {
                    setInputText('');
                    setMatchedItems([]);
                    setHasProcessed(false);
                    setStaleResults(false);
                  }}
                >
                  Clear
                </button>
              </div>

              <textarea
                value={inputText}
                onChange={e => setInputText(e.target.value)}
                placeholder={`Example:\n5x ESP32 WROOM DevKit\n10x MPU9250 9-DOF IMU Sensor\n4x L298N Motor Driver Module\n20x 5V Relay Module\n15x MT3608 Boost Converter`}
                rows={9}
                className="bom-textarea"
              />

              <button
                type="button"
                className="btn-match-execute"
                onClick={() => executeMatch(inputText)}
                disabled={isProcessing || !inputText.trim() || !catalog.length}
              >
                <Zap size={17} />
                <span>{isProcessing ? `Matching Parts Against ${catalog.length.toLocaleString('en-IN')} SKUs...` : 'Match BOM Components'}</span>
              </button>
            </div>
          </div>

          {/* Right Panel: Financial & Multiplier Summary */}
          <div className="bom-summary-panel">
            <div className="bom-panel-header">
              <span className="panel-title">2. Order & Pricing Summary</span>
            </div>

            {/* The catalogue is a ~10 MB download. Before it lands every count
                read 0 and the total read ₹0, which is indistinguishable from
                "your BOM matched nothing". Say which of the two it is. */}
            {catalog.length === 0 && (
              <div className="bom-loading-note" role="status">
                <span className="bom-loading-dot" aria-hidden="true" />
                <span>
                  Loading the part catalogue — press Match BOM Components once it
                  lands. This takes a few seconds on a slow connection.
                </span>
              </div>
            )}

            <div className="summary-body">
              {/* Batch Scale Multiplier */}
              <div className="multiplier-box">
                <span className="multiplier-label">Project Multiplier (Quantity Scaling):</span>
                <div className="multiplier-pills">
                  {[1, 2, 5, 10, 25, 50, 100].map(m => (
                    <button
                      key={m}
                      type="button"
                      className={`multiplier-pill ${batchMultiplier === m ? 'active' : ''}`}
                      onClick={() => setBatchMultiplier(m)}
                    >
                      {m}x
                    </button>
                  ))}
                </div>
              </div>

              {/* Status Metric Tiles */}
              <div className="summary-status-grid">
                <div className="summary-status-card">
                  <span className="status-num text-emerald">{calculations.matchedCount}</span>
                  <span className="status-sub">Matched Items</span>
                </div>
                <div className="summary-status-card">
                  <span className="status-num text-amber">{calculations.missingCount}</span>
                  <span className="status-sub">Custom RFQ</span>
                </div>
                <div className="summary-status-card">
                  <span className="status-num text-cyan">{calculations.totalUnits}</span>
                  <span className="status-sub">Total Units</span>
                </div>
              </div>

              {/* Price Details */}
              <div className="pricing-rows">
                <div className="pricing-row">
                  <span>Base Price</span>
                  <strong>{formatINR(calculations.subtotal)}</strong>
                </div>
                <div className="pricing-row">
                  <span>Shipping & Delivery</span>
                  <span className={calculations.qualifiesFreeShipping ? 'text-emerald font-bold' : 'text-muted'}>
                    {calculations.qualifiesFreeShipping ? 'FREE Express Shipping' : 'Standard Delivery'}
                  </span>
                </div>
                <div className="pricing-divider" />
                <div className="pricing-row total-row">
                  <span>Estimated Total</span>
                  <strong className="text-emerald">{formatINR(calculations.subtotal)}</strong>
                </div>
              </div>

              {/* Actions */}
              <div className="summary-actions">
                <button
                  type="button"
                  className="btn-bom-cart-full"
                  onClick={handleAddAllToCart}
                  disabled={calculations.matchedCount === 0}
                >
                  <ShoppingBag size={17} />
                  <span>Add {calculations.matchedCount} Matched Items to Cart</span>
                </button>

                <button
                  type="button"
                  className="btn-bom-whatsapp-full"
                  onClick={handleSendWhatsAppQuote}
                  disabled={matchedItems.length === 0}
                >
                  <MessageSquare size={17} />
                  <span>Send BOM to WhatsApp for Instant PO</span>
                </button>

                <button
                  type="button"
                  className="btn-bom-make-bill"
                  onClick={() => setBillOpen(true)}
                  disabled={!canMakeBill}
                >
                  <FileText size={16} />
                  <span>
                    Make Bill ({billableItems.length} item{billableItems.length === 1 ? '' : 's'})
                  </span>
                </button>
                {!canMakeBill && (
                  <p className="bom-bill-note">
                    Verify at least one component to issue an ETDY invoice.
                  </p>
                )}
                {canMakeBill && calculations.missingCount > 0 && (
                  <p className="bom-bill-note">
                    {calculations.missingCount} RFQ line{calculations.missingCount === 1 ? '' : 's'} will be
                    excluded — the bill covers verified matches only.
                  </p>
                )}

                <button
                  type="button"
                  className="btn-bom-export-csv"
                  onClick={handleExportBOMCSV}
                  disabled={matchedItems.length === 0}
                >
                  <Download size={14} />
                  <span>Download BOM CSV</span>
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* ── Sticky summary bar: tallies stay in view while results scroll ── */}
        {(inputText.trim() || hasProcessed) && (
          <div className="bom-sticky-bar" role="status" aria-live="polite" style={{ top: stickyTop }}>
            <div className="bom-sticky-stats">
              <span className="bom-sticky-stat">
                <strong className="text-emerald">{calculations.matchedCount}</strong>
                <span>Matched</span>
              </span>
              <span className="bom-sticky-stat">
                <strong className="text-amber">{calculations.missingCount}</strong>
                <span>Missing</span>
              </span>
              <span className="bom-sticky-stat">
                <strong className="text-cyan">{calculations.totalUnits}</strong>
                <span>Units</span>
              </span>
              <span className="bom-sticky-stat">
                <strong className="text-emerald">{formatINR(calculations.subtotal)}</strong>
                <span>Est. total</span>
              </span>
            </div>

            <div className="bom-sticky-right">
              {staleResults && (
                <span className="bom-stale-chip">Text edited — re-run to refresh</span>
              )}
              <button
                type="button"
                className="bom-sticky-match-btn"
                onClick={() => executeMatch(inputText)}
                disabled={isProcessing || !inputText.trim() || !catalog.length}
              >
                {isProcessing
                  ? 'Matching…'
                  : staleResults || hasProcessed
                    ? 'Re-run Matcher'
                    : 'Match BOM Components'}
              </button>
            </div>
          </div>
        )}

        {/* ── Matched Line Items Table ── */}
        {hasProcessed && matchedItems.length > 0 && (
          <div className="bom-results-card">
            <div className="results-header">
              <div>
                <h3 className="results-title">
                  Matched Line Items ({matchedEntries.length} Lines)
                </h3>
                <p className="results-sub">
                  {missingEntries.length > 0
                    ? `${matchedEntries.length} mapped to the catalog — ${missingEntries.length} missing line${missingEntries.length === 1 ? '' : 's'} kept as RFQ below. Adjust quantities or click the slider icon to pick an alternative catalog part.`
                    : 'Adjust quantities or click the slider icon to pick an alternative catalog part.'}
                </p>
              </div>

              <button
                type="button"
                className="btn-reset-bom"
                onClick={() => executeMatch(inputText)}
              >
                <RotateCcw size={12} />
                <span>Re-run Matcher</span>
              </button>
            </div>

            {/* Block 1: lines the matcher mapped to a catalog SKU */}
            {matchedEntries.length > 0 && (
              <div className="bom-block bom-block-matched">
                <div className="bom-block-label">
                  <span className="bom-block-dot" aria-hidden="true" />
                  <span>Matched with catalog ({matchedEntries.length} line{matchedEntries.length === 1 ? '' : 's'})</span>
                </div>

            <div className="bom-table-container bom-desktop-table">
              <table className="bom-table">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Your Request</th>
                    <th>Matched Catalog Component</th>
                    <th>Unit Qty</th>
                    <th>Batch Qty ({batchMultiplier}x)</th>
                    <th>Unit Price</th>
                    <th>Line Total</th>
                    <th>Status</th>
                    <th className="text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {matchedEntries.map(([item, idx]) => {
                    const effectiveQty = item.qty * batchMultiplier;
                    const p = item.matchedProduct;
                    const linePrice = p ? p.price * effectiveQty : 0;
                    const isPickerOpen = activePickerIdx === idx;

                    return (
                      <tr key={item.id} className="bom-table-row">
                        {/* Line # */}
                        <td className="font-mono text-muted">{idx + 1}</td>

                        {/* Raw Query */}
                        <td className="bom-raw-cell">
                          <span className="font-mono">{item.rawQuery}</span>
                        </td>

                        {/* Matched Product */}
                        <td className="bom-product-cell">
                          {p ? (
                            <div className="matched-product-box">
                              <img
                                src={p.image}
                                alt={p.name}
                                className="matched-thumb"
                                onError={(e) => {
                                  if (p.image && (p.image.includes('gorobo.amazecc') || p.image.includes('/images/products/')) && !e.target.dataset.triedGithub) {
                                    e.target.dataset.triedGithub = 'true';
                                    const fname = p.image.split('/').pop();
                                    e.target.src = `https://raw.githubusercontent.com/AmazeContinuityProjects/GoRoboOld/main/public/images/products/${fname}`;
                                  }
                                }}
                              />
                              <div>
                                <span className="matched-sku-pill">{formatSku(p.id)}</span>
                                <div className="matched-name" title={p.name}>{p.name}</div>
                                <span className="matched-cat">{p.category || 'Component'}</span>
                              </div>
                            </div>
                          ) : (
                            <div className="unmatched-box">
                              <AlertCircle size={14} className="text-amber" />
                              <div>
                                <span className="unmatched-title">Custom Sourcing Needed</span>
                                <span className="unmatched-desc">Quoted directly by engineering desk</span>
                              </div>
                            </div>
                          )}

                          {/* Alternative Product Picker Dropdown */}
                          {isPickerOpen && (
                            <div className="inline-picker-dropdown">
                              <div className="picker-search-bar">
                                <Search size={13} />
                                <input
                                  type="text"
                                  placeholder={`Search all ${catalog.length.toLocaleString('en-IN')} catalog parts...`}
                                  value={pickerSearchQuery}
                                  onChange={e => setPickerSearchQuery(e.target.value)}
                                  autoFocus
                                />
                                <button type="button" onClick={() => setActivePickerIdx(null)}>&times;</button>
                              </div>

                              <div className="picker-list">
                                {filteredPickerCatalog.map(alt => (
                                  <div
                                    key={alt.id}
                                    className="picker-item"
                                    onClick={() => handleSwapProduct(idx, alt)}
                                  >
                                    <img src={alt.image} alt="" className="picker-thumb" />
                                    <div className="flex-1">
                                      <div className="picker-item-name">{alt.name}</div>
                                      <div className="picker-item-meta">
                                        <span>{formatSku(alt.id)}</span> • <span>{alt.category}</span>
                                      </div>
                                    </div>
                                    <strong className="picker-price">{formatINR(alt.price)}</strong>
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}
                        </td>

                        {/* Unit Qty Input */}
                        <td>
                          <input
                            type="number"
                            min="1"
                            max="9999"
                            value={item.qty}
                            onChange={(e) => handleUpdateItemQty(idx, e.target.value)}
                            className="bom-qty-input"
                          />
                        </td>

                        {/* Batch Qty */}
                        <td className="font-bold text-cyan font-mono">
                          {effectiveQty}
                        </td>

                        {/* Unit Price */}
                        <td className="font-mono">
                          {p ? formatINR(p.price) : '—'}
                        </td>

                        {/* Line Total */}
                        <td className="font-mono font-bold text-emerald">
                          {p ? formatINR(linePrice) : '—'}
                        </td>

                        {/* Confidence Badge */}
                        <td>
                          {p ? (
                            <span className={`confidence-badge ${item.confidence}`}>
                              {item.confidence === 'exact' && '✓ Exact'}
                              {item.confidence === 'high' && '✓ High'}
                              {item.confidence === 'partial' && '⚡ Partial'}
                            </span>
                          ) : (
                            <span className="confidence-badge rfq">
                              RFQ
                            </span>
                          )}
                        </td>

                        {/* Actions */}
                        <td className="text-right">
                          <div className="bom-row-actions">
                            <button
                              type="button"
                              className="btn-action-icon"
                              onClick={() => setActivePickerIdx(isPickerOpen ? null : idx)}
                              title="Pick Alternative Component"
                            >
                              <SlidersHorizontal size={13} />
                            </button>

                            <button
                              type="button"
                              className="btn-action-icon btn-action-discard"
                              onClick={() => handleRemoveLine(idx)}
                              title="Discard this line - the match is wrong"
                              aria-label={`Discard line ${idx + 1}: ${item.request || item.rawLine || ''}`}
                            >
                              <X size={14} strokeWidth={2.75} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile View: Dedicated cards without horizontal scrolling & with high-contrast visible buttons */}
            <div className="bom-mobile-items-list">
              {matchedEntries.map(([item, idx]) => {
                const effectiveQty = item.qty * batchMultiplier;
                const p = item.matchedProduct;
                const linePrice = p ? p.price * effectiveQty : 0;
                const isPickerOpen = activePickerIdx === idx;

                return (
                  <div key={item.id} className="bom-mobile-card">
                    {/* Header: Item index, Raw request, and confidence badge */}
                    <div className="bom-mcard-header">
                      <div className="bom-mcard-req">
                        <span className="bom-mcard-idx">#{idx + 1}</span>
                        <span className="bom-mcard-raw font-mono" title={item.rawQuery}>
                          {item.rawQuery}
                        </span>
                      </div>
                      <span className={`confidence-badge ${item.confidence || (p ? 'exact' : 'rfq')}`}>
                        {item.confidence === 'exact' && '✓ Exact'}
                        {item.confidence === 'high' && '✓ High'}
                        {item.confidence === 'partial' && '⚡ Partial'}
                        {!p && 'RFQ'}
                      </span>
                    </div>

                    {/* Matched Product Details or RFQ Notice */}
                    {p ? (
                      <div className="bom-mcard-product">
                        <img
                          src={p.image}
                          alt={p.name}
                          className="matched-thumb"
                          onError={(e) => {
                            if (p.image && (p.image.includes('gorobo.amazecc') || p.image.includes('/images/products/')) && !e.target.dataset.triedGithub) {
                              e.target.dataset.triedGithub = 'true';
                              const fname = p.image.split('/').pop();
                              e.target.src = `https://raw.githubusercontent.com/AmazeContinuityProjects/GoRoboOld/main/public/images/products/${fname}`;
                            }
                          }}
                        />
                        <div className="bom-mcard-pdetails">
                          <span className="matched-sku-pill">{formatSku(p.id)}</span>
                          <div className="matched-name">{p.name}</div>
                          <span className="matched-cat">{p.category || 'Component'}</span>
                        </div>
                      </div>
                    ) : (
                      <div className="unmatched-box">
                        <AlertCircle size={14} className="text-amber" />
                        <div>
                          <span className="unmatched-title">Custom Sourcing Needed</span>
                          <span className="unmatched-desc">Quoted directly by engineering desk</span>
                        </div>
                      </div>
                    )}

                    {/* Alternative Component Picker Dropdown (Mobile Full Width) */}
                    {isPickerOpen && (
                      <div className="inline-picker-dropdown bom-mobile-picker">
                        <div className="picker-search-bar">
                          <Search size={13} />
                          <input
                            type="text"
                            placeholder={`Search ${catalog.length.toLocaleString('en-IN')} catalog parts...`}
                            value={pickerSearchQuery}
                            onChange={e => setPickerSearchQuery(e.target.value)}
                            autoFocus
                          />
                          <button type="button" onClick={() => setActivePickerIdx(null)}>&times;</button>
                        </div>

                        <div className="picker-list">
                          {filteredPickerCatalog.map(alt => (
                            <div
                              key={alt.id}
                              className="picker-item"
                              onClick={() => handleSwapProduct(idx, alt)}
                            >
                              <img src={alt.image} alt="" className="picker-thumb" />
                              <div className="flex-1">
                                <div className="picker-item-name">{alt.name}</div>
                                <div className="picker-item-meta">
                                  <span>{formatSku(alt.id)}</span> • <span>{alt.category}</span>
                                </div>
                              </div>
                              <strong className="picker-price">{formatINR(alt.price)}</strong>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Quantities & Pricing Metrics Grid */}
                    <div className="bom-mcard-metrics">
                      <div className="bom-mcard-metric-col">
                        <span className="bom-mmetric-label">Unit Qty</span>
                        <input
                          type="number"
                          min="1"
                          max="9999"
                          value={item.qty}
                          onChange={(e) => handleUpdateItemQty(idx, e.target.value)}
                          className="bom-qty-input"
                        />
                      </div>
                      <div className="bom-mcard-metric-col">
                        <span className="bom-mmetric-label">Batch ({batchMultiplier}x)</span>
                        <span className="font-bold text-cyan font-mono">{effectiveQty}</span>
                      </div>
                      <div className="bom-mcard-metric-col">
                        <span className="bom-mmetric-label">Unit Price</span>
                        <span className="font-mono">{p ? formatINR(p.price) : '—'}</span>
                      </div>
                      <div className="bom-mcard-metric-col">
                        <span className="bom-mmetric-label">Line Total</span>
                        <span className="font-mono font-bold text-emerald">{p ? formatINR(linePrice) : '—'}</span>
                      </div>
                    </div>

                    {/* Action Buttons: High contrast, prominent borders & colors so they never merge into the background */}
                    <div className="bom-mcard-actions">
                      <button
                        type="button"
                        className="btn-bom-mobile-alt"
                        onClick={() => setActivePickerIdx(isPickerOpen ? null : idx)}
                      >
                        <SlidersHorizontal size={14} />
                        <span>{isPickerOpen ? 'Done Picking' : 'Pick Alternative'}</span>
                      </button>
                      <button
                        type="button"
                        className="btn-bom-mobile-del"
                        onClick={() => handleRemoveLine(idx)}
                      >
                        <Trash2 size={14} />
                        <span>Remove Item</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
              </div>
            )}

            {/* Block 2: lines with no catalog match — kept as RFQ, never billed */}
            {missingEntries.length > 0 && (
              <div className="bom-block bom-block-missing">
                <div className="bom-block-label">
                  <span className="bom-block-dot" aria-hidden="true" />
                  <span>Missing from catalog ({missingEntries.length} line{missingEntries.length === 1 ? '' : 's'} — quotation only)</span>
                </div>
                <p className="bom-block-note">
                  Not stocked as an exact SKU yet. Fix the wording in the box above and press
                  Re-run Matcher to map these, or send the BOM to WhatsApp for an RFQ quote.
                </p>

                {/* Desktop */}
                <div className="bom-table-container bom-desktop-table">
                  <table className="bom-table bom-table-missing">
                    <thead>
                      <tr>
                        <th>#</th>
                        <th>Your Request</th>
                        <th>Unit Qty</th>
                        <th>Status</th>
                        <th className="text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {missingEntries.map(([item, idx]) => (
                        <tr key={item.id} className="bom-table-row bom-row-missing">
                          <td className="font-mono text-muted">{idx + 1}</td>
                          <td className="bom-raw-cell">
                            <span className="font-mono">{item.rawQuery}</span>
                          </td>
                          <td>
                            <input
                              type="number"
                              min="1"
                              className="bom-qty-input"
                              value={item.qty}
                              onChange={(e) => handleUpdateItemQty(idx, e.target.value)}
                            />
                          </td>
                          <td>
                            <span className="bom-chip-rfq">No exact catalog match</span>
                          </td>
                          <td className="text-right">
                            <div className="bom-row-actions">
                              <button
                                type="button"
                                className="btn-action-icon btn-action-discard"
                                onClick={() => handleRemoveLine(idx)}
                                title="Discard this line"
                                aria-label={`Discard missing line ${idx + 1}`}
                              >
                                <X size={14} strokeWidth={2.75} />
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Mobile */}
                <div className="bom-mobile-items-list">
                  {missingEntries.map(([item, idx]) => (
                    <div key={item.id} className="bom-mobile-card bom-mcard-missing">
                      <div className="bom-mcard-header">
                        <div className="bom-mcard-req">
                          <span className="bom-mcard-idx">#{idx + 1}</span>
                          <span className="bom-mcard-raw font-mono" title={item.rawQuery}>
                            {item.rawQuery}
                          </span>
                        </div>
                        <span className="bom-chip-rfq">RFQ</span>
                      </div>
                      <div className="bom-mcard-metrics">
                        <div className="bom-mcard-metric-col">
                          <span className="bom-mmetric-label">Unit Qty</span>
                          <input
                            type="number"
                            min="1"
                            className="bom-qty-input"
                            value={item.qty}
                            onChange={(e) => handleUpdateItemQty(idx, e.target.value)}
                          />
                        </div>
                        <div className="bom-mcard-metric-col">
                          <span className="bom-mmetric-label">Status</span>
                          <span>No catalog match</span>
                        </div>
                      </div>
                      <div className="bom-mcard-actions">
                        <button
                          type="button"
                          className="btn-bom-mobile-del"
                          onClick={() => handleRemoveLine(idx)}
                        >
                          <Trash2 size={14} />
                          <span>Remove Item</span>
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* ── Make Bill modal: name + phone → standard ETDY invoice print ── */}
        {billOpen && (
          <div
            className="bom-modal-overlay"
            role="dialog"
            aria-modal="true"
            aria-label="Issue ETDY invoice"
            onMouseDown={(e) => {
              if (e.target === e.currentTarget) setBillOpen(false);
            }}
          >
            <div className="bom-modal-card">
              <div className="bom-modal-head">
                <h3>Issue ETDY Invoice</h3>
                <button
                  type="button"
                  className="bom-modal-x"
                  onClick={() => setBillOpen(false)}
                  aria-label="Close"
                >
                  &times;
                </button>
              </div>
              <p className="bom-modal-sub">
                Prints the standard ETDY tax invoice for {billableItems.length} verified line
                {billableItems.length === 1 ? '' : 's'} at {formatINR(calculations.subtotal)}
                {calculations.missingCount > 0
                  ? ` — ${calculations.missingCount} RFQ line${calculations.missingCount === 1 ? '' : 's'} excluded.`
                  : '.'}
              </p>

              <label className="bom-modal-field">
                Customer Name *
                <input
                  type="text"
                  value={billName}
                  onChange={(e) => setBillName(e.target.value)}
                  placeholder="e.g. Faheem A"
                  autoFocus
                  maxLength={120}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') submitMakeBill();
                  }}
                />
              </label>
              <label className="bom-modal-field">
                Phone (optional)
                <input
                  type="tel"
                  value={billPhone}
                  onChange={(e) => setBillPhone(e.target.value)}
                  placeholder="+91 88254 71588"
                  inputMode="tel"
                  maxLength={30}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') submitMakeBill();
                  }}
                />
              </label>

              <div className="bom-modal-total">
                <span>Grand Total</span>
                <strong>{formatINR(calculations.subtotal)}</strong>
              </div>

              <div className="bom-modal-actions">
                <button
                  type="button"
                  className="btn-bom-cancel"
                  onClick={() => setBillOpen(false)}
                  disabled={billBusy}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="btn-bom-make-bill"
                  onClick={submitMakeBill}
                  disabled={billBusy || !billName.trim()}
                >
                  <FileText size={15} />
                  <span>{billBusy ? 'Building…' : 'Print Invoice'}</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
