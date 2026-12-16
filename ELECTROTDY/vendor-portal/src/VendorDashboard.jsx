import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  ArrowLeft,
  Package,
  AlertCircle,
  MapPin,
  Clock,
  ShoppingBag,
  CheckCircle2,
  Bell,
  LogOut,
  Eye,
  X,
  IndianRupee,
  MessageCircle,
  Languages,
} from 'lucide-react';
import { useVendorAuth } from './VendorAuth';
import { subscribeVendorOrders, calculateDistanceKm, toMillis } from './useVendorOrders';
import { updateOrderVendorStatus, db, doc, getDoc, updateDoc } from './firebase';
import { enrichOrdersWithImages, ensureCatalogImages } from './catalogImages';
import { ChatThread, subscribeRecentThreads, postSystemMessage } from '~shared/chat';

const LEGACY_SEEN_KEY = 'vp_seen_order_ids';
const seenKeyFor = (uid) => `vp_seen_v1_${uid || 'anon'}`;
/** A card may only glow amber if it is genuinely recent AND never opened. */
const NEW_WINDOW_MS = 24 * 60 * 60 * 1000;
const LANG_OPTIONS = [
  { code: 'en', label: 'English' },
  { code: 'hi', label: 'हिन्दी (Hindi)' },
  { code: 'ta', label: 'தமிழ் (Tamil)' },
  { code: 'te', label: 'తెలుగు (Telugu)' },
  { code: 'ml', label: 'മലയാളം (Malayalam)' },
  { code: 'kn', label: 'ಕನ್ನಡ (Kannada)' },
];

function computeVendorQuoteTotal(items = [], prices = null) {
  let sum = 0;
  let hasAny = false;
  (items || []).forEach((it, i) => {
    const raw = Array.isArray(prices) ? prices[i] : prices?.[i];
    if (raw === '' || raw === null || raw === undefined) return;
    const n = Number(raw);
    if (!Number.isFinite(n) || n < 0) return;
    hasAny = true;
    sum += n * (Number(it.qty) || 1);
  });
  return { total: Math.round(sum * 100) / 100, hasAny };
}

