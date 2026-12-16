/**
 * Desk — owner back-office: AI price-image analysis, live Firestore orders,
 * one-click ETDY bills.
 *
 * Entry: profile dropdown → App view `desk`. Reads both `orders` (checkout)
 * and `deskOrders` (analyzed slips) through a single live subscription.
 */

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Conversation } from '@elevenlabs/client';
import {
  orderHasPreorder,
  orderHasBundle,
  computeRequiredBundleComponents,
  hasAlreadyDeductedBundleInventory,
  validateBundleFulfilment,
  buildBundleFulfilmentRecord,
} from '../utils/bundleInventory';
import {
  ArrowLeft,
  BarChart3,
  Bot,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Eye,
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
  LayoutList,
  Loader2,
  Lock,
  MessageSquare,
  Mic,
  Package,
  PhoneOff,
  Printer,
  ReceiptText,
  RefreshCw,
  Repeat,
  Save,
  Search,
  ShieldCheck,
  Sparkles,
  Table2,
  Trash2,
  Unlock,
  Upload,
  X,
} from 'lucide-react';
import { ChatThread, postSystemMessage } from '~shared/chat';
import DeskMessages from './DeskMessages';
import DeskAccessControl from './DeskAccessControl';
import { useAuth } from '../context/AuthContext';
import { auth } from '../firebase';
import {
  subscribeDeskOrders,
  saveDeskOrder,
  patchDeskOrder,
  removeDeskOrder,
} from '../utils/deskOrders';
import { matchCatalogProduct } from '../utils/deskMatch';
import { buildInvoiceHtml, printInvoice, nextInvoiceNumber } from '../utils/deskInvoice';
import { isPaid, paidPatch, unpaidPatch } from '../utils/paymentStatus';
import {
  matchesDateFilter,
  groupOrdersByDate,
  toLocalDateKey,
  formatDateFilterLabel,
} from '../utils/orderDates';
import { compressImage } from '../utils/compressImage';
import {
  loadVendorMaster,
  saveVendorMaster,
  parseVendorWorkbook,
  enrichItemWithVendor,
  enrichItemsWithVendor,
  lineUnitCost,
  lineProfit,
  quoteTotals,
  buildVendorQuoteHtml,
} from '../utils/deskVendor';
import '../styles/desk.css';

const STATUS_OPTIONS = [
  { value: 'pending_whatsapp', label: 'New', tone: 'pending' },
  { value: 'confirmed', label: 'Confirmed', tone: 'good' },
  { value: 'packed', label: 'Packed', tone: 'info' },
  { value: 'dispatched', label: 'Dispatched', tone: 'good' },
  { value: 'delivered', label: 'Delivered', tone: 'good' },
  { value: 'cancelled', label: 'Cancelled', tone: 'bad' },
];

const STATUS_TONE = Object.fromEntries(STATUS_OPTIONS.map((s) => [s.value, s.tone]));
const STATUS_LABEL = Object.fromEntries(STATUS_OPTIONS.map((s) => [s.value, s.label]));
STATUS_LABEL.pending_confirmation = 'New';
STATUS_LABEL.pending_whatsapp_confirmation = 'New';
STATUS_TONE.pending_confirmation = 'pending';
STATUS_TONE.pending_whatsapp_confirmation = 'pending';

// Customer-facing chat line posted whenever the owner moves an order —
// the customer sees it as an unread system message in Order chat.
const STATUS_CHAT_MSG = {
  pending_whatsapp: 'Your order has been received — we are confirming it now.',
  pending_confirmation: 'Your order has been received — we are confirming it now.',
  pending_whatsapp_confirmation: 'Your order has been received — we are confirming it now.',
  confirmed: 'Your order is confirmed ✅',
  packed: 'Your order is packed and ready to ship 📦',
  dispatched: 'Your order has been dispatched 🚚',
  delivered: 'Your order has been delivered 🎉',
  cancelled: 'Your order has been cancelled — please contact us about any payment.',
};

function money(n) {
  const v = Number(n);
  if (!Number.isFinite(v)) return '₹0';
  return '₹' + v.toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
}

