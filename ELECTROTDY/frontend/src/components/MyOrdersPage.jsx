import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Package,
  ShoppingBag,
  RefreshCw,
  Truck,
  ReceiptText,
  AlertCircle,
  MessageCircle,
  X,
  Sparkles,
} from 'lucide-react';
import { fetchCustomerOrders, fetchCustomerCart } from '../firebase';
import { ChatThread, subscribeCustomerThreads } from '~shared/chat';
import { useAuth } from '../context/AuthContext';
import { formatSku } from '../utils/specExtractor';
import { WHATSAPP_DISPLAY_LIST, PRIMARY_WHATSAPP, whatsappLink } from '../utils/contacts';
import { isPaid } from '../utils/paymentStatus';

const CHAT_BANNER_KEY = 'etd_chat_banner_dismissed_v1';

function formatINR(amount) {
  if (amount === undefined || amount === null || isNaN(amount)) return '₹0';
  return '₹' + Number(amount).toLocaleString('en-IN');
}

/** Firestore timestamps arrive as Date, Timestamp or plain ISO depending on path. */
function toDate(value) {
  if (!value) return null;
  if (value instanceof Date) return value;
  if (typeof value.toDate === 'function') return value.toDate();
  const d = new Date(value);
  return isNaN(d.getTime()) ? null : d;
}

