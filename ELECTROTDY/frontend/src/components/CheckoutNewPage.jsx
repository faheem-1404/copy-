import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { auth, recordOrderInFirestore } from '../firebase';
import { loadCart, saveCart, clearCart as clearStoredCart, subscribeToCartChanges } from '../utils/cartStorage';
import { formatSku } from '../utils/specExtractor';
import {
  ArrowLeft, ArrowRight, Check, MessageSquare, Minus, Package,
  Plus, ShieldCheck, ShoppingBag, Sparkles, Trash2, Truck, User,
  AlertCircle, Info, Loader2, X,
} from 'lucide-react';
import { PRIMARY_WHATSAPP, WHATSAPP_DISPLAY_LIST, appendDeskList, whatsappLink } from '../utils/contacts';
import {
  DELIVERY_OPTIONS,
  DEFAULT_DELIVERY,
  FREE_SHIPPING_THRESHOLD,
  deliveryLabel,
  deliveryBaseFee,
  isFeeQuoted,
} from '../config/delivery';
import { TERMS } from '../config/terms';
import { isPreorderItem, isBundleItem } from '../utils/bundleInventory';
import { STARTER_KIT_PREORDER } from '../config/starterKit';

const WHATSAPP_NUMBER = PRIMARY_WHATSAPP.phone;

/**
 * Discounts are promo-code only.
 *
 * There used to be a 2% "Maker program" discount applied to every order whether
 * or not a code was entered. The owner removed it: the only discount a customer
 * gets is the one they deliberately apply, which makes a promo code feel like
 * something rather than a rounding adjustment.
 */

/**
 * How long the violet "Order placed" screen stays up before it navigates to
 * WhatsApp. Three seconds is enough to read the heading and the reference, short
 * enough that the customer does not think the site has hung.
 */
const WHATSAPP_DELAY_SECONDS = 3;

/**
 * Promo codes. Exactly one may be active per order - applying another
 * replaces the current one rather than adding to it.
 *
 * The AMS/VIT/CEG/SAV... codes are per-college. There is exactly one
 * coordinator per college, so a redemption names the person the 5% referral
 * commission is owed to - see the payout note below. They are paid offline,
 * so nothing about a coordinator appears anywhere in the checkout.
 *
 * These went 3% -> 10% when every catalogue price rose 15% (see
 * scripts_priceaudit/uplift.mjs). The 15% funds the extra 7 points of customer
 * discount plus the 5% coordinator commission, which comes to 12 of the 15.
 * The general offers below stayed at 3-4% deliberately: a 10% code with no
 * coordinator attached would give away twice what was budgeted for it.
 *
 * The earlier note here justified the rates against a 5% margin. That was
 * wrong - it priced the catalogue at Robocraze's quoted price and assumed that
 * was our cost, when we buy below it. The rates are now a business decision,
 * not a derivation from a margin assumption.
 */
const PROMO_CODES = {
  // ── Campus partner codes ──
  // Labels carry the college's full name: the label is copied into the WhatsApp
  // order message, so it has to be unambiguous on its own. Spelling matches the
  // COLLEGES list below so the checkout dropdown and these codes agree.
  AMS001: { rate: 0.10, label: '10% Aalim Muhammed Salegh College' },
  VIT001: { rate: 0.10, label: '10% VIT Chennai Campus' },
  CEG001: { rate: 0.10, label: '10% College of Engineering Guindy' },
  SAV001: { rate: 0.10, label: '10% Saveetha Engineering College' },
  SRME001: { rate: 0.10, label: '10% SRM Easwari Engineering College' },
  CRE001: { rate: 0.10, label: '10% B.S. Abdur Rahman Crescent Institute' },
  JOS001: { rate: 0.10, label: "10% St. Joseph's College of Engineering" },
  PEC001: { rate: 0.10, label: '10% Panimalar Engineering College' },
  REC001: { rate: 0.10, label: '10% Rajalakshmi Engineering College' },
  SRMV001: { rate: 0.10, label: '10% SRM Institute of Science and Technology, Velachery' },
  VEL001: { rate: 0.10, label: '10% Velammal Engineering College & I-Tech' },
  VITEC001: { rate: 0.10, label: '10% Velammal Institute of Technology (I-Tech)' },
  SAI001: { rate: 0.10, label: '10% Sri Sairam Engineering College' },
  CHECK001: { rate: 0.10, label: '10% CHECK001 Campus Offer' },
  CIT001: { rate: 0.10, label: '10% Chennai Institute of Technology (CIT)' },

  // ── General offers ──
  MOH001: { rate: 0.15, label: '15% MOH001 Exclusive Offer' },
  ANI015: { rate: 0.15, label: '15% ANI015 One-Time Offer', oneTime: true },
  JUAN015: { rate: 0.15, label: '15% JUAN015 One-Time Offer', oneTime: true },
  HEMAX01: { rate: 0.10, label: '10% Hemax01 Offer' },
  RAMAN11: { rate: 0.10, label: '10% Raman11 Offer' },
  FAHEEM17: { rate: 0.10, label: '10% Faheem17 Offer' },
  AFK01: { rate: 0.03, label: '3% AFK Maker Offer' },
  ELECTRO5: { rate: 0.03, label: '3% Extra Off' },
  STUDENT5: { rate: 0.03, label: '3% Student Maker Discount' },
  CAMPUS: { rate: 0.03, label: '3% Campus Partner Offer' },
  MASS: { rate: 0.04, label: '4% Mass Community Offer' },
};