function formatINR(amount) {
  const n = Number(amount);
  if (!Number.isFinite(n)) return '₹0.00';
  return '₹' + n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function formatWhen(value) {
  if (!value) return null;
  if (value instanceof Date) return value;
  if (typeof value.toDate === 'function') return value.toDate();
  const d = new Date(value);
  return isNaN(d.getTime()) ? null : d;
}

function toDateStr(value) {
  const d = formatWhen(value);
  if (!d) return '—';
  return `${d.getDate().toString().padStart(2, '0')}/${(d.getMonth() + 1)
    .toString()
    .padStart(2, '0')}/${d.getFullYear()}`;
}

/**
 * Seen-state v2: namespaced per vendor uid (survives sign-out), merged with
 * the legacy key so existing devices keep their history, and capped at 24 h
 * age — an old order can NEVER come back yellow, even on a brand-new device.
 */
function loadSeenIds(uid) {
  const set = new Set();
  try {
    const raw = localStorage.getItem(seenKeyFor(uid));
    if (raw) for (const id of JSON.parse(raw)) set.add(id);
    // Migrate whatever the old build stored (same key for every account).
    const legacy = localStorage.getItem(LEGACY_SEEN_KEY);
    if (legacy) for (const id of JSON.parse(legacy)) set.add(id);
  } catch {
    /* corrupted storage → start fresh */
  }
  return set;
}

function persistSeenIds(uid, set) {
  try {
    const arr = [...set].slice(-600);
    localStorage.setItem(seenKeyFor(uid), JSON.stringify(arr));
    localStorage.setItem(LEGACY_SEEN_KEY, JSON.stringify(arr));
  } catch {
    /* quota errors are non-fatal — Firestore copy is the backup */
  }
}

const STATUS_MAP = {
  pending: { label: 'Pending', tone: 'pending' },
  ready_for_shipment: { label: 'Ready', tone: 'good' },
  completed: { label: 'Completed', tone: 'bad' },
};

function GoogleGIcon() {
  return (
    <span className="g-icon" aria-hidden="true">
      <svg viewBox="0 0 24 24" width="14" height="14" style={{ position: 'absolute', inset: 0, margin: 'auto' }}>
        <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
        <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
        <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" />
        <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" />
      </svg>
    </span>
  );
}

export default function VendorDashboard({ onBackToCatalog }) {
  const { vendor, loading, error, signIn, signOutVendor } = useVendorAuth();
  const [orders, setOrders] = useState([]);
  const [selectedOrder, setSelectedOrder] = useState(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [vendorLat] = useState(13.0827);
  const [vendorLng] = useState(80.2707);
  const [loadingOrders, setLoadingOrders] = useState(false);
  const [errorOrders, setErrorOrders] = useState('');
  const [seenIds, setSeenIds] = useState(() => loadSeenIds(null));
  const [threadsMap, setThreadsMap] = useState({});
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [preferredLang, setPreferredLang] = useState('en');
  const [toast, setToast] = useState('');
  const [showPrices, setShowPrices] = useState(false);
  const [priceDraft, setPriceDraft] = useState({});
  const [zoomImage, setZoomImage] = useState(null);
  const seenRef = useRef(seenIds);
  const enrichToken = useRef(0);

  /* Lock body scroll when order modal is open to prevent background scrolling */
  useEffect(() => {
    if (selectedOrder) {
      const prevOverflow = document.body.style.overflow;
      const prevTouchAction = document.body.style.touchAction;
      document.body.style.overflow = 'hidden';
      document.body.style.touchAction = 'none';
      return () => {
        document.body.style.overflow = prevOverflow;
        document.body.style.touchAction = prevTouchAction;
      };
    }
  }, [selectedOrder]);

  /* ── Seen-state: local (per uid) + Firestore profile sync ── */
  useEffect(() => {
    if (!vendor?.uid) return undefined;
    let cancelled = false;
    (async () => {
      let merged = loadSeenIds(vendor.uid);
      try {
        const snap = await getDoc(doc(db, 'vendors', vendor.uid));
        const profile = snap.exists() ? snap.data() : {};
        if (Array.isArray(profile.seenOrderIds)) {
          for (const id of profile.seenOrderIds) merged.add(id);
          persistSeenIds(vendor.uid, merged);
        }
        if (!cancelled && profile.preferredLang) setPreferredLang(profile.preferredLang);
      } catch (e) {
        console.warn('vendor profile hydrate:', e);
      }
      if (!cancelled) {
        seenRef.current = merged;
        setSeenIds(new Set(merged));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [vendor?.uid]);

  /* ── Realtime board — replaces the old 45 s poll + full refetch ── */
  useEffect(() => {
    if (!vendor?.uid) return undefined;
    setLoadingOrders(true);
    ensureCatalogImages().catch((e) => console.warn('catalog images:', e));
    const un = subscribeVendorOrders(
      vendor,
      (list) => {
        const token = ++enrichToken.current;
        enrichOrdersWithImages(list)
          .then((withImages) => {
            if (enrichToken.current === token) setOrders(withImages);
          })
          .catch(() => {
            if (enrichToken.current === token) setOrders(list);
          });
        setLoadingOrders(false);
        setErrorOrders('');
      },
      (err) => {
        console.error('Failed to load vendor orders:', err);
        setErrorOrders('Could not load orders — live updates will keep retrying.');
        setLoadingOrders(false);
      }
    );
    return un;
  }, [vendor?.uid, vendor?.email]);

  /* ── Chat inbox: one listener for card badges ── */
  useEffect(() => {
    if (!vendor?.uid) return undefined;
    return subscribeRecentThreads(
      vendor.uid,
      (list) => {
        const map = {};
        for (const t of list) map[t.id] = t;
        setThreadsMap(map);
      },
      (e) => console.warn('threads subscription:', e)
    );
  }, [vendor?.uid]);

  const totalChatUnread = useMemo(
    () => Object.values(threadsMap).reduce((n, t) => n + (Number(t.unread?.vendor) || 0), 0),
    [threadsMap]
  );

  const toggleSelect = useCallback((id) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const isNewOrder = useCallback(
    (ord) => {
      if (!ord?.id || seenIds.has(ord.id)) return false;
      const t = toMillis(ord.createdAt);
      return t > 0 && Date.now() - t < NEW_WINDOW_MS;
    },
    [seenIds]
  );

  const filteredOrders = useMemo(() => {
    return orders.filter((ord) => {
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const refMatch = (ord.reference || '').toLowerCase().includes(q);
        const nameMatch = (ord.customerName || '').toLowerCase().includes(q);
        const statusMatch = STATUS_MAP[ord.vendorStatus]?.label.toLowerCase().includes(q);
        const itemMatch = (ord.items || []).some((it) => (it.name || '').toLowerCase().includes(q));
        if (!refMatch && !nameMatch && !statusMatch && !itemMatch) return false;
      }
      if (statusFilter !== 'ALL') {
        if (statusFilter === 'new' && !isNewOrder(ord)) return false;
        if (statusFilter === 'pending' && ord.vendorStatus !== 'pending') return false;
        if (statusFilter === 'ready' && ord.vendorStatus !== 'ready_for_shipment') return false;
        if (statusFilter === 'completed' && ord.vendorStatus !== 'completed') return false;
      }
      if (unreadOnly && !(Number(threadsMap[ord.id]?.unread?.vendor) > 0)) return false;
      return true;
    });
  }, [orders, searchQuery, statusFilter, isNewOrder, unreadOnly, threadsMap]);

  const metrics = useMemo(() => {
    let pendingCount = 0,
      readyCount = 0,
      completedCount = 0,
      newCount = 0;
    for (const ord of orders) {
      if (isNewOrder(ord)) newCount++;
      switch (ord.vendorStatus) {
        case 'pending':
          pendingCount++;
          break;
        case 'ready_for_shipment':
          readyCount++;
          break;
        case 'completed':
          completedCount++;
          break;
      }
    }
    return {
      pendingCount,
      readyCount,
      completedCount,
      newCount,
      totalOrders: orders.length,
    };
  }, [orders, isNewOrder]);

  const markSeen = useCallback(
    (orderId) => {
      if (!orderId || !vendor?.uid || seenRef.current.has(orderId)) return;
      const next = new Set(seenRef.current);
      next.add(orderId);
      seenRef.current = next;
      setSeenIds(next);
      persistSeenIds(vendor.uid, next);
      // Backup copy on the vendor profile → seen-state follows the account
      // across devices and origins (the old localStorage-only version did not).
      updateDoc(doc(db, 'vendors', vendor.uid), {
        seenOrderIds: [...next].slice(-300),
      }).catch(() => {});
    },
    [vendor?.uid]
  );

  const changeLang = useCallback(
    (code) => {
      setPreferredLang(code);
      if (!vendor?.uid) return;
      updateDoc(doc(db, 'vendors', vendor.uid), { preferredLang: code })
        .then(() => {
          setToast('Chat language updated');
          setTimeout(() => setToast(''), 1800);
        })
        .catch(() => {});
    },
    [vendor?.uid]
  );

  const openOrder = useCallback(
    (ord) => {
      markSeen(ord.id);
      const draft = {};
      (ord.items || []).forEach((it, i) => {
        const saved = Array.isArray(ord.vendorItemPrices)
          ? ord.vendorItemPrices[i]
          : null;
        // Quote starts empty so the vendor types their price; saved quote wins.
        draft[i] =
          saved != null && saved !== '' ? String(saved) : '';
      });
      setPriceDraft(draft);
      setShowPrices(false);
      setZoomImage(null);
      setSelectedOrder(ord);
    },
    [markSeen]
  );

  const handleStatusUpdate = useCallback(
    async (orderId, updateData) => {
      if (!vendor) return false;
      try {
        const patch = {
          ...updateData,
          vendorId: vendor.uid,
          vendorLastActionAt: new Date().toISOString(),
        };
        await updateOrderVendorStatus(orderId, patch);
        markSeen(orderId);
        // Optimistic — the realtime snapshot confirms moments later anyway.
        setOrders((prev) =>
          prev.map((o) =>
            o.id === orderId
              ? { ...o, ...patch, vendorItemPrices: patch.vendorItemPrices ?? o.vendorItemPrices }
              : o
          )
        );
        setSelectedOrder(null);
        setToast('Order status updated');
        setTimeout(() => setToast(''), 2200);
        return true;
      } catch (e) {
        console.error('Status update failed:', e);
        setToast('Could not update order — try again');
        setTimeout(() => setToast(''), 2600);
        return false;
      }
    },
    [vendor, markSeen]
  );

  const handleMarkReady = useCallback(
    async (ord) => {
      const ok = await handleStatusUpdate(ord.id, {
        vendorStatus: 'ready_for_shipment',
        vendorNotes: ord.vendorNotes || '',
        customerUid: ord.customerUid || '',
      });
      if (ok) {
        // Tell the customer immediately — they get an unread chat badge.
        postSystemMessage({
          orderId: ord.id,
          text: 'Your package has been marked ready for shipment ✅',
          authoredBy: 'vendor',
          threadExtra: {
            vendorId: vendor.uid,
            vendorName: vendor.name || '',
            vendorLang: preferredLang,
            orderRef: ord.reference || '',
          },
        }).catch((e) => console.warn('system message:', e));
      }
    },
    [handleStatusUpdate, vendor, preferredLang]
  );

  const handleBatchMarkReady = useCallback(async () => {
    const targets = orders.filter((o) => selectedIds.has(o.id) && o.vendorStatus === 'pending');
    if (!targets.length) {
      setToast('Select pending orders first');
      setTimeout(() => setToast(''), 2200);
      return;
    }
    let done = 0;
    for (const ord of targets) {
      const ok = await handleMarkReady(ord);
      if (ok) done += 1;
    }
    setSelectedIds(new Set());
    setToast(
      done
        ? `Marked ${done} order${done === 1 ? '' : 's'} ready for shipment`
        : 'Could not update the selected orders'
    );
    setTimeout(() => setToast(''), 2800);
  }, [orders, selectedIds, handleMarkReady]);

  const handleMarkCompleted = useCallback(
    async (ord) => {
      const ok = await handleStatusUpdate(ord.id, {
        vendorStatus: 'completed',
        vendorNotes: ord.vendorNotes || '',
        customerUid: ord.customerUid || '',
      });
      if (ok) {
        postSystemMessage({
          orderId: ord.id,
          text: 'Order marked completed — thank you! 🎉',
          authoredBy: 'vendor',
          threadExtra: {
            vendorId: vendor.uid,
            vendorName: vendor.name || '',
            vendorLang: preferredLang,
            orderRef: ord.reference || '',
          },
        }).catch((e) => console.warn('system message:', e));
      }
    },
    [handleStatusUpdate, vendor, preferredLang]
  );

  const handleSavePrices = useCallback(async () => {
    if (!vendor || !selectedOrder) return;
    const items = selectedOrder.items || [];
    const prices = items.map((_, i) => {
      const raw = (priceDraft[i] ?? '').toString().trim();
      if (raw === '') return null;
      const n = Number(raw);
      return Number.isFinite(n) && n >= 0 ? n : null;
    });
    try {
      await updateOrderVendorStatus(selectedOrder.id, {
        vendorStatus: selectedOrder.vendorStatus || 'pending',
        vendorNotes: selectedOrder.vendorNotes || '',
        vendorLastActionAt: new Date().toISOString(),
        vendorId: vendor.uid,
        customerUid: selectedOrder.customerUid || '',
        vendorItemPrices: prices,
      });
      setToast('Vendor prices saved');
      setTimeout(() => setToast(''), 2000);
      setOrders((prev) =>
        prev.map((o) => (o.id === selectedOrder.id ? { ...o, vendorItemPrices: prices } : o))
      );
      setSelectedOrder((prev) =>
        prev && prev.id === selectedOrder.id
          ? { ...prev, vendorItemPrices: prices }
          : prev
      );
    } catch (e) {
      console.error('Price save failed:', e);
      setToast('Could not save prices — try again');
      setTimeout(() => setToast(''), 2600);
    }
  }, [vendor, selectedOrder, priceDraft]);

  const handleSignIn = useCallback(() => signIn(), [signIn]);
  const handleSignOut = useCallback(() => signOutVendor(), [signOutVendor]);

  if (loading) {
    return (
      <div className="vp-auth-shell">
        <div className="vp-loading">
          <div className="vp-spinner" />
          <span>Opening vendor portal…</span>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="vp-auth-shell">
        <div className="vp-auth-top">
          <div className="vp-auth-brand">
            <span className="brand-mark">E</span>
            <span>ELECTRODY Vendor</span>
          </div>
          <button className="coord-btn-back" onClick={onBackToCatalog}>
            <ArrowLeft size={15} /> Back to Store
          </button>
        </div>
        <div className="vp-auth-main">
          <div className="vp-auth-card" style={{ gridTemplateColumns: '1fr' }}>
            <div className="vp-auth-panel">
              <div className="vp-auth-error">
                <AlertCircle size={18} />
                <span>{error}</span>
              </div>
              <button type="button" className="vp-google-btn" onClick={handleSignIn}>
                <GoogleGIcon />
                Try sign-in again
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (!vendor) {
    return (
      <div className="vp-auth-shell">
        <div className="vp-auth-top">
          <div className="vp-auth-brand">
            <span className="brand-mark">E</span>
            <span>ELECTRODY Vendor</span>
          </div>
          <button className="coord-btn-back" onClick={onBackToCatalog}>
            <ArrowLeft size={15} /> Back to Store
          </button>
        </div>
        <div className="vp-auth-main">
          <div className="vp-auth-card">
            <div className="vp-auth-visual">
              <div>
                <span className="eyebrow">
                  <Bell size={12} /> Live order desk
                </span>
                <h1>
                  Ship orders.
                  <br />
                  Stay <em>in the loop</em>.
                </h1>
                <p>
                  Sign in to see new jobs the moment they land, mark them ready, and keep
                  fulfillment moving — all in one clean board.
                </p>
                <ul className="vp-auth-features">
                  <li>
                    <span className="dot">✓</span> New orders highlighted until you open them
                  </li>
                  <li>
                    <span className="dot">✓</span> One-tap Ready → Completed workflow
                  </li>
                  <li>
                    <span className="dot">✓</span> Works on phone &amp; desktop
                  </li>
                </ul>
              </div>
              <div style={{ fontSize: '0.75rem', opacity: 0.65, position: 'relative', zIndex: 1 }}>
                Chennai · 11 AM – 8 PM · 60 km radius
              </div>
            </div>
            <div className="vp-auth-panel">
              <div className="panel-kicker">Vendor access</div>
              <h2>Welcome back</h2>
              <p className="panel-sub">
                Continue with your approved Google account to open the fulfillment board.
              </p>
              <button type="button" className="vp-google-btn" onClick={handleSignIn}>
                <GoogleGIcon />
                Sign in with Google
              </button>
              <p className="vp-auth-note">
                Access is limited to approved vendor emails only.
                <br />
                Your session stays on this device until you sign out.
              </p>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const selectedIsNew = selectedOrder ? isNewOrder(selectedOrder) : false;

  return (
    <div className="coord-container">
      <div className="coord-top-nav">
        <button className="coord-btn-back" onClick={onBackToCatalog}>
          <ArrowLeft size={15} /> Back to Store
        </button>
        <div className="coord-nav-user">
          <span className="vp-avatar">{(vendor.name || 'V').charAt(0).toUpperCase()}</span>
          <span>{vendor.name}</span>
          <button type="button" className="vp-signout" onClick={handleSignOut} title="Sign out">
            <LogOut size={14} />
          </button>
        </div>
      </div>

      <div className="coord-hero-card">
        <div className="coord-hero-body">
          <div className="coord-profile-left">
            <div className="coord-avatar-badge">
              <Package size={22} />
            </div>
            <div className="coord-profile-title-group">
              <h1>
                <span>{vendor.name}</span>
                <span className="coord-campus-tag">Vendor Panel</span>
              </h1>
              <div
                style={{
                  fontSize: '0.825rem',
                  color: '#C4B5FD',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '0.5rem',
                  flexWrap: 'wrap',
                }}
              >
                <span>
                  <MapPin size={12} style={{ verticalAlign: -2 }} /> Chennai
                </span>
                <span>
                  <Clock size={12} style={{ verticalAlign: -2 }} /> 11 AM – 8 PM
                </span>
                <span>
                  {Math.round(calculateDistanceKm(vendorLat, vendorLng, 13.0827, 80.2707))} km
                </span>
                <span
                  className="vp-lang-pill"
                  title="Language for customer chat messages (auto-translated both ways)"
                >
                  <Languages size={12} style={{ verticalAlign: -2 }} />
                  <select
                    value={preferredLang}
                    onChange={(e) => changeLang(e.target.value)}
                    aria-label="Chat language"
                  >
                    {LANG_OPTIONS.map((l) => (
                      <option key={l.code} value={l.code}>
                        {l.label}
                      </option>
                    ))}
                  </select>
                </span>
              </div>
            </div>
          </div>
          <div className="coord-hero-stats">
            <div className="coord-chip">
              <span className="chip-label">Orders</span>
              <span className="chip-val">{metrics.totalOrders}</span>
            </div>
            <div className="coord-chip is-pending">
              <span className="chip-label">Pending</span>
              <span className="chip-val">{metrics.pendingCount}</span>
            </div>
            <div className="coord-chip is-ready">
              <span className="chip-label">Ready</span>
              <span className="chip-val">{metrics.readyCount}</span>
            </div>
          </div>
        </div>
      </div>

      <div className="vp-toolbar">
        <div className="vp-toolbar-title">
          <h2>
            {metrics.newCount > 0 ? (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem' }}>
                <Bell size={16} color="#D97706" />
                {metrics.newCount} new order{metrics.newCount > 1 ? 's' : ''}
              </span>
            ) : (
              'My Assigned Orders'
            )}
          </h2>
          <p>
            <span className="vp-live-dot" aria-hidden="true" /> Live · updates instantly — tap a
            card to open the bill &amp; chat
          </p>
        </div>
        <div className="vp-toolbar-controls">
          <button
            type="button"
            className={`vp-chat-pill${unreadOnly ? ' on' : ''}`}
            onClick={() => setUnreadOnly((v) => !v)}
            title={
              totalChatUnread > 0
                ? `${totalChatUnread} unread customer message${totalChatUnread === 1 ? '' : 's'} — click to filter`
                : 'No unread messages — click to filter conversations'
            }
          >
            <MessageCircle size={13} />
            {totalChatUnread > 0 ? totalChatUnread : 'Chat'}
          </button>
          <input
            type="search"
            className="vp-search"
            placeholder="Search ref, customer, item…"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
          <select
            className="coord-filter-select"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
          >
            <option value="ALL">All Statuses</option>
            <option value="new">New only</option>
            <option value="pending">Pending</option>
            <option value="ready">Ready</option>
            <option value="completed">Completed</option>
          </select>
          {filteredOrders.some((o) => o.vendorStatus === 'pending' && !selectedIds.has(o.id)) && (
            <button
              type="button"
              className="vp-link-btn"
              onClick={() =>
                setSelectedIds(
                  new Set(
                    filteredOrders
                      .filter((o) => o.vendorStatus === 'pending')
                      .map((o) => o.id)
                  )
                )
              }
            >
              Select pending
            </button>
          )}
        </div>
      </div>

      {selectedIds.size > 0 && (
        <div className="vp-batch-bar" role="region" aria-label="Batch actions">
          <span>
            <strong>{selectedIds.size}</strong> order{selectedIds.size === 1 ? '' : 's'} selected
          </span>
          <button type="button" className="vp-btn vp-btn-primary" onClick={handleBatchMarkReady}>
            Mark ready
          </button>
          <button type="button" className="vp-btn" onClick={() => setSelectedIds(new Set())}>
            Clear
          </button>
        </div>
      )}

      {errorOrders && (
        <div
          style={{
            color: '#DC2626',
            background: '#FEF2F2',
            border: '1px solid rgba(220,38,38,0.25)',
            borderRadius: 12,
            padding: '0.75rem 1rem',
            fontSize: '0.9rem',
            marginBottom: '0.75rem',
            fontWeight: 600,
          }}
        >
          {errorOrders}
        </div>
      )}

      {loadingOrders && orders.length === 0 && (
        <div className="vp-loading" style={{ minHeight: '30vh' }}>
          <div className="vp-spinner" />
          <span>Loading orders…</span>
        </div>
      )}

      <div className="vp-orders">
        {!loadingOrders && filteredOrders.length === 0 && (
          <div className="vp-empty">
            <ShoppingBag size={36} color="#7C3AED" />
            <h3>No orders here</h3>
            <p>
              {statusFilter === 'new'
                ? 'You’re all caught up — no new orders in the last 24 hours.'
                : statusFilter !== 'ALL'
                  ? 'Try a different status filter.'
                  : 'New assignments will appear here automatically.'}
            </p>
          </div>
        )}
        {filteredOrders.map((ord) => {
          const status = STATUS_MAP[ord.vendorStatus] || STATUS_MAP.pending;
          const isNew = isNewOrder(ord);
          const chatUnread = Number(threadsMap[ord.id]?.unread?.vendor) || 0;
          return (
            <button
              key={ord.id}
              type="button"
              className={`vp-order-card${isNew ? ' is-new' : ''}`}
              onClick={() => openOrder(ord)}
            >
              <div className="vp-order-icon">
                <Package size={20} />
              </div>
              <div style={{ minWidth: 0 }}>
                {isNew && (
                  <div className="vp-new-badge">
                    <Bell size={10} /> New
                  </div>
                )}
                <div className="vp-order-ref">{ord.reference || ord.id?.slice(0, 8) || 'ORDER'}</div>
                <div className="vp-order-customer">{ord.customerName || 'Customer'}</div>
                <div className="vp-order-meta">
                  <span>
                    <Clock size={13} /> {toDateStr(ord.createdAt)}
                  </span>
                  <span>
                    <ShoppingBag size={13} /> {(ord.items || []).length} item
                    {(ord.items || []).length === 1 ? '' : 's'}
                  </span>
                  <span>
                    <CheckCircle2 size={13} />{' '}
                    {(() => {
                      const q = computeVendorQuoteTotal(ord.items, ord.vendorItemPrices);
                      return q.hasAny ? `Quote ${formatINR(q.total)}` : 'Quote pending';
                    })()}
                  </span>
                </div>
              </div>
              <div className="vp-order-side">
                <span
                  role="checkbox"
                  aria-checked={selectedIds.has(ord.id)}
                  aria-label={`Select ${ord.reference || 'order'} for batch actions`}
                  tabIndex={0}
                  className={`vp-check${selectedIds.has(ord.id) ? ' on' : ''}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleSelect(ord.id);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      e.stopPropagation();
                      toggleSelect(ord.id);
                    }
                  }}
                />
                <span className={`coord-status-badge ${status.tone}`}>{status.label}</span>
                {chatUnread > 0 && (
                  <span className="vp-chat-badge" title="Unread customer messages">
                    <MessageCircle size={11} /> {chatUnread}
                  </span>
                )}
                <div className="vp-order-actions">
                  {ord.vendorStatus === 'pending' && (
                    <span
                      className="vp-btn vp-btn-primary"
                      role="button"
                      tabIndex={0}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleMarkReady(ord);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          e.stopPropagation();
                          handleMarkReady(ord);
                        }
                      }}
                    >
                      Mark Ready
                    </span>
                  )}
                  {ord.vendorStatus === 'ready_for_shipment' && (
                    <span
                      className="vp-btn vp-btn-success"
                      role="button"
                      tabIndex={0}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleMarkCompleted(ord);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          e.stopPropagation();
                          handleMarkCompleted(ord);
                        }
                      }}
                    >
                      Mark Done
                    </span>
                  )}
                </div>
              </div>
            </button>
          );
        })}
      </div>

      {selectedOrder && (
        <div className="vp-modal-backdrop" onClick={() => setSelectedOrder(null)}>
          <div
            className={`vp-modal${selectedIsNew ? ' is-new' : ''}`}
            role="dialog"
            aria-modal="true"
            aria-label="Order details"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="vp-modal-header">
              <button
                type="button"
                className="vp-modal-close"
                onClick={() => setSelectedOrder(null)}
                aria-label="Close"
              >
                ✕
              </button>
              <div className="vp-modal-eyebrow">
                {selectedIsNew ? (
                  <>
                    <Bell size={12} /> New order · bill
                  </>
                ) : (
                  <>
                    <ShoppingBag size={12} /> Order bill
                  </>
                )}
              </div>
              <h2>
                {selectedOrder.reference || selectedOrder.id?.slice(0, 8) || 'Order'}
                <span
                  className={`coord-status-badge ${(STATUS_MAP[selectedOrder.vendorStatus] || STATUS_MAP.pending).tone}`}
                >
                  {(STATUS_MAP[selectedOrder.vendorStatus] || STATUS_MAP.pending).label}
                </span>
              </h2>
              <div className="vp-modal-sub">
                <span className="pill">{selectedOrder.customerName || 'Customer'}</span>
                <span className="pill">{toDateStr(selectedOrder.createdAt)}</span>
                <span className="pill">
                  {(selectedOrder.items || []).length} item
                  {(selectedOrder.items || []).length === 1 ? '' : 's'}
                </span>
              </div>
            </div>

            <div className="vp-modal-body">
              <div className="vp-info-grid">
                <div className="vp-info-tile">
                  <div className="tile-label">Customer</div>
                  <div className="tile-value">{selectedOrder.customerName || '—'}</div>
                </div>
                <div className="vp-info-tile">
                  <div className="tile-label">Date</div>
                  <div className="tile-value">{toDateStr(selectedOrder.createdAt)}</div>
                </div>
                {selectedOrder.customerLocation && (
                  <div className="vp-info-tile" style={{ gridColumn: '1 / -1' }}>
                    <div className="tile-label">Delivery location</div>
                    <div className="tile-value">{selectedOrder.customerLocation}</div>
                  </div>
                )}
                {showPrices && (
                  <div className="vp-info-tile is-total" style={{ gridColumn: '1 / -1' }}>
                    <div className="tile-label">Your quote total</div>
                    <div className="tile-value">
                      {(() => {
                        const q = computeVendorQuoteTotal(selectedOrder.items, priceDraft);
                        return q.hasAny ? formatINR(q.total) : 'Enter unit prices below';
                      })()}
                    </div>
                  </div>
                )}
              </div>

              <div className="vp-items-card">
                <div className="items-head">
                  <span>
                    <Package size={13} style={{ verticalAlign: -2, marginRight: 6 }} />
                    Components ({(selectedOrder.items || []).reduce((s, it) => s + (Number(it.qty) || 0), 0)} units)
                  </span>
                  <div className="items-head-actions">
                    <button
                      type="button"
                      className={`vp-price-toggle${showPrices ? ' is-on' : ''}`}
                      onClick={() => setShowPrices((v) => !v)}
                      aria-pressed={showPrices}
                    >
                      <IndianRupee size={12} />
                      {showPrices ? 'Hide quote' : 'Quote price'}
                    </button>
                    {showPrices && (
                      <button type="button" className="vp-price-save" onClick={handleSavePrices}>
                        Save quotes
                      </button>
                    )}
                  </div>
                </div>
                <ul className="vp-items-list vp-comp-list">
                  {(selectedOrder.items || []).map((it, i) => {
                    const qty = Number(it.qty) || 1;
                    return (
                      <li key={i} className="vp-comp-row">
                        <div className="vp-thumb-wrap">
                          {it.image ? (
                            <img
                              className="vp-thumb"
                              src={it.image}
                              alt=""
                              loading="lazy"
                              decoding="async"
                              referrerPolicy="no-referrer"
                              onClick={() => setZoomImage({ src: it.image, name: it.name || 'Component' })}
                              onError={(e) => {
                                const img = e.currentTarget;
                                if (
                                  it.image &&
                                  (it.image.includes('gorobo.amazecc') || it.image.includes('/images/products/')) &&
                                  !img.dataset.triedGithub
                                ) {
                                  img.dataset.triedGithub = 'true';
                                  const fname = it.image.split('/').pop();
                                  img.src = `https://raw.githubusercontent.com/AmazeContinuityProjects/GoRoboOld/main/public/images/products/${fname}`;
                                } else {
                                  img.style.display = 'none';
                                  img.parentElement?.classList.add('is-empty');
                                }
                              }}
                            />
                          ) : (
                            <span className="vp-thumb-empty">
                              <Package size={18} />
                            </span>
                          )}
                          {it.image && (
                            <button
                              type="button"
                              className="vp-thumb-eye"
                              aria-label={`View ${it.name || 'component'} image`}
                              onClick={() => setZoomImage({ src: it.image, name: it.name || 'Component' })}
                            >
                              <Eye size={13} />
                            </button>
                          )}
                        </div>
                        <div className="vp-comp-info">
                          <div className="vp-comp-name">{it.name || 'Component'}</div>
                          <div className="vp-comp-sub">
                            <span className="vp-comp-sku">{it.sku || '—'}</span>
                          </div>
                          {showPrices && (
                            <div className="vp-quote-row">
                              <label className="vp-price-field" title="Your unit quote">
                                <span>₹</span>
                                <input
                                  type="number"
                                  min="0"
                                  step="0.01"
                                  inputMode="decimal"
                                  value={priceDraft[i] ?? ''}
                                  placeholder="quote / unit"
                                  onChange={(e) =>
                                    setPriceDraft((d) => ({ ...d, [i]: e.target.value }))
                                  }
                                />
                              </label>
                              <span className="vp-quote-x">× {qty}</span>
                              <span className="vp-line-total">
                                {priceDraft[i] !== '' && priceDraft[i] != null
                                  ? formatINR((Number(priceDraft[i]) || 0) * qty)
                                  : '—'}
                              </span>
                            </div>
                          )}
                        </div>
                        <div className="vp-comp-qty">
                          <span className="vp-qty-chip" aria-label={`Quantity ${qty}`}>
                            <span className="vp-qty-x">×</span>
                            {qty}
                          </span>
                        </div>
                      </li>
                    );
                  })}
                  {(selectedOrder.items || []).length === 0 && (
                    <li className="vp-comp-row is-empty">
                      <span className="item-name" style={{ fontWeight: 500, opacity: 0.7 }}>
                        No line items listed
                      </span>
                    </li>
                  )}
                </ul>
                {showPrices && (
                  <div className="vp-price-hint">
                    Type your quote for each component (per unit), then tap Save quotes.
                  </div>
                )}
              </div>

              <div className="vp-chat-section">
                <ChatThread
                  orderId={selectedOrder.id}
                  orderRef={selectedOrder.reference || selectedOrder.id?.slice(0, 8) || ''}
                  role="vendor"
                  uid={vendor.uid}
                  preferredLang={preferredLang}
                  vendorName={vendor.name || ''}
                  quickReplies={[
                    'Order confirmed — packing now.',
                    'Ready for shipment, courier pickup scheduled.',
                    'Out for delivery today.',
                  ]}
                  key={selectedOrder.id}
                />
              </div>

              <div className="vp-modal-actions">
                {selectedOrder.vendorStatus === 'pending' && (
                  <button
                    type="button"
                    className="vp-btn vp-btn-primary"
                    onClick={() => handleMarkReady(selectedOrder)}
                  >
                    Mark Ready for Shipment
                  </button>
                )}
                {selectedOrder.vendorStatus === 'ready_for_shipment' && (
                  <button
                    type="button"
                    className="vp-btn vp-btn-success"
                    onClick={() => handleMarkCompleted(selectedOrder)}
                  >
                    Mark Completed
                  </button>
                )}
                {selectedOrder.vendorStatus === 'completed' && (
                  <span className="vp-btn vp-btn-ghost" style={{ cursor: 'default' }}>
                    Already completed ✓
                  </span>
                )}
                <button
                  type="button"
                  className="vp-btn vp-btn-ghost"
                  onClick={() => setSelectedOrder(null)}
                >
                  Close
                </button>
              </div>
            </div>
          </div>

          {zoomImage && (
            <div
              className="vp-zoom-backdrop"
              role="dialog"
              aria-modal="true"
              aria-label="Component image"
              onClick={(e) => {
                e.stopPropagation();
                setZoomImage(null);
              }}
            >
              <button
                type="button"
                className="vp-zoom-close"
                aria-label="Close image"
                onClick={(e) => {
                  e.stopPropagation();
                  setZoomImage(null);
                }}
              >
                <X size={18} />
              </button>
              <figure className="vp-zoom-figure" onClick={(e) => e.stopPropagation()}>
                <img src={zoomImage.src} alt={zoomImage.name} referrerPolicy="no-referrer" />
                <figcaption>{zoomImage.name}</figcaption>
              </figure>
            </div>
          )}
        </div>
      )}

      {toast && (
        <div
          style={{
            position: 'fixed',
            bottom: '1.25rem',
            left: '50%',
            transform: 'translateX(-50%)',
            background: '#100D14',
            color: '#fff',
            padding: '0.7rem 1.15rem',
            borderRadius: 999,
            fontWeight: 700,
            fontSize: '0.875rem',
            boxShadow: '0 12px 32px rgba(16,13,20,0.35)',
            zIndex: 1100,
            border: '1px solid rgba(167,139,250,0.35)',
          }}
        >
          {toast}
        </div>
      )}
    </div>
  );
}