function formatWhen(value) {
  const d = toDate(value);
  if (!d) return 'Date unavailable';
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

// The order is written as pending_whatsapp when the buyer confirms, because the
// desk still has to verify stock by hand. Map that onto words a buyer can act on.
const STATUS_COPY = {
  pending_whatsapp: { label: 'Awaiting confirmation', tone: 'pending' },
  pending_whatsapp_confirmation: { label: 'Awaiting confirmation', tone: 'pending' },
  pending_confirmation: { label: 'Awaiting confirmation', tone: 'pending' },
  confirmed: { label: 'Confirmed', tone: 'good' },
  dispatched: { label: 'Dispatched', tone: 'good' },
  delivered: { label: 'Delivered', tone: 'good' },
  cancelled: { label: 'Cancelled', tone: 'bad' },
};

function statusOf(order) {
  return (
    STATUS_COPY[order.status] || {
      // Both payment markers ('paid' from the Desk, 'paid_verified' from the
      // Coordinator Hub) read as one thing to the customer.
      label: isPaid(order)
        ? 'Paid'
        : order.paymentStatus
          ? order.paymentStatus.replace(/_/g, ' ')
          : 'Placed',
      tone: isPaid(order) ? 'good' : 'pending',
    }
  );
}

export default function MyOrdersPage({ onBackToCatalog, onRestoreCart }) {
  const { user } = useAuth();
  const [orders, setOrders] = useState([]);
  const [savedCart, setSavedCart] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [chatOrder, setChatOrder] = useState(null);
  const [threads, setThreads] = useState({});
  const [bannerHidden, setBannerHidden] = useState(
    () => localStorage.getItem(CHAT_BANNER_KEY) === '1'
  );

  const uid = user?.uid;

  const load = useCallback(async () => {
    if (!uid) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError('');
    const [o, c] = await Promise.all([
      fetchCustomerOrders(uid),
      fetchCustomerCart(uid),
    ]);
    setOrders(o);
    setSavedCart(c);
    setLoading(false);
  }, [uid]);

  useEffect(() => {
    load();
  }, [load]);

  // Lock body scroll whenever the chat modal is open to prevent background scrolling
  useEffect(() => {
    if (chatOrder) {
      const prevOverflow = document.body.style.overflow;
      const prevTouchAction = document.body.style.touchAction;
      document.body.style.overflow = 'hidden';
      document.body.style.touchAction = 'none';
      return () => {
        document.body.style.overflow = prevOverflow;
        document.body.style.touchAction = prevTouchAction;
      };
    }
  }, [chatOrder]);

  // Live unread badges: one equality-filtered listener across this account's
  // order threads (see shared/chat/firebase-ops.js — no composite index).
  useEffect(() => {
    if (!uid) return undefined;
    return subscribeCustomerThreads(
      uid,
      (list) => {
        const map = {};
        for (const t of list) map[t.id] = t;
        setThreads(map);
      },
      (e) => console.warn('customer threads:', e)
    );
  }, [uid]);

  const dismissBanner = () => {
    localStorage.setItem(CHAT_BANNER_KEY, '1');
    setBannerHidden(true);
  };

  const anyUnread = useMemo(
    () => Object.values(threads).reduce((n, t) => n + (Number(t?.unread?.customer) || 0), 0),
    [threads]
  );

  const restore = () => {
    if (!savedCart.length || !onRestoreCart) return;
    onRestoreCart(savedCart);
  };

  if (!user) {
    return (
      <div className="store-container my-orders-page">
        <div className="mo-empty-card">
          <AlertCircle size={28} />
          <h2>Sign in to see your orders</h2>
          <p>Your order history and saved cart are tied to your Google account.</p>
          <button type="button" className="mo-primary-btn" onClick={onBackToCatalog}>
            Back to Storefront
          </button>
        </div>
      </div>
    );
  }

  const totalSpent = orders.reduce((sum, o) => sum + (Number(o.grandTotal) || 0), 0);
  const totalUnits = orders.reduce(
    (sum, o) => sum + (Array.isArray(o.items) ? o.items.reduce((s, i) => s + (Number(i.qty) || 0), 0) : 0),
    0
  );

  return (
    <div className="store-container my-orders-page">
      <div className="mo-top-bar">
        <button type="button" className="btn-back-nav" onClick={onBackToCatalog}>
          <ArrowLeft size={16} />
          <span>Back to Storefront</span>
        </button>
        <button type="button" className="mo-refresh-btn" onClick={load} disabled={loading}>
          <RefreshCw size={14} className={loading ? 'mo-spin' : undefined} />
          <span>Refresh</span>
        </button>
      </div>

      <header className="mo-header">
        <div className="mo-header-title">
          <span className="mo-header-tag">
            <ReceiptText size={14} /> Order History
          </span>
          <h1>
            {user.displayName ? `${user.displayName.split(' ')[0]}'s orders` : 'Your orders'}
          </h1>
          <p>
            Every confirmed checkout is written to Firestore against this account, so the
            record survives a device change or a cleared browser.
          </p>
        </div>

        <div className="mo-stat-row">
          <div className="mo-stat">
            <span className="mo-stat-num">{orders.length}</span>
            <span className="mo-stat-sub">Orders placed</span>
          </div>
          <div className="mo-stat">
            <span className="mo-stat-num">{totalUnits}</span>
            <span className="mo-stat-sub">Components bought</span>
          </div>
          <div className="mo-stat">
            <span className="mo-stat-num">{formatINR(totalSpent)}</span>
            <span className="mo-stat-sub">Lifetime value</span>
          </div>
        </div>
      </header>

      {error && (
        <div className="mo-error" role="alert">
          <AlertCircle size={16} />
          <span>{error}</span>
        </div>
      )}

      {/* Chat awareness — shown once per browser until dismissed */}
      {!bannerHidden && orders.length > 0 && (
        <div className="mo-chat-banner" role="status">
          <span className="mo-chat-banner-icon">
            <Sparkles size={15} />
          </span>
          <div className="mo-chat-banner-copy">
            <strong>New — message the team right from any order</strong>
            <p>
              Open an order and tap “Chat with team”. No phone numbers are shared, and messages
              are translated automatically both ways.
              {anyUnread > 0 ? ` You have ${anyUnread} unread message${anyUnread > 1 ? 's' : ''}.` : ''}
            </p>
          </div>
          <button type="button" className="mo-chat-banner-x" onClick={dismissBanner} aria-label="Dismiss">
            <X size={15} />
          </button>
        </div>
      )}

      {/* Saved cart */}
      {savedCart.length > 0 && (
        <section className="mo-saved-cart">
          <div className="mo-saved-cart-head">
            <ShoppingBag size={16} />
            <span>
              Saved cart — {savedCart.reduce((s, i) => s + (Number(i.qty) || 0), 0)} items
            </span>
          </div>
          <div className="mo-saved-cart-items">
            {savedCart.slice(0, 8).map((it) => (
              <span key={it.id} className="mo-saved-chip">
                {it.name}
                {Number(it.qty) > 1 ? ` ×${it.qty}` : ''}
              </span>
            ))}
            {savedCart.length > 8 && (
              <span className="mo-saved-chip mo-saved-more">+{savedCart.length - 8} more</span>
            )}
          </div>
          <button type="button" className="mo-primary-btn mo-restore-btn" onClick={restore}>
            <ShoppingBag size={15} /> Restore this cart
          </button>
        </section>
      )}

      {loading ? (
        <div className="mo-empty-card">
          <RefreshCw size={22} className="mo-spin" />
          <h2>Loading your orders…</h2>
        </div>
      ) : orders.length === 0 ? (
        <div className="mo-empty-card">
          <Package size={28} />
          <h2>No orders yet</h2>
          <p>
            When you confirm a checkout it is saved here with every line item, quantity and
            price, and you can pull the whole basket back up at any time.
          </p>
          <button type="button" className="mo-primary-btn" onClick={onBackToCatalog}>
            Start shopping
          </button>
        </div>
      ) : (
        <div className="mo-order-list">
          {orders.map((order) => {
            const status = statusOf(order);
            const items = Array.isArray(order.items) ? order.items : [];
            return (
              <article key={order.id} className="mo-order-card">
                <header className="mo-order-head">
                  <div>
                    <span className="mo-order-id">
                      <Package size={13} /> Order {order.id.slice(0, 10).toUpperCase()}
                    </span>
                    <span className="mo-order-when">{formatWhen(order.createdAt)}</span>
                  </div>
                  <span className={`mo-status mo-status-${status.tone}`}>{status.label}</span>
                </header>

                <ul className="mo-line-items">
                  {items.map((line, i) => (
                    <li key={`${order.id}-${i}`} className="mo-line">
                      <div className="mo-line-main">
                        <span className="mo-line-name">{line.name}</span>
                        <span className="mo-line-sku">{line.sku || formatSku(line.id)}</span>
                      </div>
                      <span className="mo-line-qty">
                        {line.qty} × {formatINR(line.price)}
                      </span>
                      <span className="mo-line-total">
                        {formatINR((Number(line.qty) || 0) * (Number(line.price) || 0))}
                      </span>
                    </li>
                  ))}
                </ul>

                <footer className="mo-order-foot">
                  <div className="mo-order-totals">
                    <span>
                      Subtotal <strong>{formatINR(order.subtotal)}</strong>
                    </span>
                    {Number(order.deliveryFee) > 0 && (
                      <span>
                        Delivery <strong>{formatINR(order.deliveryFee)}</strong>
                      </span>
                    )}
                    <span className="mo-order-grand">
                      Total <strong>{formatINR(order.grandTotal)}</strong>
                    </span>
                  </div>

                  <button
                    type="button"
                    className="mo-chat-btn"
                    onClick={() => setChatOrder(order)}
                    aria-label={`Chat with the team about order ${order.id.slice(0, 10).toUpperCase()}`}
                  >
                    <MessageCircle size={14} />
                    <span>Chat with team</span>
                    {Number(threads[order.id]?.unread?.customer) > 0 && (
                      <span className="mo-chat-badge">{threads[order.id].unread.customer}</span>
                    )}
                  </button>

                  {order.status?.startsWith('pending') && (
                    <a
                      className="mo-secondary-btn"
                      href={`${whatsappLink(PRIMARY_WHATSAPP.phone)}?text=${encodeURIComponent(
                        `Hi ELECTRODY, I am following up on order ${order.id.slice(0, 10).toUpperCase()} placed on ${formatWhen(order.createdAt)}.`
                      )}`}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <Truck size={14} /> Follow up on WhatsApp
                    </a>
                  )}
                </footer>
              </article>
            );
          })}
        </div>
      )}

      <p className="mo-foot-note">
        Need help with an order? Message {WHATSAPP_DISPLAY_LIST} and quote the order reference.
      </p>

      {chatOrder && (
        <div className="mo-chat-backdrop" onClick={() => setChatOrder(null)} role="presentation">
          <div
            className="mo-chat-modal"
            role="dialog"
            aria-modal="true"
            aria-label="Chat with the team"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mo-chat-modal-head">
              <span>
                <MessageCircle size={15} /> Order chat
              </span>
              <button type="button" onClick={() => setChatOrder(null)} aria-label="Close chat">
                <X size={16} />
              </button>
            </div>
            <ChatThread
              orderId={chatOrder.id}
              orderRef={
                chatOrder.reference || chatOrder.id.slice(0, 10).toUpperCase()
              }
              role="customer"
              uid={uid}
              customerName={user.displayName || user.email || ''}
              quickReplies={[
                "Where's my order?",
                'Has my payment been confirmed?',
                'When will it be delivered?',
                'Please share the tracking details.',
              ]}
              autoFocus
            />
          </div>
        </div>
      )}
    </div>
  );
}