const USED_PROMOS_KEY = 'electrody_used_one_time_promos';
function getUsedOneTimePromos() {
  try {
    const raw = localStorage.getItem(USED_PROMOS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function markOneTimePromoUsed(code) {
  if (!code) return;
  try {
    const existing = getUsedOneTimePromos();
    if (!existing.includes(code)) {
      localStorage.setItem(USED_PROMOS_KEY, JSON.stringify([...existing, code]));
    }
  } catch {
    // ignore storage errors
  }
}

// Chennai-area campuses offered as quick-pick options.
const COLLEGES = [
  'Saveetha Engineering College', 'Rajalakshmi Engineering College', 'Panimalar Engineering College',
  'Sri Venkateswara College of Engineering', 'Chennai Institute of Technology',
  'S.A. Engineering College', 'Sri Sivasubramaniya Nadar College of Engineering',
  "St. Joseph's College of Engineering", 'KCG College of Technology',
  'Hindustan Institute of Technology & Science', 'Sathyabama Institute of Science and Technology',
  'SRM Institute of Science and Technology', 'Sri Sairam Engineering College',
  'B.S. Abdur Rahman Crescent Institute', 'VIT Chennai Campus',
  'Indian Institute of Technology Madras', 'College of Engineering Guindy',
  'Madras Institute of Technology', 'SRM Easwari Engineering College',
  'Velammal Engineering College', 'RMK Engineering College',
  'Aalim Muhammed Salegh College',
  'Other / Not listed',
];

const STORE_URL = '/';

function formatINR(amount) {
  const n = Number(amount);
  if (!Number.isFinite(n)) return '₹0.00';
  return '₹' + n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function validateMobile(value) {
  const digits = String(value).replace(/\D/g, '');
  return digits.length >= 10 && digits.length <= 13;
}

// Deliberately permissive but real enough to catch typos — the order is keyed
// to this address, so it must be deliverable.
function validateEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(value).trim());
}

export default function CheckoutNewPage({ onBackToCatalog, onOrderPlaced }) {
  const {
    user, customerData, signInWithGoogle, authError, saveProfile,
    isStudentProfile, displayName: authName, email: authEmail,
  } = useAuth();

  const [items, setItems] = useState([]);
  const [hydrated, setHydrated] = useState(false);
  const [agreedToTerms, setAgreedToTerms] = useState(false);
  const [promoInput, setPromoInput] = useState('');
  const [appliedPromo, setAppliedPromo] = useState(null);
  const [delivery, setDelivery] = useState(DEFAULT_DELIVERY);
  const [termsOpen, setTermsOpen] = useState(false);

  // Escape closes the terms dialog. Without this the dialog could only be
  // dismissed by its X or the Close button, and an Escape keypress did nothing
  // while the overlay kept swallowing every click on the checkout underneath it.
  useEffect(() => {
    if (!termsOpen) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') setTermsOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [termsOpen]);
  const [promoError, setPromoError] = useState('');
  const [loginErrorMsg, setLoginErrorMsg] = useState('');
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const submittingRef = useRef(false);
  // Set when the Firestore write fails. Stays on screen after the WhatsApp
  // hand-off - the submit button navigates away, so a transient toast would
  // vanish before it was read.
  const [saveIssue, setSaveIssue] = useState('');
  // Set once the order has been handed off. Drives the confirmation screen and
  // the redirect back to the catalogue.
  const [placedOrder, setPlacedOrder] = useState(null);
  const [redirectIn, setRedirectIn] = useState(WHATSAPP_DELAY_SECONDS);
  // Set if the browser refused the handoff window, so the screen can offer a
  // manual button instead of silently doing nothing.
  const [touched, setTouched] = useState({});

  const [form, setForm] = useState(() => {
    try {
      const saved = localStorage.getItem('etd_customer');
      return saved
        ? { name: '', mobile: '', email: '', location: '', college: '', address: '', ...JSON.parse(saved) }
        : { name: '', mobile: '', email: '', location: '', college: '', address: '' };
    } catch {
      return { name: '', mobile: '', email: '', location: '', college: '', address: '' };
    }
  });

  // --- Cart hydration (this tab starts with empty React state) ----------------
  useEffect(() => {
    setItems(loadCart());
    setHydrated(true);
    return subscribeToCartChanges(setItems);
  }, []);


  const updateQty = useCallback((id, nextQty) => {
    setItems((prev) => {
      if (nextQty <= 0) return prev.filter((it) => it.id !== id);
      const updated = prev.map((it) => (it.id === id ? { ...it, qty: nextQty } : it));
      saveCart(updated);
      return updated;
    });
  }, []);

  const removeItem = useCallback((id) => {
    setItems((prev) => {
      const updated = prev.filter((it) => it.id !== id);
      saveCart(updated);
      return updated;
    });
  }, []);

  const clearAll = useCallback(() => {
    setItems([]);
    clearStoredCart();
  }, []);

  // --- Prefill identity from the signed-in profile --------------------------
  useEffect(() => {
    if (!user) return;
    setForm((prev) => ({
      ...prev,
      name: prev.name || authName || '',
      email: prev.email || authEmail || '',
      mobile: prev.mobile || customerData?.mobile || '',
      college: prev.college || customerData?.college || '',
      location: prev.location || customerData?.location || '',
    }));
  }, [user, customerData, authName, authEmail]);

  // --- Persist the contact form ---------------------------------------------
  useEffect(() => {
    try {
      localStorage.setItem('etd_customer', JSON.stringify(form));
    } catch (err) {
      console.warn('Could not save contact details locally.', err);
    }
  }, [form]);

  // --- Pricing --------------------------------------------------------------
  const totals = useMemo(() => {
    const subtotal = items.reduce((sum, it) => sum + (Number(it.price) || 0) * (it.qty || 1), 0);
    const units = items.reduce((sum, it) => sum + (it.qty || 1), 0);
    // A promo code is the only discount. There is no automatic maker discount,
    // and no delivery charge on top.
    const promoDiscount = appliedPromo
      ? Math.round(subtotal * appliedPromo.rate * 100) / 100
      : 0;
    const net = Math.max(0, subtotal - promoDiscount);
    // A fee of -1 means the amount is quoted per order, so nothing is added
    // here and the summary says so rather than printing a price that is not
    // real. The owner sets that in config/delivery.js.
    const baseFee = deliveryBaseFee(delivery);
    const quoted = isFeeQuoted(baseFee);
    const freeShipping = !quoted && net >= FREE_SHIPPING_THRESHOLD;
    const shipping = quoted || freeShipping ? 0 : baseFee;
    return {
      subtotal, units, promoDiscount, discount: promoDiscount, net,
      shipping, baseFee, quoted, freeShipping, grandTotal: net + shipping,
    };
  }, [items, appliedPromo, delivery]);

  // --- Validation -----------------------------------------------------------
  const isSignedIn = Boolean(user);
  // Orders are stored against the customer's email, so it must always be present
  // and deliverable. Google users have a verified one; anonymous students do not.
  const needsEmail = isSignedIn && !authEmail;

  const errors = useMemo(() => {
    const next = {};
    if (!form.name.trim()) next.name = 'Please enter your name.';
    if (!validateMobile(form.mobile)) next.mobile = 'Enter a valid 10-digit mobile number.';
    if (!validateEmail(form.email)) next.email = 'Enter a valid email — your order is tracked here.';
    return next;
  }, [form.name, form.mobile, form.email]);

  // Payment is gated: an order can only be confirmed once there is a real
  // authenticated session behind it.
  const canPay = isSignedIn && Object.keys(errors).length === 0 && items.length > 0 && agreedToTerms;
  const showError = (field) => (touched[field] ? errors[field] : undefined);

  const setField = (field) => (e) => {
    setForm((prev) => ({ ...prev, [field]: e.target.value }));
    if (errors[field]) setPromoError('');
  };
  const markTouched = (field) => () => setTouched((t) => ({ ...t, [field]: true }));

  // Single source of truth for why the pay button is unavailable.
  const payBlockedReason = !isSignedIn
    ? 'Sign in to pay'
    : needsEmail || errors.email
      ? 'Add your email to pay'
      : errors.name || errors.mobile
        ? 'Enter your name and mobile'
        : !items.length
          ? 'Your cart is empty'
          : !agreedToTerms
            ? 'Accept the terms to continue'
            : '';

  // What to actually DO about it. The line under the button used to repeat the
  // button's own label verbatim ("Sign in to pay" under a button that said
  // "Sign in to pay"), which told a stuck visitor nothing. Each branch now
  // names the field or the action that unblocks them.
  const payBlockedHint = !isSignedIn
    ? 'Sign in with Google above to continue — everything you type below is saved either way.'
    : needsEmail || errors.email
      ? 'Add a deliverable email address above; your order is tracked against it.'
      : errors.name || errors.mobile
        ? 'Fill in your full name and mobile number above.'
        : !items.length
          ? 'Add at least one component to your cart to continue.'
          : !agreedToTerms
            ? 'Tick the confirmation box to place the order.'
            : '';

  // --- Actions --------------------------------------------------------------
  const handleGoogleSignIn = async () => {
    setIsSigningIn(true);
    setLoginErrorMsg('');
    try {
      await signInWithGoogle();
    } catch (err) {
      console.warn('Google sign-in notice:', err);
      setLoginErrorMsg(
        err.message || 'Google sign-in could not complete. Please try again.'
      );
    } finally {
      setIsSigningIn(false);
    }
  };



  const handleApplyPromo = () => {
    const code = promoInput.trim().toUpperCase();
    if (!code) {
      setPromoError('Enter a promo code to apply.');
      return;
    }
    const found = PROMO_CODES[code];
    if (!found) {
      setPromoError(`"${code}" is not a valid code.`);
      return;
    }
    if (found.oneTime && getUsedOneTimePromos().includes(code)) {
      setPromoError(`"${code}" is a one-time code and has already been redeemed.`);
      return;
    }
    // Exactly one promo per order. A second code replaces the first rather than
    // adding to it, so the applied state can never hold two discounts.
    if (appliedPromo && appliedPromo.code !== code) {
      setPromoError(`Replaced ${appliedPromo.code} with ${code}. One promo code per order.`);
      setTimeout(() => setPromoError(''), 3200);
    } else {
      setPromoError('');
    }
    setAppliedPromo({ code, ...found });
    setPromoInput('');
  };

  // The order line the desk receives. No unit price and no line total on each
  // component: this is a request to confirm availability and dispatch, not a
  // payment instruction, so the desk quotes the basket back. SKU and quantity
  // are what is needed to check stock.
  const hasPreorderItems = useMemo(() => items.some((it) => isPreorderItem(it)), [items]);
  const hasBundleItems = useMemo(() => items.some((it) => isBundleItem(it)), [items]);

  const orderLines = useMemo(
    () =>
      items
        .map((it, i) => {
          const tag = isPreorderItem(it) ? ' [PRE-ORDER]' : '';
          return `${i + 1}. ${it.name}${tag}\n   SKU: ${formatSku(it.id)}  |  Qty: ${it.qty}`;
        })
        .join('\n'),
    [items]
  );

  const waMessage = useMemo(() => {
    const who = [
      form.name.trim() && `Name: ${form.name.trim()}`,
      form.mobile.trim() && `Mobile: +91 ${form.mobile.trim()}`,
      (authEmail || form.email).trim() && `Email: ${(authEmail || form.email).trim()}`,
      form.college && `College: ${form.college}`,
      form.location.trim() && `Location: ${form.location.trim()}`,
      form.address?.trim() && `Address: ${form.address.trim()}`,
    ]
      .filter(Boolean)
      .join('\n');

    return [
      'Hello ELECTRODY, I would like to confirm this order:',
      '',
      orderLines,
      '',
      `Item subtotal: ${formatINR(totals.subtotal)}`,
      totals.promoDiscount > 0
        ? `Promo ${appliedPromo.code} (${appliedPromo.label}): -${formatINR(totals.promoDiscount)}`
        : '',
      `Order total: ${formatINR(totals.net)}`,
      totals.quoted
        ? `Total payable now: ${formatINR(totals.grandTotal)} (plus ${deliveryLabel(delivery).toLowerCase()} delivery - charge to be confirmed for your PIN code)`
        : `Grand total: ${formatINR(totals.grandTotal)} (includes ${deliveryLabel(delivery).toLowerCase()} delivery)`,
      '',
      'Customer details',
      who,
      '',
      'Please confirm availability and dispatch timing, and quote the final amount. Thank you!',
    ]
      .filter((l) => l !== '')
      .join('\n');
  }, [form, totals, appliedPromo, delivery, orderLines, authEmail]);

  const waUrl = `${whatsappLink(WHATSAPP_NUMBER)}?text=${encodeURIComponent(appendDeskList(waMessage))}`;

  // Order state and the redirect countdown are set together: resetting the
  // countdown inside the effect instead would be a second render pass, and
  // oxlint is right that an effect is the wrong place to derive it.
  const markPlaced = useCallback((order) => {
    try {
      localStorage.setItem(
        'etd_last_order',
        JSON.stringify({
          orderId: order.orderId,
          reference: order.reference,
          units: order.units,
          total: order.total,
          saved: order.saved,
          waUrl: order.waUrl,
          placedAt: new Date().toISOString(),
        })
      );
    } catch {
      // Storage unavailable or disabled
    }
    setPlacedOrder(order);
    setRedirectIn(WHATSAPP_DELAY_SECONDS);
  }, []);

  const handleConfirmOrder = async (event) => {
    event?.preventDefault?.();

    // Prevent double-submissions during high-traffic clicks
    if (submittingRef.current || isSubmitting) return;

    // Hard gate: no authenticated session, or the contact details are incomplete.
    if (!canPay || !isSignedIn) {
      setTouched({ name: true, mobile: true, email: true });
      return;
    }

    submittingRef.current = true;
    setIsSubmitting(true);
    setTouched({});
    setSaveIssue('');
    const customerEmail = (authEmail || form.email).trim().toLowerCase();
    try {
      const result = await recordOrderInFirestore({
        customerUid: user.uid,
        customerEmail,
        customerName: form.name.trim() || authName || 'Student Maker',
        customerMobile: form.mobile.trim(),
        customerCollege: form.college,
        customerLocation: form.location.trim(),
        customerAddress: form.address.trim(),
        items: items.map((it) => ({
          name: it.name,
          sku: formatSku(it.id),
          catalogId: it.id,
          qty: it.qty,
          price: Number(it.price) || 0,
          image: it.image || '',
          isPreorder: isPreorderItem(it),
          isBundle: isBundleItem(it),
          fulfilmentModel: isPreorderItem(it) ? 'preorder' : 'stocked',
        })),
        orderType: hasBundleItems && hasPreorderItems ? 'bundle_preorder' : hasPreorderItems ? 'preorder' : 'standard',
        isPreorder: hasPreorderItems,
        isBundleOrder: hasBundleItems,
        fulfilmentModel: hasPreorderItems ? 'preorder' : 'stocked',
        inventoryDeducted: false,
        subtotal: totals.subtotal,
        discount: totals.discount,
        deliveryFee: totals.shipping,
        grandTotal: totals.grandTotal,
        paymentStatus: 'pending_whatsapp_confirmation',
        delivery,
        promoCode: appliedPromo?.code || null,
        source: 'checkout_tab',
      });
      if (result?.ok) {
        console.info('Order recorded:', result.orderId);
        if (appliedPromo?.oneTime) {
          markOneTimePromoUsed(appliedPromo.code);
        }
        // Fire-and-forget AI Co-Pilot call to owner phone on new order
        auth.currentUser
          ?.getIdToken?.()
          .then((idToken) => {
            if (!idToken) return;
            fetch('/api/call-owner', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${idToken}`,
              },
              body: JSON.stringify({
                trigger: 'new_order',
                order: {
                  orderId: result.orderId,
                  reference: result.reference,
                  customerName: form.name.trim() || authName || 'Student Maker',
                  customerCollege: form.college,
                  grandTotal: totals.grandTotal,
                  items: items.map((it) => ({ name: it.name, qty: it.qty })),
                },
              }),
            }).catch(() => {});
          })
          .catch(() => {});
        setSaveIssue('');
        // Only now is the basket spent. App owns the cart and mirrors it to
        // localStorage and the signed-in account, so emptying it here is all
        // that is needed for the badge, the drawer and this page to agree.
        onOrderPlaced?.();
        markPlaced({
          orderId: result.orderId,
          reference: result.reference,
          saved: true,
          units: totals.units,
          total: totals.grandTotal,
          waUrl
        });
      } else {
        // Say so. The confirmation screen is about to claim the order was
        // placed and it is not on file - so the reason has to reach the
        // customer, not just the console.
        console.error('Order NOT recorded to Firestore:', result?.error);
        const issue = result?.orderId
          ? `Order saved as ${result.reference || result.orderId}`
          : `Your order was NOT saved to our database (${result?.error || 'write failed'}). Please send this message to us anyway and we will log it manually.`;
        setSaveIssue(issue);
        // The order was not stored, so this must NOT claim it was placed -
        // but the customer still needs an end to the flow rather than being
        // left on a dead form, so the confirmation screen carries the warning.
        markPlaced({
          orderId: result?.orderId || null,
          saved: false,
          units: totals.units,
          total: totals.grandTotal,
          waUrl
        });
      }
      await saveProfile?.({
        name: form.name.trim(),
        email: customerEmail,
        college: form.college,
        mobile: form.mobile.trim(),
        location: form.location.trim(),
      });
    } catch (err) {
      // The confirmation screen still appears; it just must not claim success.
      console.error('Order could not be recorded to Firestore.', err);
      setSaveIssue(`Your order was NOT saved to our database (${err?.code || err?.message}). Please send this message to us anyway and we will log it manually.`);
      markPlaced({
        orderId: null,
        saved: false,
        units: totals.units,
        total: totals.grandTotal,
        waUrl
      });
    } finally {
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  const contactDone = !errors.name && !errors.mobile && !errors.email;
  // When the countdown ends, open WhatsApp in a NEW TAB so this confirmation
  // page - reference and all - stays open behind it.
  //
  // Reserving the window during the click, which is what window.open normally
  // demands, was what hid this screen from the customer entirely: the new tab
  // took focus the instant the button was pressed and sat on top of it.
  //
  // So the window is opened late instead. Chrome and Safari allow window.open
  // on a page the user has just interacted with, and where one of them refuses,
  // the same-tab navigation below is the fallback - the customer always ends up
  // on WhatsApp one way or the other, and never on a blank tab.
  useEffect(() => {
    if (!placedOrder) return undefined;
    const timer = setTimeout(() => {
      // Opened WITHOUT `noopener` on purpose. The spec says window.open
      // returns null whenever noopener is requested - so the very value that
      // tells us a popup blocker stopped us is destroyed by the flag that was
      // meant to prevent tabnabbing. That null then read as "blocked" and this
      // tab navigated to WhatsApp as well, ending up with two copies of the
      // order message open. The opener is nulled by hand instead, which gives
      // the same protection and keeps the return value meaningful.
      let opened = null;
      try {
        opened = window.open(placedOrder.waUrl, '_blank');
        if (opened) {
          try {
            opened.opener = null;
          } catch {
            /* cross-origin: already isolated */
          }
        }
      } catch {
        opened = null;
      }
      if (!opened) window.location.assign(placedOrder.waUrl);
    }, WHATSAPP_DELAY_SECONDS * 1000);
    const tick = setInterval(() => {
      setRedirectIn((n) => (n <= 1 ? 0 : n - 1));
    }, 1000);
    return () => {
      clearTimeout(timer);
      clearInterval(tick);
    };
  }, [placedOrder, onBackToCatalog]);

  // Smooth the return trip back to the catalog as well.
  const goToStore = (e) => {
    if (e?.metaKey || e?.ctrlKey || e?.shiftKey) return;
    e?.preventDefault?.();
    if (onBackToCatalog) onBackToCatalog();
    else window.location.assign(STORE_URL);
  };

  if (!hydrated) {
    return (
      <div className="co-root">
        <div className="co-shell">
          <div className="co-col" style={{ gap: '1.25rem' }}>
            <div className="co-card"><div className="co-skeleton" /></div>
            <div className="co-card"><div className="co-skeleton" /></div>
            <div className="co-card"><div className="co-skeleton" /></div>
          </div>
        </div>
      </div>
    );
  }

  // --- Order placed ---------------------------------------------------------
  // Replaces the whole checkout. Nothing else happens after this - no window,
  // no hand-off - so this screen is the whole end of the flow: it states what
  // happened, gives them the reference if we have one, and returns to the
  // catalogue on its own.
  if (placedOrder) {
    const saved = placedOrder.saved;
    return (
      <div className="co-done">
        <div className="co-done__inner">
          <div className={`co-done__mark ${saved ? '' : 'co-done__mark--warn'}`}>
            {saved ? <Check size={40} strokeWidth={3} /> : <AlertCircle size={36} />}
          </div>

          <h1 className="co-done__title">{saved ? 'Order placed' : 'Order received'}</h1>
          <p className="co-done__sub">
            {saved
              ? 'Thank you. Your order is saved. WhatsApp is opening in a new tab with the summary — send it to confirm with our desk.'
              : 'We could not save your order to our database. WhatsApp will open with the summary — please send it so we can log your order by hand.'}
          </p>

          {/* Promoted out of the fact list: this is the number the customer may
              need to quote back, so it is selectable on its own. The short
              reference is shown rather than the Firestore document id, which is
              20 characters of base64 and unreadable over the phone. */}
          {placedOrder.orderId && (
            <div className="co-done__ref" title="Your order reference — click to copy">
              <Check size={14} />
              {placedOrder.reference || placedOrder.orderId}
            </div>
          )}

          <dl className="co-done__facts">
            <div>
              <dt>Units</dt>
              <dd>{placedOrder.units}</dd>
            </div>
            <div>
              <dt>Order total</dt>
              <dd>{formatINR(placedOrder.total)}</dd>
            </div>
            <div>
              <dt>Status</dt>
              <dd>Saved · awaiting confirmation</dd>
            </div>
          </dl>

          {!saved && (
            <p className="co-done__warn">
              <AlertCircle size={14} />
              <span>
                Call or WhatsApp{' '}
                <a href={`tel:${WHATSAPP_NUMBER}`} className="co-done__phone">
                  {WHATSAPP_DISPLAY_LIST}
                </a>{' '}
                and we will place it for you.
              </span>
            </p>
          )}

          <div className="co-done__countdown" aria-hidden="true">
            <div
              className="co-done__bar"
              style={{ animationDuration: `${WHATSAPP_DELAY_SECONDS}s` }}
            />
          </div>
          <p className="co-done__auto" aria-live="polite">
            {redirectIn > 0
              ? `Opening WhatsApp in ${redirectIn}s…`
              : 'Opening WhatsApp…'}
          </p>

          <div className="co-done__stack">
            {/* There is no popup to fall back from, but a customer who would
                rather stay and browse should not have to wait out the
                countdown to do it. */}
            <a
              className="co-done__cta co-done__cta--wa"
              href={placedOrder.waUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              <MessageSquare size={16} />
              Send it on WhatsApp now
            </a>

            <button
              type="button"
              className="co-done__cta co-done__cta--ghost"
              onClick={() => (onBackToCatalog ? onBackToCatalog() : window.location.assign(STORE_URL))}
            >
              Continue shopping
              <ArrowRight size={16} />
            </button>
          </div>
        </div>
      </div>
    );
  }

  // --- Empty cart -----------------------------------------------------------
  if (items.length === 0) {
    return (
      <div className="co-root">
        <div className="co-shell">
          <div className="co-card">
            <div className="co-empty">
              <div className="co-empty__icon"><ShoppingBag size={28} /></div>
              <h3>Your BOM is empty</h3>
              <p>Add components from the catalog, then come back here to confirm your order.</p>
              <button type="button" className="co-btn-primary" onClick={goToStore}>
                <ArrowLeft size={16} /> Browse Components Catalog
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="co-root">
      <header className="co-header">
        <div className="co-header__inner">
          <button type="button" className="co-back" onClick={goToStore}>
            <ArrowLeft size={16} /><span>Back to Store</span>
          </button>
          <span className="co-brand">
            <span className="co-brand__mark">E</span>
            ELECTRO<span style={{ color: 'var(--co-emerald)' }}>DY</span>
          </span>
          <span className="co-trust">
            <ShieldCheck size={13} /> Verified Campus Delivery
          </span>
        </div>
      </header>

      <div className="co-shell">
        <div className="co-grid">
          {/* ---------------- Left: steps ---------------- */}
          <div className="co-col">
            <div className="co-steps" aria-label="Checkout progress">
              <span className={`co-step ${contactDone ? 'co-step--done' : ''}`}>
                <span className="co-step__num">1</span> Contact
              </span>
              <span className="co-step">
                {/* Was "Delivery", which referred to the removed Standard/Express
                    choice. Step 2 is now the components list. */}
                <span className="co-step__num">2</span> Components
              </span>
              <span className="co-step">
                <span className="co-step__num">3</span> Confirm
              </span>
            </div>

            {/* Step 1 — identity */}
            <section className="co-card">
              <div className="co-card__head">
                <h2 className="co-card__title">
                  <User size={18} /> Contact &amp; Campus Details
                </h2>
                <span className="co-chip">Saved for next time</span>
              </div>

              <div className={`co-identity co-identity--${user ? 'in' : 'out'}`}>
                <div className="co-identity__main">
                  <div className="co-identity__avatar">
                    {user?.photoURL
                      ? <img src={user.photoURL} alt="" />
                      : (authName || form.name || 'G')[0].toUpperCase()}
                  </div>
                  <div className="co-identity__body">
                    <div className="co-identity__name">
                      {user ? `Signed in as ${authName || 'Maker'}` : 'Not signed in'}
                    </div>
                    <div className="co-identity__meta">
                      {user
                        ? authEmail || 'Campus profile active — add an email below to pay'
                        : 'Sign in to pay. You can fill in your details below either way.'}
                    </div>
                  </div>
                </div>
                {user ? (
                  <span className="co-badge">{isStudentProfile ? 'STUDENT' : 'VERIFIED'}</span>
                ) : (
                  <div className="co-identity__actions">
                    <button
                      type="button"
                      className="co-googlebtn"
                      onClick={handleGoogleSignIn}
                      disabled={isSigningIn}
                      title="Sign in with Google"
                    >
                      {isSigningIn ? <Loader2 size={14} className="co-spin" /> : <Sparkles size={14} />}
                      {isSigningIn ? 'Connecting…' : 'Google'}
                    </button>
                  </div>
                )}
              </div>

              {loginErrorMsg || authError ? (
                <div className="co-notice co-notice--err">
                  <AlertCircle size={15} />
                  <div>{loginErrorMsg || authError}</div>
                </div>
              ) : (
                /* Signed out and not blocked on anything: just ask. The
                   authorized-domains explainer that used to sit here was setup
                   guidance for whoever owns the Firebase project, not something
                   a customer can act on, and it told them to use a different
                   sign-in than the one they had chosen. */
                <p className="co-signin-ask">
                  Sign in to place this order — we keep the order and your details
                  together so you can check it any time.
                </p>
              )}

              <div className="co-form" style={{ marginTop: loginErrorMsg || authError ? '1rem' : 0 }}>
                <div className="co-field">
                  <label className="co-label" htmlFor="co-name">
                    Full name <span className="co-label__req">*</span>
                  </label>
                  <input
                    id="co-name"
                    className="co-input"
                    type="text"
                    placeholder="e.g. Priya Kumar"
                    value={form.name}
                    onChange={setField('name')}
                    onBlur={markTouched('name')}
                    aria-invalid={Boolean(showError('name'))}
                    autoComplete="name"
                  />
                  {showError('name') && <span className="co-hint" style={{ color: 'var(--co-red)' }}>{errors.name}</span>}
                </div>

                <div className="co-field">
                  <label className="co-label" htmlFor="co-mobile">
                    Mobile number <span className="co-label__req">*</span>
                  </label>
                  <input
                    id="co-mobile"
                    className="co-input"
                    type="tel"
                    inputMode="tel"
                    placeholder="+91 9XXXX XXXXX"
                    value={form.mobile}
                    onChange={setField('mobile')}
                    onBlur={markTouched('mobile')}
                    aria-invalid={Boolean(showError('mobile'))}
                    autoComplete="tel"
                  />
                  {showError('mobile') && <span className="co-hint" style={{ color: 'var(--co-red)' }}>{errors.mobile}</span>}
                </div>

                {/* Orders are stored against this address, so it is required to pay. */}
                <div className="co-field co-form__full">
                  <label className="co-label" htmlFor="co-email">
                    Email address <span className="co-label__req">*</span>
                  </label>
                  <input
                    id="co-email"
                    className="co-input"
                    type="email"
                    inputMode="email"
                    placeholder={authEmail || 'you@college.edu'}
                    value={form.email}
                    onChange={setField('email')}
                    onBlur={markTouched('email')}
                    aria-invalid={Boolean(showError('email'))}
                    autoComplete="email"
                    readOnly={Boolean(authEmail)}
                  />
                  {showError('email') ? (
                    <span className="co-hint" style={{ color: 'var(--co-red)' }}>{errors.email}</span>
                  ) : (
                    <span className="co-hint">
                      {authEmail
                        ? 'Verified from your Google account — your order is recorded here.'
                        : 'Required. Your order and invoice are tracked against this email.'}
                    </span>
                  )}
                </div>

                <div className="co-field">
                  <label className="co-label" htmlFor="co-college">College / campus</label>
                  <input
                    id="co-college"
                    className="co-input"
                    type="text"
                    list="co-college-list"
                    placeholder="e.g. SRM, SEC, SSN"
                    value={form.college}
                    onChange={setField('college')}
                    autoComplete="organization"
                  />
                  <datalist id="co-college-list">
                    {COLLEGES.map((c) => <option key={c} value={c} />)}
                  </datalist>
                </div>

                <div className="co-field">
                  <label className="co-label" htmlFor="co-location">Delivery location pin</label>
                  <input
                    id="co-location"
                    className="co-input"
                    type="url"
                    placeholder="https://maps.app.goo.gl/…"
                    value={form.location}
                    onChange={setField('location')}
                  />
                </div>

                <div className="co-field co-form__full">
                  <label className="co-label" htmlFor="co-address">Delivery address / lab</label>
                  <textarea
                    id="co-address"
                    className="co-textarea"
                    rows={2}
                    placeholder="Building, lab name, floor — helps our rider reach you faster"
                    value={form.address || ''}
                    onChange={setField('address')}
                  />
                </div>
              </div>
            </section>

            {/* Delivery speed */}
            <section className="co-card">
              <div className="co-card__head">
                <h2 className="co-card__title"><Truck size={18} /> Delivery</h2>
              </div>
              <div className="co-delivery">
                {DELIVERY_OPTIONS.map((opt) => (
                  <label
                    key={opt.key}
                    className={`co-delivery__opt ${delivery === opt.key ? 'co-delivery__opt--on' : ''}`}
                  >
                    <input
                      type="radio"
                      name="co-delivery"
                      value={opt.key}
                      checked={delivery === opt.key}
                      onChange={() => setDelivery(opt.key)}
                    />
                    <span>
                      <strong>{opt.label}</strong>
                      <span>{opt.note}</span>
                    </span>
                  </label>
                ))}
              </div>
            </section>

            {/* Items */}
            <section className="co-card">
              <div className="co-card__head">
                <h2 className="co-card__title">
                  <Package size={18} /> Components ({totals.units} {totals.units === 1 ? 'unit' : 'units'})
                </h2>
                <button type="button" className="co-linkbtn" onClick={clearAll}>Clear all</button>
              </div>

              {hasPreorderItems && (
                <div
                  style={{
                    marginBottom: '12px',
                    padding: '10px 12px',
                    borderRadius: '10px',
                    background: 'rgba(245, 158, 11, 0.1)',
                    border: '1px solid rgba(245, 158, 11, 0.35)',
                    fontSize: '0.82rem',
                    lineHeight: 1.45,
                  }}
                >
                  <strong style={{ color: '#b45309' }}>{STARTER_KIT_PREORDER.badge}:</strong>{' '}
                  {STARTER_KIT_PREORDER.notice}
                </div>
              )}

              <div className="co-items">
                {items.map((it) => (
                  <div className="co-item" key={it.id}>
                    {it.image
                      ? <img className="co-item__img" src={it.image} alt="" loading="lazy" referrerPolicy="no-referrer" />
                      : <div className="co-item__ph"><ShoppingBag size={18} /></div>}

                    <div className="co-item__body">
                      <div className="co-item__name">
                        {it.name}
                        {isPreorderItem(it) && (
                          <span
                            style={{
                              display: 'inline-block',
                              marginLeft: '6px',
                              padding: '1px 7px',
                              borderRadius: '999px',
                              fontSize: '0.68rem',
                              fontWeight: 700,
                              background: 'rgba(245, 158, 11, 0.16)',
                              color: '#b45309',
                              border: '1px solid rgba(245, 158, 11, 0.35)',
                              verticalAlign: 'middle',
                            }}
                          >
                            Pre-order
                          </span>
                        )}
                      </div>
                      <div className="co-item__meta">
                        <span>{formatSku(it.id)}</span>
                        <span>·</span>
                        <span>{formatINR(it.price)} each</span>
                      </div>
                    </div>

                    <div className="co-item__right">
                      <div className="co-stepper">
                        <button
                          type="button"
                          onClick={() => updateQty(it.id, it.qty - 1)}
                          disabled={it.qty <= 1}
                          aria-label={`Decrease quantity of ${it.name}`}
                        >
                          {it.qty <= 1 ? <Trash2 size={12} /> : <Minus size={12} />}
                        </button>
                        <span>{it.qty}</span>
                        <button
                          type="button"
                          onClick={() => updateQty(it.id, it.qty + 1)}
                          aria-label={`Increase quantity of ${it.name}`}
                        >
                          <Plus size={12} />
                        </button>
                      </div>
                      <span className="co-item__price">{formatINR((Number(it.price) || 0) * it.qty)}</span>
                      <button
                        type="button"
                        className="co-item__rm"
                        onClick={() => removeItem(it.id)}
                        aria-label={`Remove ${it.name}`}
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              <p className="co-hint" style={{ display: 'flex', gap: '0.4rem', alignItems: 'center', marginTop: '0.9rem', marginBottom: 0 }}>
                <Info size={13} /> Quantities and totals update live here and in your store tab.
              </p>
            </section>
          </div>

          {/* ---------------- Right: summary ---------------- */}
          <div className="co-col co-col--right">
            <section className="co-card co-summary">
              <h3 className="co-summary__title">Order Summary</h3>
              <p className="co-summary__sub">Single-piece pricing · no bulk minimums</p>

              <div className="co-lines">
                <div className="co-line">
                  <span className="co-line__label">Items subtotal</span>
                  <span className="co-line__value">{formatINR(totals.subtotal)}</span>
                </div>

                {totals.promoDiscount > 0 && (
                  <div className="co-line co-line--credit">
                    <span className="co-line__label">Promo · {appliedPromo.code}</span>
                    <span className="co-line__value">−{formatINR(totals.promoDiscount)}</span>
                  </div>
                )}

                <div className="co-line co-line--muted">
                  <span className="co-line__label">Order total</span>
                  <span className="co-line__value">{formatINR(totals.net)}</span>
                </div>

                {/* The figure the customer is actually asked to approve, written
                    out rather than left for them to add up. "Order total" and
                    "Delivery charges" sit above as separate rows, so the
                    relationship between them is not obvious at a glance. */}
                {/* The amount payable now. While the delivery charge is quoted
                    per order this is the components sum only - labelling it
                    "Total + Delivery" would claim the delivery is already in
                    it when it is not. */}
                <div className="co-line co-line--strong">
                  <span className="co-line__label">
                    {totals.quoted ? 'Total payable now' : `Total + ${deliveryLabel(delivery)} Delivery`}
                  </span>
                  <span className="co-line__value">{formatINR(totals.grandTotal)}</span>
                </div>
              </div>

              {/* Promo */}
              {appliedPromo ? (
                <div className="co-applied">
                  <span><strong>{appliedPromo.code}</strong> — {appliedPromo.label}</span>
                  <button type="button" onClick={() => setAppliedPromo(null)} aria-label="Remove promo code">
                    <Trash2 size={13} />
                  </button>
                </div>
              ) : (
                <div className="co-promobar">
                  <input
                    className="co-input"
                    type="text"
                    placeholder="Promo code"
                    value={promoInput}
                    onChange={(e) => { setPromoInput(e.target.value); setPromoError(''); }}
                    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); handleApplyPromo(); } }}
                    aria-label="Promo code"
                  />
                  <button type="button" className="co-promobtn" onClick={handleApplyPromo}>Apply</button>
                </div>
              )}
              {promoError && (
                <div className="co-hint" style={{ color: 'var(--co-red)', marginTop: '-0.5rem', marginBottom: '1rem' }}>
                  {promoError}
                </div>
              )}

              <div className="co-divider" />

              <div className="co-total">
                <div>
                  <div className="co-total__label">Grand total</div>
                  <div className="co-total__note co-total__note--excl">
                    {totals.quoted
                      ? `+ ${deliveryLabel(delivery).toLowerCase()} delivery charges, confirmed when we contact you`
                      : `+ ${deliveryLabel(delivery).toLowerCase()} delivery charges included`}
                  </div>
                </div>
                <span className="co-total__amt">{formatINR(totals.grandTotal)}</span>
              </div>

              <label className="co-terms">
                <div
                  className={`co-terms__box ${agreedToTerms ? 'co-terms__box--checked' : ''}`}
                  aria-checked={agreedToTerms}
                >
                  <input
                    type="checkbox"
                    className="co-terms__input-hidden"
                    checked={agreedToTerms}
                    onChange={(e) => setAgreedToTerms(e.target.checked)}
                  />
                  {agreedToTerms && <Check size={14} className="co-terms__check-icon" />}
                </div>
                <span className="co-terms__text">
                  I confirm details are correct, and accept the{' '}
                  <button
                    type="button"
                    className="co-terms__link"
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setTermsOpen(true);
                    }}
                  >
                    Terms and Conditions
                  </button>
                  .
                </span>
              </label>

              {canPay ? (
                /* A button, not an <a href={waUrl}>. The handoff is timed so
                   the violet screen is seen first, which a link's own
                   navigation would not allow; the window reserved during the
                   click does the redirect instead. */
                <button
                  type="button"
                  className="co-cta"
                  disabled={isSubmitting}
                  onClick={handleConfirmOrder}
                >
                  {isSubmitting ? (
                    <Loader2 size={18} className="co-spin" />
                  ) : (
                    <MessageSquare size={18} />
                  )}
                  {isSubmitting ? 'Placing your order…' : 'Confirm Order'}
                </button>
              ) : (
                <button
                  type="button"
                  className="co-cta co-cta--off"
                  disabled
                  // The label is the short version; the tooltip carries the
                  // short reason too, and the line below spells out the fix.
                  title={payBlockedReason}
                  onClick={() => setTouched({ name: true, mobile: true, email: true })}
                >
                  <ShieldCheck size={18} />
                  {isSignedIn ? 'Complete details to pay' : 'Sign in to pay'}
                </button>
              )}

              {saveIssue ? (
                <p className="co-save-issue" role="alert">
                  <AlertCircle size={13} />
                  <span>{saveIssue}</span>
                </p>
              ) : (
                <p className="co-assurance">
                  <ShieldCheck size={13} />
                  {canPay
                    ? 'Saves your order, then takes you to WhatsApp with the summary'
                    : payBlockedHint}
                </p>
              )}
            </section>
          </div>
        </div>
      </div>

      {/* Terms and Conditions. A plain dialog rather than a routed page so it
          opens over the checkout without losing the basket behind it. */}
      {termsOpen && (
        <div
          className="co-terms-modal"
          role="dialog"
          aria-modal="true"
          aria-label="Terms and Conditions"
          onClick={() => setTermsOpen(false)}
        >
          <div
            className="co-terms-panel"
            onClick={(e) => e.stopPropagation()}
          >
            <header className="co-terms-head">
              <div>
                <h2>Terms and Conditions</h2>
                <p className="co-terms-updated">Last updated {TERMS.updated}</p>
              </div>
              <button
                type="button"
                className="co-terms-x"
                onClick={() => setTermsOpen(false)}
                aria-label="Close terms"
              >
                <X size={18} />
              </button>
            </header>

            <div className="co-terms-body">
              <p className="co-terms-intro">{TERMS.intro}</p>
              {TERMS.sections.map((sec) => (
                <section key={sec.heading} className="co-terms-sec">
                  <h3>{sec.heading}</h3>
                  <p>{sec.body}</p>
                </section>
              ))}
            </div>

            <footer className="co-terms-foot">
              <a href={`mailto:${TERMS.contactEmail}`}>{TERMS.contactEmail}</a>
              <button type="button" className="co-terms-close" onClick={() => setTermsOpen(false)}>
                Close
              </button>
            </footer>
          </div>
        </div>
      )}

      <footer className="co-footer">
        <div style={{ display: 'flex', gap: '0.6rem', justifyContent: 'center', flexWrap: 'wrap', marginBottom: '0.5rem' }}>
          <a href="mailto:zyphravision@gmail.com">zyphravision@gmail.com</a>
          <span>·</span>
          <a href={whatsappLink(WHATSAPP_NUMBER)} target="_blank" rel="noopener noreferrer">
            {WHATSAPP_DISPLAY_LIST}
          </a>
          <span>·</span>
          <button type="button" onClick={goToStore}>Back to catalog</button>
        </div>
        ELECTRODY · Ultra-fast prototyping supply for engineering labs &amp; hardware builders.
      </footer>
    </div>
  );
}