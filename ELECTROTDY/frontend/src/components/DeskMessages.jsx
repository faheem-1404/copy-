/**
 * Desk · Messages — the owner's full inbox for every order conversation.
 *
 * Replaces the Team Inbox that used to live in the Coordinator Hub: a
 * two-pane section sitting next to Bills in the Desk. The left pane lists
 * every live thread (customer ⇄ supplier) with the order context that makes
 * a message readable at a glance — who they are, which vendor is on it,
 * what the order is worth and whether it is paid. The right pane is the
 * full translated chat plus quick actions (paid, bill, coordinator access).
 *
 * Data: `subscribeRecentThreads(null)` is the admin-scoped newest-first
 * query (super admin only — rules reject it for anyone else), joined
 * against the live `orders` the Desk already streams.
 */
import { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Lock,
  MessageCircle,
  Package,
  ReceiptText,
  Search,
  Unlock,
  X,
} from 'lucide-react';
import { ChatThread, subscribeRecentThreads } from '~shared/chat';
import { isPaid } from '../utils/paymentStatus';

const FILTERS = [
  { value: 'all', label: 'All' },
  { value: 'unread', label: 'Unread' },
  { value: 'due', label: 'Due' },
  { value: 'paid', label: 'Paid' },
  { value: 'novendor', label: 'No vendor' },
];

function money(n) {
  const v = Number(n);
  if (!Number.isFinite(v)) return '₹0';
  return '₹' + v.toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
}

function whenLabel(ts) {
  const d = ts?.toDate?.() || (ts ? new Date(ts) : null);
  if (!d || Number.isNaN(d.getTime())) return '';
  const diff = (Date.now() - d.getTime()) / 60000;
  if (diff < 1) return 'now';
  if (diff < 60) return `${Math.floor(diff)}m`;
  if (diff < 1440) return `${Math.floor(diff / 60)}h`;
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
}

/** VND-XXXXXX — short vendor code from the portal uid (no profile code yet). */
function vendorCode(vendorId) {
  return vendorId ? `VND-${String(vendorId).slice(0, 6).toUpperCase()}` : '';
}

/** wa.me link — chat is primary, this is the fallback when it is down. */
function waLink(mobile, ref) {
  const digits = String(mobile || '').replace(/\D/g, '');
  if (digits.length < 10) return '';
  const full = digits.length === 10 ? `91${digits}` : digits;
  return `https://wa.me/${full}?text=${encodeURIComponent(
    `Hello, regarding order ${ref || ''} — `
  )}`;
}

/** Canned replies — click fills the composer so the owner can edit then send. */
const QUICK_REPLIES = [
  "Where's my order?",
  'Payment pending — please complete payment to confirm.',
  'Out for delivery — arriving today.',
];

function statusChip(order) {
  const s = String(order?.status || 'pending_whatsapp');
  return s
    .replace(/pending/g, '')
    .replace(/_/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^./, (c) => c.toUpperCase()) || 'Pending';
}