function formatWhen(millis) {
  if (!millis) return '';
  return new Date(millis).toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function statusTone(order) {
  if (isPaid(order) && order.status === 'delivered') return 'good';
  return STATUS_TONE[order.status] || 'pending';
}

function statusLabel(order) {
  return STATUS_LABEL[order.status] || String(order.status || 'Placed').replace(/_/g, ' ');
}

/** Shape a saved draft into the order object issueBill expects. */
function makeBillOrder(draft, saved, email) {
  return {
    id: saved.orderId,
    origin: 'desk',
    reference: saved.reference,
    customerName: draft.customerName,
    customerMobile: draft.customerPhone,
    customerEmail: email || '',
    items: draft.items.map((it) => {
      const sell = Number(it.websitePrice) > 0 ? Number(it.websitePrice) : Number(it.unitPrice) || 0;
      // Spread keeps image / vendor / provenance fields so a save from the
      // bill editor cannot strip what saveDeskOrder just wrote to Firestore.
      return {
        ...it,
        name: it.name,
        qty: Number(it.qty) || 1,
        price: sell,
        unitPrice: sell,
      };
    }),
    paymentStatus: 'due',
    invoiceNo: null,
    grandTotal: draft.items.reduce(
      (s, it) =>
        s +
        (Number(it.qty) || 1) *
          (Number(it.websitePrice) > 0 ? Number(it.websitePrice) : Number(it.unitPrice) || 0),
      0
    ),
    createdAt: new Date(),
  };
}

export default function DeskPage({ onBackToCatalog, allProducts = [] }) {
  const { user, isAdmin } = useAuth();
  const [tab, setTab] = useState('analysis');
  const [orders, setOrders] = useState([]);
  const [loadError, setLoadError] = useState('');
  const [expandedId, setExpandedId] = useState(null);
  // Orders whose inline vendor ⇄ customer chat is open (Messages button).
  const [messageOrderId, setMessageOrderId] = useState(null);
  // Unread admin badge for the Messages tab (reported up by DeskMessages).
  const [msgsUnread, setMsgsUnread] = useState(0);
  const [statusFilter, setStatusFilter] = useState('all');
  // Bundle fulfilment physical verification modal state
  const [fulfilmentGate, setFulfilmentGate] = useState(null); // { order, targetStatus, stockInputs: {}, error: '' }
  const [dateFilter, setDateFilter] = useState('ALL');
  const [customDate, setCustomDate] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [groupByDate, setGroupByDate] = useState(false);
  const [search, setSearch] = useState('');
  const [voiceStatus, setVoiceStatus] = useState('idle'); // 'idle' | 'connecting' | 'connected'
  const [voiceMode, setVoiceMode] = useState('listening');
  const voiceSessionRef = useRef(null);
  // Live orders render as cards by default; the toolbar toggle swaps to a
  // compact table for scanning many orders at once.
  const [liveView, setLiveView] = useState('cards');
  // Bill editor drawer: every "Bill" action opens this first, printing only
  // happens from handleBillPrint (save → issueBill on the edited data).
  const [billEditor, setBillEditor] = useState(null);
  const [billSaving, setBillSaving] = useState(false);
  const [toast, setToast] = useState(null);

  // Analysis state
  const [dragover, setDragover] = useState(false);
  const [image, setImage] = useState(null); // { dataUrl, name, mimeType }
  const [message, setMessage] = useState('');
  const [analyzing, setAnalyzing] = useState(false);
  const [analysisError, setAnalysisError] = useState('');
  const [draft, setDraft] = useState(null); // { customerName, customerPhone, notes, imageKind, items[] }
  const [saving, setSaving] = useState(false);
  const fileRef = useRef(null);
  const toastTimer = useRef(null);

  // Vendor master (audited Excel bills) + per-line detail expansion
  const [vendorMaster, setVendorMaster] = useState(null); // null = loading
  const [vendorError, setVendorError] = useState('');
  const [uploadingMaster, setUploadingMaster] = useState(false);
  const [expandedItem, setExpandedItem] = useState(null);
  const vendorFileRef = useRef(null);

  // Replace-from-catalog picker (per draft line)
  const [replacePicker, setReplacePicker] = useState(null); // { index }
  const [pickerQuery, setPickerQuery] = useState('');

  const showToast = useCallback((text, kind = 'ok') => {
    setToast({ text, kind });
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 3200);
  }, []);

  useEffect(() => () => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
  }, []);

  // ── Vendor master (Excel of audited vendor bills) ──
  useEffect(() => {
    let alive = true;
    loadVendorMaster()
      .then((m) => {
        if (alive) setVendorMaster(m);
      })
      .catch(() => {
        if (alive) setVendorMaster({ source: '', importedAt: '', rows: [], payable: [], origin: 'none' });
      });
    return () => {
      alive = false;
    };
  }, []);

  const handleVendorFile = async (files) => {
    const file = files?.[0];
    if (!file) return;
    setUploadingMaster(true);
    setVendorError('');
    try {
      const parsed = await parseVendorWorkbook(file);
      let saved;
      try {
        saved = await saveVendorMaster(parsed);
      } catch {
        saved = { ...parsed, origin: 'local' };
        setVendorError('Uploaded — kept for this session only (Firestore write denied).');
      }
      setVendorMaster(saved);
      setDraft((d) => (d ? { ...d, items: enrichItemsWithVendor(d.items, parsed) } : d));
      setExpandedItem(null);
      showToast(`Vendor master: ${parsed.rowCount} rows from ${parsed.source}`);
    } catch (e) {
      setVendorError(e.message || 'Could not read that workbook.');
    } finally {
      setUploadingMaster(false);
    }
  };

  // ── Live Firestore ──
  useEffect(() => {
    if (!user || !isAdmin) return undefined;
    const unsub = subscribeDeskOrders(
      (rows) => {
        setOrders(rows);
        setLoadError('');
      },
      (err) => {
        if (err?.code === 'permission-denied') {
          setLoadError('Firestore denied the Desk read. Sign in with an allowlisted Google account.');
        } else {
          setLoadError('Live orders unavailable — check connection and retry.');
        }
      }
    );
    return unsub;
  }, [user, isAdmin]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return orders.filter((o) => {
      if (statusFilter !== 'all' && o.status !== statusFilter) {
        // "New" filter should catch the pending_* aliases
        if (!(statusFilter === 'pending_whatsapp' && String(o.status || '').startsWith('pending'))) {
          return false;
        }
      }
      if (!matchesDateFilter(o._millis || o.createdAt, dateFilter, customDate, { from: dateFrom, to: dateTo })) {
        return false;
      }
      if (!q) return true;
      const hay = [
        o.reference,
        o.invoiceNo,
        o.customerName,
        o.customerMobile,
        o.customerEmail,
        ...(o.items || []).map((it) => `${it.name} ${it.sku}`),
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [orders, search, statusFilter, dateFilter, customDate, dateFrom, dateTo]);

  const filteredSummary = useMemo(() => {
    const live = filtered.filter((o) => o.status !== 'cancelled');
    const totalPrice = live.reduce((s, o) => s + (Number(o.grandTotal) || 0), 0);
    const paidPrice = live.filter(isPaid).reduce((s, o) => s + (Number(o.grandTotal) || 0), 0);
    return {
      count: filtered.length,
      liveCount: live.length,
      totalPrice,
      paidPrice,
    };
  }, [filtered]);

  const groupedOrders = useMemo(
    () => groupOrdersByDate(filtered, (o) => o._millis || o.createdAt),
    [filtered]
  );

  const displayGroups = useMemo(
    () => (groupByDate ? groupedOrders : [{ key: 'all', label: null, orders: filtered, total: 0 }]),
    [groupByDate, groupedOrders, filtered]
  );

  const handleDateFilterChange = (next) => {
    setDateFilter(next);
    const today = new Date();
    if (next === 'CUSTOM' && !customDate) {
      setCustomDate(toLocalDateKey(today));
    }
    if (next === 'RANGE') {
      if (!dateTo) setDateTo(toLocalDateKey(today));
      if (!dateFrom) {
        const weekAgo = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 6);
        setDateFrom(toLocalDateKey(weekAgo));
      }
    }
  };

  const renderDateControls = () => (
    <div className="desk-date-controls">
      <select
        className="desk-date-select"
        value={dateFilter}
        onChange={(e) => handleDateFilterChange(e.target.value)}
        aria-label="Filter bills by date"
      >
        <option value="ALL">All Dates</option>
        <option value="TODAY">Today</option>
        <option value="YESTERDAY">Yesterday</option>
        <option value="WEEK">Past 7 Days</option>
        <option value="MONTH">Past 30 Days</option>
        <option value="CUSTOM">Specific Date</option>
        <option value="RANGE">From Date → To Date</option>
      </select>
      {dateFilter === 'CUSTOM' && (
        <input
          type="date"
          className="desk-date-input"
          value={customDate}
          onChange={(e) => setCustomDate(e.target.value)}
          aria-label="Choose calendar date"
        />
      )}
      {dateFilter === 'RANGE' && (
        <div className="desk-date-range-inputs">
          <input
            type="date"
            className="desk-date-input"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            aria-label="From date"
            title="From date"
          />
          <span className="desk-date-range-sep">to</span>
          <input
            type="date"
            className="desk-date-input"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            aria-label="To date"
            title="To date"
          />
        </div>
      )}
      <button
        type="button"
        className={`desk-filter desk-group-date-btn ${groupByDate ? 'active' : ''}`}
        onClick={() => setGroupByDate((v) => !v)}
        aria-pressed={groupByDate}
        title="Separate orders and bills into daily date groups"
      >
        <CalendarDays size={13} />
        <span>Group by Date</span>
      </button>
    </div>
  );

  const renderPeriodSummary = (noun) => {
    const hasFilter = dateFilter !== 'ALL' || statusFilter !== 'all' || Boolean(search.trim());
    return (
      <div className="desk-period-summary" aria-live="polite">
        <div className="desk-period-left">
          <CalendarDays size={14} />
          <span className="desk-period-label">
            {formatDateFilterLabel(dateFilter, customDate, dateFrom, dateTo)}
          </span>
          <span className="desk-period-count">
            · {filteredSummary.count} {filteredSummary.count === 1 ? noun : `${noun}s`}
          </span>
        </div>
        <div className="desk-period-right">
          <span className="desk-period-total">
            Total Price: <strong>{money(filteredSummary.totalPrice)}</strong>
          </span>
          <span className="desk-period-paid">
            Paid: <strong>{money(filteredSummary.paidPrice)}</strong>
          </span>
          {hasFilter && (
            <button
              type="button"
              className="desk-period-reset"
              onClick={() => {
                setDateFilter('ALL');
                setStatusFilter('all');
                setSearch('');
              }}
            >
              Reset
            </button>
          )}
        </div>
      </div>
    );
  };

  const stats = useMemo(() => {
    const live = orders.filter((o) => o.status !== 'cancelled');
    const revenue = live.reduce((s, o) => s + (Number(o.grandTotal) || 0), 0);
    const pending = orders.filter((o) => String(o.status || '').startsWith('pending')).length;
    return { count: orders.length, revenue, pending };
  }, [orders]);

  // Compact counts for the Live board header.
  const liveStats = useMemo(() => {
    const s = {
      total: orders.length,
      shop: 0,
      desk: 0,
      granted: 0,
      pending_whatsapp: 0,
      confirmed: 0,
      packed: 0,
      dispatched: 0,
      delivered: 0,
      cancelled: 0,
    };
    for (const o of orders) {
      if (o.origin === 'desk') s.desk += 1;
      else s.shop += 1;
      if (o.accessGranted === true) s.granted += 1;
      const raw = String(o.status || 'pending_whatsapp');
      const key = raw.startsWith('pending') ? 'pending_whatsapp' : raw;
      if (key in s) s[key] += 1;
    }
    return s;
  }, [orders]);

  /** Owner: show/hide a storefront order from the coordinator hubs. */
  const toggleOrderAccess = async (order) => {
    if (!isAdmin || order.origin !== 'checkout') return;
    try {
      const next = order.accessGranted !== true;
      await patchDeskOrder(order.id, order.origin, {
        accessGranted: next,
        accessGrantedBy: next ? user?.email || null : null,
        accessGrantedAt: next ? new Date().toISOString() : null,
      });
      showToast(next ? `Unlocked ${order.reference || order.id} for coordinators` : `Locked ${order.reference || order.id} from coordinators`);
    } catch (e) {
      showToast(e.message || 'Could not update access', 'error');
    }
  };

  // ── Analysis ──
  const handleFiles = async (files) => {
    const file = files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setAnalysisError('Drop an image file (photo or screenshot).');
      return;
    }
    setAnalysisError('');
    try {
      const compressed = await compressImage(file);
      setImage(compressed);
      setDraft(null);
    } catch (e) {
      setAnalysisError(e.message || 'Could not read that image.');
    }
  };

  const clearImage = () => {
    setImage(null);
    setDraft(null);
    setAnalysisError('');
    setExpandedItem(null);
    if (fileRef.current) fileRef.current.value = '';
  };

  const runAnalysis = async () => {
    if (!image && !message.trim()) {
      setAnalysisError('Add a price image, a message, or both.');
      return;
    }
    setAnalyzing(true);
    setAnalysisError('');
    setDraft(null);
    try {
      const idToken = await user.getIdToken();
      const resp = await fetch('/api/analyze', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          imageBase64: image?.dataUrl || '',
          mimeType: image?.mimeType || 'image/jpeg',
          message: message.trim(),
        }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        throw new Error(data.error || `Analysis failed (HTTP ${resp.status}).`);
      }
      if (!data.items?.length) {
        setAnalysisError(data.notes || 'No line items found — try a clearer image or paste the list as text.');
        return;
      }
      // One pass per item: website listing (name/price/image) + vendor master.
      const enriched = data.items.map((it) => {
        const { product } = matchCatalogProduct(it.name, allProducts);
        const withWebsite = {
          ...it,
          catalogId: product?.id || '',
          image: product?.image || '',
          websitePrice: product ? Number(product.price) || 0 : 0,
        };
        return enrichItemWithVendor(withWebsite, vendorMaster);
      });
      setDraft({
        customerName: data.customerName || '',
        customerPhone: data.customerPhone || '',
        notes: data.notes || '',
        imageKind: data.imageKind || 'mixed',
        items: enriched,
      });
      setExpandedItem(null);
      showToast(`Found ${enriched.length} line item${enriched.length === 1 ? '' : 's'}`);
    } catch (e) {
      setAnalysisError(e.message || 'Analysis failed.');
    } finally {
      setAnalyzing(false);
    }
  };

  const updateDraftItem = (index, patch) => {
    setDraft((prev) => {
      if (!prev) return prev;
      const items = prev.items.map((it, i) => {
        if (i !== index) return it;
        const next = { ...it, ...patch };
        if (patch.name !== undefined) {
          const { product } = matchCatalogProduct(patch.name, allProducts);
          next.catalogId = product?.id || '';
          next.image = product?.image || '';
          next.websitePrice = product ? Number(product.price) || 0 : 0;
          return enrichItemWithVendor(next, vendorMaster);
        }
        return next;
      });
      return { ...prev, items };
    });
  };

  const removeDraftItem = (index) => {
    setDraft((prev) => ({
      ...prev,
      items: prev.items.filter((_, i) => i !== index),
    }));
    setExpandedItem(null);
  };

  /** Swap a draft line for a catalog product: name/listing/website price follow
   *  the catalog; the old quoted rate is cleared so cost falls back to the
   *  audited vendor-master rate for the new component. */
  const applyReplacement = (index, product) => {
    setDraft((prev) => {
      if (!prev) return prev;
      const items = prev.items.map((it, i) => {
        if (i !== index) return it;
        const next = {
          ...it,
          name: product.name,
          catalogId: product.id || '',
          image: product.image || '',
          websitePrice: Number(product.price) || 0,
          unitPrice: 0,
        };
        return enrichItemWithVendor(next, vendorMaster);
      });
      return { ...prev, items };
    });
    setReplacePicker(null);
    setPickerQuery('');
    showToast(`Replaced with ${product.name}`);
  };

  const pickerProducts = useMemo(() => {
    const q = pickerQuery.trim().toLowerCase();
    const list = allProducts || [];
    if (!q) return list.slice(0, 60);
    return list
      .filter((p) => `${p.name || ''} ${p.category || ''} ${p.id || ''}`.toLowerCase().includes(q))
      .slice(0, 60);
  }, [allProducts, pickerQuery]);

  const quoteSummary = useMemo(() => quoteTotals(draft?.items || []), [draft]);

  const saveDraft = async () => {
    if (!draft?.items?.length) return;
    setSaving(true);
    setAnalysisError('');
    try {
      await saveDeskOrder({
        customerName: draft.customerName,
        customerPhone: draft.customerPhone,
        customerEmail: user?.email || '',
        items: draft.items,
        notes: draft.notes,
        imageKind: draft.imageKind,
        sourceImage: image?.dataUrl || '',
        sourceMessage: message.trim(),
      });
      showToast('Order saved to Desk');
      setDraft(null);
      setImage(null);
      setMessage('');
      setExpandedItem(null);
      if (fileRef.current) fileRef.current.value = '';
      setTab('live');
    } catch (e) {
      setAnalysisError(e.message || 'Could not save order.');
    } finally {
      setSaving(false);
    }
  };

  /** Print the costing / vendor-quote sheet for the current draft. */
  const printVendorQuote = () => {
    if (!draft?.items?.length) return;
    const matched = draft.items.filter((it) => it.vendorRef).length;
    const html = buildVendorQuoteHtml(draft.items, {
      source: vendorMaster?.source || 'vendor bills master',
      matched,
      note: draft.customerName ? `For ${draft.customerName}` : '',
    });
    printInvoice(html);
    showToast('Vendor quote sent to print / PDF');
  };

  /**
   * Save the draft as a Desk order and immediately issue its ETDY invoice —
   * "from there itself take the bill". Billing runs at the website price when
   * known (the price quoted from the site), falling back to the quoted rate.
   */
  const takeBill = async () => {
    if (!draft?.items?.length) return;
    setSaving(true);
    setAnalysisError('');
    try {
      const saved = await saveDeskOrder({
        customerName: draft.customerName,
        customerPhone: draft.customerPhone,
        customerEmail: user?.email || '',
        items: draft.items,
        notes: draft.notes,
        imageKind: draft.imageKind,
        sourceImage: image?.dataUrl || '',
        sourceMessage: message.trim(),
      });
      const billOrder = makeBillOrder(draft, saved, user?.email);
      setDraft(null);
      setImage(null);
      setMessage('');
      setExpandedItem(null);
      if (fileRef.current) fileRef.current.value = '';
      setTab('bills');
      // Open the editor instead of printing blind — the operator confirms the
      // customer and line items, then Save & Print from the drawer.
      openBillEditor(billOrder);
      showToast(`${saved.reference} saved · review the bill, then Save & Print`);
    } catch (e) {
      setAnalysisError(e.message || 'Could not take the bill.');
    } finally {
      setSaving(false);
    }
  };

  // ── Status / bill / delete ──
  const changeStatus = async (order, status) => {
    const isFulfilmentTransition = status === 'dispatched' || status === 'delivered';
    if (isFulfilmentTransition && orderHasBundle(order) && !hasAlreadyDeductedBundleInventory(order)) {
      const required = computeRequiredBundleComponents(order);
      if (required.length > 0) {
        // Require physical warehouse verification before fulfilling a bundle order.
        // Inputs intentionally start blank (never pre-filled from static supplier stock).
        const stockInputs = {};
        required.forEach((r) => {
          stockInputs[r.componentId] = '';
        });
        setFulfilmentGate({ order, targetStatus: status, required, stockInputs, error: '' });
        return;
      }
    }
    try {
      await patchDeskOrder(order.id, order.origin, { status });
      showToast(`Marked ${STATUS_LABEL[status] || status}`);
      const text = STATUS_CHAT_MSG[status];
      if (text && order.status !== status) {
        postSystemMessage({ orderId: order.id, text, authoredBy: 'admin' }).catch(() => {});
      }
    } catch (e) {
      showToast(e.message || 'Status update failed', 'error');
    }
  };

  const confirmBundleFulfilment = async () => {
    if (!fulfilmentGate) return;
    const { order, targetStatus, stockInputs } = fulfilmentGate;
    const check = validateBundleFulfilment(order, stockInputs);
    if (!check.ok) {
      setFulfilmentGate((prev) => ({
        ...prev,
        error: check.alreadyDeducted
          ? check.reason
          : `${check.reason} Missing/short: ${check.shortages
              .slice(0, 4)
              .map((s) => `${s.name} (need ${s.requiredQty}, verified ${s.verifiedAvailable ?? 'none'})`)
              .join('; ')}`,
      }));
      return;
    }
    const built = buildBundleFulfilmentRecord(order, stockInputs, {
      verifiedBy: user?.email || 'admin',
    });
    if (!built.ok) {
      setFulfilmentGate((prev) => ({ ...prev, error: built.error || 'Verification failed' }));
      return;
    }
    try {
      await patchDeskOrder(order.id, order.origin, {
        status: targetStatus,
        inventoryDeducted: true,
        bundleFulfilment: built.record,
      });
      showToast(`Bundle verified & marked ${STATUS_LABEL[targetStatus] || targetStatus}`);
      const text = STATUS_CHAT_MSG[targetStatus];
      if (text && order.status !== targetStatus) {
        postSystemMessage({ orderId: order.id, text, authoredBy: 'admin' }).catch(() => {});
      }
      setFulfilmentGate(null);
    } catch (e) {
      setFulfilmentGate((prev) => ({ ...prev, error: e.message || 'Fulfilment update failed' }));
    }
  };

  // ── Bill editor (bottom-right drawer) ───────────────────────────────
  // Every "Bill" action opens this drawer first: fix the customer and line
  // items, then Save or Save & Print. Printing always runs off the SAVED
  // document (handleBillPrint → saveBillEdits → issueBill).
  const openBillEditor = (order) => {
    if (!order) return;
    setBillEditor({
      orderId: order.id,
      origin: order.origin,
      reference: order.reference || '',
      invoiceNo: order.invoiceNo || '',
      customerName: order.customerName || '',
      customerMobile: order.customerMobile || '',
      lines: (order.items || []).map((it) => ({
        name: it.name || '',
        qty: Math.max(1, Number(it.qty) || 1),
        price: Number(it.price ?? it.unitPrice) || 0,
      })),
      // Kept for orders the live subscription has not delivered yet (a bill
      // taken from the analysis tab opens before the snapshot round-trips).
      base: order,
    });
  };

  const openMessageThread = (order) => {
    if (!order || order.origin !== 'checkout') return;
    // Toggle the inline chat under this row/card — super admins always see it,
    // coordinators are gated by Firestore rules (accessGranted must be true).
    setMessageOrderId((cur) => (cur === order.id ? null : order.id));
  };

  /** Inline thread rendered directly below the pressed bill/order row. */
  const orderChat = (order) => (
    <ChatThread
      key={order.id}
      orderId={order.id}
      orderRef={order.reference || order.id.slice(0, 10).toUpperCase()}
      role="admin"
      uid={user?.uid || ''}
      customerName={order.customerName || ''}
      vendorName={order.vendorName || ''}
      autoFocus
    />
  );

  const updateEditorLine = (idx, patch) => {
    setBillEditor((ed) =>
      !ed ? ed : { ...ed, lines: ed.lines.map((l, j) => (j === idx ? { ...l, ...patch } : l)) }
    );
  };

  const editorTotal = billEditor
    ? billEditor.lines.reduce(
        (s, l) => s + Math.max(1, Number(l.qty) || 1) * Math.max(0, Number(l.price) || 0),
        0
      )
    : 0;

  /** Persist the drawer into Firestore; returns the merged order for printing. */
  const saveBillEdits = async () => {
    const ed = billEditor;
    if (!ed) return null;
    const live = orders.find((o) => o.id === ed.orderId && o.origin === ed.origin);
    const base = live || ed.base;
    const lines = ed.lines.map((l) => ({
      name: String(l.name || '').trim().slice(0, 300) || 'Item',
      qty: Math.max(1, Math.round(Number(l.qty) || 1)),
      price: Math.max(0, Number(l.price) || 0),
    }));
    const newSubtotal = Math.round(lines.reduce((s, l) => s + l.qty * l.price, 0) * 100) / 100;
    const oldItems = Array.isArray(base.items) ? base.items : [];
    const discount = Math.max(0, Number(base.discount) || 0);
    const deliveryFee = Math.max(0, Number(base.deliveryFee) || 0);
    const grandTotal = Math.max(0, Math.round((newSubtotal - discount + deliveryFee) * 100) / 100);
    const items = lines.map((l, i) => ({
      ...(oldItems[i] || {}),
      name: l.name,
      qty: l.qty,
      price: l.price,
      unitPrice: l.price,
    }));
    const patch = {
      customerName: String(ed.customerName || '').trim().slice(0, 120),
      customerMobile: String(ed.customerMobile || '').trim().slice(0, 30),
      items,
      subtotal: newSubtotal,
      grandTotal,
    };
    await patchDeskOrder(ed.orderId, ed.origin, patch);
    return { ...base, ...patch };
  };

  const handleBillSave = async () => {
    setBillSaving(true);
    try {
      await saveBillEdits();
      showToast('Bill saved');
      setBillEditor(null);
    } catch (e) {
      showToast(e.message || 'Could not save bill', 'error');
    } finally {
      setBillSaving(false);
    }
  };

  const handleBillPrint = async () => {
    setBillSaving(true);
    try {
      const saved = await saveBillEdits();
      // issueBill toasts its own failure, so swallow the rethrow here.
      await issueBill(saved).catch(() => {});
      setBillEditor(null);
    } catch (e) {
      showToast(e.message || 'Could not save bill', 'error');
    } finally {
      setBillSaving(false);
    }
  };

  // Escape dismisses the drawer; the page stays usable behind it on purpose
  // (it is a corner drawer, not a modal).
  useEffect(() => {
    if (!billEditor) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') setBillEditor(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [billEditor]);

  const issueBill = async (order) => {
    try {
      let invoiceNo = order.invoiceNo;
      if (!invoiceNo) {
        invoiceNo = nextInvoiceNumber(orders);
        await patchDeskOrder(order.id, order.origin, {
          invoiceNo,
          paymentStatus: order.paymentStatus || 'due',
        });
      }
      const html = buildInvoiceHtml({ ...order, invoiceNo }, {
        invoiceNo,
        status: isPaid(order) ? 'PAID' : 'DUE',
        gstRate: 0,
      });
      printInvoice(html);
      showToast(`Invoice ${invoiceNo} sent to print / PDF`);
      return invoiceNo;
    } catch (e) {
      showToast(e.message || 'Could not build invoice', 'error');
      throw e;
    }
  };

  /**
   * Mark paid ⇄ revoke payment — one toggle, both directions. The button
   * always renders the action for the CURRENT state, so a paid order always
   * carries a way back to DUE (there used to be none: markPaid wrote 'paid'
   * and the button then disappeared).
   */
  const togglePaid = async (order) => {
    try {
      if (isPaid(order)) {
        const ref = order.reference || order.invoiceNo || order.id;
        if (!window.confirm(`Revoke payment for ${ref}? The order goes back to DUE.`)) return;
        await patchDeskOrder(order.id, order.origin, unpaidPatch(order));
        showToast('Payment revoked — marked due');
      } else {
        await patchDeskOrder(order.id, order.origin, paidPatch(order, user?.email));
        showToast('Marked paid');
      }
    } catch (e) {
      showToast(e.message || 'Update failed', 'error');
    }
  };

  const deleteOrder = async (order) => {
    if (order.origin !== 'desk') {
      showToast('Checkout orders are managed from Coordinator Hub', 'error');
      return;
    }
    if (!window.confirm(`Delete ${order.reference}? This cannot be undone.`)) return;
    try {
      await removeDeskOrder(order.id, order.origin);
      setExpandedId(null);
      showToast('Order deleted');
    } catch (e) {
      showToast(e.message || 'Delete failed', 'error');
    }
  };

  useEffect(() => {
    return () => {
      voiceSessionRef.current?.endSession?.().catch(() => {});
    };
  }, []);

  const toggleVoiceCopilot = async () => {
    if (voiceStatus === 'connecting') return;
    if (voiceStatus === 'connected') {
      try {
        await voiceSessionRef.current?.endSession?.();
      } catch {}
      voiceSessionRef.current = null;
      setVoiceStatus('idle');
      return;
    }

    setVoiceStatus('connecting');
    try {
      await navigator.mediaDevices.getUserMedia({ audio: true });
      const idToken = await auth.currentUser?.getIdToken?.(true);
      if (!idToken) throw new Error('Sign in with your owner Google account first.');
      const latestPending =
        orders.find((o) => String(o.status || '').startsWith('pending')) || orders[0] || null;
      const payload = {
        mode: 'web_session',
        order: latestPending
          ? {
              orderId: latestPending.id,
              reference: latestPending.reference || latestPending.invoiceNo || latestPending.id,
              customerName: latestPending.customerName || 'Student Customer',
              customerCollege: latestPending.customerCollege || 'Campus Order',
              grandTotal: latestPending.grandTotal,
              items: latestPending.items || [],
            }
          : {
              reference: 'NO-PENDING',
              customerName: 'Store Briefing',
              customerCollege: 'ELECTRODY Desk',
              grandTotal: 0,
              items: [],
            },
      };
      const resp = await fetch('/api/call-owner', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify(payload),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !data.signedUrl) {
        throw new Error(data.error || `HTTP ${resp.status}`);
      }

      const session = await Conversation.startSession({
        signedUrl: data.signedUrl,
        dynamicVariables: data.dynamicVariables,
        onConnect: () => {
          setVoiceStatus('connected');
          setVoiceMode('listening');
          showToast('Co-Pilot connected — speak now!');
        },
        onDisconnect: () => {
          voiceSessionRef.current = null;
          setVoiceStatus('idle');
        },
        onModeChange: ({ mode }) => {
          if (mode) setVoiceMode(mode);
        },
        onError: (err) => {
          showToast(err?.message || 'Voice Co-Pilot error', 'error');
        },
      });
      voiceSessionRef.current = session;
    } catch (err) {
      voiceSessionRef.current = null;
      setVoiceStatus('idle');
      showToast(err?.message || 'Could not start Voice Co-Pilot', 'error');
    }
  };

  if (!isAdmin) {
    return (
      <div className="desk-container">
        <div className="desk-panel">
          <div className="desk-empty">
            <div className="desk-empty-icon"><Package size={26} /></div>
            <p className="desk-empty-title">Desk is owner-only</p>
            <p className="desk-empty-sub">
              Sign in with an allowlisted Google account to open bills, analysis and live orders.
            </p>
            <button type="button" className="desk-btn desk-btn-primary" style={{ marginTop: '1rem' }} onClick={onBackToCatalog}>
              <ArrowLeft size={15} /> Back to store
            </button>
          </div>
        </div>
      </div>
    );
  }

  // `<select>` value for the status cell in the live table view: legacy
  // pending_* values all collapse to the "New" option, exactly like the pills.
  const statusSelectValue = (order) => {
    const s = String(order.status || '');
    if (STATUS_OPTIONS.some((o) => o.value === s)) return s;
    if (s.startsWith('pending')) return 'pending_whatsapp';
    return STATUS_OPTIONS[0].value;
  };

  return (
    <div className="desk-container">
      <div className="desk-top-nav">
        <button type="button" className="desk-btn-back" onClick={onBackToCatalog}>
          <ArrowLeft size={15} /> Back to storefront
        </button>
        <div className="desk-top-nav-right" style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
          <button
            type="button"
            className={`desk-btn desk-btn-sm ${voiceStatus === 'connected' ? 'desk-btn-danger' : 'desk-btn-primary'}`}
            onClick={toggleVoiceCopilot}
            disabled={voiceStatus === 'connecting'}
            title="Talk 2-way with your ElevenLabs Operations Co-Pilot directly in Desk"
          >
            {voiceStatus === 'connecting' ? (
              <Loader2 size={13} className="desk-spin" />
            ) : voiceStatus === 'connected' ? (
              <PhoneOff size={13} />
            ) : (
              <Mic size={13} />
            )}
            {voiceStatus === 'connecting'
              ? 'Connecting…'
              : voiceStatus === 'connected'
              ? `End Co-Pilot (${voiceMode === 'speaking' ? 'Speaking' : 'Listening'})`
              : 'Talk to Co-Pilot'}
          </button>
          <button
            type="button"
            className="desk-btn desk-btn-ghost desk-btn-sm"
            onClick={() => window.location.reload()}
            title="Reload live data"
          >
            <RefreshCw size={13} /> Refresh
          </button>
        </div>
      </div>

      <section className="desk-hero-card">
        <div className="desk-hero-body">
          <div>
            <p className="desk-hero-eyebrow">Owner command centre</p>
            <h1 className="desk-hero-title">Desk · Vendor Quote &amp; Bills</h1>
            <p className="desk-hero-sub">
              Map vendor bills to website components, compare both prices for your profit,
              print the quote or take the bill — live orders included.
            </p>
          </div>
          <div className="desk-stat-row">
            <div className="desk-stat">
              <span className="desk-stat-value">{stats.count}</span>
              <span className="desk-stat-label">Orders</span>
            </div>
            <div className="desk-stat">
              <span className="desk-stat-value">{money(stats.revenue)}</span>
              <span className="desk-stat-label">Booked</span>
            </div>
            <div className="desk-stat">
              <span className="desk-stat-value">{stats.pending}</span>
              <span className="desk-stat-label">Pending</span>
            </div>
          </div>
        </div>
      </section>

      {toast && (
        <div className={`desk-alert desk-alert--${toast.kind === 'error' ? 'error' : 'ok'}`}>
          {toast.kind === 'error' ? <X size={16} /> : <CheckCircle2 size={16} />}
          <span>{toast.text}</span>
        </div>
      )}

      <nav className="desk-tabs" aria-label="Desk sections">
        <button
          type="button"
          className={`desk-tab ${tab === 'analysis' ? 'active' : ''}`}
          onClick={() => setTab('analysis')}
        >
          <Sparkles size={15} /> Bill Analysis
        </button>
        <button
          type="button"
          className={`desk-tab ${tab === 'live' ? 'active' : ''}`}
          onClick={() => setTab('live')}
        >
          <BarChart3 size={15} /> Live Orders
          <span className="desk-tab-count">{orders.length}</span>
        </button>
        <button
          type="button"
          className={`desk-tab ${tab === 'bills' ? 'active' : ''}`}
          onClick={() => setTab('bills')}
        >
          <ReceiptText size={15} /> Bills
        </button>
        <button
          type="button"
          className={`desk-tab ${tab === 'messages' ? 'active' : ''}`}
          onClick={() => setTab('messages')}
        >
          <MessageSquare size={15} /> Messages
          {msgsUnread > 0 && <span className="desk-tab-count">{msgsUnread}</span>}
        </button>
        {user?.email?.toLowerCase() === 'faheemabd1404@gmail.com' && (
          <button
            type="button"
            className={`desk-tab ${tab === 'access' ? 'active' : ''}`}
            onClick={() => setTab('access')}
          >
            <ShieldCheck size={15} /> Access &amp; Permissions
          </button>
        )}
      </nav>

      {/* ── ACCESS & PERMISSIONS (Dedicated Tab for faheemabd1404@gmail.com only) ── */}
      {tab === 'access' && user?.email?.toLowerCase() === 'faheemabd1404@gmail.com' && (
        <section className="desk-panel">
          <DeskAccessControl
            user={user}
            showToast={(text, kind) => setToast({ text, kind: kind || 'ok' })}
          />
        </section>
      )}

      {/* ── BILL ANALYSIS ── */}
      {tab === 'analysis' && (
        <section className="desk-panel">
          <h2 className="desk-panel-title">Bill analysis — map to website &amp; vendor master</h2>
          <p className="desk-panel-sub">
            Paste the vendor message or drop a bill photo. Every component is mapped to our
            website listing and the audited Excel — the vendor-reference column shows the bill
            it came from, or “not present”. Vendor ₹ and Website ₹ sit side by side with your
            profit, and from here you can print the vendor quote or take the bill.
          </p>

          {analysisError && (
            <div className="desk-alert desk-alert--error">
              <X size={16} /> <span>{analysisError}</span>
            </div>
          )}
          {vendorError && (
            <div className="desk-alert desk-alert--error">
              <X size={16} /> <span>{vendorError}</span>
            </div>
          )}

          <div className="desk-vendor-bar">
            <div className="desk-vendor-meta">
              <FileSpreadsheet size={17} />
              <div>
                <strong>Vendor master (Excel)</strong>
                <span>
                  {vendorMaster === null
                    ? 'Loading audited bills…'
                    : vendorMaster.rows.length
                      ? `${vendorMaster.rows.length} audited rows · ${vendorMaster.source || 'master'}${
                          vendorMaster.origin === 'seed' ? ' (shipped copy)' : ''
                        }`
                      : 'No master loaded — upload the vendor bills Excel'}
                </span>
              </div>
            </div>
            <div className="desk-vendor-actions">
              <input
                ref={vendorFileRef}
                type="file"
                accept=".xlsx,.xls,.csv"
                aria-label="Upload vendor master Excel"
                onChange={(e) => {
                  handleVendorFile(e.target.files);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                className="desk-btn desk-btn-ghost desk-btn-sm"
                onClick={() => vendorFileRef.current?.click()}
                disabled={uploadingMaster}
              >
                {uploadingMaster ? (
                  <Loader2 size={13} className="desk-spin" />
                ) : (
                  <Upload size={13} />
                )}
                {vendorMaster?.rows.length ? 'Replace Excel' : 'Upload Excel'}
              </button>
            </div>
          </div>

          <div
            className={`desk-drop ${dragover ? 'dragover' : ''} ${image ? 'has-image' : ''}`}
            onDragOver={(e) => {
              e.preventDefault();
              setDragover(true);
            }}
            onDragLeave={() => setDragover(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragover(false);
              handleFiles(e.dataTransfer.files);
            }}
            onClick={() => !image && fileRef.current?.click()}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if ((e.key === 'Enter' || e.key === ' ') && !image) fileRef.current?.click();
            }}
          >
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              onChange={(e) => handleFiles(e.target.files)}
              aria-label="Upload price image"
            />
            {image ? (
              <div className="desk-preview-row">
                <img className="desk-preview-thumb" src={image.dataUrl} alt="Price slip preview" />
                <div className="desk-preview-meta">
                  <div className="desk-preview-name">{image.name}</div>
                  <p className="desk-drop-hint" style={{ marginTop: '0.35rem' }}>
                    Ready to analyse. Swap the image any time by dropping another file.
                  </p>
                  <div className="desk-preview-actions">
                    <button
                      type="button"
                      className="desk-btn desk-btn-ghost desk-btn-sm"
                      onClick={(e) => {
                        e.stopPropagation();
                        fileRef.current?.click();
                      }}
                    >
                      <Upload size={13} /> Replace
                    </button>
                    <button
                      type="button"
                      className="desk-btn desk-btn-danger desk-btn-sm"
                      onClick={(e) => {
                        e.stopPropagation();
                        clearImage();
                      }}
                    >
                      <X size={13} /> Remove
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <>
                <div className="desk-drop-icon"><ImageIcon size={22} /></div>
                <p className="desk-drop-title">Drop price image here</p>
                <p className="desk-drop-hint">JPG / PNG / HEIC screenshot · or click to browse</p>
              </>
            )}
          </div>

          <label className="desk-msg-label" htmlFor="desk-message">
            Message — paste the vendor bill or list (optional)
          </label>
          <textarea
            id="desk-message"
            className="desk-msg-input"
            placeholder={
              'e.g. Bill_17.09.41: ESP32 ×1 ₹370, DHT22 ×1 ₹120, PIR ×2 ₹75 … or a WhatsApp quote from the vendor'
            }
            value={message}
            onChange={(e) => setMessage(e.target.value)}
          />

          <div className="desk-analyze-row">
            <button
              type="button"
              className="desk-btn desk-btn-primary"
              onClick={runAnalysis}
              disabled={analyzing || (!image && !message.trim())}
            >
              {analyzing ? <Loader2 size={15} className="desk-spin" /> : <Bot size={15} />}
              {analyzing ? 'Analysing…' : 'Analyse with Gemini'}
            </button>
            {(image || message) && (
              <button type="button" className="desk-btn desk-btn-ghost" onClick={clearImage} disabled={analyzing}>
                Clear
              </button>
            )}
            <span className="desk-drop-hint" style={{ margin: 0 }}>
              Free Gemini vision tier · auto-retry + model fallback on 503 · key stays on the server
            </span>
          </div>

          {draft && (
            <div className="desk-review">
              <div className="desk-review-head">
                <h3 className="desk-review-title">
                  Review {draft.items.length} line{draft.items.length === 1 ? '' : 's'}
                  {draft.imageKind ? ` · ${draft.imageKind}` : ''}
                </h3>
                <span className="desk-drop-hint" style={{ margin: 0 }}>
                  Edit any cell before saving
                </span>
              </div>

              <div className="desk-field-row">
                <div className="desk-field">
                  <label htmlFor="desk-cust-name">Customer name</label>
                  <input
                    id="desk-cust-name"
                    value={draft.customerName}
                    onChange={(e) => setDraft({ ...draft, customerName: e.target.value })}
                    placeholder="—"
                  />
                </div>
                <div className="desk-field">
                  <label htmlFor="desk-cust-phone">Phone</label>
                  <input
                    id="desk-cust-phone"
                    value={draft.customerPhone}
                    onChange={(e) => setDraft({ ...draft, customerPhone: e.target.value })}
                    placeholder="—"
                  />
                </div>
              </div>

              <div style={{ overflowX: 'auto', marginTop: '1rem' }}>
                <table className="desk-line-table desk-line-table--quote">
                  <thead>
                    <tr>
                      <th style={{ width: '24%' }}>Component</th>
                      <th className="num" style={{ width: '60px' }}>Qty</th>
                      <th className="num" style={{ width: '88px' }}>Vendor ₹</th>
                      <th className="num" style={{ width: '88px' }}>Website ₹</th>
                      <th className="num" style={{ width: '92px' }}>Profit ₹</th>
                      <th style={{ width: '74px' }} />
                    </tr>
                  </thead>
                  <tbody>
                    {draft.items.map((it, i) => {
                      const matched = Boolean(it.catalogId || it.image);
                      const expanded = expandedItem === i;
                      const dp = it.catalogId
                        ? allProducts.find((p) => p.id === it.catalogId) || null
                        : null;
                      const profit = lineProfit(it);
                      const cost = lineUnitCost(it);
                      return (
                        <Fragment key={i}>
                          <tr className={expanded ? 'desk-row-open' : ''}>
                            <td>
                              <input
                                value={it.name}
                                onChange={(e) => updateDraftItem(i, { name: e.target.value })}
                                aria-label="Item name"
                              />
                              <div className="desk-vendor-hint" title={it.vendorRef ? `Vendor master: ${it.vendorRef}` : 'Not present in the vendor master'}>
                                {it.vendorRef ? (
                                  <>
                                    <CheckCircle2 size={10} />
                                    <span>{it.vendorRef}</span>
                                    {Number(it.vendorPrice) > 0 && <em>· {money(it.vendorPrice)}</em>}
                                  </>
                                ) : (
                                  <span className="miss">no vendor master match</span>
                                )}
                              </div>
                            </td>
                            <td>
                              <input
                                className="num"
                                type="number"
                                min={1}
                                value={it.qty}
                                onChange={(e) => updateDraftItem(i, { qty: Number(e.target.value) || 1 })}
                                aria-label="Quantity"
                              />
                            </td>
                            <td>
                              <input
                                className="num"
                                type="number"
                                min={0}
                                step="0.01"
                                value={it.unitPrice}
                                onChange={(e) => updateDraftItem(i, { unitPrice: Number(e.target.value) || 0 })}
                                aria-label="Vendor price"
                              />
                            </td>
                            <td>
                              <input
                                className="num"
                                type="number"
                                min={0}
                                step="0.01"
                                value={it.websitePrice ?? 0}
                                onChange={(e) => updateDraftItem(i, { websitePrice: Number(e.target.value) || 0 })}
                                aria-label="Website price"
                              />
                            </td>
                            <td className="num">
                              <span
                                className={`desk-profit ${profit === null ? 'na' : profit < 0 ? 'neg' : 'pos'}`}
                                title={
                                  profit === null
                                    ? 'Needs a cost and a website price'
                                    : `(${money(it.websitePrice || 0)} − ${money(cost)}) × ${it.qty}`
                                }
                              >
                                {profit === null ? '—' : money(profit)}
                              </span>
                            </td>
                            <td>
                              <span className="desk-row-actions">
                                <button
                                  type="button"
                                  className="desk-btn desk-btn-ghost desk-btn-sm"
                                  onClick={() => {
                                    setPickerQuery('');
                                    setReplacePicker({ index: i });
                                  }}
                                  aria-label="Replace component from catalog"
                                  title="Replace from catalog"
                                >
                                  <Repeat size={12} />
                                </button>
                                <button
                                  type="button"
                                  className="desk-btn desk-btn-ghost desk-btn-sm"
                                  onClick={() => setExpandedItem(expanded ? null : i)}
                                  aria-label={expanded ? 'Hide details' : 'Show details'}
                                  title="Rate & full details"
                                >
                                  <Eye size={12} />
                                </button>
                                <button
                                  type="button"
                                  className="desk-btn desk-btn-danger desk-btn-sm"
                                  onClick={() => removeDraftItem(i)}
                                  aria-label="Remove line"
                                >
                                  <Trash2 size={12} />
                                </button>
                              </span>
                            </td>
                          </tr>

                          {expanded && (
                            <tr className="desk-detail-row">
                              <td colSpan={6}>
                                <div className="desk-detail-grid">
                                  <div className="desk-detail-card">
                                    <h4>Vendor reference (Excel)</h4>
                                    {it.vendorRef ? (
                                      <>
                                        <div className="desk-detail-kv">
                                          <span>Bill reference</span>
                                          <strong>{it.vendorRef}</strong>
                                        </div>
                                        {it.vendorStatus ? (
                                          <div className="desk-detail-kv">
                                            <span>Status</span>
                                            <strong>{it.vendorStatus}</strong>
                                          </div>
                                        ) : null}
                                        <div className="desk-detail-kv">
                                          <span>Vendor qty</span>
                                          <strong>{it.vendorQty || '—'}</strong>
                                        </div>
                                        <div className="desk-detail-kv">
                                          <span>Rate</span>
                                          <strong>{money(it.vendorPrice)}</strong>
                                        </div>
                                        <div className="desk-detail-kv">
                                          <span>Line total</span>
                                          <strong>{money(it.vendorLineTotal)}</strong>
                                        </div>
                                        <div className="desk-detail-kv">
                                          <span>Bill total (calculated)</span>
                                          <strong>{money(it.vendorBillTotal)}</strong>
                                        </div>
                                        <div className="desk-detail-kv">
                                          <span>Vendor stated total</span>
                                          <strong>{money(it.vendorStatedTotal)}</strong>
                                        </div>
                                        <div className="desk-detail-kv">
                                          <span>Vendor math error</span>
                                          <strong>{money(it.vendorMathError)}</strong>
                                        </div>
                                        {(it.vendorOccurrences || []).length > 1 ? (
                                          <div className="desk-detail-occ">
                                            <span>
                                              Seen in {it.vendorOccurrences.length} audited bills
                                            </span>
                                            <ul>
                                              {it.vendorOccurrences.slice(0, 8).map((o, k) => (
                                                <li key={k}>
                                                  {o.billReference || '—'} · {money(o.unitPrice)} ×{' '}
                                                  {o.quantity}
                                                </li>
                                              ))}
                                            </ul>
                                          </div>
                                        ) : null}
                                      </>
                                    ) : (
                                      <p className="desk-detail-miss">
                                        not present in the vendor master — no audited rate for this
                                        component
                                      </p>
                                    )}
                                  </div>

                                  <div className="desk-detail-card">
                                    <h4>Website listing</h4>
                                    {dp ? (
                                      <div className="desk-detail-product">
                                        {dp.image ? (
                                          <img
                                            src={dp.image}
                                            alt=""
                                            referrerPolicy="no-referrer"
                                          />
                                        ) : null}
                                        <div>
                                          <strong>{dp.name}</strong>
                                          <div className="desk-detail-kv">
                                            <span>Website price</span>
                                            <strong>{money(dp.price)}</strong>
                                          </div>
                                          <div className="desk-detail-kv">
                                            <span>Category</span>
                                            <strong>{dp.category || '—'}</strong>
                                          </div>
                                          <div className="desk-detail-kv">
                                            <span>Stock</span>
                                            <strong>{dp.inStock ? 'In stock' : 'Out of stock'}</strong>
                                          </div>
                                          <div className="desk-detail-kv">
                                            <span>Source</span>
                                            <strong>{dp.source || '—'}</strong>
                                          </div>
                                          <div className="desk-detail-kv">
                                            <span>Catalog id</span>
                                            <strong>{dp.id}</strong>
                                          </div>
                                          {dp.image ? (
                                            <a
                                              className="desk-detail-link"
                                              href={dp.image}
                                              target="_blank"
                                              rel="noopener noreferrer"
                                            >
                                              <ImageIcon size={11} /> Open product image
                                            </a>
                                          ) : null}
                                        </div>
                                      </div>
                                    ) : (
                                      <p className="desk-detail-miss">
                                        not on the website catalog — set Website ₹ by hand
                                      </p>
                                    )}
                                  </div>

                                  <div className="desk-detail-card">
                                    <h4>Price slip identification</h4>
                                    {it.rawText ? (
                                      <p className="desk-detail-raw">“{it.rawText}”</p>
                                    ) : (
                                      <p className="desk-detail-raw">No raw line captured</p>
                                    )}
                                    <div className="desk-detail-kv">
                                      <span>Quoted on slip</span>
                                      <strong>{money(it.unitPrice)}</strong>
                                    </div>
                                    <div className="desk-detail-kv">
                                      <span>Cost basis</span>
                                      <strong>
                                        {money(cost)}{' '}
                                        {Number(it.unitPrice) > 0 ? '(quoted)' : '(Excel rate)'}
                                      </strong>
                                    </div>
                                    <div className="desk-detail-kv">
                                      <span>Website rate</span>
                                      <strong>{money(it.websitePrice)}</strong>
                                    </div>
                                    <div className="desk-detail-kv">
                                      <span>Profit / unit</span>
                                      <strong>
                                        {cost > 0 && Number(it.websitePrice) > 0
                                          ? money(Number(it.websitePrice) - cost)
                                          : '—'}
                                      </strong>
                                    </div>
                                    <div className="desk-detail-kv">
                                      <span>Line profit × {it.qty}</span>
                                      <strong className={profit !== null && profit < 0 ? 'desk-neg' : ''}>
                                        {profit === null ? '—' : money(profit)}
                                      </strong>
                                    </div>
                                    {matched && it.image ? (
                                      <a
                                        className="desk-detail-link"
                                        href={it.image}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                      >
                                        <ImageIcon size={11} /> Slip match image
                                      </a>
                                    ) : null}
                                  </div>
                                </div>
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="desk-review-foot">
                <div className="desk-quote-totals">
                  <div className="desk-quote-total">
                    <span>Vendor cost</span>
                    <strong>{money(quoteSummary.cost)}</strong>
                  </div>
                  <div className="desk-quote-total">
                    <span>Website value</span>
                    <strong>{money(quoteSummary.website)}</strong>
                  </div>
                  <div
                    className={`desk-quote-total ${quoteSummary.profit < 0 ? 'neg' : 'pos'}`}
                    title={`${quoteSummary.profitLines} of ${draft.items.length} lines have both prices`}
                  >
                    <span>Profit{quoteSummary.margin ? ` · ${quoteSummary.margin}%` : ''}</span>
                    <strong>{money(quoteSummary.profit)}</strong>
                  </div>
                </div>
                <div className="desk-review-actions">
                  <button
                    type="button"
                    className="desk-btn desk-btn-ghost"
                    onClick={() => {
                      setDraft(null);
                      setExpandedItem(null);
                    }}
                    disabled={saving}
                  >
                    Discard
                  </button>
                  <button
                    type="button"
                    className="desk-btn desk-btn-ghost"
                    onClick={printVendorQuote}
                    disabled={saving || !draft.items.length}
                  >
                    <FileSpreadsheet size={15} /> Vendor quote
                  </button>
                  <button
                    type="button"
                    className="desk-btn desk-btn-ok"
                    onClick={saveDraft}
                    disabled={saving || !draft.items.length}
                  >
                    {saving ? <Loader2 size={15} className="desk-spin" /> : <Save size={15} />}
                    {saving ? 'Saving…' : 'Save order'}
                  </button>
                  <button
                    type="button"
                    className="desk-btn desk-btn-primary"
                    onClick={takeBill}
                    disabled={saving || !draft.items.length}
                  >
                    {saving ? <Loader2 size={15} className="desk-spin" /> : <ReceiptText size={15} />}
                    {saving ? 'Working…' : 'Take bill'}
                  </button>
                </div>
              </div>
            </div>
          )}
        </section>
      )}

      {/* ── LIVE ORDERS ── */}
      {tab === 'live' && (
        <section className="desk-panel">
          <div className="desk-toolbar">
            <div className="desk-search">
              <Search size={15} />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search name, ref, component…"
                aria-label="Search orders"
              />
            </div>
            <div className="desk-filter-pills">
              {[
                { value: 'all', label: 'All' },
                { value: 'pending_whatsapp', label: 'New' },
                { value: 'confirmed', label: 'Confirmed' },
                { value: 'dispatched', label: 'Dispatched' },
                { value: 'delivered', label: 'Delivered' },
              ].map((f) => (
                <button
                  key={f.value}
                  type="button"
                  className={`desk-filter ${statusFilter === f.value ? 'active' : ''}`}
                  onClick={() => setStatusFilter(f.value)}
                >
                  {f.label}
                </button>
              ))}
            </div>

            {renderDateControls()}

            {/* Cards ⇄ table — cards stay the default */}
            <div className="desk-view-toggle" role="group" aria-label="Live orders view">
              <button
                type="button"
                className={`desk-view-btn ${liveView === 'cards' ? 'on' : ''}`}
                onClick={() => setLiveView('cards')}
                title="Card view"
                aria-label="Card view"
                aria-pressed={liveView === 'cards'}
              >
                <LayoutList size={14} />
              </button>
              <button
                type="button"
                className={`desk-view-btn ${liveView === 'table' ? 'on' : ''}`}
                onClick={() => setLiveView('table')}
                title="Table view"
                aria-label="Table view"
                aria-pressed={liveView === 'table'}
              >
                <Table2 size={14} />
              </button>
            </div>
          </div>

          {/* Compact live counts — click a status to filter */}
          <div className="desk-live-stats" aria-label="Live order counts">
            <span className="dl-stat">
              <strong>{liveStats.total}</strong> total
            </span>
            <span className="dl-stat">
              <strong>{liveStats.shop}</strong> shop
            </span>
            <span className="dl-stat">
              <strong>{liveStats.desk}</strong> desk
            </span>
            {[
              { key: 'pending_whatsapp', label: 'new' },
              { key: 'confirmed', label: 'confirmed' },
              { key: 'packed', label: 'packed' },
              { key: 'dispatched', label: 'dispatched' },
              { key: 'delivered', label: 'delivered' },
            ].map((s) => (
              <button
                key={s.key}
                type="button"
                className={`dl-stat dl-stat--btn ${statusFilter === s.key ? 'on' : ''}`}
                onClick={() => setStatusFilter(statusFilter === s.key ? 'all' : s.key)}
                title={`Filter ${s.label}`}
              >
                <strong>{liveStats[s.key]}</strong> {s.label}
              </button>
            ))}
            {isAdmin && (
              <span className="dl-stat dl-stat--granted" title="Storefront orders unlocked for coordinators">
                <strong>{liveStats.granted}</strong> unlocked
              </span>
            )}
          </div>

          {loadError && (
            <div className="desk-alert desk-alert--error">
              <X size={16} /> <span>{loadError}</span>
            </div>
          )}

          {orders.length > 0 && renderPeriodSummary('order')}

          {!orders.length && !loadError ? (
            <div className="desk-empty">
              <div className="desk-empty-icon"><Package size={26} /></div>
              <p className="desk-empty-title">No orders yet</p>
              <p className="desk-empty-sub">
                Storefront checkouts and Desk analyses will stream here live the moment they land in Firestore.
              </p>
            </div>
          ) : !filtered.length ? (
            <div className="desk-empty">
              <p className="desk-empty-title">Nothing matches</p>
              <p className="desk-empty-sub">Try another status filter or clear the search.</p>
            </div>
          ) : liveView === 'table' ? (
            <div className="desk-table-wrap">
              <table className="desk-live-table">
                <thead>
                  <tr>
                    <th>Ref</th>
                    <th>Customer</th>
                    <th>Status</th>
                    <th>Items</th>
                    <th>When</th>
                    <th className="dlt-total">Total</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {displayGroups.map((group) => (
                    <Fragment key={`tbl-grp-${group.key}`}>
                      {group.label && (
                        <tr className="desk-date-group-tr">
                          <td colSpan={7}>
                            <div className="desk-date-group-inner">
                              <span className="desk-date-group-title">
                                <CalendarDays size={13} /> {group.label}
                              </span>
                              <span className="desk-date-group-meta">
                                {group.orders.length} {group.orders.length === 1 ? 'order' : 'orders'} · {money(group.total)}
                              </span>
                            </div>
                          </td>
                        </tr>
                      )}
                      {group.orders.map((order) => (
                    <Fragment key={`${order.origin}-${order.id}`}>
                    <tr>
                      <td>
                        <div className="dlt-ref">
                          <span className="dlt-ref-main">
                            {order.invoiceNo || order.reference || order.id.slice(0, 8).toUpperCase()}
                          </span>
                          <span className="dlt-badges">
                            <span className={`desk-badge-origin ${order.origin}`}>
                              {order.origin === 'desk' ? 'Desk' : 'Shop'}
                            </span>
                            {orderHasPreorder(order) && (
                              <span
                                style={{
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  padding: '1px 6px',
                                  borderRadius: '999px',
                                  fontSize: '0.68rem',
                                  fontWeight: 700,
                                  background: 'rgba(245, 158, 11, 0.16)',
                                  color: '#b45309',
                                  border: '1px solid rgba(245, 158, 11, 0.35)',
                                }}
                                title={
                                  hasAlreadyDeductedBundleInventory(order)
                                    ? 'Bundle pre-order · Physical BOM consumption recorded'
                                    : 'Bundle pre-order · Component stock NOT yet deducted'
                                }
                              >
                                {orderHasBundle(order) ? 'Bundle Pre-order' : 'Pre-order'}
                              </span>
                            )}
                            {isAdmin && order.origin === 'checkout' && (
                              <span
                                className={`desk-badge-access ${order.accessGranted ? 'on' : ''}`}
                                title={
                                  order.accessGranted
                                    ? 'Coordinators can see this order'
                                    : 'Hidden from coordinators'
                                }
                              >
                                {order.accessGranted ? 'Unlocked' : 'Locked'}
                              </span>
                            )}
                          </span>
                        </div>
                      </td>
                      <td>{order.customerName || 'Walk-in customer'}</td>
                      <td>
                        <select
                          className="dlt-status"
                          value={statusSelectValue(order)}
                          onChange={(e) => changeStatus(order, e.target.value)}
                          aria-label="Order status"
                        >
                          {STATUS_OPTIONS.map((s) => (
                            <option key={s.value} value={s.value}>
                              {s.label}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="dlt-num">{order.items?.length || 0}</td>
                      <td className="dlt-when">{order._millis ? formatWhen(order._millis) : '—'}</td>
                      <td className="dlt-total">
                        {money(order.grandTotal)}
                        {isPaid(order) ? <span className="dlt-paid">PAID</span> : null}
                      </td>
                      <td>
                        <div className="dlt-actions">
                          <button
                            type="button"
                            className="desk-btn desk-btn-primary desk-btn-sm"
                            onClick={() => openBillEditor(order)}
                            title="Open bill"
                          >
                            <ReceiptText size={12} /> Bill
                          </button>
                          <button
                            type="button"
                            className={`desk-btn desk-btn-sm ${isPaid(order) ? '' : 'desk-btn-ghost'}`}
                            onClick={() => togglePaid(order)}
                            title={isPaid(order) ? 'Payment recorded — click to revoke' : 'Mark paid'}
                            aria-label={isPaid(order) ? 'Revoke payment' : 'Mark paid'}
                            style={
                              isPaid(order)
                                ? { color: '#059669', borderColor: 'rgba(16,185,129,0.45)' }
                                : undefined
                            }
                          >
                            <CheckCircle2 size={13} />
                          </button>
                          {isAdmin && order.origin === 'checkout' && (
                            <button
                              type="button"
                              className="desk-btn desk-btn-sm"
                              onClick={() => toggleOrderAccess(order)}
                              title={
                                order.accessGranted
                                  ? 'Coordinators can see this order — click to lock it again'
                                  : 'Hidden from coordinators — click to grant access'
                              }
                              aria-label={
                                order.accessGranted
                                  ? 'Lock order from coordinators'
                                  : 'Grant coordinators access'
                              }
                            >
                              {order.accessGranted ? <Unlock size={13} /> : <Lock size={13} />}
                            </button>
                          )} 
                          {isAdmin && order.origin === 'checkout' && (
                            <button
                              type="button"
                              className="desk-btn desk-btn-sm"
                              onClick={() => openMessageThread(order)}
                              title="View vendor ⇄ customer messages"
                              aria-label="View vendor‑customer messages"
                            >
                              <MessageSquare size={13} /> Messages
                            </button>
                          )}
                          {order.origin === 'desk' && (
                            <button
                              type="button"
                              className="desk-btn desk-btn-danger desk-btn-sm"
                              onClick={() => deleteOrder(order)}
                              title="Delete order"
                              aria-label="Delete order"
                            >
                              <Trash2 size={13} />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                    {messageOrderId === order.id && (
                      <tr className="dlt-chat-row">
                        <td colSpan={7}>{orderChat(order)}</td>
                      </tr>
                    )}
                    </Fragment>
                      ))}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="desk-order-groups">
              {displayGroups.map((group) => (
                <Fragment key={`card-grp-${group.key}`}>
                  {group.label && (
                    <div className="desk-date-group-header">
                      <span className="desk-date-group-title">
                        <CalendarDays size={14} /> {group.label}
                      </span>
                      <span className="desk-date-group-meta">
                        {group.orders.length} {group.orders.length === 1 ? 'order' : 'orders'} · {money(group.total)}
                      </span>
                    </div>
                  )}
                  <div className="desk-order-list">
                    {group.orders.map((order) => {
                const open = expandedId === order.id;
                const thumb = order.sourceImage || order.items?.find((it) => it.image)?.image || '';
                return (
                  <article
                    key={`${order.origin}-${order.id}`}
                    className={`desk-order-card ${open ? 'expanded' : ''}`}
                  >
                    <button
                      type="button"
                      className="desk-order-main"
                      onClick={() => setExpandedId(open ? null : order.id)}
                      aria-expanded={open}
                    >
                      {thumb ? (
                        <img className="desk-order-thumb" src={thumb} alt="" referrerPolicy="no-referrer" />
                      ) : (
                        <div className="desk-order-thumb placeholder">
                          <Package size={20} />
                        </div>
                      )}
                      <div className="desk-order-info">
                        <div className="desk-order-ref">
                          {order.reference || order.id.slice(0, 8).toUpperCase()}
                          {'  '}
                          <span className={`desk-badge-origin ${order.origin}`}>
                            {order.origin === 'desk' ? 'Desk' : 'Shop'}
                          </span>
                          {isAdmin && order.origin === 'checkout' && (
                            <span
                              className={`desk-badge-access ${order.accessGranted ? 'on' : ''}`}
                              title={
                                order.accessGranted
                                  ? 'Coordinators can see this order'
                                  : 'Hidden from coordinators'
                              }
                            >
                              {order.accessGranted ? 'Unlocked' : 'Locked'}
                            </span>
                          )}
                        </div>
                        <div className="desk-order-customer">
                          {order.customerName || 'Walk-in customer'}
                        </div>
                        <div className="desk-order-meta">
                          <span className={`desk-status desk-status--${statusTone(order)}`}>
                            {statusLabel(order)}
                          </span>
                          <span>{order.items?.length || 0} items</span>
                          {order.customerMobile ? <span>· {order.customerMobile}</span> : null}
                          {order._millis ? <span>· {formatWhen(order._millis)}</span> : null}
                          {order.invoiceNo ? <span>· {order.invoiceNo}</span> : null}
                        </div>
                      </div>
                      <div className="desk-order-side">
                        <span className="desk-order-total">{money(order.grandTotal)}</span>
                        <span className="desk-order-actions">
                          <span
                            className="desk-btn desk-btn-primary desk-btn-sm"
                            role="button"
                            tabIndex={0}
                            onClick={(e) => {
                              e.stopPropagation();
                              openBillEditor(order);
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.stopPropagation();
                                openBillEditor(order);
                              }
                            }}
                          >
                            <ReceiptText size={12} /> Bill
                          </span>
                          {isAdmin && order.origin === 'checkout' && (
                            <span
                              className="desk-btn desk-btn-sm"
                              role="button"
                              tabIndex={0}
                              title="View vendor ⇄ customer messages"
                              aria-label="View vendor‑customer messages"
                              onClick={(e) => {
                                e.stopPropagation();
                                openMessageThread(order);
                              }}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.stopPropagation();
                                  openMessageThread(order);
                                }
                              }}
                            >
                              <MessageSquare size={12} />
                            </span>
                          )}
                          {open ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                        </span>
                      </div>
                    </button>

                    {open && (
                      <div className="desk-order-body">
                        <div className="desk-body-grid">
                          <div>
                            <h4 className="desk-components-title">Components · name &amp; image link</h4>
                            {(order.items || []).map((it, idx) => {
                              // Prefer the link stored on the order; fall back to a live match.
                              let link = it.image;
                              let catalogId = it.catalogId;
                              if (!link && allProducts.length) {
                                const { product } = matchCatalogProduct(it.name, allProducts);
                                if (product) {
                                  link = product.image;
                                  catalogId = product.id;
                                }
                              }
                              return (
                                <div className="desk-component" key={idx}>
                                  {link ? (
                                    <img
                                      className="desk-component-img"
                                      src={link}
                                      alt=""
                                      referrerPolicy="no-referrer"
                                    />
                                  ) : (
                                    <div className="desk-component-img missing">
                                      <ImageIcon size={16} />
                                    </div>
                                  )}
                                  <div className="desk-component-body">
                                    <div className="desk-component-name">{it.name}</div>
                                    {link ? (
                                      <a
                                        className="desk-component-link"
                                        href={link}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                      >
                                        <ImageIcon size={11} /> {catalogId || 'Open image link'}
                                      </a>
                                    ) : (
                                      <div className="desk-component-nolink">No catalog image</div>
                                    )}
                                  </div>
                                  <div className="desk-component-nums">
                                    <strong>{money((it.price ?? it.unitPrice) * it.qty)}</strong>
                                    {it.qty} × {money(it.price ?? it.unitPrice)}
                                  </div>
                                </div>
                              );
                            })}
                          </div>

                          <div className="desk-source-box">
                            <h4 className="desk-components-title" style={{ marginTop: 0 }}>
                              Source {order.sourceImage ? 'price image' : 'message'}
                            </h4>
                            {order.sourceImage ? (
                              <a href={order.sourceImage} target="_blank" rel="noopener noreferrer">
                                <img src={order.sourceImage} alt="Source price slip" />
                              </a>
                            ) : (
                              <p className="desk-source-note" style={{ marginTop: 0 }}>
                                {order.sourceMessage || order.notes || 'Storefront checkout — no attached slip.'}
                              </p>
                            )}
                            {(order.notes || order.sourceMessage) && order.sourceImage ? (
                              <p className="desk-source-note">
                                {order.notes || order.sourceMessage}
                              </p>
                            ) : null}
                          </div>
                        </div>

                        <div className="desk-status-select">
                          {STATUS_OPTIONS.map((s) => (
                            <button
                              key={s.value}
                              type="button"
                              className={`desk-filter ${order.status === s.value || (s.value === 'pending_whatsapp' && String(order.status || '').startsWith('pending')) ? 'active' : ''}`}
                              onClick={() => changeStatus(order, s.value)}
                            >
                              {s.label}
                            </button>
                          ))}
                          <span style={{ flex: 1 }} />
                          <button
                            type="button"
                            className="desk-btn desk-btn-ghost desk-btn-sm"
                            onClick={() => togglePaid(order)}
                            title={isPaid(order) ? 'Payment recorded — click to revoke' : 'Mark paid'}
                          >
                            <CheckCircle2 size={13} />{' '}
                            {isPaid(order) ? 'Paid ✓ — click to revoke' : 'Mark paid'}
                          </button>
                          {isAdmin && order.origin === 'checkout' && (
                            <button
                              type="button"
                              className="desk-btn desk-btn-sm"
                              onClick={() => toggleOrderAccess(order)}
                              title={
                                order.accessGranted
                                  ? 'Coordinators can see this order — click to lock it again'
                                  : 'Hidden from coordinators — click to grant access'
                              }
                              style={
                                order.accessGranted
                                  ? { color: '#059669', borderColor: 'rgba(16,185,129,0.45)' }
                                  : undefined
                              }
                            >
                              {order.accessGranted ? <Unlock size={13} /> : <Lock size={13} />}
                              {order.accessGranted ? 'Unlocked' : 'Grant access'}
                            </button>
                          )}
                          {isAdmin && order.origin === 'checkout' && (
                            <button
                              type="button"
                              className="desk-btn desk-btn-sm"
                              onClick={() => openMessageThread(order)}
                              title="View vendor ⇄ customer messages"
                            >
                              <MessageSquare size={13} />{' '}
                              {messageOrderId === order.id ? 'Hide messages' : 'Messages'}
                            </button>
                          )}
                          <button
                            type="button"
                            className="desk-btn desk-btn-primary desk-btn-sm"
                            onClick={() => openBillEditor(order)}
                          >
                            <Printer size={13} /> Bill / PDF
                          </button>
                          {order.origin === 'desk' && (
                            <button
                              type="button"
                              className="desk-btn desk-btn-danger desk-btn-sm"
                              onClick={() => deleteOrder(order)}
                            >
                              <Trash2 size={13} /> Delete
                            </button>
                          )}
                        </div>
                      </div>
                    )}

                    {messageOrderId === order.id && (
                      <div className="desk-order-chat">{orderChat(order)}</div>
                    )}
                  </article>
                );
              })}
                  </div>
                </Fragment>
              ))}
            </div>
          )}
        </section>
      )}

      {/* ── BILLS ── */}
      {tab === 'bills' && (
        <section className="desk-panel">
          <h2 className="desk-panel-title">Issue a bill</h2>
          <p className="desk-panel-sub">
            Every order on the board — storefront or Desk. One click opens the ETDY invoice
            ready to print or save as PDF. Invoice numbers are assigned once and stick to the order.
          </p>

          <div className="desk-toolbar">
            <div className="desk-search">
              <Search size={15} />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search bill, name, ref, component…"
                aria-label="Search bills"
              />
            </div>
            {renderDateControls()}
          </div>

          {orders.length > 0 && renderPeriodSummary('bill')}

          {!filtered.length ? (
            <div className="desk-empty">
              <div className="desk-empty-icon"><FileText size={26} /></div>
              <p className="desk-empty-title">No orders to bill</p>
              <p className="desk-empty-sub">Save an analysis or adjust the date / search filter.</p>
            </div>
          ) : (
            displayGroups.map((group) => (
              <Fragment key={`bill-grp-${group.key}`}>
                {group.label && (
                  <div className="desk-date-group-header">
                    <span className="desk-date-group-title">
                      <CalendarDays size={14} /> {group.label}
                    </span>
                    <span className="desk-date-group-meta">
                      {group.orders.length} {group.orders.length === 1 ? 'bill' : 'bills'} · {money(group.total)}
                    </span>
                  </div>
                )}
                {group.orders.map((order) => (
              <div className="desk-bill-row" key={`bill-${order.origin}-${order.id}`}>
                <div className="desk-bill-meta">
                  <div className="desk-bill-ref">
                    {order.invoiceNo || order.reference || order.id.slice(0, 8).toUpperCase()}
                  </div>
                  <div className="desk-bill-name">{order.customerName || 'Walk-in customer'}</div>
                  <div className="desk-bill-sub">
                    {order._millis ? `${formatWhen(order._millis)} · ` : ''}
                    {order.items?.length || 0} items ·{' '}
                    <span className={`desk-status desk-status--${statusTone(order)}`}>
                      {statusLabel(order)}
                    </span>
                    {isPaid(order) ? ' · PAID' : ''}
                  </div>
                </div>
                <div className="desk-bill-actions">
                  <span className="desk-bill-total">{money(order.grandTotal)}</span>
                  <button
                    type="button"
                    className="desk-btn desk-btn-ghost desk-btn-sm"
                    onClick={() => togglePaid(order)}
                    title={isPaid(order) ? 'Payment recorded — click to revoke' : 'Mark paid'}
                    style={
                      isPaid(order)
                        ? { color: '#059669', borderColor: 'rgba(16,185,129,0.45)' }
                        : undefined
                    }
                  >
                    {isPaid(order) ? 'Paid ✓ — revoke' : 'Mark paid'}
                  </button>
                  <button
                    type="button"
                    className="desk-btn desk-btn-primary desk-btn-sm"
                    onClick={() => openBillEditor(order)}
                  >
                    <Printer size={13} /> {order.invoiceNo ? 'Reprint' : 'Bill now'}
                  </button>
                </div>
              </div>
                ))}
              </Fragment>
            ))
          )}
        </section>
      )}

      {/* ── MESSAGES — owner inbox for every order conversation ── */}
      {tab === 'messages' && (
        <DeskMessages
          orders={orders}
          user={user}
          statusOptions={STATUS_OPTIONS}
          statusLabel={statusLabel}
          onStatusChange={changeStatus}
          onTogglePaid={togglePaid}
          onToggleAccess={toggleOrderAccess}
          onOpenBill={(order) => {
            setTab('bills');
            openBillEditor(order);
          }}
          onUnreadChange={setMsgsUnread}
        />
      )}

      {/* Replace component from catalog */}
      {replacePicker && (
        <div
          className="desk-picker-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="Replace component from catalog"
          onClick={() => {
            setReplacePicker(null);
            setPickerQuery('');
          }}
        >
          <div className="desk-picker" onClick={(e) => e.stopPropagation()}>
            <div className="desk-picker-head">
              <h3>
                <Repeat size={15} /> Replace component
              </h3>
              <button
                type="button"
                className="desk-btn desk-btn-ghost desk-btn-sm"
                onClick={() => {
                  setReplacePicker(null);
                  setPickerQuery('');
                }}
                aria-label="Close picker"
              >
                <X size={14} />
              </button>
            </div>

            <div className="desk-picker-search">
              <Search size={14} />
              <input
                autoFocus
                value={pickerQuery}
                onChange={(e) => setPickerQuery(e.target.value)}
                placeholder="Search catalog by name, category or ID…"
              />
            </div>

            <div className="desk-picker-list">
              {pickerProducts.length === 0 ? (
                <p className="desk-picker-empty">No catalog matches for “{pickerQuery}”.</p>
              ) : (
                pickerProducts.map((p) => (
                  <button
                    type="button"
                    key={p.id}
                    className="desk-picker-row"
                    onClick={() => applyReplacement(replacePicker.index, p)}
                  >
                    {p.image ? (
                      <img src={p.image} alt="" referrerPolicy="no-referrer" />
                    ) : (
                      <span className="desk-picker-noimg">
                        <Package size={14} />
                      </span>
                    )}
                    <span className="desk-picker-name">{p.name}</span>
                    <span className="desk-picker-cat">{p.category || '—'}</span>
                    <strong className="desk-picker-price">{money(p.price)}</strong>
                  </button>
                ))
              )}
            </div>

            <p className="desk-picker-note">
              Website price &amp; listing follow the catalog; the quoted vendor rate is cleared so cost
              falls back to the audited vendor-master rate.
            </p>
          </div>
        </div>
      )}

      {/* ── Bill editor: bottom-right drawer, opens before any print ── */}
      {billEditor && (
        <div className="bill-editor" role="dialog" aria-label="Edit bill">
          <div className="bill-editor__head">
            <div className="bill-editor__title">
              <ReceiptText size={15} />
              <strong>Edit bill</strong>
              <span className="bill-editor__ref">
                {billEditor.invoiceNo ||
                  billEditor.reference ||
                  billEditor.orderId.slice(0, 8).toUpperCase()}
              </span>
            </div>
            <button
              type="button"
              className="desk-btn desk-btn-ghost desk-btn-sm"
              onClick={() => setBillEditor(null)}
              aria-label="Close bill editor"
            >
              <X size={14} />
            </button>
          </div>

          <div className="bill-editor__cust">
            <label className="bill-editor__field">
              <span>Customer name</span>
              <input
                value={billEditor.customerName}
                onChange={(e) => setBillEditor({ ...billEditor, customerName: e.target.value })}
                placeholder="Walk-in customer"
              />
            </label>
            <label className="bill-editor__field">
              <span>Phone</span>
              <input
                value={billEditor.customerMobile}
                onChange={(e) => setBillEditor({ ...billEditor, customerMobile: e.target.value })}
                placeholder="+91…"
                inputMode="tel"
              />
            </label>
          </div>

          <div className="bill-editor__lines">
            <div className="bill-editor__lines-head" aria-hidden="true">
              <span>Component</span>
              <span>Qty</span>
              <span>Unit ₹</span>
              <span>Line</span>
            </div>
            {billEditor.lines.map((line, i) => (
              <div className="bill-line" key={i}>
                <input
                  className="bl-name"
                  value={line.name}
                  onChange={(e) => updateEditorLine(i, { name: e.target.value })}
                  aria-label={`Component ${i + 1} name`}
                />
                <input
                  className="bl-qty"
                  type="number"
                  min="1"
                  value={line.qty}
                  onChange={(e) => updateEditorLine(i, { qty: e.target.value })}
                  aria-label={`Component ${i + 1} quantity`}
                />
                <input
                  className="bl-price"
                  type="number"
                  min="0"
                  step="0.01"
                  value={line.price}
                  onChange={(e) => updateEditorLine(i, { price: e.target.value })}
                  aria-label={`Component ${i + 1} unit price`}
                />
                <span className="bl-total">
                  {money(Math.max(1, Number(line.qty) || 1) * Math.max(0, Number(line.price) || 0))}
                </span>
              </div>
            ))}
          </div>

          <div className="bill-editor__foot">
            <div className="bill-editor__total">
              <span>Total</span>
              <strong>{money(editorTotal)}</strong>
            </div>
            <div className="bill-editor__btns">
              <button
                type="button"
                className="desk-btn desk-btn-ghost desk-btn-sm"
                onClick={handleBillSave}
                disabled={billSaving}
              >
                <Save size={13} /> Save
              </button>
              <button
                type="button"
                className="desk-btn desk-btn-primary desk-btn-sm"
                onClick={handleBillPrint}
                disabled={billSaving}
              >
                {billSaving ? (
                  <Loader2 size={13} className="desk-spin" />
                ) : (
                  <Printer size={13} />
                )}
                Save &amp; Print
              </button>
            </div>
          </div>
        </div>
      )}
      {fulfilmentGate && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15, 23, 42, 0.55)',
            zIndex: 1200,
            display: 'grid',
            placeItems: 'center',
            padding: '1rem',
          }}
          onClick={() => setFulfilmentGate(null)}
        >
          <div
            style={{
              background: '#ffffff',
              color: '#0f172a',
              borderRadius: '14px',
              maxWidth: '640px',
              width: '100%',
              maxHeight: '85vh',
              overflowY: 'auto',
              padding: '1.25rem',
              boxShadow: '0 20px 50px rgba(15, 23, 42, 0.25)',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <h3 style={{ margin: '0 0 6px', fontSize: '1.05rem', fontWeight: 800 }}>
              Verify Physical BOM Inventory Before Fulfilment
            </h3>
            <p style={{ margin: '0 0 12px', fontSize: '0.82rem', color: '#475569' }}>
              Order <strong>{fulfilmentGate.order.reference || fulfilmentGate.order.id}</strong> contains a bundle pre-order. Enter verified physical warehouse quantities for every component before marking as <strong>{STATUS_LABEL[fulfilmentGate.targetStatus] || fulfilmentGate.targetStatus}</strong>.
            </p>
            {fulfilmentGate.error && (
              <div
                style={{
                  marginBottom: '10px',
                  padding: '8px 10px',
                  borderRadius: '8px',
                  background: '#fef2f2',
                  border: '1px solid #fecaca',
                  color: '#b91c1c',
                  fontSize: '0.8rem',
                }}
              >
                {fulfilmentGate.error}
              </div>
            )}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', marginBottom: '14px' }}>
              {fulfilmentGate.required.map((comp) => (
                <div
                  key={comp.componentId}
                  style={{
                    display: 'grid',
                    gridTemplateColumns: '1fr auto 96px',
                    gap: '10px',
                    alignItems: 'center',
                    padding: '6px 8px',
                    borderRadius: '8px',
                    background: '#f8fafc',
                    border: '1px solid #e2e8f0',
                    fontSize: '0.8rem',
                  }}
                >
                  <div>
                    <div style={{ fontWeight: 600 }}>{comp.name}</div>
                    <div style={{ fontSize: '0.72rem', color: '#64748b' }}>{comp.componentSku}</div>
                  </div>
                  <span style={{ fontWeight: 700, color: '#0f172a' }}>Need: {comp.requiredQty}</span>
                  <input
                    type="number"
                    min="0"
                    placeholder="Phys. qty"
                    value={fulfilmentGate.stockInputs[comp.componentId] ?? ''}
                    onChange={(e) =>
                      setFulfilmentGate((prev) => ({
                        ...prev,
                        error: '',
                        stockInputs: {
                          ...prev.stockInputs,
                          [comp.componentId]: e.target.value,
                        },
                      }))
                    }
                    style={{
                      padding: '4px 6px',
                      borderRadius: '6px',
                      border: '1px solid #cbd5e1',
                      fontSize: '0.8rem',
                      width: '100%',
                    }}
                  />
                </div>
              ))}
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
              <button
                type="button"
                className="desk-btn desk-btn-ghost desk-btn-sm"
                onClick={() => setFulfilmentGate(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="desk-btn desk-btn-primary desk-btn-sm"
                onClick={confirmBundleFulfilment}
              >
                Confirm Physical Stock &amp; Fulfil
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
