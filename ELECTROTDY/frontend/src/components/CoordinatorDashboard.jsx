import { Fragment, useState, useEffect, useMemo, useCallback } from 'react';
import {
  ArrowLeft,
  CalendarDays,
  GraduationCap,
  Copy,
  Check,
  TrendingUp,
  Package,
  ShoppingBag,
  RefreshCw,
  Search,
  Download,
  MessageSquare,
  DollarSign,
  AlertCircle,
  Sparkles,
  Info,
  X,
  PhoneCall,
  MapPin,
  Flag,
  Trash2,
  CheckCircle2,
  ShieldCheck,
  LayoutList,
  Table2,
  Lock,
  Unlock,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import {
  COORDINATOR_LIST,
  getCoordinatorList,
  calculateCommission
} from '../config/coordinators';
import {
  fetchCoordinatorOrders,
  subscribeCoordinatorOrders,
  updateOrderInFirestore,
  deleteOrderInFirestore
} from '../firebase';
import { PRIMARY_WHATSAPP, whatsappLink } from '../utils/contacts';
import { isPaid } from '../utils/paymentStatus';
import {
  matchesDateFilter,
  groupOrdersByDate,
  toLocalDateKey,
  formatDateFilterLabel,
} from '../utils/orderDates';
import '../styles/coordinator.css';

function formatINR(amount) {
  const n = Number(amount);
  if (!Number.isFinite(n)) return '₹0.00';
  return '₹' + n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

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

const STATUS_MAP = {
  pending_whatsapp: { label: 'Awaiting Confirmation', tone: 'pending' },
  pending_whatsapp_confirmation: { label: 'Awaiting Confirmation', tone: 'pending' },
  pending_confirmation: { label: 'Awaiting Confirmation', tone: 'pending' },
  confirmed: { label: 'Confirmed', tone: 'good' },
  dispatched: { label: 'Dispatched', tone: 'good' },
  delivered: { label: 'Delivered', tone: 'good' },
  cancelled: { label: 'Cancelled', tone: 'bad' },
};

export default function CoordinatorDashboard({ onBackToCatalog }) {
  const { user, signInWithGoogle, isSuperAdmin, isCoordinator, coordinatorProfile, isAdmin } = useAuth();

  // Store-owner authority. Only the catalog admin (faheemabd1404) may mutate
  // orders — grant/revoke access, flag, payment, status, delete — which matches
  // the Firestore `isCatalogAdmin` rule. Everyone else (including other
  // coordinators and super-admins) is read-only.
  const canManage = Boolean(isAdmin);

  // Privacy: college coordinators (and preview/demo viewers) see only the
  // customer's name + college. Phone, email, and location/maps details are
  // reserved for the super admin — who also keeps the campus switcher.
  const redactPii = !isSuperAdmin;

  // If super-admin, allow switching between coordinators or viewing all
  const [selectedCoordinatorEmail, setSelectedCoordinatorEmail] = useState('');
  // Declared before the sync effect below so its dependency array can read it
  // without hitting the temporal dead zone (ReferenceError → blank page).
  const [devPreviewEmail, setDevPreviewEmail] = useState(null);

  // Sync coordinator selection whenever auth profile resolves
  useEffect(() => {
    if (devPreviewEmail) return;
    if (coordinatorProfile?.email && !isSuperAdmin) {
      setSelectedCoordinatorEmail(coordinatorProfile.email);
    } else if (isSuperAdmin && (!selectedCoordinatorEmail || selectedCoordinatorEmail === '')) {
      setSelectedCoordinatorEmail('ALL');
    }
  }, [coordinatorProfile, isSuperAdmin, devPreviewEmail, selectedCoordinatorEmail]);

  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [dateFilter, setDateFilter] = useState('ALL');
  const [customDate, setCustomDate] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [groupByDate, setGroupByDate] = useState(false);
  const [selectedOrder, setSelectedOrder] = useState(null);
  const [copiedKey, setCopiedKey] = useState(null);
  const [showSampleData, setShowSampleData] = useState(false);
  const [showLedger, setShowLedger] = useState(true);
  // Order layout: 'table' (horizontal, default) or 'cards' (vertical column).
  // Horizontal ledger (default) ↔ vertical column cards. Phones open in card
  // view so the ledger never needs a sideways scroll on a narrow screen.
  const [orderView, setOrderView] = useState(() =>
    typeof window !== 'undefined' && window.innerWidth < 768 ? 'cards' : 'table'
  );

  // Admin mutation states
  const [adminActionLoading, setAdminActionLoading] = useState(false);
  const [adminFeedback, setAdminFeedback] = useState('');
  const [deleteConfirmOrder, setDeleteConfirmOrder] = useState(null);

  const notifyAdmin = useCallback((msg) => {
    setAdminFeedback(msg);
    setTimeout(() => setAdminFeedback(''), 3500);
  }, []);

  // Admin Action: Toggle order Flag
  const handleToggleFlag = async (ord, e) => {
    e?.stopPropagation?.();
    if (!canManage || !ord?.id) return;
    setAdminActionLoading(true);
    try {
      const nextFlag = !ord.isFlagged;
      await updateOrderInFirestore(ord.id, {
        isFlagged: nextFlag,
        flaggedAt: nextFlag ? new Date().toISOString() : null,
        flaggedBy: nextFlag ? user?.email : null,
        customerUid: ord.customerUid || null,
      });
      setOrders((prev) =>
        prev.map((o) => (o.id === ord.id ? { ...o, isFlagged: nextFlag } : o))
      );
      if (selectedOrder?.id === ord.id) {
        setSelectedOrder((prev) => ({ ...prev, isFlagged: nextFlag }));
      }
      notifyAdmin(nextFlag ? `🚩 Order ${ord.reference || ord.id} flagged` : `Order ${ord.reference || ord.id} unflagged`);
    } catch (err) {
      console.error('Failed to toggle flag:', err);
      notifyAdmin('Failed to update flag: ' + (err.message || 'Error'));
    } finally {
      setAdminActionLoading(false);
    }
  };

  // Admin Action: Mark as Payment Received (sets paymentStatus: 'paid_verified', status: 'confirmed')
  const handleMarkPaymentReceived = async (ord, e) => {
    e?.stopPropagation?.();
    if (!canManage || !ord?.id) return;
    setAdminActionLoading(true);
    try {
      const isAlreadyPaid = isPaid(ord) || ord.status === 'confirmed';
      const patch = isAlreadyPaid
        ? {
            paymentStatus: 'pending_whatsapp_confirmation',
            status: 'pending_whatsapp',
            customerUid: ord.customerUid || null,
          }
        : {
            paymentStatus: 'paid_verified',
            status: ord.status === 'pending_whatsapp' || !ord.status ? 'confirmed' : ord.status,
            paidAt: new Date().toISOString(),
            paymentVerifiedBy: user?.email,
            customerUid: ord.customerUid || null,
          };

      await updateOrderInFirestore(ord.id, patch);
      setOrders((prev) =>
        prev.map((o) => (o.id === ord.id ? { ...o, ...patch } : o))
      );
      if (selectedOrder?.id === ord.id) {
        setSelectedOrder((prev) => ({ ...prev, ...patch }));
      }
      notifyAdmin(!isAlreadyPaid ? `✓ Order ${ord.reference || ord.id} marked as Paid & Verified!` : `Order marked as Payment Pending`);
    } catch (err) {
      console.error('Failed to update payment status:', err);
      notifyAdmin('Failed to update payment: ' + (err.message || 'Error'));
    } finally {
      setAdminActionLoading(false);
    }
  };

  // Admin Action: Change Order Status (e.g. Confirmed, Dispatched, Delivered, Cancelled)
  const handleChangeOrderStatus = async (ord, newStatus) => {
    if (!canManage || !ord?.id || !newStatus) return;
    setAdminActionLoading(true);
    try {
      const patch = {
        status: newStatus,
        customerUid: ord.customerUid || null,
      };
      if (newStatus === 'dispatched') patch.dispatchedAt = new Date().toISOString();
      if (newStatus === 'delivered') patch.deliveredAt = new Date().toISOString();

      await updateOrderInFirestore(ord.id, patch);
      setOrders((prev) =>
        prev.map((o) => (o.id === ord.id ? { ...o, ...patch } : o))
      );
      if (selectedOrder?.id === ord.id) {
        setSelectedOrder((prev) => ({ ...prev, ...patch }));
      }
      notifyAdmin(`Status updated to: ${STATUS_MAP[newStatus]?.label || newStatus}`);
    } catch (err) {
      console.error('Failed to update status:', err);
      notifyAdmin('Failed to update status: ' + (err.message || 'Error'));
    } finally {
      setAdminActionLoading(false);
    }
  };

  // Admin Action: Permanently Delete Order
  const handleDeleteOrder = async (ord) => {
    if (!canManage || !ord?.id) return;
    setAdminActionLoading(true);
    try {
      await deleteOrderInFirestore(ord.id, ord.customerUid);
      setOrders((prev) => prev.filter((o) => o.id !== ord.id));
      if (selectedOrder?.id === ord.id) setSelectedOrder(null);
      setDeleteConfirmOrder(null);
      notifyAdmin(`🗑️ Order ${ord.reference || ord.id} permanently deleted`);
    } catch (err) {
      console.error('Failed to delete order:', err);
      notifyAdmin('Failed to delete order: ' + (err.message || 'Error'));
    } finally {
      setAdminActionLoading(false);
    }
  };

  // Owner Action: grant / revoke a coordinator's access to this order.
  // Ungranted orders are invisible to every coordinator (server + client).
  const handleToggleAccess = async (ord) => {
    if (!canManage || !ord?.id) return;
    setAdminActionLoading(true);
    try {
      const next = ord.accessGranted !== true;
      await updateOrderInFirestore(ord.id, {
        accessGranted: next,
        accessGrantedBy: next ? user?.email : null,
        accessGrantedAt: next ? new Date().toISOString() : null,
        customerUid: ord.customerUid || null,
      });
      setOrders((prev) => prev.map((o) => (o.id === ord.id ? { ...o, accessGranted: next } : o)));
      if (selectedOrder?.id === ord.id) setSelectedOrder((p) => (p ? { ...p, accessGranted: next } : p));
      notifyAdmin(
        next
          ? `🔓 Access granted — coordinators can now see ${ord.reference || ord.id}`
          : `🔒 Access revoked — ${ord.reference || ord.id} hidden from coordinators`
      );
    } catch (err) {
      console.error('Failed to update order access:', err);
      notifyAdmin('Failed to update access: ' + (err.message || 'Error'));
    } finally {
      setAdminActionLoading(false);
    }
  };

  // Active coordinator profile currently being viewed
  const coordinatorList = useMemo(() => getCoordinatorList(), []);

  const activeCoordinator = useMemo(() => {
    const targetEmail = devPreviewEmail || selectedCoordinatorEmail;
    if (targetEmail === 'ALL') {
      return {
        name: 'All Coordinators',
        college: 'Consolidated Campus Network (All Colleges)',
        shortCollege: 'All Campuses',
        promoCode: 'NO_CODE',
        promoCodes: coordinatorList.flatMap((c) => c.promoCodes || [c.promoCode]).filter(Boolean),
        commissionRate: 0.05,
        phone: PRIMARY_WHATSAPP.phone,
      };
    }
    return (
      coordinatorList.find((c) => c.email.toLowerCase() === targetEmail?.toLowerCase()) ||
      coordinatorProfile ||
      coordinatorList[0] ||
      COORDINATOR_LIST[0]
    );
  }, [devPreviewEmail, selectedCoordinatorEmail, coordinatorProfile, coordinatorList]);

  // Promo-code scope for every order load/subscription. The consolidated
  // "ALL" view exists only for the super admin; any other viewer is pinned
  // to their own coordinator promo codes (empty list → data layer refuses
  // to fetch rather than falling back to unscoped reads).
  const orderScopeCodes = useMemo(() => {
    if (selectedCoordinatorEmail === 'ALL') {
      if (isSuperAdmin) return null;
      return coordinatorProfile?.promoCodes || [];
    }
    return activeCoordinator?.promoCodes || [];
  }, [selectedCoordinatorEmail, isSuperAdmin, coordinatorProfile, activeCoordinator]);

  // Copy helper with visual feedback
  const handleCopy = (text, key) => {
    if (!text) return;
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 2500);
  };

  // Load orders for active coordinator promo codes
  const loadOrders = useCallback(async () => {
    if (!user || selectedCoordinatorEmail === '') return;
    setLoading(true);
    setError('');
    try {
      const fetched = await fetchCoordinatorOrders(orderScopeCodes, 250, { grantedOnly: !isAdmin });
      setOrders(fetched);
      setError('');
    } catch (err) {
      console.warn('Coordinator orders load failed (using fallback/demo if empty):', err);
      setError(
        err?.message?.includes('permission') || err?.code === 'permission-denied'
          ? 'Live permissions updating. If this persists, sign in with an authorized coordinator account.'
          : 'Could not fetch live orders from database.'
      );
    } finally {
      setLoading(false);
    }
  }, [user, isAdmin, orderScopeCodes, selectedCoordinatorEmail]);

  useEffect(() => {
    if (selectedCoordinatorEmail === '') return undefined;
    loadOrders();
    // Set up real-time updates
    const unsubscribe = subscribeCoordinatorOrders(
      orderScopeCodes,
      (liveOrders) => {
        setOrders(liveOrders);
        setLoading(false);
        setError('');
      },
      (subErr) => {
        console.warn('Real-time order snapshot notice:', subErr);
        if (subErr?.message?.includes('permission') || subErr?.code === 'permission-denied') {
          setError('Live permissions updating. If this persists, sign in with an authorized coordinator account.');
        }
      },
      { grantedOnly: !isAdmin }
    );
    return () => unsubscribe && unsubscribe();
  }, [loadOrders, orderScopeCodes, selectedCoordinatorEmail, isAdmin]);

  // Sample demonstration data for previewing commission flow when database has no orders yet
  const sampleOrders = useMemo(() => {
    const code = activeCoordinator?.promoCode || 'VIT001';
    const college = activeCoordinator?.college || 'Campus Lab';
    const baseTime = 1776600000000;
    return [
      {
        id: 'sample-ord-1',
        reference: 'ETD-94F1A8',
        createdAt: new Date(baseTime - 3600000 * 2), // 2 hours prior
        customerName: 'Karthik Raja',
        customerMobile: '9840123456',
        customerEmail: 'karthik.maker@gmail.com',
        customerCollege: college,
        customerLocation: 'Hostel Block B, Room 304',
        promoCode: code,
        items: [
          { name: 'ESP32 Dev Kit V1 30-Pin Microcontroller', sku: 'RC-ESP32-V1', qty: 2, price: 389 },
          { name: 'MPU6050 6-DOF Accelerometer & Gyro', sku: 'RC-MPU6050', qty: 2, price: 145 },
          { name: 'SG90 Micro Servo 9g', sku: 'RC-SG90-SERV', qty: 4, price: 85 },
        ],
        subtotal: 1408,
        discount: 140.8,
        deliveryFee: 0,
        grandTotal: 1267.2,
        status: 'delivered',
        paymentStatus: 'paid_verified',
        delivery: { speed: 'express', address: 'Hostel Block B Desk' },
      },
      {
        id: 'sample-ord-2',
        reference: 'ETD-72C09D',
        createdAt: new Date(baseTime - 86400000 * 1.5),
        customerName: 'Pooja Sundaram',
        customerMobile: '9789012345',
        customerEmail: 'pooja.iot@gmail.com',
        customerCollege: college,
        customerLocation: 'ECE Department Robotics Lab 2',
        promoCode: code,
        items: [
          { name: 'Arduino Uno R3 DIP Version Original CH340', sku: 'RC-ARDUINO-R3', qty: 1, price: 449 },
          { name: 'L298N Dual H-Bridge Motor Driver Module', sku: 'RC-L298N-DRV', qty: 2, price: 175 },
          { name: 'HC-SR04 Ultrasonic Distance Sensor', sku: 'RC-HCSR04', qty: 3, price: 95 },
        ],
        subtotal: 1084,
        discount: 108.4,
        deliveryFee: 0,
        grandTotal: 975.6,
        status: 'dispatched',
        paymentStatus: 'paid_verified',
        delivery: { speed: 'standard', address: 'ECE Dept Labs' },
      },
      {
        id: 'sample-ord-3',
        reference: 'ETD-55A3E1',
        createdAt: new Date(baseTime - 86400000 * 3),
        customerName: 'Vignesh M.',
        customerMobile: '9444156789',
        customerEmail: 'vignesh.aero@gmail.com',
        customerCollege: college,
        customerLocation: 'Aero Hangar Mech Lab',
        promoCode: code,
        items: [
          { name: 'F405 V2 Drone Flight Controller Stack', sku: 'RC-F405-STACK', qty: 1, price: 3450 },
          { name: '2205 2300KV Brushless Quad Motor Pack', sku: 'RC-2205-MTR', qty: 4, price: 620 },
        ],
        subtotal: 5930,
        discount: 593,
        deliveryFee: 0,
        grandTotal: 5337,
        status: 'confirmed',
        paymentStatus: 'pending_whatsapp_confirmation',
        delivery: { speed: 'express', address: 'Campus Main Gate Hub' },
      },
    ];
  }, [activeCoordinator]);

  // Combine real database orders or sample demonstration data
  const displayedOrders = useMemo(() => {
    if (orders.length > 0) return orders;
    if (showSampleData) return sampleOrders;
    return [];
  }, [orders, showSampleData, sampleOrders]);

  // Filtered orders list based on search and filters
  const filteredOrders = useMemo(() => {
    return displayedOrders.filter((ord) => {
      // Search match
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const matchesRef = (ord.reference || '').toLowerCase().includes(q);
        const matchesName = (ord.customerName || '').toLowerCase().includes(q);
        // Super admin only: coordinators must not be able to hunt orders by phone
        const matchesMobile = !redactPii && (ord.customerMobile || '').includes(q);
        const matchesItems = (ord.items || []).some((it) => (it.name || '').toLowerCase().includes(q));
        if (!matchesRef && !matchesName && !matchesMobile && !matchesItems) return false;
      }

      // Status filter
      if (statusFilter !== 'ALL') {
        if (statusFilter === 'confirmed' && !['confirmed', 'dispatched', 'delivered'].includes(ord.status)) {
          return false;
        }
        if (statusFilter === 'pending' && !ord.status?.includes('pending')) return false;
        if (statusFilter === 'delivered' && ord.status !== 'delivered') return false;
      }

      // Date filter
      if (!matchesDateFilter(ord.createdAt, dateFilter, customDate, { from: dateFrom, to: dateTo })) {
        return false;
      }

      return true;
    });
  }, [displayedOrders, searchQuery, statusFilter, dateFilter, customDate, dateFrom, dateTo, redactPii]);

  const groupedOrders = useMemo(
    () => groupOrdersByDate(filteredOrders, (o) => o.createdAt),
    [filteredOrders]
  );

  const displayGroups = useMemo(
    () => (groupByDate ? groupedOrders : [{ key: 'all', label: null, orders: filteredOrders, total: 0 }]),
    [groupByDate, groupedOrders, filteredOrders]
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

  // Aggregated KPI Metrics (excludes cancelled orders from revenue & commission totals)
  const metrics = useMemo(() => {
    const rate = Number(activeCoordinator?.commissionRate) || 0.05;
    let grossTotal = 0;
    let netTotal = 0;
    let unitsCount = 0;
    let totalCommission = 0;
    let activeOrderCount = 0;

    for (const ord of filteredOrders) {
      if (ord.status === 'cancelled') continue;
      activeOrderCount += 1;
      const itemsSum = Array.isArray(ord.items)
        ? ord.items.reduce((s, it) => s + (Number(it.price ?? it.unitPrice) || 0) * (Number(it.qty) || 0), 0)
        : 0;
      const subtotal = Number(ord.subtotal) || itemsSum;
      const discount = Number(ord.discount) || 0;
      const deliveryFee = Number(ord.deliveryFee) || 0;
      const paid = Number(ord.grandTotal) > 0
        ? Number(ord.grandTotal)
        : Math.max(0, Math.round((subtotal - discount + deliveryFee) * 100) / 100);

      grossTotal += subtotal || paid;
      netTotal += paid;
      totalCommission += calculateCommission(paid, rate);

      if (Array.isArray(ord.items)) {
        unitsCount += ord.items.reduce((s, it) => s + (Number(it.qty) || 0), 0);
      }
    }

    const orderCount = activeOrderCount;
    const aov = orderCount > 0 ? netTotal / orderCount : 0;
    const avgCommission = orderCount > 0 ? totalCommission / orderCount : 0;

    return {
      grossTotal: Math.round(grossTotal * 100) / 100,
      netTotal: Math.round(netTotal * 100) / 100,
      totalCommission: Math.round(totalCommission * 100) / 100,
      orderCount,
      unitsCount,
      aov,
      avgCommission,
    };
  }, [filteredOrders, activeCoordinator]);

  // Export orders to CSV file
  const handleExportCSV = () => {
    if (!filteredOrders.length) return;
    const headers = [
      'Order Reference',
      'Date & Time',
      'Promo Code',
      'Customer Name',
      'Mobile',
      'Email',
      'Campus / Location',
      'Items Count',
      'Subtotal (INR)',
      'Promo Discount (INR)',
      'Total Paid (INR)',
      'Coordinator Commission (5%)',
      'Status',
    ];

    const rows = filteredOrders.map((ord) => [
      `"${ord.reference || ord.id}"`,
      `"${formatWhen(ord.createdAt)}"`,
      `"${ord.promoCode || 'NOCODE'}"`,
      `"${ord.customerName || ''}"`,
      // Privacy: coordinators export name + college only — no phone/email/location
      `"${redactPii ? '' : ord.customerMobile || ''}"`,
      `"${redactPii ? '' : ord.customerEmail || ''}"`,
      `"${redactPii ? ord.customerCollege || '' : ord.customerLocation || ord.customerCollege || ''}"`,
      ord.items?.length || 0,
      ord.subtotal || 0,
      ord.discount || 0,
      ord.grandTotal || 0,
      calculateCommission(ord.grandTotal || 0, 0.05),
      `"${ord.status || 'placed'}"`,
    ]);

    const csvContent = 'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows.map((e) => e.join(','))].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute(
      'download',
      `electrody_commission_${activeCoordinator?.promoCode || 'campus'}_${new Date().toISOString().slice(0, 10)}.csv`
    );
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  // Preformatted WhatsApp message for coordinators to share in college groups
  const shareMessage = useMemo(() => {
    const code = activeCoordinator?.promoCode || 'CAMPUS10';
    const college = activeCoordinator?.college || 'our campus';
    return `⚡ *ELECTRODY Campus Robotics & Electronics Hub for ${college}*\n\nGet an exclusive *10% OFF* on all Arduino boards, ESP32 MCUs, Sensors, Motor drivers, Drone parts & Lab components!\n\n🏷️ Use Campus Promo Code: *${code}*\n🚀 Guaranteed same-day dispatch & direct delivery to hostels/labs.\n\nBrowse catalog & order now: https://electrotdy.vercel.app`;
  }, [activeCoordinator]);

  // Not signed in state
  // Not signed in state
  if (!user && !devPreviewEmail) {
    return (
      <div className="coord-container">
        <div className="coord-top-nav">
          <button type="button" className="coord-btn-back" onClick={onBackToCatalog}>
            <ArrowLeft size={16} />
            <span>Back to Storefront</span>
          </button>
        </div>

        <div className="coord-hero-card" style={{ textAlign: 'center', padding: '3.5rem 1.5rem' }}>
          <div className="coord-avatar-badge" style={{ margin: '0 auto 1.25rem', width: 68, height: 68 }}>
            <GraduationCap size={32} />
          </div>
          <h1 style={{ fontSize: '1.85rem', marginBottom: '0.75rem' }}>Campus Coordinator Portal</h1>
          <p style={{ maxWidth: 520, margin: '0 auto 1.75rem', color: '#DDD6FE', fontSize: '0.95rem', lineHeight: 1.6 }}>
            Sign in with your authorized Google Account to access your college delivery ledger, promo orders, and track your 5% commission payouts.
          </p>
          <button
            type="button"
            className="coord-promo-copy-btn"
            style={{ fontSize: '0.95rem', padding: '0.75rem 1.5rem', margin: '0 auto', display: 'inline-flex' }}
            onClick={signInWithGoogle}
          >
            <span>Sign In with Google</span>
          </button>

          {/* Quick Demo Preview Selector */}
          <div style={{ marginTop: '2.5rem', paddingTop: '1.75rem', borderTop: '1px solid rgba(255,255,255,0.14)' }}>
            <div style={{ fontSize: '0.8rem', color: '#C4B5FD', marginBottom: '0.85rem', fontWeight: 600 }}>
              Or preview live dashboard as any College Coordinator:
            </div>
            <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', justifyContent: 'center' }}>
              {coordinatorList.map((c) => (
                <button
                  key={c.email}
                  type="button"
                  onClick={() => setDevPreviewEmail(c.email)}
                  style={{
                    background: 'rgba(255, 255, 255, 0.12)',
                    border: '1px solid rgba(167, 139, 250, 0.3)',
                    color: '#EDE7F9',
                    padding: '0.4rem 0.85rem',
                    borderRadius: 999,
                    fontSize: '0.775rem',
                    fontWeight: 600,
                    cursor: 'pointer',
                    transition: 'all 0.15s ease',
                  }}
                  onMouseEnter={(e) => (e.currentTarget.style.background = 'rgba(124, 58, 237, 0.45)')}
                  onMouseLeave={(e) => (e.currentTarget.style.background = 'rgba(255, 255, 255, 0.12)')}
                >
                  🏷️ {c.promoCode} · {c.name} ({c.shortCollege})
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    );
  }

  // Signed in but unauthorized state
  const isAuthorized = isCoordinator || isSuperAdmin || Boolean(devPreviewEmail);
  if (!isAuthorized) {
    return (
      <div className="coord-container">
        <div className="coord-top-nav">
          <button type="button" className="coord-btn-back" onClick={onBackToCatalog}>
            <ArrowLeft size={16} />
            <span>Back to Storefront</span>
          </button>
        </div>

        <div className="coord-section-card" style={{ textAlign: 'center', padding: '3.5rem 1.5rem' }}>
          <div className="coord-empty-icon" style={{ background: 'rgba(239, 68, 68, 0.1)', color: '#EF4444' }}>
            <AlertCircle size={32} />
          </div>
          <h3>Access Restricted</h3>
          <p style={{ maxWidth: 500, margin: '0 auto 1.5rem', color: 'var(--text-muted)' }}>
            Logged in as <strong>{user.email}</strong>. This account is not listed in the authorized campus coordinator directory.
          </p>
          <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'center' }}>
            <button type="button" className="coord-btn-back" onClick={signInWithGoogle}>
              <span>Switch Google Account</span>
            </button>
            <a
              href={`${whatsappLink(PRIMARY_WHATSAPP.phone)}?text=${encodeURIComponent(
                `Hi ELECTRODY, I am requesting campus coordinator access for my email: ${user.email}`
              )}`}
              target="_blank"
              rel="noopener noreferrer"
              className="coord-btn-export"
              style={{ textDecoration: 'none' }}
            >
              <MessageSquare size={14} />
              <span>Contact Management</span>
            </a>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="coord-container">
      {/* ── Top Navigation Bar ── */}
      <div className="coord-top-nav">
        <button type="button" className="coord-btn-back" onClick={onBackToCatalog}>
          <ArrowLeft size={15} />
          <span>Back to Storefront</span>
        </button>

        {devPreviewEmail && (
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', background: 'rgba(124, 58, 237, 0.15)', border: '1px solid rgba(124, 58, 237, 0.3)', padding: '0.35rem 0.75rem', borderRadius: 999, fontSize: '0.8rem', fontWeight: 600 }}>
            <span>👀 Previewing as: <strong>{activeCoordinator?.name} ({activeCoordinator?.promoCode})</strong></span>
            <button
              type="button"
              onClick={() => setDevPreviewEmail(null)}
              style={{ background: 'none', border: 'none', color: 'var(--vivid)', cursor: 'pointer', fontWeight: 700, padding: '0 0.25rem' }}
            >
              ✕ Exit
            </button>
          </div>
        )}

        <div className="coord-nav-actions">
          <button type="button" className="coord-btn-refresh" onClick={loadOrders} disabled={loading} title="Reload orders from database">
            <RefreshCw size={13} className={loading ? 'admin-spin' : ''} />
            <span>{loading ? 'Syncing…' : 'Refresh'}</span>
          </button>

          <button type="button" className="coord-btn-export" onClick={handleExportCSV} title="Download CSV report">
            <Download size={13} />
            <span>Export CSV</span>
          </button>
        </div>
      </div>

      {error && (
        <div style={{
          background: 'rgba(245, 158, 11, 0.1)',
          border: '1px solid rgba(245, 158, 11, 0.3)',
          borderRadius: 12,
          padding: '0.75rem 1.25rem',
          marginBottom: '1rem',
          display: 'flex',
          alignItems: 'center',
          gap: '0.65rem',
          fontSize: '0.825rem',
          color: '#B45309'
        }}>
          <AlertCircle size={16} />
          <span>{error}</span>
        </div>
      )}

      {/* ── Super Admin Switcher (Visible to store owners) ── */}
      {isSuperAdmin && (
        <div className="coord-admin-bar">
          <div className="coord-admin-bar-label">
            <Sparkles size={16} />
            <span>Store Admin Controls: Coordinator Switcher</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>Viewing:</span>
            <select
              className="coord-select-filter"
              value={selectedCoordinatorEmail}
              onChange={(e) => setSelectedCoordinatorEmail(e.target.value)}
            >
              <option value="ALL">🌐 All Campuses (Consolidated Master Report)</option>
              {coordinatorList.map((coord) => (
                <option key={coord.email} value={coord.email}>
                  {coord.promoCode} — {coord.name} ({coord.shortCollege})
                </option>
              ))}
            </select>
          </div>
        </div>
      )}

      {/* ── Hero Profile Header Card ── */}
      <div className="coord-hero-card">
        <div className="coord-hero-body">
          <div className="coord-profile-left">
            <div className="coord-avatar-badge">
              {activeCoordinator?.name ? activeCoordinator.name[0].toUpperCase() : 'C'}
            </div>
            <div className="coord-profile-title-group">
              <h1>
                <span>{activeCoordinator?.name || 'Campus Coordinator'}</span>
                <span className="coord-campus-tag">
                  <GraduationCap size={14} />
                  <span>{activeCoordinator?.shortCollege || 'College Partner'}</span>
                </span>
              </h1>
              <div style={{ fontSize: '0.825rem', color: '#C4B5FD', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <span>{activeCoordinator?.college}</span>
                {activeCoordinator?.phone && (
                  <>
                    <span>•</span>
                    <span>{activeCoordinator.phone}</span>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="coord-hero-right">
            {/* Promo Code Pill with Copy */}
            <div className="coord-promo-banner-pill">
              <div className="coord-promo-code-text">
                <span className="coord-promo-code-sub">Assigned Promo Code</span>
                <span className="coord-promo-code-val">{activeCoordinator?.promoCode}</span>
              </div>
              <button
                type="button"
                className={`coord-promo-copy-btn ${copiedKey === 'code' ? 'copied' : ''}`}
                onClick={() => handleCopy(activeCoordinator?.promoCode, 'code')}
                title="Copy promo code"
              >
                {copiedKey === 'code' ? <Check size={13} /> : <Copy size={13} />}
                <span>{copiedKey === 'code' ? 'Copied' : 'Copy'}</span>
              </button>
            </div>

            {/* 5% Commission Rate Badge */}
            <div className="coord-rate-badge">
              <span className="coord-rate-label">Coordinator Payout</span>
              <span className="coord-rate-num">5% per order</span>
            </div>
          </div>
        </div>
      </div>

      {/* ── KPI Metrics Grid ── */}
      <div className="coord-stats-grid">
        {/* Total Commission Earned (5%) */}
        <div className="coord-stat-card card-earning">
          <div className="coord-stat-header">
            <div className="coord-stat-icon-wrap">
              <DollarSign size={20} />
            </div>
            <span className="coord-stat-pill">5% Commission</span>
          </div>
          <div className="coord-stat-value">{formatINR(metrics.totalCommission)}</div>
          <div className="coord-stat-label">Total Coordinator Earnings Due</div>
        </div>

        {/* Total Campus Orders */}
        <div className="coord-stat-card">
          <div className="coord-stat-header">
            <div className="coord-stat-icon-wrap">
              <Package size={20} />
            </div>
            <span className="coord-stat-pill">Promo Orders</span>
          </div>
          <div className="coord-stat-value">{metrics.orderCount}</div>
          <div className="coord-stat-label">Orders Placed with {activeCoordinator?.promoCode}</div>
        </div>

        {/* Gross Campus Spend */}
        <div className="coord-stat-card">
          <div className="coord-stat-header">
            <div className="coord-stat-icon-wrap">
              <ShoppingBag size={20} />
            </div>
            <span className="coord-stat-pill">Gross Sales</span>
          </div>
          <div className="coord-stat-value">{formatINR(metrics.grossTotal)}</div>
          <div className="coord-stat-label">Net Paid: {formatINR(metrics.netTotal)}</div>
        </div>

        {/* Total Components Moved */}
        <div className="coord-stat-card">
          <div className="coord-stat-header">
            <div className="coord-stat-icon-wrap">
              <TrendingUp size={20} />
            </div>
            <span className="coord-stat-pill">Components</span>
          </div>
          <div className="coord-stat-value">{metrics.unitsCount}</div>
          <div className="coord-stat-label">Hardware Units Delivered</div>
        </div>
      </div>

      {/* ── WhatsApp Campus Marketing Box ── */}
      <div className="coord-toolkit-box">
        <div className="coord-toolkit-info">
          <div className="coord-toolkit-icon">
            <MessageSquare size={20} />
          </div>
          <div className="coord-toolkit-text">
            <h3>College WhatsApp Broadcast Toolkit</h3>
            <p>
              Share your promo broadcast on your college robotics clubs, tech fests, and student groups. Students get 10% off and you earn 5% commission on every order!
            </p>
          </div>
        </div>

        <button
          type="button"
          className="coord-toolkit-btn"
          onClick={() => handleCopy(shareMessage, 'share-msg')}
          title="Copy ready-to-send WhatsApp promo message"
        >
          {copiedKey === 'share-msg' ? <Check size={16} /> : <Copy size={16} />}
          <span>{copiedKey === 'share-msg' ? 'Copied Message!' : 'Copy WhatsApp Message'}</span>
        </button>
      </div>

      {/* ── Main Orders & Deliveries Section ── */}
      <div className="coord-section-card">
        <div className="coord-section-header">
          <div className="coord-section-title-wrap">
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.75rem', flexWrap: 'wrap' }}>
              <h2>Campus Deliveries & Commission Ledger</h2>
              <button
                type="button"
                className="coord-btn-refresh"
                onClick={() => setShowLedger((prev) => !prev)}
                style={{
                  fontSize: '0.78rem',
                  padding: '0.35rem 0.75rem',
                  borderRadius: 999,
                  background: showLedger ? 'rgba(124, 58, 237, 0.12)' : 'var(--vivid)',
                  color: showLedger ? 'var(--vivid)' : '#ffffff',
                  border: '1px solid rgba(124, 58, 237, 0.3)',
                  cursor: 'pointer',
                  fontWeight: 600,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '0.4rem',
                }}
              >
                <span>{showLedger ? '▼ Hide Ledger' : '▶ Show Ledger'}</span>
                <span style={{ fontSize: '0.7rem', opacity: 0.85 }}>({filteredOrders.length} orders)</span>
              </button>
            </div>
            <p>
              Detailed breakdown of deliveries, student payments, and your 5% coordinator commission for promo code{' '}
              <strong>{activeCoordinator?.promoCode}</strong>.
            </p>
          </div>

          {showLedger && (
            <div className="coord-view-toggle" role="group" aria-label="Order layout">
              <button
                type="button"
                className={`coord-view-btn ${orderView === 'table' ? 'active' : ''}`}
                onClick={() => setOrderView('table')}
                title="Horizontal table view"
                aria-pressed={orderView === 'table'}
              >
                <Table2 size={15} />
              </button>
              <button
                type="button"
                className={`coord-view-btn ${orderView === 'cards' ? 'active' : ''}`}
                onClick={() => setOrderView('cards')}
                title="Vertical column view"
                aria-pressed={orderView === 'cards'}
              >
                <LayoutList size={15} />
              </button>
            </div>
          )}

          {/* Demonstration Sample Data Toggle (if no live orders yet) */}
          {showLedger && orders.length === 0 && (
            <button
              type="button"
              className="coord-btn-refresh"
              onClick={() => setShowSampleData((prev) => !prev)}
              style={{ fontSize: '0.75rem' }}
            >
              <Info size={13} />
              <span>{showSampleData ? 'Hide Demo Orders' : 'Preview Demo Orders'}</span>
            </button>
          )}
        </div>

        {showLedger && (
          <>
            {/* Filter & Search Bar */}
        <div className="coord-filters-bar">
          <div className="coord-search-input-wrap">
            <Search size={14} className="coord-search-icon" />
            <input
              type="text"
              className="coord-search-input"
              placeholder={
                redactPii
                  ? 'Search by Order ID, student name or component...'
                  : 'Search by Order ID, student name, phone or component...'
              }
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>

          <select
            className="coord-filter-select"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
          >
            <option value="ALL">All Statuses</option>
            <option value="confirmed">Confirmed & Active</option>
            <option value="delivered">Delivered</option>
            <option value="pending">Awaiting Confirmation</option>
          </select>

          <select
            className="coord-filter-select"
            value={dateFilter}
            onChange={(e) => handleDateFilterChange(e.target.value)}
            aria-label="Filter orders by date"
          >
            <option value="ALL">All Time</option>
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
              className="coord-filter-date"
              value={customDate}
              onChange={(e) => setCustomDate(e.target.value)}
              aria-label="Choose calendar date"
            />
          )}

          {dateFilter === 'RANGE' && (
            <div className="coord-date-range-inputs">
              <input
                type="date"
                className="coord-filter-date"
                value={dateFrom}
                onChange={(e) => setDateFrom(e.target.value)}
                aria-label="From date"
                title="From date"
              />
              <span className="coord-date-range-sep">to</span>
              <input
                type="date"
                className="coord-filter-date"
                value={dateTo}
                onChange={(e) => setDateTo(e.target.value)}
                aria-label="To date"
                title="To date"
              />
            </div>
          )}

          <button
            type="button"
            className={`coord-group-date-btn ${groupByDate ? 'active' : ''}`}
            onClick={() => setGroupByDate((v) => !v)}
            aria-pressed={groupByDate}
            title="Separate bills and orders into daily date groups"
          >
            <CalendarDays size={14} />
            <span>Group by Date</span>
          </button>
        </div>

        {/* Period Price Summary Bar */}
        <div className="coord-period-summary" aria-live="polite">
          <div className="coord-period-left">
            <CalendarDays size={14} />
            <span className="coord-period-label">
              {formatDateFilterLabel(dateFilter, customDate, dateFrom, dateTo)}
            </span>
            <span className="coord-period-count">
              · {metrics.orderCount} {metrics.orderCount === 1 ? 'order' : 'orders'}
            </span>
          </div>
          <div className="coord-period-right">
            <span>Gross: <strong>{formatINR(metrics.grossTotal)}</strong></span>
            <span>Net Paid: <strong>{formatINR(metrics.netTotal)}</strong></span>
            <span className="coord-period-comm">Commission: <strong>{formatINR(metrics.totalCommission)}</strong></span>
            {(dateFilter !== 'ALL' || statusFilter !== 'ALL' || searchQuery.trim()) && (
              <button
                type="button"
                className="coord-period-reset"
                onClick={() => {
                  setDateFilter('ALL');
                  setStatusFilter('ALL');
                  setSearchQuery('');
                }}
              >
                Reset
              </button>
            )}
          </div>
        </div>

        {/* Deliveries */}
        {filteredOrders.length > 0 ? (
          orderView === 'cards' ? (
            <div className="coord-order-groups">
              {displayGroups.map((group) => (
                <Fragment key={`coord-card-grp-${group.key}`}>
                  {group.label && (
                    <div className="coord-date-group-header">
                      <span className="coord-date-group-title">
                        <CalendarDays size={14} /> {group.label}
                      </span>
                      <span className="coord-date-group-meta">
                        {group.orders.length} {group.orders.length === 1 ? 'order' : 'orders'} · {formatINR(group.total)}
                      </span>
                    </div>
                  )}
                  <div className="coord-order-cards">
                    {group.orders.map((ord) => {
                const paid = Number(ord.grandTotal) || 0;
                const comm = calculateCommission(paid, 0.05);
                const st = STATUS_MAP[ord.status] || { label: ord.status || 'Placed', tone: 'pending' };
                const itemCount = Array.isArray(ord.items)
                  ? ord.items.reduce((s, it) => s + (Number(it.qty) || 0), 0)
                  : 0;
                return (
                  <article key={ord.id || ord.reference} className="coord-order-card">
                    <header className="coc-head">
                      <div className="coc-ref">
                        <span className="coc-ref-id">{ord.reference || ord.id?.slice(0, 8)}</span>
                        {ord.isFlagged && <span className="coc-flag">🚩 FLAGGED</span>}
                        {ord.accessGranted && <span className="coc-granted">🔓 Granted</span>}
                      </div>
                      <span className={`coord-status-badge ${st.tone}`}>{st.label}</span>
                    </header>
                    <div className="coc-date">
                      {formatWhen(ord.createdAt)} · 🏷️ {ord.promoCode || 'NOCODE'}
                      {isPaid(ord) && <span className="coc-paid">PAID ✓</span>}
                    </div>

                    <div className="coc-grid">
                      <div className="coc-block">
                        <span className="coc-label">Student</span>
                        <span className="coc-strong">{ord.customerName || 'Student Maker'}</span>
                        {!redactPii && ord.customerMobile && (
                          <a
                            className="coord-wa-link"
                            href={`https://wa.me/91${ord.customerMobile.replace(/\D/g, '')}`}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            <PhoneCall size={11} /> {ord.customerMobile}
                          </a>
                        )}
                        {!redactPii && ord.customerEmail && <span className="coc-sub">{ord.customerEmail}</span>}
                        {(redactPii ? ord.customerCollege : ord.customerLocation || ord.customerCollege) && (
                          <span className="coord-delivery-pill">
                            <MapPin size={11} />{' '}
                            {redactPii ? ord.customerCollege : ord.customerLocation || ord.customerCollege}
                          </span>
                        )}
                      </div>
                      <div className="coc-block">
                        <span className="coc-label">Components</span>
                        <span className="coc-strong">
                          {itemCount} {itemCount === 1 ? 'part' : 'parts'} ({ord.items?.length || 0} items)
                        </span>
                        <span className="coc-items">
                          {ord.items?.map((i) => `${i.name} (x${i.qty})`).join(', ') || 'No item details'}
                        </span>
                      </div>
                      <div className="coc-block">
                        <span className="coc-label">Payment</span>
                        <span className="coc-strong">{formatINR(paid)}</span>
                        {ord.discount > 0 && <span className="coc-sub">Saved -{formatINR(ord.discount)}</span>}
                        <span className="coc-comm">
                          +{formatINR(comm)} <small>5.0% payout</small>
                        </span>
                      </div>
                    </div>

                    <footer className="coc-actions">
                      <button
                        type="button"
                        className="coord-btn-refresh"
                        onClick={() => setSelectedOrder(ord)}
                      >
                        View Bill
                      </button>
                      {canManage && (
                        <>
                          <button
                            type="button"
                            onClick={(e) => handleMarkPaymentReceived(ord, e)}
                            disabled={adminActionLoading}
                            title={isPaid(ord) ? 'Payment Verified (Click to revert)' : 'Mark Payment Received'}
                            className="coc-icon-btn"
                            style={{
                              color: isPaid(ord) ? '#047857' : '#6B7280',
                            }}
                          >
                            <CheckCircle2 size={15} />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => handleToggleFlag(ord, e)}
                            disabled={adminActionLoading}
                            title={ord.isFlagged ? 'Flagged (Click to unflag)' : 'Flag this purchase'}
                            className="coc-icon-btn"
                            style={{ color: ord.isFlagged ? '#DC2626' : '#6B7280' }}
                          >
                            <Flag size={15} fill={ord.isFlagged ? '#DC2626' : 'none'} />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleToggleAccess(ord)}
                            disabled={adminActionLoading}
                            title={ord.accessGranted ? 'Revoke coordinator access (hide this order)' : 'Grant coordinator access (show this order)'}
                            className={`coc-icon-btn ${ord.accessGranted ? 'is-on' : ''}`}
                            style={{ color: ord.accessGranted ? '#059669' : '#6B7280' }}
                          >
                            {ord.accessGranted ? <Unlock size={15} /> : <Lock size={15} />}
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteConfirmOrder(ord)}
                            disabled={adminActionLoading}
                            title="Delete Order Permanently"
                            className="coc-icon-btn danger"
                          >
                            <Trash2 size={15} />
                          </button>
                        </>
                      )}
                    </footer>
                  </article>
                );
              })}
                  </div>
                </Fragment>
              ))}
            </div>
          ) : (
          <div className="coord-table-wrap">
            <table className="coord-table">
              <thead>
                <tr>
                  <th>Order Ref & Date</th>
                  <th>Student & Delivery Destination</th>
                  <th>Components Ordered</th>
                  <th>Total Payment</th>
                  <th>Coordinator Commission (5%)</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {displayGroups.map((group) => (
                  <Fragment key={`coord-tbl-grp-${group.key}`}>
                    {group.label && (
                      <tr className="coord-date-group-row">
                        <td colSpan={7}>
                          <div className="coord-date-group-row-inner">
                            <span className="coord-date-group-title">
                              <CalendarDays size={13} /> {group.label}
                            </span>
                            <span className="coord-date-group-meta">
                              {group.orders.length} {group.orders.length === 1 ? 'order' : 'orders'} · {formatINR(group.total)}
                            </span>
                          </div>
                        </td>
                      </tr>
                    )}
                    {group.orders.map((ord) => {
                  const paid = Number(ord.grandTotal) || 0;
                  const comm = calculateCommission(paid, 0.05);
                  const st = STATUS_MAP[ord.status] || { label: ord.status || 'Placed', tone: 'pending' };
                  const itemCount = Array.isArray(ord.items)
                    ? ord.items.reduce((s, it) => s + (Number(it.qty) || 0), 0)
                    : 0;

                  return (
                    <tr key={ord.id || ord.reference}>
                      {/* Ref & Date */}
                      <td>
                        <div className="coord-ref-cell">
                          {ord.reference || ord.id?.slice(0, 8)}
                          {ord.isFlagged && (
                            <span style={{
                              background: '#FEE2E2',
                              color: '#DC2626',
                              fontSize: '0.625rem',
                              fontWeight: 800,
                              padding: '2px 6px',
                              borderRadius: 4,
                              marginLeft: '0.35rem',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '2px',
                            }}>
                              🚩 FLAGGED
                            </span>
                          )}
                        </div>
                        <div className="coord-date-sub">{formatWhen(ord.createdAt)}</div>
                        <div style={{ marginTop: '0.2rem', display: 'flex', gap: '0.35rem', alignItems: 'center', flexWrap: 'wrap' }}>
<span className="coord-promo-code-sub" style={{ fontSize: '0.65rem' }}>
                              🏷️ {ord.promoCode || 'NOCODE'}
                          </span>
                          {isPaid(ord) && (
                            <span style={{
                              background: 'rgba(16, 185, 129, 0.15)',
                              color: '#059669',
                              fontSize: '0.625rem',
                              fontWeight: 700,
                              padding: '1px 5px',
                              borderRadius: 4,
                            }}>
                              PAID ✓
                            </span>
                          )}
                          {canManage && (
                            <span
                              style={{
                                background: ord.accessGranted ? 'rgba(16, 185, 129, 0.15)' : 'rgba(107, 114, 128, 0.12)',
                                color: ord.accessGranted ? '#059669' : '#6B7280',
                                fontSize: '0.625rem',
                                fontWeight: 700,
                                padding: '1px 5px',
                                borderRadius: 4,
                              }}
                              title={ord.accessGranted ? 'Coordinators can see this order' : 'Hidden from coordinators until granted'}
                            >
                              {ord.accessGranted ? '🔓 GRANTED' : '🔒 HIDDEN'}
                            </span>
                          )}
                        </div>
                      </td>

                      {/* Student & Delivery info */}
                      <td>
                        <div className="coord-student-cell">
                          <span className="coord-student-name">{ord.customerName || 'Student Maker'}</span>
                          {!redactPii && (
                            <div className="coord-student-details">
                              {ord.customerMobile && (
                                <a
                                  href={`https://wa.me/91${ord.customerMobile.replace(/\D/g, '')}`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="coord-wa-link"
                                  title="Chat with student on WhatsApp"
                                >
                                  <PhoneCall size={11} />
                                  <span>{ord.customerMobile}</span>
                                </a>
                              )}
                              {ord.customerEmail && <span>• {ord.customerEmail}</span>}
                            </div>
                          )}
                          {(redactPii ? ord.customerCollege : ord.customerLocation || ord.customerCollege) && (
                            <div className="coord-delivery-pill">
                              <MapPin size={11} />
                              <span>
                                {redactPii ? ord.customerCollege : ord.customerLocation || ord.customerCollege}
                              </span>
                            </div>
                          )}
                        </div>
                      </td>

                      {/* Components */}
                      <td className="coord-items-cell">
                        <div className="coord-items-summary">
                          <Package size={13} color="var(--royal)" />
                          <span>
                            {itemCount} {itemCount === 1 ? 'part' : 'parts'} ({ord.items?.length || 0} items)
                          </span>
                        </div>
                        <div className="coord-items-list" title={ord.items?.map((i) => `${i.name} (x${i.qty})`).join(', ')}>
                          {ord.items?.map((i) => `${i.name} (x${i.qty})`).join(', ') || 'No item details'}
                        </div>
                      </td>

                      {/* Payment Total */}
                      <td className="coord-amt-cell">
                        <div>{formatINR(paid)}</div>
                        {ord.discount > 0 && (
                          <div className="coord-amt-sub">Saved -{formatINR(ord.discount)}</div>
                        )}
                      </td>

                      {/* 5% Commission */}
                      <td className="coord-comm-cell">
                        <div className="coord-comm-badge">
                          <span className="coord-comm-val">+{formatINR(comm)}</span>
                          <span className="coord-comm-sub">5.0% Payout</span>
                        </div>
                      </td>

                      {/* Status */}
                      <td>
                        <span className={`coord-status-badge ${st.tone}`}>{st.label}</span>
                      </td>

                      {/* Actions */}
                      <td>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', flexWrap: 'wrap' }}>
                          <button
                            type="button"
                            className="coord-btn-refresh"
                            style={{ padding: '0.35rem 0.65rem', fontSize: '0.75rem' }}
                            onClick={() => setSelectedOrder(ord)}
                          >
                            View Bill
                          </button>
                          {canManage && (
                            <>
                              <button
                                type="button"
                                onClick={(e) => handleMarkPaymentReceived(ord, e)}
                                disabled={adminActionLoading}
                                title={isPaid(ord) ? 'Payment Verified (Click to revert)' : 'Mark Payment Received'}
                                style={{
                                  background: isPaid(ord) ? 'rgba(16, 185, 129, 0.15)' : 'rgba(0,0,0,0.05)',
                                  border: isPaid(ord) ? '1px solid #10B981' : '1px solid rgba(0,0,0,0.15)',
                                  color: isPaid(ord) ? '#047857' : '#6B7280',
                                  borderRadius: 6,
                                  padding: '0.35rem',
                                  cursor: 'pointer',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                }}
                              >
                                <CheckCircle2 size={13} />
                              </button>
                              <button
                                type="button"
                                onClick={(e) => handleToggleFlag(ord, e)}
                                disabled={adminActionLoading}
                                title={ord.isFlagged ? 'Flagged (Click to unflag)' : 'Flag this purchase'}
                                style={{
                                  background: ord.isFlagged ? 'rgba(239, 68, 68, 0.15)' : 'rgba(0,0,0,0.05)',
                                  border: ord.isFlagged ? '1px solid #EF4444' : '1px solid rgba(0,0,0,0.15)',
                                  color: ord.isFlagged ? '#DC2626' : '#6B7280',
                                  borderRadius: 6,
                                  padding: '0.35rem',
                                  cursor: 'pointer',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                }}
                              >
                                <Flag size={13} fill={ord.isFlagged ? '#DC2626' : 'none'} />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleToggleAccess(ord)}
                                disabled={adminActionLoading}
                                title={ord.accessGranted ? 'Revoke coordinator access (hide this order)' : 'Grant coordinator access (show this order)'}
                                style={{
                                  background: ord.accessGranted ? 'rgba(16, 185, 129, 0.15)' : 'rgba(0,0,0,0.05)',
                                  border: ord.accessGranted ? '1px solid #10B981' : '1px solid rgba(0,0,0,0.15)',
                                  color: ord.accessGranted ? '#059669' : '#6B7280',
                                  borderRadius: 6,
                                  padding: '0.35rem',
                                  cursor: 'pointer',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                }}
                              >
                                {ord.accessGranted ? <Unlock size={13} /> : <Lock size={13} />}
                              </button>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setDeleteConfirmOrder(ord);
                                }}
                                disabled={adminActionLoading}
                                title="Delete Order Permanently"
                                style={{
                                  background: 'rgba(239, 68, 68, 0.08)',
                                  border: '1px solid rgba(239, 68, 68, 0.2)',
                                  color: '#DC2626',
                                  borderRadius: 6,
                                  padding: '0.35rem',
                                  cursor: 'pointer',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                }}
                              >
                                <Trash2 size={13} />
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
          )
        ) : (
          <div className="coord-empty-state">
            <div className="coord-empty-icon">
              <ShoppingBag size={28} />
            </div>
            <h3>No Orders Placed with {activeCoordinator?.promoCode} Yet</h3>
            <p>
              Orders placed by students using your promo code will automatically appear here with customer delivery details and your 5% commission.
            </p>
            <button
              type="button"
              className="coord-promo-copy-btn"
              onClick={() => handleCopy(shareMessage, 'empty-share')}
              style={{ display: 'inline-flex', margin: '0 auto' }}
            >
              {copiedKey === 'empty-share' ? <Check size={14} /> : <Copy size={14} />}
              <span>{copiedKey === 'empty-share' ? 'Copied Share Message!' : 'Copy College WhatsApp Broadcast'}</span>
            </button>
          </div>
        )}
          </>
        )}
      </div>

      {/* ── Order Detail Modal / Receipt Slip ── */}
      {selectedOrder && (
        <div className="coord-modal-backdrop" onClick={() => setSelectedOrder(null)}>
          <div className="coord-modal-box" onClick={(e) => e.stopPropagation()}>
            <div className="coord-modal-header">
              <h3 className="coord-modal-title">
                Delivery & Bill · {selectedOrder.reference || selectedOrder.id}
              </h3>
              <button type="button" className="coord-modal-close" onClick={() => setSelectedOrder(null)}>
                <X size={18} />
              </button>
            </div>

            <div className="coord-modal-body">
              {/* Admin Order Management Bar (Faheem / Super Admin) */}
              {canManage && (
                <div style={{
                  background: 'linear-gradient(135deg, #1F172E 0%, #2A1744 100%)',
                  color: '#FFF',
                  padding: '1rem',
                  borderRadius: 12,
                  marginBottom: '1.25rem',
                  border: '1px solid rgba(167, 139, 250, 0.35)',
                  boxShadow: '0 4px 14px rgba(0,0,0,0.15)',
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.75rem' }}>
                    <div style={{ fontSize: '0.825rem', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '0.45rem', color: '#E9D5FF' }}>
                      <ShieldCheck size={16} color="#A78BFA" />
                      <span>Admin Order Controls · In-Person Desk (Faheem)</span>
                    </div>
                    {adminActionLoading && <span style={{ fontSize: '0.75rem', color: '#A78BFA' }}>Saving changes…</span>}
                  </div>

                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.55rem', alignItems: 'center' }}>
                    {/* Mark Payment Received */}
                    <button
                      type="button"
                      onClick={() => handleMarkPaymentReceived(selectedOrder)}
                      disabled={adminActionLoading}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '0.4rem',
                        background: isPaid(selectedOrder) ? '#059669' : 'rgba(255,255,255,0.12)',
                        color: '#FFF',
                        border: '1px solid ' + (isPaid(selectedOrder) ? '#10B981' : 'rgba(255,255,255,0.2)'),
                        borderRadius: 8,
                        padding: '0.45rem 0.8rem',
                        fontSize: '0.775rem',
                        fontWeight: 600,
                        cursor: 'pointer',
                        transition: 'all 0.15s ease',
                      }}
                    >
                      <CheckCircle2 size={14} />
                      <span>{isPaid(selectedOrder) ? 'Payment Verified ✓' : 'Mark Payment Received'}</span>
                    </button>

                    {/* Flag / Unflag */}
                    <button
                      type="button"
                      onClick={() => handleToggleFlag(selectedOrder)}
                      disabled={adminActionLoading}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '0.4rem',
                        background: selectedOrder.isFlagged ? '#DC2626' : 'rgba(255,255,255,0.12)',
                        color: '#FFF',
                        border: '1px solid ' + (selectedOrder.isFlagged ? '#EF4444' : 'rgba(255,255,255,0.2)'),
                        borderRadius: 8,
                        padding: '0.45rem 0.8rem',
                        fontSize: '0.775rem',
                        fontWeight: 600,
                        cursor: 'pointer',
                        transition: 'all 0.15s ease',
                      }}
                    >
                      <Flag size={14} fill={selectedOrder.isFlagged ? '#FFF' : 'none'} />
                      <span>{selectedOrder.isFlagged ? 'Flagged 🚩 (Click to unflag)' : 'Flag Purchase'}</span>
                    </button>

                    {/* Grant / Revoke Coordinator Access */}
                    <button
                      type="button"
                      onClick={() => handleToggleAccess(selectedOrder)}
                      disabled={adminActionLoading}
                      title={selectedOrder.accessGranted ? 'Coordinators can see this order' : 'Hidden from coordinators until granted'}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '0.4rem',
                        background: selectedOrder.accessGranted ? '#059669' : 'rgba(255,255,255,0.12)',
                        color: '#FFF',
                        border: '1px solid ' + (selectedOrder.accessGranted ? '#10B981' : 'rgba(255,255,255,0.2)'),
                        borderRadius: 8,
                        padding: '0.45rem 0.8rem',
                        fontSize: '0.775rem',
                        fontWeight: 600,
                        cursor: 'pointer',
                        transition: 'all 0.15s ease',
                      }}
                    >
                      {selectedOrder.accessGranted ? <Unlock size={14} /> : <Lock size={14} />}
                      <span>
                        {selectedOrder.accessGranted ? 'Coordinator Access: On ✓' : 'Grant Coordinator Access'}
                      </span>
                    </button>

                    {/* Change Order Status */}
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', marginLeft: 'auto' }}>
                      <span style={{ fontSize: '0.75rem', color: '#DDD6FE' }}>Status:</span>
                      <select
                        value={selectedOrder.status || 'pending_whatsapp'}
                        onChange={(e) => handleChangeOrderStatus(selectedOrder, e.target.value)}
                        disabled={adminActionLoading}
                        style={{
                          background: '#3B1869',
                          color: '#FFF',
                          border: '1px solid #7C3AED',
                          borderRadius: 6,
                          padding: '0.4rem 0.6rem',
                          fontSize: '0.775rem',
                          fontWeight: 600,
                          cursor: 'pointer',
                        }}
                      >
                        <option value="pending_whatsapp">Awaiting Confirmation</option>
                        <option value="confirmed">Confirmed</option>
                        <option value="dispatched">Dispatched</option>
                        <option value="delivered">Delivered</option>
                        <option value="cancelled">Cancelled</option>
                      </select>
                    </div>

                    {/* Remove Order */}
                    <button
                      type="button"
                      onClick={() => setDeleteConfirmOrder(selectedOrder)}
                      disabled={adminActionLoading}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '0.35rem',
                        background: 'rgba(239, 68, 68, 0.2)',
                        color: '#FCA5A5',
                        border: '1px solid rgba(239, 68, 68, 0.4)',
                        borderRadius: 8,
                        padding: '0.45rem 0.75rem',
                        fontSize: '0.775rem',
                        fontWeight: 600,
                        cursor: 'pointer',
                      }}
                    >
                      <Trash2 size={13} />
                      <span>Remove Order</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Customer Details Box */}
              <div style={{ background: 'var(--soft-white, #F5F2F8)', padding: '1rem', borderRadius: 12, marginBottom: '1.25rem' }}>
                <div style={{ fontWeight: 700, marginBottom: '0.4rem', color: 'var(--text-main)' }}>
                  {selectedOrder.customerName || 'Student Maker'}
                </div>
                <div style={{ fontSize: '0.825rem', color: 'var(--text-muted)', lineHeight: 1.5 }}>
                  {redactPii ? (
                    <div>🏫 {selectedOrder.customerCollege || activeCoordinator?.college}</div>
                  ) : (
                    <>
                      <div>📞 {selectedOrder.customerMobile || 'Not provided'}</div>
                      <div>✉️ {selectedOrder.customerEmail || 'Not provided'}</div>
                      <div>🏫 {selectedOrder.customerCollege || activeCoordinator?.college}</div>
                      <div>📍 Location: {selectedOrder.customerLocation || selectedOrder.customerAddress || 'Campus drop'}</div>
                    </>
                  )}
                </div>
              </div>


              <div style={{ marginBottom: '1.25rem' }}>
                <h4 style={{ fontSize: '0.85rem', fontWeight: 700, margin: '0 0 0.6rem 0' }}>Components Breakdown</h4>
                <div style={{ border: '1px solid rgba(0,0,0,0.08)', borderRadius: 10, overflow: 'hidden' }}>
                  {selectedOrder.items?.map((it, idx) => (
                    <div
                      key={idx}
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        padding: '0.65rem 0.85rem',
                        borderBottom: idx < selectedOrder.items.length - 1 ? '1px solid rgba(0,0,0,0.06)' : 'none',
                        fontSize: '0.825rem',
                      }}
                    >
                      <div>
                        <div style={{ fontWeight: 600 }}>{it.name}</div>
                        <div style={{ fontSize: '0.725rem', color: 'var(--text-muted)' }}>
                          Qty: {it.qty} × {formatINR(Number(it.price ?? it.unitPrice) || 0)}
                        </div>
                      </div>
                      <div style={{ fontWeight: 700 }}>
                        {formatINR((Number(it.qty) || 1) * (Number(it.price ?? it.unitPrice) || 0))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Payment & Commission Summary */}
              <div style={{ borderTop: '1px dashed rgba(0,0,0,0.15)', paddingTop: '1rem' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem', marginBottom: '0.35rem' }}>
                  <span style={{ color: 'var(--text-muted)' }}>Subtotal:</span>
                  <span>
                    {formatINR(
                      Number(selectedOrder.subtotal) ||
                        (selectedOrder.items || []).reduce(
                          (s, it) => s + (Number(it.qty) || 1) * (Number(it.price ?? it.unitPrice) || 0),
                          0
                        )
                    )}
                  </span>
                </div>
                {selectedOrder.discount > 0 && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem', marginBottom: '0.35rem', color: '#059669' }}>
                    <span>Promo Discount (10%):</span>
                    <span>−{formatINR(selectedOrder.discount)}</span>
                  </div>
                )}
                {selectedOrder.deliveryFee !== undefined && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem', marginBottom: '0.35rem' }}>
                    <span style={{ color: 'var(--text-muted)' }}>Delivery Fee:</span>
                    <span>{selectedOrder.deliveryFee > 0 ? formatINR(selectedOrder.deliveryFee) : 'FREE'}</span>
                  </div>
                )}
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '1.05rem', fontWeight: 800, margin: '0.6rem 0', color: 'var(--text-main)' }}>
                  <span>Total Paid by Student:</span>
                  <span>{formatINR(selectedOrder.grandTotal)}</span>
                </div>

                {/* 5% Commission Calculation Box */}
                <div
                  style={{
                    background: 'rgba(16, 185, 129, 0.1)',
                    border: '1px solid rgba(16, 185, 129, 0.25)',
                    borderRadius: 10,
                    padding: '0.85rem',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    marginTop: '0.85rem',
                  }}
                >
                  <div>
                    <div style={{ fontSize: '0.75rem', fontWeight: 700, color: '#059669', textTransform: 'uppercase' }}>
                      Coordinator Payout (5%)
                    </div>
                    <div style={{ fontSize: '0.725rem', color: 'var(--text-muted)' }}>
                      5% of {formatINR(selectedOrder.grandTotal)}
                    </div>
                  </div>
                  <div style={{ fontSize: '1.25rem', fontWeight: 800, color: '#047857' }}>
                    +{formatINR(calculateCommission(selectedOrder.grandTotal, 0.05))}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── Admin Delete Order Confirmation Modal ── */}
      {deleteConfirmOrder && (
        <div className="coord-modal-backdrop" onClick={() => setDeleteConfirmOrder(null)} style={{ zIndex: 100000 }}>
          <div className="coord-modal-box" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 440, padding: '1.75rem' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '1rem', color: '#DC2626' }}>
              <AlertCircle size={28} />
              <h3 style={{ margin: 0, fontSize: '1.1rem', fontWeight: 800, color: 'var(--text-main, #100D14)' }}>Delete Order Permanently?</h3>
            </div>
            <p style={{ fontSize: '0.875rem', color: 'var(--text-muted, #6B6478)', lineHeight: 1.5, marginBottom: '1.25rem' }}>
              Are you sure you want to permanently delete order <strong>{deleteConfirmOrder.reference || deleteConfirmOrder.id}</strong> placed by <strong>{deleteConfirmOrder.customerName || 'Student'}</strong>?
              <br /><br />
              This action permanently removes the record from Firestore and cannot be undone.
            </p>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem' }}>
              <button
                type="button"
                className="coord-btn-back"
                onClick={() => setDeleteConfirmOrder(null)}
                disabled={adminActionLoading}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => handleDeleteOrder(deleteConfirmOrder)}
                disabled={adminActionLoading}
                style={{
                  background: '#DC2626',
                  color: '#FFF',
                  border: 'none',
                  borderRadius: 999,
                  padding: '0.55rem 1.25rem',
                  fontSize: '0.85rem',
                  fontWeight: 700,
                  cursor: 'pointer',
                  boxShadow: '0 4px 12px rgba(220, 38, 38, 0.25)',
                }}
              >
                {adminActionLoading ? 'Deleting…' : 'Yes, Delete Order'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Admin Feedback Toast Notification ── */}
      {adminFeedback && (
        <div style={{
          position: 'fixed',
          bottom: '1.5rem',
          right: '1.5rem',
          background: '#1F172E',
          color: '#FFF',
          border: '1px solid #7C3AED',
          borderRadius: 12,
          padding: '0.75rem 1.25rem',
          boxShadow: '0 8px 24px rgba(0,0,0,0.3)',
          zIndex: 99999,
          fontSize: '0.85rem',
          fontWeight: 600,
          display: 'flex',
          alignItems: 'center',
          gap: '0.5rem',
        }}>
          <Sparkles size={16} color="#A78BFA" />
          <span>{adminFeedback}</span>
        </div>
      )}
    </div>
  );
}