export default function DeskMessages({
  orders = [],
  user,
  statusOptions = [],
  statusLabel,
  onStatusChange,
  onTogglePaid,
  onToggleAccess,
  onOpenBill,
  onUnreadChange,
}) {
  const [threads, setThreads] = useState([]);
  const [listError, setListError] = useState('');
  const [filter, setFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState(null);

  useEffect(() => {
    setListError('');
    return subscribeRecentThreads(
      null,
      (list) => setThreads(list),
      (e) => {
        console.warn('desk messages subscription:', e);
        setListError(
          e?.code === 'permission-denied'
            ? 'Access denied – check rules.'
            : e?.code
              ? `${e.code}: ${e.message || ''}`
              : 'Could not load conversations.'
        );
      }
    );
  }, []);

  const orderById = useMemo(() => {
    const m = new Map();
    orders.forEach((o) => m.set(o.id, o));
    return m;
  }, [orders]);

  const rows = useMemo(
    () => threads.map((t) => ({ thread: t, order: orderById.get(t.id) || null })),
    [threads, orderById]
  );

  const unreadTotal = useMemo(
    () => rows.reduce((n, r) => n + (Number(r.thread?.unread?.admin) || 0), 0),
    [rows]
  );

  useEffect(() => {
    if (onUnreadChange) onUnreadChange(unreadTotal);
  }, [unreadTotal, onUnreadChange]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter(({ thread: t, order: o }) => {
      if (filter === 'unread' && !(Number(t.unread?.admin) > 0)) return false;
      if (filter === 'paid' && !(o && isPaid(o))) return false;
      if (filter === 'due' && !(o && !isPaid(o))) return false;
      if (filter === 'novendor' && t.vendorId) return false;
      if (!q) return true;
      const hay = [
        t.orderRef,
        t.customerAlias,
        t.vendorName,
        t.lastMessagePreview,
        o?.reference,
        o?.invoiceNo,
        o?.customerName,
        o?.customerCollege,
        o?.customerMobile,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [rows, filter, query]);

  // Open the newest conversation the first time the inbox loads.
  useEffect(() => {
    if (!selectedId && rows.length) setSelectedId(rows[0].thread.id);
  }, [rows, selectedId]);

  const selected = rows.find((r) => r.thread.id === selectedId) || null;
  const selOrder = selected?.order || null;
  const selThread = selected?.thread || null;

  return (
    <section className="desk-panel desk-msgs">
      <div className="desk-msgs-toolbar">
        <div className="desk-search">
          <Search size={15} />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search ref, customer, vendor…"
            aria-label="Search conversations"
          />
        </div>
        <div className="desk-filter-pills">
          {FILTERS.map((f) => (
            <button
              key={f.value}
              type="button"
              className={`desk-filter ${filter === f.value ? 'active' : ''}`}
              onClick={() => setFilter(f.value)}
            >
              {f.label}
            </button>
          ))}
        </div>
        <span className="desk-msgs-count">
          {unreadTotal > 0 ? `${unreadTotal} unread · ` : ''}
          {rows.length} conversation{rows.length === 1 ? '' : 's'}
        </span>
      </div>

      {listError && (
        <div className="desk-alert desk-alert--error">
          <X size={16} /> <span>{listError}</span>
        </div>
      )}

      {!rows.length && !listError ? (
        <div className="desk-empty">
          <div className="desk-empty-icon"><MessageCircle size={26} /></div>
          <p className="desk-empty-title">No conversations yet</p>
          <p className="desk-empty-sub">
            A chat starts the moment a customer or a vendor sends the first message —
            you can also open one from Live Orders → Messages on any order.
          </p>
        </div>
      ) : (
        <div className="desk-msgs-grid">
          <aside className="desk-msgs-list" aria-label="Conversations">
            {!filtered.length ? (
              <p className="desk-empty" style={{ padding: '1.2rem 0.8rem' }}>
                Nothing matches this filter.
              </p>
            ) : (
              filtered.map(({ thread: t, order: o }) => {
                const un = Number(t.unread?.admin) || 0;
                const ref =
                  o?.invoiceNo || o?.reference || t.orderRef || String(t.id).slice(0, 8).toUpperCase();
                const active = t.id === selectedId;
                return (
                  <button
                    key={t.id}
                    type="button"
                    className={`desk-msgs-row${active ? ' is-active' : ''}${un ? ' is-unread' : ''}`}
                    onClick={() => setSelectedId(t.id)}
                  >
                    <span className="dmr-top">
                      <strong>{ref}</strong>
                      <small>{whenLabel(t.lastMessageAt)}</small>
                    </span>
                    <span className="dmr-cust">
                      {o?.customerName || t.customerAlias || 'Customer'}
                    </span>
                    <span className="dmr-meta">
                      <em className={`dmr-vendor${t.vendorId ? '' : ' none'}`}>
                        {t.vendorName
                          ? `${t.vendorName}${vendorCode(t.vendorId) ? ` · ${vendorCode(t.vendorId)}` : ''}`
                          : 'No vendor'}
                      </em>
                      {o && (
                        <span className={`dmr-pay${isPaid(o) ? ' paid' : ''}`}>
                          {isPaid(o) ? 'PAID' : 'DUE'}
                        </span>
                      )}
                    </span>
                    <span className="dmr-prev">{t.lastMessagePreview || 'New conversation'}</span>
                    {un > 0 && <b className="dmr-unread">{un}</b>}
                  </button>
                );
              })
            )}
          </aside>

          <div className="desk-msgs-pane">
            {!selThread ? (
              <div className="desk-empty">
                <div className="desk-empty-icon"><Package size={26} /></div>
                <p className="desk-empty-title">Pick a conversation</p>
                <p className="desk-empty-sub">
                  Customer details, vendor, money and the full chat open here.
                </p>
              </div>
            ) : (
              <>
                <div className="desk-msgs-ctx">
                  <div className="dmc-col">
                    <span className="dmc-label">Customer</span>
                    <strong>{selOrder?.customerName || selThread.customerAlias || 'Customer'}</strong>
                    {selOrder?.customerCollege && (
                      <small title={selOrder.customerCollege}>
                        {String(selOrder.customerCollege).slice(0, 34)}
                      </small>
                    )}
                    {selOrder?.customerMobile && <small>{selOrder.customerMobile}</small>}
                    {selOrder?.customerEmail && <small>{selOrder.customerEmail}</small>}
                    {waLink(selOrder?.customerMobile, selOrder?.invoiceNo || selOrder?.reference) && (
                      <a
                        className="dmc-wa"
                        href={waLink(selOrder.customerMobile, selOrder.invoiceNo || selOrder.reference)}
                        target="_blank"
                        rel="noreferrer"
                        title="Open WhatsApp with a pre-filled message (fallback if chat is down)"
                      >
                        WhatsApp
                      </a>
                    )}
                  </div>
                  <div className="dmc-col">
                    <span className="dmc-label">Vendor</span>
                    <strong>{selThread.vendorName || 'Unassigned'}</strong>
                    <small>
                      {vendorCode(selThread.vendorId) || 'No vendor claimed this order'}
                    </small>
                  </div>
                  <div className="dmc-col dmc-order">
                    <span className="dmc-label">Order</span>
                    <strong>
                      {money(selOrder?.grandTotal)} · {selOrder?.items?.length || 0} items
                    </strong>
                    <small>
                      {statusLabel && selOrder ? statusLabel(selOrder) : statusChip(selOrder)}
                      {selOrder && (isPaid(selOrder) ? ' · PAID' : ' · DUE')}
                    </small>
                  </div>
                  <div className="dmc-actions">
                    {selOrder && (
                      <>
                        <button
                          type="button"
                          className={`desk-btn desk-btn-sm ${isPaid(selOrder) ? '' : 'desk-btn-ghost'}`}
                          onClick={() => onTogglePaid?.(selOrder)}
                          title={isPaid(selOrder) ? 'Payment recorded — click to revoke' : 'Mark paid'}
                          style={
                            isPaid(selOrder)
                              ? { color: '#059669', borderColor: 'rgba(16,185,129,0.45)' }
                              : undefined
                          }
                        >
                          <CheckCircle2 size={13} />{' '}
                          {isPaid(selOrder) ? 'Paid ✓' : 'Mark paid'}
                        </button>
                        <button
                          type="button"
                          className="desk-btn desk-btn-primary desk-btn-sm"
                          onClick={() => onOpenBill?.(selOrder)}
                          title="Open bill"
                        >
                          <ReceiptText size={13} /> Bill
                        </button>
                        {selOrder.origin === 'checkout' && (
                          <button
                            type="button"
                            className="desk-btn desk-btn-sm"
                            onClick={() => onToggleAccess?.(selOrder)}
                            title={
                              selOrder.accessGranted
                                ? 'Coordinators can see this order — click to lock'
                                : 'Hidden from coordinators — click to grant access'
                            }
                          >
                            {selOrder.accessGranted ? <Unlock size={13} /> : <Lock size={13} />}
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>

                {selOrder && statusOptions?.length && onStatusChange ? (
                  <div className="desk-msgs-status">
                    {statusOptions.map((s) => (
                      <button
                        key={s.value}
                        type="button"
                        className={`desk-filter ${
                          selOrder.status === s.value ||
                          (s.value === 'pending_whatsapp' &&
                            String(selOrder.status || '').startsWith('pending'))
                            ? 'active'
                            : ''
                        }`}
                        onClick={() => onStatusChange(selOrder, s.value)}
                      >
                        {s.label}
                      </button>
                    ))}
                  </div>
                ) : null}

                <ChatThread
                  key={selThread.id}
                  orderId={selThread.id}
                  orderRef={
                    selOrder?.invoiceNo ||
                    selOrder?.reference ||
                    selThread.orderRef ||
                    String(selThread.id).slice(0, 10).toUpperCase()
                  }
                  role="admin"
                  uid={user?.uid || ''}
                  customerName={selOrder?.customerName || selThread.customerAlias || ''}
                  vendorName={selThread.vendorName || ''}
                  quickReplies={QUICK_REPLIES}
                  autoFocus
                />
              </>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
