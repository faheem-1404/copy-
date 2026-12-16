import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import Header from './components/Header';
import HeroSection from './components/HeroSection';
import CatalogToolbar from './components/CatalogToolbar';
import ProductCard from './components/ProductCard';
import ProductModal from './components/ProductModal';
import CartDrawer from './components/CartDrawer';
import CheckoutNewPage from './components/CheckoutNewPage';
import Pagination from './components/Pagination';
import MobileBottomNav from './components/MobileBottomNav';
import SiteFooter from './components/SiteFooter';
import { 
  Search, 
  Loader2, 
  ShoppingBag, 
  Zap, 
  Mail,
  MessageSquare,
  Copy,
  Check,
  Users,
  Minus,
  Plus
} from 'lucide-react';
import { extractSpecs, formatSku, generateWhatsAppRfqUrl } from './utils/specExtractor';
import { searchCatalog, warmSearchIndex, clearSearchIndex } from './utils/searchIndex';
import { loadBlocklist, loadOverrides } from './utils/catalogControls';
import { loadCatalog } from './utils/catalogLoader';
import BOMMatcherPage from './components/BOMMatcherPage';
import StarterKitPage from './components/StarterKitPage';
import { STARTER_KIT_ID, STARTER_KIT_FALLBACK_PRODUCT } from './config/starterKit';
import DeskAccessControl from './components/DeskAccessControl';
import AdminPanel from '../admin-controls/ui/AdminPanel';
import CoordinatorDashboard from './components/CoordinatorDashboard';
import VendorPortalRedirect from './components/VendorPortalRedirect';
import { useAuth } from './context/AuthContext';
import AuthModal from './components/AuthModal';
import { loadCart, saveCart, clearCart } from './utils/cartStorage';
import MyOrdersPage from './components/MyOrdersPage';
import DeskPage from './components/DeskPage';
import { saveCustomerCart, fetchCustomerCart } from './firebase';
import './App.css';
import './checkout.css';
import './styles/tokens.css';
import './styles/surfaces.css';
import './styles/mobile.css';

function formatINR(amount) {
  if (amount === undefined || amount === null || isNaN(amount)) return '₹0';
  return '₹' + Number(amount).toLocaleString('en-IN');
}

/**
 * The address bar always stays at the site root. Checkout and the BOM matcher
 * are in-app views, and switching between them downloads nothing, so exposing
 * them as paths would only clutter the URL. History entries are still pushed
 * (carrying the view in `history.state`) so back/forward keep working.
 */
const IN_APP_VIEWS = ['checkout', 'bom-matcher', 'starter-kit', 'orders', 'admin', 'coordinator', 'desk', 'access'];

function viewFromLocation() {
  const fromState = window.history.state?.view;
  if (IN_APP_VIEWS.includes(fromState)) return fromState;
  if (typeof window !== 'undefined') {
    const hash = window.location.hash.replace('#', '').toLowerCase();
    if (IN_APP_VIEWS.includes(hash)) return hash;
    try {
      const saved = sessionStorage.getItem('electrody_active_view');
      if (saved && IN_APP_VIEWS.includes(saved)) return saved;
    } catch {}
  }
  // Tolerate older shared deep links.
  const p = window.location.pathname;
  if (p === '/checkout') return 'checkout';
  if (p === '/bom-matcher') return 'bom-matcher';
  if (p === '/starter-kit') return 'starter-kit';
  if (p === '/orders') return 'orders';
  if (p === '/coordinator' || p === '/dashboard') return 'coordinator';
  if (p === '/desk') return 'desk';
  if (p === '/access' || p === '/permissions') return 'access';
  if (p === '/vendor') return 'vendor';
  return 'catalog';
}

const VIEW_TITLES = {
  catalog: 'ELECTRODY — Precision Robotics & Electronic Components',
  checkout: 'Secure Checkout · ELECTRODY',
  'bom-matcher': 'BOM Matcher · ELECTRODY',
  'starter-kit': 'ELECTRODY Ultimate Electronics Starter Kit · Pre-order',
  vendor: 'Vendor Portal · ELECTRODY',
  orders: 'My Orders · ELECTRODY',
  admin: 'Catalog cleanup · ELECTRODY',
  coordinator: 'Campus Coordinator Hub · ELECTRODY',
  desk: 'Desk · Vendor Quote & Bills · ELECTRODY',
  access: 'Staff Access & Permissions · ELECTRODY',
};

/**
 * How long the storefront waits on Firestore for the blocklist/overrides before
 * reading the bundled copies instead. The catalog itself no longer waits on
 * them at all, but the header total and the search index are rebuilt once they
 * land, so this bounds how long the final - correct - counts take.
 */
const CONTROL_TIMEOUT_MS = 2500;

function App() {
  const { isAdmin, isSuperAdmin, canAccessDesk, canAccessCoordinatorHub, user, loading: authLoading } = useAuth();
  const [currentView, setCurrentView] = useState(viewFromLocation);
  const [allProducts, setAllProducts] = useState([]);
  // True until the first catalog load settles. Without it the grid rendered
  // "No matching components found" while the 10 MB JSON was still downloading,
  // which reads as an empty shop rather than a loading one.
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [selectedCategory, setSelectedCategory] = useState(null);
  // Component group within a category that has its own grouping (drone parts).
  const [selectedSubCategory, setSelectedSubCategory] = useState(null);
  // searchQuery only changes after the user pauses (Header owns the debounce),
  // so this state update happens once per search rather than per keystroke.
  // Debouncing again here would only add latency.
  const [searchQuery, setSearchQuery] = useState('');
  const [inStockOnly, setInStockOnly] = useState(false);
  const [priceBracket, setPriceBracket] = useState('all');
  const [selectedVoltage, setSelectedVoltage] = useState('all');
  const [selectedProtocol, setSelectedProtocol] = useState('all');
  // Lowest price first, per the owner's request: within any category the
  // cheapest component leads. This was 'featured', which despite its name only
  // ever sorted in-stock-first and image-present over raw catalog order, so it
  // gave no ordering the owner actually wanted. The dropdown option is kept so
  // the other orders stay reachable.
  const [sortBy, setSortBy] = useState('price-asc');
  const [currentPage, setCurrentPage] = useState(1);
  const [viewMode, setViewMode] = useState('grid'); // 'grid' | 'compact' | 'table'
  const [selectedProductId, setSelectedProductId] = useState(null);
  const [starterKitSection, setStarterKitSection] = useState(null);
  // Derived, never stored.
  //
  // This used to hold the whole product object. After an admin edit, the
  // catalog is reloaded into allProducts but `selectedProduct` still pointed at
  // the object captured when the modal opened, so an open drawer kept showing
  // the old name, price and image - the edit appeared not to save at all.
  // Holding only the id means the modal always renders whatever the current
  // catalog says, the instant it says it.
  const selectedProduct = useMemo(
    () => (selectedProductId ? allProducts.find((p) => p.id === selectedProductId) ?? null : null),
    [selectedProductId, allProducts]
  );
  const [toast, setToast] = useState(null);
  // Light is the default surface. Dark stays a first-class toggle.
  const [darkMode, setDarkMode] = useState(false);
  const [cart, setCart] = useState(() => loadCart());
  const [cartOpen, setCartOpen] = useState(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [copiedSku, setCopiedSku] = useState(null);
  // Bumped per navigation so the progress bar remounts and replays its animation.
  const [navSeq, setNavSeq] = useState(0);
  const itemsPerPage = 25;

  // Catalog load bookkeeping. Refs, not state: these change on every arriving
  // chunk and nothing renders from them directly - putting them in state would
  // add ten extra render passes to the one screen the visitor is waiting on.
  //   loadRunRef     which in-flight load is the current one; older runs bail
  //   accumulatedRef the catalog as it has arrived, ready to re-filter
  //   controlsRef    the blocklist/overrides, once they resolve
  //   addedRef       guards owner-added products from being appended per chunk
  const loadRunRef = useRef(0);
  const accumulatedRef = useRef([]);
  const controlsRef = useRef(null);
  const addedRef = useRef(false);

  const showToast = useCallback((message, icon) => {
    setToast({ message, icon: icon || '✓' });
    setTimeout(() => setToast(null), 3200);
  }, []);

  // Owner edits, owner additions and the hidden list, applied to whatever has
  // arrived so far.
  //
  // Applied to every chunk rather than once at the end, because chunks now
  // arrive over ~1s: if the filters were only applied to the final list, the
  // first render would briefly show blocked products and pre-edit prices, then
  // silently remove or re-price them a second later. Applied per chunk, every
  // render a visitor can see is already the truth.
  const applyControls = useCallback((batch) => {
    if (!controlsRef.current) return batch;
    const { blocked, overrides, additions } = controlsRef.current;
    const patched = batch.map((p) => {
      const ov = overrides[p.id];
      return ov ? { ...p, ...ov, _overridden: Object.keys(ov) } : p;
    });
    // Whole products the owner created. Appended rather than merged into the
    // catalog file, for the same reason the edits are an overlay: a rebuild
    // regenerates the catalog and would drop anything written into it.
    // Only appended once, with the first chunk - never per chunk, or a 10-part
    // split would add ten copies of every owner-added product.
    if (addedRef.current) return patched;
    addedRef.current = true;
    for (const [id, rec] of Object.entries(additions)) {
      patched.push({ ...rec, id, _ownerAdded: true });
    }
    return blocked.size ? patched.filter((p) => !blocked.has(p.id)) : patched;
  }, []);

  const loadCatalogData = useCallback(async () => {
    const startedAt = performance.now();
    // A stale load must not keep appending into state after a refresh replaces
    // it, so every run is tagged and only the newest run may write.
    const run = ++loadRunRef.current;
    // Each load starts from an empty accumulator, so an owner refresh after an
    // edit replaces the catalog instead of appending a second copy of it.
    accumulatedRef.current = [];
    addedRef.current = false;
    // The search index memoises one entry per product id, so it survives a
    // catalog swap by default and would keep answering with the old records -
    // stale prices, a deleted product still matching - until a hard reload.
    clearSearchIndex();
    setCatalogLoading(true);

    try {
      // Hidden components and owner edits come from Firestore when it is
      // reachable, because that is what makes the Cleanup panel and the product
      // editor work on the deployed site rather than only on this laptop. The
      // static JSON files remain the fallback: they ship with the build, so a
      // visitor with no Firebase connection still sees the correct storefront.
      //
      // They resolve concurrently with the catalog and are not awaited before
      // the first chunk is rendered: a blocked id that is momentarily visible
      // for the sub-second before the blocklist lands is a far smaller problem
      // than an empty shop for that whole second, and each chunk is re-filtered
      // the moment the real blocklist does land.
      const controlsPromise = Promise.all([
        loadBlocklist({ cloudTimeoutMs: CONTROL_TIMEOUT_MS }),
        loadOverrides({ cloudTimeoutMs: CONTROL_TIMEOUT_MS }),
      ])
        .then(([cloudBlocklist, cloudOverrides]) => {
          controlsRef.current = {
            blocked: new Set(cloudBlocklist.items.map((i) => i.id)),
            overrides: cloudOverrides.products,
            additions: cloudOverrides.additions,
            source: cloudBlocklist.source,
          };
          addedRef.current = false;
          // Re-filter what has already arrived with the authoritative lists.
          // accumulatedRef is rewritten, not just the state: chunks are still
          // in flight, and each one concatenates onto this array - leaving the
          // unfiltered version here would let every blocked product the
          // blocklist just removed walk straight back onto the page.
          if (run === loadRunRef.current && accumulatedRef.current.length) {
            accumulatedRef.current = applyControls(accumulatedRef.current);
            // Overridden products are new objects with the same id, and the
            // search index memoises by id - so its cached entries now point at
            // pre-edit copies. Dropped rather than left stale.
            clearSearchIndex();
            setAllProducts(accumulatedRef.current);
          }
          return controlsRef.current;
        })
        .catch((err) => {
          // Failing open is deliberate: the bundled blocklist.json ships with
          // the build, so a Firestore outage must not un-hide 200+ products.
          console.warn('[ELECTRODY] control files unavailable:', err?.message);
          return null;
        });

      // The catalog arrives in parts and is rendered as they land, so the grid
      // shows real products after the first ~700 KB instead of after the whole
      // 6.8 MB. See utils/catalogLoader.js.
      let firstPaint = 0;
      await loadCatalog(
        (batch) => {
          if (!batch.length) return;
          if (run !== loadRunRef.current) return;
          if (!firstPaint) {
            firstPaint = performance.now() - startedAt;
            setCatalogLoading(false);
          }
          const visible = applyControls(batch);
          accumulatedRef.current = accumulatedRef.current.concat(visible);
          setAllProducts(accumulatedRef.current);
        },
        { signal: undefined }
      );

      const controls = await controlsPromise;
      if (run !== loadRunRef.current) return;

      const visible = accumulatedRef.current;
      const blockedCount = controls?.blocked.size || 0;
      const overrideCount = controls
        ? Object.keys(controls.overrides).length + Object.keys(controls.additions).length
        : 0;
      console.log(
        `[ELECTRODY] Catalog ready: ${visible.length} visible in ${Math.round(
          performance.now() - startedAt
        )}ms (first paint ${Math.round(firstPaint)}ms)` +
          (blockedCount ? ` (${blockedCount} hidden, ${controls.source})` : '') +
          (overrideCount ? ` (${overrideCount} owner-edited)` : '')
      );
      // Warm the index once, against the finished catalog. Doing it per chunk
      // would rebuild the whole index ten times over.
      warmSearchIndex(visible);
    } catch (err) {
      if (run !== loadRunRef.current) return;
      console.error('Catalog load error:', err);
      showToast('Error loading catalog data', '⚠️');
    } finally {
      if (run === loadRunRef.current) setCatalogLoading(false);
    }
  }, [applyControls, showToast]);

  // Set when a view change is being driven deliberately (a button), so the
  // popstate handler knows to ignore the history events our own drawer-closing
  // calls generate. See navigateToView and the popstate handler below.
  //
  // It has to expire on its own: if no popstate follows (nothing called
  // history.back(), so there is nothing to swallow) a flag left set would eat
  // the user's next real Back press. Cleared on the next tick after the
  // synchronous push/navigate work has settled.
  const suppressPopRef = useRef(false);
  const suppressPopTimerRef = useRef(null);

  const armPopSuppress = useCallback(() => {
    suppressPopRef.current = true;
    if (suppressPopTimerRef.current) clearTimeout(suppressPopTimerRef.current);
    suppressPopTimerRef.current = setTimeout(() => {
      suppressPopRef.current = false;
      suppressPopTimerRef.current = null;
    }, 150);
  }, []);

  useEffect(() => () => {
    if (suppressPopTimerRef.current) clearTimeout(suppressPopTimerRef.current);
  }, []);

  const navigateToView = useCallback((view) => {
    // Guard against the popstate storm our own history.back() calls cause.
    // Closing the cart runs handleCloseCart -> history.back(), which fires
    // popstate asynchronously. When "Proceed to checkout" called
    // handleCloseCart() and then navigateToView('checkout') in the same tick,
    // that popstate landed AFTER the view had already been set and reset it to
    // 'catalog'. Traced on the running site:
    //   push {"view":"checkout"} -> popstate {"modal":"product"} -> popstate null
    // so the checkout silently never appeared and the previous view stayed.
    armPopSuppress();
    setCurrentView(view);
    setNavSeq((n) => n + 1);
    try {
      sessionStorage.setItem('electrody_active_view', view);
    } catch {}
    // Same path on purpose: the view changes, the URL does not.
    const entry = { view };
    if (window.history.state?.view !== view) {
      // A modal/drawer entry is a temporary overlay step, not a place the user
      // can meaningfully come back to. Pushing on top of it left the cart entry
      // stranded one step back, and Back from checkout landed on
      // {"modal":"cart"} - which the popstate handler read as "close the cart",
      // so it stayed on the checkout view instead of returning to the store.
      // Replacing the overlay entry keeps checkout directly reachable by Back.
      if (window.history.state?.modal) {
        window.history.replaceState(entry, '', window.location.pathname || '/');
      } else {
        window.history.pushState(entry, '', window.location.pathname || '/');
      }
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [armPopSuppress]);

  // Refs tracking open drawers/modals for mobile back-button intercept
  const cartOpenRef = useRef(cartOpen);
  cartOpenRef.current = cartOpen;
  const selectedProductRef = useRef(selectedProduct);
  selectedProductRef.current = selectedProduct;
  const authModalOpenRef = useRef(authModalOpen);
  authModalOpenRef.current = authModalOpen;

  const handleOpenCart = useCallback(() => {
    setCartOpen(true);
    if (window.history.state?.modal !== 'cart') {
      window.history.pushState(
        { ...(window.history.state || {}), modal: 'cart' },
        '',
        window.location.href
      );
    }
  }, []);

  const handleCloseCart = useCallback(() => {
    setCartOpen(false);
    if (window.history.state?.modal === 'cart') {
      window.history.back();
    }
  }, []);

  const handleOpenStarterKit = useCallback((section = null) => {
    setStarterKitSection(section);
    setSelectedProductId(null);
    setCurrentView('starter-kit');
    try {
      sessionStorage.setItem('electrody_active_view', 'starter-kit');
    } catch {}
    window.history.pushState({ view: 'starter-kit' }, '', window.location.href);
  }, []);

  const handleOpenProduct = useCallback((product) => {
    if (product?.id === STARTER_KIT_ID) {
      handleOpenStarterKit(null);
      return;
    }
    setSelectedProductId(product ? product.id : null);
    if (product && window.history.state?.modal !== 'product') {
      window.history.pushState(
        { ...(window.history.state || {}), modal: 'product' },
        '',
        window.location.href
      );
    }
  }, [handleOpenStarterKit]);

  const handleCloseProduct = useCallback(() => {
    setSelectedProductId(null);
    if (window.history.state?.modal === 'product') {
      window.history.back();
    }
  }, []);

  // Handles back/forward. Intercepts back when a drawer/modal is open so mobile
  // users return to the exact section they were browsing instead of exiting.
  useEffect(() => {
    const handlePopState = (e) => {
      // A view change we initiated ourselves. Our own history.back() calls (used
      // to close the cart and the product popup) generate popstate events that
      // arrive after navigateToView has already run. Acting on them would undo
      // the navigation, which is how "Proceed to checkout" used to land on the
      // catalog instead. Drop the next event and clear the flag; a real
      // back/forward press by the user arrives with no flag set.
      if (suppressPopRef.current) {
        suppressPopRef.current = false;
        return;
      }
      if (cartOpenRef.current) {
        setCartOpen(false);
        return;
      }
      if (selectedProductRef.current) {
        setSelectedProductId(null);
        return;
      }
      if (authModalOpenRef.current) {
        setAuthModalOpen(false);
        return;
      }

      setCurrentView(
        IN_APP_VIEWS.includes(e.state?.view) ? e.state.view : 'catalog'
      );
      setNavSeq((n) => n + 1);
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  useEffect(() => {
    document.title = VIEW_TITLES[currentView] || VIEW_TITLES.catalog;
  }, [currentView]);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', darkMode ? 'dark' : 'light');
  }, [darkMode]);

  // StrictMode intentionally double-invokes effects in development to expose
  // unsafe ones. With a multi-megabyte catalog that meant two full downloads on
  // every reload. The load is idempotent and side-effect-free apart from setting
  // state, so the second invocation is skipped. Owner-initiated refreshes
  // (after an edit) call loadCatalogData() directly and are not affected.
  const catalogLoadStarted = useRef(false);
  useEffect(() => {
    if (catalogLoadStarted.current) return;
    catalogLoadStarted.current = true;
    loadCatalogData();
  }, [loadCatalogData]);

  /**
   * Apply an admin edit to the live catalog without re-downloading anything.
   *
   * The obvious implementation - call loadCatalogData() after every save -
   * re-fetched all ten catalog parts, ~7 MB, to change one price. On localhost
   * that measured 33 ms, but on a normal connection it is seconds of empty
   * grid, and the whole page visibly resets. The catalog bytes have not
   * changed when someone edits a product, only the controls overlay has, so
   * this re-reads just that overlay and re-applies it to the products already
   * in memory.
   */
  const refreshOwnerEdits = useCallback(async () => {
    try {
      const fresh = await loadOverrides();
      const blocked = await loadBlocklist();

      controlsRef.current = {
        blocked: new Set(blocked.items.map((i) => i.id)),
        overrides: fresh.products,
        additions: fresh.additions,
        source: blocked.source,
      };
      addedRef.current = false;

      // Re-filter the list already held. applyControls re-applies owner edits and
      // appends additions, so this is the same transformation a full reload ends
      // with - minus the download.
      const merged = applyControls(accumulatedRef.current.length
        ? accumulatedRef.current
        : allProducts);
      accumulatedRef.current = merged;

      // The search index memoises by product id, so its cached entries still
      // point at the pre-edit copies and would answer with stale prices.
      clearSearchIndex();
      setAllProducts(merged);
    } catch (err) {
      // Falling back to a full reload keeps the edit visible even if the
      // lightweight path fails; the alternative is a silent no-op.
      console.warn('[ELECTRODY] fast edit refresh failed, reloading catalog:', err?.message);
      loadCatalogData();
    }
  }, [allProducts, applyControls, loadCatalogData]);

  const handleCopySku = (sku, e) => {
    if (e) e.stopPropagation();
    navigator.clipboard?.writeText(sku);
    setCopiedSku(sku);
    showToast(`Copied ${sku} to clipboard`, '📋');
    setTimeout(() => setCopiedSku(null), 2000);
  };

  // One ranked pass per query, shared by the dropdown and the grid.
  //
  // Header and App each used to call searchCatalog() for the same text, so every
  // search walked and sorted ~3,460 products twice. Computing it here once and
  // handing both consumers the result halves the work and guarantees the
  // dropdown and the results grid can never disagree.
  const searchResults = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    if (!q) return { rank: null, top: [], count: 0 };
    // Sort primarily by relevance, reference design bonuses, and natural component match,
    // so everyday components (Uno, ESP32, standard sensors) lead rather than expensive industrial kits.
    const ranked = searchCatalog(allProducts, q, {
      limit: allProducts.length,
      strongSlots: allProducts.length,
      priceFirst: false,
    });
    return {
      rank: new Map(ranked.map((p, i) => [p.id, i])),
      top: ranked.slice(0, 12),
      count: ranked.length,
    };
  }, [allProducts, searchQuery]);

  // Category counts
  const categories = useMemo(() => {
    const counts = {};
    allProducts.forEach((p) => {
      const cat = p.category || 'Other';
      counts[cat] = (counts[cat] || 0) + 1;
    });
    return Object.entries(counts)
      .sort((a, b) => b[1] - a[1])
      .map(([name, count]) => ({ name, count }));
  }, [allProducts]);

  // Sub-category counts, for whichever category is open. Driven by
  // `_droneCategory`, so it is empty for the eleven functional categories and
  // the toolbar's sub-row simply does not render for them.
  const subCategories = useMemo(() => {
    if (!selectedCategory) return [];
    const counts = {};
    allProducts.forEach((p) => {
      if (p.category !== selectedCategory) return;
      const sub = p._droneCategory;
      if (!sub) return;
      counts[sub] = (counts[sub] || 0) + 1;
    });
    return Object.entries(counts)
      .sort((a, b) => b[1] - a[1])
      .map(([name, count]) => ({ name, count }));
  }, [allProducts, selectedCategory]);

  // Leaving the category clears its sub-group, otherwise switching Motors ->
  // Drone -> Motors would keep a stale "Propeller" filter applied and show
  // nothing in Motors.
  useEffect(() => {
    setSelectedSubCategory(null);
  }, [selectedCategory]);

  // Filtered & Sorted Products with Parametric Voltage & Bus Filters
  const filteredProducts = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    const needsSpecs = selectedVoltage !== 'all' || selectedProtocol !== 'all';
    let result = allProducts.filter((item) => {
      if (selectedCategory && item.category !== selectedCategory) return false;
      if (selectedSubCategory && item._droneCategory !== selectedSubCategory) return false;
      if (inStockOnly && !item.inStock) return false;

      const price = Number(item.price) || 0;
      if (priceBracket === 'under100' && price > 100) return false;
      if (priceBracket === '100to500' && (price < 100 || price > 500)) return false;
      if (priceBracket === '500to2000' && (price < 500 || price > 2000)) return false;
      if (priceBracket === 'over2000' && price < 2000) return false;

      // extractSpecs() parses the name and description with a few dozen regexes.
      // It was being called for all ~3,460 products on every keystroke - about
      // 200 ms of blocking work - even when both parametric filters were set to
      // "all" and the result was discarded. Only pay for it when a filter
      // actually needs the value.
      if (needsSpecs) {
        const itemSpecs = extractSpecs(item);
        if (selectedVoltage !== 'all') {
          // "6-24V" is a friendlier name for the parser's "5V - 24V DC" label.
          const needle = selectedVoltage === '6-24V' ? '5V - 24V' : selectedVoltage;
          if (!itemSpecs.voltage.includes(needle)) return false;
        }
        if (selectedProtocol !== 'all') {
          if (!itemSpecs.interfaces.some(inf => inf.toLowerCase() === selectedProtocol.toLowerCase())) return false;
        }
      }

      return true;
    });

    // Membership comes from the shared ranking: an item matches when its id came
    // back from the single ranked walk above.
    const searchRank = searchResults.rank;
    if (q && searchRank) result = result.filter((item) => searchRank.has(item.id));

    switch (sortBy) {
      case 'price-asc':
        // Cheapest first, which is the order the owner asked for. Sorted on the
        // same field ProductCard renders, and coerced numerically because an
        // owner-added product can arrive with a missing or string price - a
        // plain `a.price - b.price` would then put that product first because
        // NaN comparisons are false, burying the grid under one bad record.
        result.sort((a, b) => {
          const pa = Number(a.price);
          const pb = Number(b.price);
          const na = Number.isFinite(pa) ? pa : Number.MAX_SAFE_INTEGER;
          const nb = Number.isFinite(pb) ? pb : Number.MAX_SAFE_INTEGER;
          if (na !== nb) return na - nb;
          // Same price: keep the better-stocked, better-imaged listing above.
          if (a.inStock !== b.inStock) return a.inStock ? -1 : 1;
          if (a.image && !b.image) return -1;
          if (!a.image && b.image) return 1;
          return 0;
        });
        break;
      case 'price-desc':
        result.sort((a, b) => (b.price || 0) - (a.price || 0));
        break;
      case 'name-asc':
        result.sort((a, b) => (a.name || '').localeCompare(b.name || ''));
        break;
      default:
        result.sort((a, b) => {
          // Search relevance first, most expensive of equally relevant first.
          if (q) {
            const ra = searchRank.has(a.id) ? searchRank.get(a.id) : Infinity;
            const rb = searchRank.has(b.id) ? searchRank.get(b.id) : Infinity;
            if (ra !== rb) return ra - rb;
          }
          if (a.inStock !== b.inStock) return a.inStock ? -1 : 1;
          if (a.image && !b.image) return -1;
          if (!a.image && b.image) return 1;
          return 0;
        });
    }
    return result;
  }, [allProducts, selectedCategory, selectedSubCategory, searchQuery, inStockOnly, priceBracket, selectedVoltage, selectedProtocol, sortBy, searchResults]);

  // Reset pagination on filter change
  useEffect(() => {
    setCurrentPage(1);
  }, [selectedCategory, selectedSubCategory, searchQuery, inStockOnly, priceBracket, selectedVoltage, selectedProtocol, sortBy]);

  // Cart operations
  const cartCount = useMemo(() => {
    return cart.reduce((sum, item) => sum + item.qty, 0);
  }, [cart]);

  const cartTotal = useMemo(() => {
    return cart.reduce((sum, item) => sum + (item.price || 0) * item.qty, 0);
  }, [cart]);

  const cartQtyMap = useMemo(() => {
    const map = {};
    cart.forEach((it) => {
      map[it.id] = it.qty;
    });
    return map;
  }, [cart]);

  const handleAddToCart = useCallback((product, qty = 1) => {
    setCart((prev) => {
      const idx = prev.findIndex((p) => p.id === product.id);
      if (idx > -1) {
        const updated = [...prev];
        updated[idx] = { ...updated[idx], qty: updated[idx].qty + qty };
        return updated;
      }
      return [...prev, { ...product, qty }];
    });
    const displayName = product.name.length > 38 ? product.name.slice(0, 38) + '…' : product.name;
    showToast(`Added ${displayName} to cart`, '⚡');
  }, [showToast]);

  const handleUpdateQty = useCallback((id, newQty) => {
    setCart((prev) => {
      if (newQty <= 0) {
        return prev.filter((it) => it.id !== id);
      }
      return prev.map((it) => (it.id === id ? { ...it, qty: newQty } : it));
    });
  }, []);

  // Mirror the cart to localStorage so the checkout tab (separate JS context) can hydrate.
  useEffect(() => {
    saveCart(cart);
  }, [cart]);

  // Also mirror it to Firestore while signed in, so the basket survives losing
  // the device. Debounced, because every quantity step would otherwise be a
  // write, and skipped entirely for a guest account where there is no uid to
  // write against.
  useEffect(() => {
    if (!user?.uid) return undefined;
    const handle = setTimeout(() => {
      saveCustomerCart(user.uid, cart);
    }, 1500);
    return () => clearTimeout(handle);
  }, [cart, user?.uid]);

  // On sign-in, adopt the account's saved cart. Only when this device has
  // nothing in it: a basket the buyer just built on this machine outranks one
  // left on another.
  const restoredFor = useRef(null);
  useEffect(() => {
    if (!user?.uid || restoredFor.current === user.uid) return;
    restoredFor.current = user.uid;
    if (cart.length > 0) return;
    let cancelled = false;
    fetchCustomerCart(user.uid).then((items) => {
      if (cancelled || !items.length) return;
      setCart(items);
      showToast(`Restored ${items.length} saved cart item(s)`, '🛒');
    });
    return () => {
      cancelled = true;
    };
  }, [user?.uid, cart.length, showToast]);

  const handleRestoreCartFromCloud = useCallback(
    (items) => {
      if (!items?.length) return;
      setCart(items);
      showToast(`Restored ${items.length} saved cart item(s)`, '🛒');
      navigateToView('catalog');
    },
    [showToast]
  );

  const handleRemoveFromCart = useCallback((id) => {
    setCart((prev) => prev.filter((it) => it.id !== id));
  }, []);

  // Signing out must take the basket with it.
  //
  // The cart lives in one localStorage slot shared by every visitor on the
  // device, so signing out used to leave the previous account's basket sitting
  // there: the badge still showed its items, the drawer still opened with
  // them, and anyone at the same machine - or signed out on the same browser -
  // saw a basket they never filled. It only cleared when someone emptied it.
  //
  // The account's saved copy in Firestore is deliberately left alone, so signing
  // back in restores the basket rather than silently losing it to a mis-click;
  // what is cleared is what is visible to anyone who is not that account.
  const lastSignedInUid = useRef(null);
  useEffect(() => {
    const previous = lastSignedInUid.current;
    const current = user?.uid || null;
    lastSignedInUid.current = current;
    if (!previous || current) return;
    setCart([]);
    clearCart();
    // Allow the cloud cart to be read back if the same account signs in again.
    restoredFor.current = null;
  }, [user?.uid]);

  // The order is on file, so the basket has done its job. Emptying it here -
  // rather than in the checkout - keeps one owner of the cart: the two effects
  // below then mirror the empty basket to localStorage and to the signed-in
  // account's saved cart on their own, and the header badge, the drawer and the
  // checkout cannot disagree about whether anything is still in it.
  //
  // Only called once the Firestore write has actually succeeded. If it failed
  // the customer still has to place the order, and emptying their basket would
  // throw away the only copy of it.
  const handleOrderPlaced = useCallback(() => {
    setCart([]);
  }, []);

  // Pagination slice
  const paginatedProducts = useMemo(() => {
    const start = (currentPage - 1) * itemsPerPage;
    return filteredProducts.slice(start, start + itemsPerPage);
  }, [filteredProducts, currentPage, itemsPerPage]);

  const hasActiveFilters = Boolean(
    selectedCategory ||
    selectedSubCategory ||
    searchQuery || 
    inStockOnly || 
    priceBracket !== 'all' || 
    selectedVoltage !== 'all' || 
    selectedProtocol !== 'all'
  );

  const resetAllFilters = () => {
    setSelectedCategory(null);
    setSelectedSubCategory(null);
    setSearchQuery('');
    setInStockOnly(false);
    setPriceBracket('all');
    setSelectedVoltage('all');
    setSelectedProtocol('all');
  };

  const handleSelectCategory = (cat, shouldScrollToProducts = false) => {
    setSelectedCategory(cat);
    if (currentView !== 'catalog') {
      navigateToView('catalog');
    }
    if (shouldScrollToProducts) {
      const performScroll = (retryCount = 0) => {
        const el = document.getElementById('catalog-products') || document.getElementById('catalog-section');
        if (el) {
          const isMobile = window.innerWidth <= 860;
          const header = document.querySelector('.site-header');
          const headerH = header ? header.offsetHeight : (isMobile ? 115 : 68);
          const toolbar = document.querySelector('.catalog-toolbar');
          const isToolbarSticky = toolbar && window.getComputedStyle(toolbar).position === 'sticky';
          const toolbarH = isToolbarSticky ? toolbar.offsetHeight : 0;
          const targetY = el.getBoundingClientRect().top + window.pageYOffset - (headerH + toolbarH + (isMobile ? 6 : 12));
          window.scrollTo({ top: Math.max(0, targetY), behavior: 'smooth' });
        } else if (retryCount < 6) {
          setTimeout(() => performScroll(retryCount + 1), 50);
        }
      };

      setTimeout(() => performScroll(0), 100);
    }
  };

  return (
    <div className="app-container">
      {/* Background Ambient Glow & Grid Mesh */}
      <div className="ambient-glow-mesh" />
      <div className="grid-overlay" />

      {/* Slim top bar. Pure CSS, no timers, so it can never strand itself. */}
      <div className="route-progress" key={navSeq} aria-hidden="true"><i /></div>

      {/* Checkout is a self-contained full-page view with its own header and
          footer, so the storefront chrome is suppressed for it. */}
      {currentView === 'checkout' ? (
        <div className="view-fade" key="checkout">
          <CheckoutNewPage
            onBackToCatalog={() => navigateToView('catalog')}
            onAddToCart={handleAddToCart}
            onOrderPlaced={handleOrderPlaced}
          />
        </div>
      ) : (
        <div className="view-fade" key={currentView}>

      {/* Floating Header (Robocraze Style) */}
      <Header
        searchQuery={searchQuery}
        searchResults={searchResults.top}
        totalMatchCount={searchResults.count}
        onSearchChange={setSearchQuery}
        darkMode={darkMode}
        onToggleTheme={() => setDarkMode(!darkMode)}
        cartCount={cartCount}
        cartSubtotal={cartTotal}
        onOpenCart={handleOpenCart}
        totalProducts={allProducts.length}
        allProducts={allProducts}
        onSelectProduct={(p) => handleOpenProduct(p)}
        onSelectCategory={handleSelectCategory}
        onOpenBOMMatcher={() => navigateToView('bom-matcher')}
        onOpenAdmin={() => navigateToView('admin')}
        onOpenCoordinator={() => navigateToView('coordinator')}
        onOpenDesk={() => navigateToView('desk')}
        onOpenAccessControl={() => navigateToView('access')}
        onNavigateHome={() => navigateToView('catalog')}
        onOpenOrders={() => navigateToView('orders')}
        onOpenAuthModal={() => setAuthModalOpen(true)}
        currentView={currentView}
        isProductModalOpen={Boolean(selectedProduct)}
      />

      {/* Main Content Area */}
      {authLoading && ['desk', 'admin', 'access'].includes(currentView) ? (
        <div className="store-container" style={{ minHeight: '65vh', display: 'grid', placeItems: 'center' }}>
          <div style={{ textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '12px' }}>
            <Loader2 className="spin" size={36} style={{ color: '#7c3aed' }} />
            <span style={{ fontSize: '0.85rem', color: '#64748b', fontWeight: 600 }}>Loading view...</span>
          </div>
        </div>
      ) : currentView === 'admin' && (isSuperAdmin || user?.email?.toLowerCase() === 'faheemabd1404@gmail.com') ? (
        <AdminPanel
          allProducts={allProducts}
          onCatalogChanged={refreshOwnerEdits}
          showToast={showToast}
        />
      ) : currentView === 'coordinator' && (canAccessCoordinatorHub || user?.email?.toLowerCase() === 'faheemabd1404@gmail.com') ? (
        <CoordinatorDashboard
          onBackToCatalog={() => navigateToView('catalog')}
        />
      ) : currentView === 'orders' ? (
        <MyOrdersPage
          onBackToCatalog={() => navigateToView('catalog')}
          onRestoreCart={handleRestoreCartFromCloud}
        />
      ) : currentView === 'desk' && (canAccessDesk || user?.email?.toLowerCase() === 'faheemabd1404@gmail.com') ? (
        <DeskPage
          onBackToCatalog={() => navigateToView('catalog')}
          allProducts={allProducts}
        />
      ) : currentView === 'access' && user?.email?.toLowerCase() === 'faheemabd1404@gmail.com' ? (
        <div className="store-container" style={{ padding: '1.5rem 1rem', maxWidth: '1000px', margin: '0 auto', minHeight: '80vh' }}>
          <div style={{ marginBottom: '1.25rem' }}>
            <button
              type="button"
              onClick={() => navigateToView('catalog')}
              className="btn-back-nav"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '0.4rem',
                padding: '0.45rem 0.9rem',
                borderRadius: 999,
                border: '1.5px solid #e2e8f0',
                background: '#ffffff',
                cursor: 'pointer',
                fontWeight: 600,
                fontSize: '0.8rem',
                color: '#0f172a',
                boxShadow: '0 2px 8px rgba(15, 23, 42, 0.05)'
              }}
            >
              ← Back to Storefront
            </button>
          </div>
          <DeskAccessControl user={user} showToast={showToast} />
        </div>
      ) : currentView === 'vendor' ? (
        <VendorPortalRedirect
          onBackToCatalog={() => navigateToView('catalog')}
        />
      ) : currentView === 'starter-kit' ? (
        <StarterKitPage
          product={allProducts.find((p) => p.id === STARTER_KIT_ID) || STARTER_KIT_FALLBACK_PRODUCT}
          onBackToCatalog={() => navigateToView('catalog')}
          onAddToCart={handleAddToCart}
          onUpdateQty={handleUpdateQty}
          cartQty={cartQtyMap[STARTER_KIT_ID] || 0}
          initialSection={starterKitSection}
        />
      ) : currentView === 'bom-matcher' ? (
        <BOMMatcherPage
          catalog={allProducts}
          onBackToCatalog={() => navigateToView('catalog')}
          onAddMultipleToCart={handleAddToCart}
          showToast={showToast}
        />
      ) : (
        <>
          {/* Hero Showcase Section */}
          <HeroSection
            selectedCategory={selectedCategory}
            onSelectCategory={handleSelectCategory}
            onOpenBOMMatcher={() => navigateToView('bom-matcher')}
            onOpenStarterKit={handleOpenStarterKit}
            totalProducts={allProducts.length}
            allProducts={allProducts}
          />

          {/* Main Catalog Storefront */}
          <main id="catalog-section" className="store-container" style={{ paddingBottom: '1.5rem' }}>
        {/* Modern Catalog Toolbar */}
        <CatalogToolbar
          categories={categories}
          selectedCategory={selectedCategory}
          onSelectCategory={setSelectedCategory}
          subCategories={subCategories}
          selectedSubCategory={selectedSubCategory}
          onSelectSubCategory={setSelectedSubCategory}
          totalItemsCount={allProducts.length}
          filteredCount={filteredProducts.length}
          priceBracket={priceBracket}
          onSelectPriceBracket={setPriceBracket}
          selectedVoltage={selectedVoltage}
          onSelectVoltage={setSelectedVoltage}
          selectedProtocol={selectedProtocol}
          onSelectProtocol={setSelectedProtocol}
          inStockOnly={inStockOnly}
          onToggleInStockOnly={setInStockOnly}
          sortBy={sortBy}
          onSelectSortBy={setSortBy}
          viewMode={viewMode}
          onSelectViewMode={setViewMode}
          hasActiveFilters={hasActiveFilters}
          onResetFilters={resetAllFilters}
        />

        {/* Products Rendering. While the FIRST chunk is in flight the grid shows
            a loading state, NOT the empty state - "No matching components
            found" during a catalog download reads as an empty shop. Scoped to
            the initial load so an edit or filter change still gets instant
            feedback. catalogLoading flips off as soon as the first ~700 KB of
            parts lands, so this is now a sub-second state rather than the whole
            download; the remaining parts stream into the grid behind it. */}
        {catalogLoading && allProducts.length === 0 ? (
          <div className="dev-empty-state" data-testid="catalog-loading">
            <Loader2 size={48} className="dev-empty-icon admin-spin" />
            <h3>Loading components…</h3>
            <p>Fetching the first batch — the rest streams in behind it.</p>
          </div>
        ) : filteredProducts.length === 0 ? (
          <div className="dev-empty-state">
            <Search size={48} className="dev-empty-icon" />
            <h3>No matching components found</h3>
            <p>
              Try adjusting your parametric voltage/protocol filters or search query.
            </p>
            <button
              type="button"
              className="btn-add-cart dev-btn-add-lg"
              onClick={resetAllFilters}
            >
              Reset All Filters
            </button>
          </div>
        ) : (
          <div id="catalog-products" className="catalog-products-wrapper" style={{ scrollMarginTop: '185px' }}>
            {viewMode === 'table' ? (
              /* Parametric BOM Table View */
              <div className="table-view-container dev-table-container">
            {/* Desktop Table View */}
            <div className="dev-table-desktop">
              <table className="pro-table dev-pro-table">
                <thead>
                  <tr>
                    <th>SKU / Part Code</th>
                    <th>Component Details</th>
                    <th>Operating Voltage</th>
                    <th>Primary Protocols</th>
                    <th>Category</th>
                    <th>Stock Status</th>
                    <th>Unit Price</th>
                    <th className="text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {paginatedProducts.map((p) => {
                    const sku = formatSku(p.id);
                    const specs = extractSpecs(p);
                    const qty = cartQtyMap[p.id] || 0;
                    const isCopied = copiedSku === sku;
                    const priceNum = Number(p.price) || 0;

                    return (
                      <tr key={p.id} onClick={() => handleOpenProduct(p)} className="dev-table-row">
                        {/* SKU with Copy trigger */}
                        <td>
                          <button
                            type="button"
                            className={`dev-sku-pill ${isCopied ? 'copied' : ''}`}
                            onClick={(e) => handleCopySku(sku, e)}
                            title="Click to copy SKU"
                          >
                            {isCopied ? <Check size={11} /> : <Copy size={11} />}
                            <span>{sku}</span>
                          </button>
                        </td>

                        {/* Component Name & MPN */}
                        <td>
                          <div className="dev-table-item-cell">
                            <img
                              src={p.image}
                              alt={p.name}
                              className="table-img-thumb"
                              referrerPolicy="no-referrer"
                              loading="lazy"
                              decoding="async"
                              onError={(e) => {
                                if (p.image && (p.image.includes('gorobo.amazecc') || p.image.includes('/images/products/')) && !e.target.dataset.triedGithub) {
                                  e.target.dataset.triedGithub = 'true';
                                  const fname = p.image.split('/').pop();
                                  e.target.src = `https://raw.githubusercontent.com/AmazeContinuityProjects/GoRoboOld/main/public/images/products/${fname}`;
                                }
                              }}
                            />
                            <div>
                              <span className="dev-table-mpn">{specs.mpn}</span>
                              <span className="dev-table-name" title={p.name}>{p.name}</span>
                            </div>
                          </div>
                        </td>

                        {/* Voltage */}
                        <td className="dev-mono-cell">{specs.voltage}</td>

                        {/* Protocols */}
                        <td>
                          <div className="flex gap-1 flex-wrap">
                            {specs.interfaces.slice(0, 2).map((inf, i) => (
                              <span key={i} className="dev-chip">{inf}</span>
                            ))}
                          </div>
                        </td>

                        {/* Category */}
                        <td className="dev-muted-cell">{p.category || 'Component'}</td>

                        {/* Stock Status */}
                        <td>
                          <span className={`dev-stock-badge ${p.inStock ? 'in-stock' : 'out-stock'}`}>
                            <span className="stock-dot" />
                            {p.inStock ? 'In Stock' : 'Pre-Order'}
                          </span>
                        </td>

                        {/* Price */}
                        <td>
                          <div className="dev-table-price">
                            <strong>{formatINR(priceNum)}</strong>
                          </div>
                        </td>

                        {/* Quick Actions */}
                        <td onClick={(e) => e.stopPropagation()} className="text-right">
                          <div className="dev-table-actions">
                            <button
                              type="button"
                              className="dev-btn-rfq-icon"
                              onClick={() => {
                                const url = generateWhatsAppRfqUrl({
                                  sku,
                                  mpn: specs.mpn,
                                  name: p.name,
                                  price: priceNum,
                                  qty: qty || 1
                                });
                                window.open(url, '_blank', 'noopener,noreferrer');
                              }}
                              title="Instant WhatsApp RFQ"
                            >
                              <MessageSquare size={13} />
                            </button>

                            {qty > 0 ? (
                              <div className="dev-table-qty-stepper in-cart" onClick={(e) => e.stopPropagation()}>
                                <button
                                  type="button"
                                  className="dev-table-qty-btn minus"
                                  onClick={() => handleUpdateQty(p.id, qty - 1)}
                                  title="Decrease quantity in cart"
                                  aria-label="Decrease quantity"
                                >
                                  <Minus size={12} />
                                </button>
                                <span className="dev-table-qty-count">{qty}</span>
                                <button
                                  type="button"
                                  className="dev-table-qty-btn plus"
                                  onClick={() => handleUpdateQty(p.id, qty + 1)}
                                  title="Increase quantity in cart"
                                  aria-label="Increase quantity"
                                >
                                  <Plus size={12} />
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                className="btn-add-cart dev-btn-add-sm"
                                onClick={() => handleAddToCart(p)}
                              >
                                <ShoppingBag size={12} /> Add
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Responsive List View: Full Width, No Scrolling, High Visibility */}
            <div className="dev-table-mobile-list">
              {paginatedProducts.map((p) => {
                const sku = formatSku(p.id);
                const specs = extractSpecs(p);
                const qty = cartQtyMap[p.id] || 0;
                const isCopied = copiedSku === sku;
                const priceNum = Number(p.price) || 0;

                return (
                  <div key={p.id} className="dev-mobile-card" onClick={() => handleOpenProduct(p)}>
                    {/* Top Row: SKU, Stock, and Price */}
                    <div className="dev-mcard-top">
                      <div className="dev-mcard-sku-group">
                        <button
                          type="button"
                          className={`dev-sku-pill ${isCopied ? 'copied' : ''}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleCopySku(sku, e);
                          }}
                          title="Click to copy SKU"
                        >
                          {isCopied ? <Check size={11} /> : <Copy size={11} />}
                          <span>{sku}</span>
                        </button>
                        <span className={`dev-stock-badge ${p.inStock ? 'in-stock' : 'out-stock'}`}>
                          <span className="stock-dot" />
                          {p.inStock ? 'In Stock' : 'Pre-Order'}
                        </span>
                      </div>
                      <div className="dev-table-price">
                        <strong>{formatINR(priceNum)}</strong>
                      </div>
                    </div>

                    {/* Middle Row: Thumb, Name, MPN, Category & Specs */}
                    <div className="dev-mcard-body">
                      <img
                        src={p.image}
                        alt={p.name}
                        className="table-img-thumb"
                        referrerPolicy="no-referrer"
                        loading="lazy"
                        decoding="async"
                        onError={(e) => {
                          if (p.image && (p.image.includes('gorobo.amazecc') || p.image.includes('/images/products/')) && !e.target.dataset.triedGithub) {
                            e.target.dataset.triedGithub = 'true';
                            const fname = p.image.split('/').pop();
                            e.target.src = `https://raw.githubusercontent.com/AmazeContinuityProjects/GoRoboOld/main/public/images/products/${fname}`;
                          }
                        }}
                      />
                      <div className="dev-mcard-details">
                        {specs.mpn && <span className="dev-table-mpn">{specs.mpn}</span>}
                        <h4 className="dev-mcard-name">{p.name}</h4>
                        <div className="dev-mcard-meta">
                          <span className="dev-muted-cell">{p.category || 'Component'}</span>
                          {specs.voltage && specs.voltage !== '—' && (
                            <span className="dev-chip">{specs.voltage}</span>
                          )}
                          {specs.interfaces.slice(0, 2).map((inf, i) => (
                            <span key={i} className="dev-chip">{inf}</span>
                          ))}
                        </div>
                      </div>
                    </div>

                    {/* Actions Row: High Contrast, Prominent Buttons */}
                    <div className="dev-mcard-actions" onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        className="btn-dev-mobile-rfq"
                        onClick={() => {
                          const url = generateWhatsAppRfqUrl({
                            sku,
                            mpn: specs.mpn,
                            name: p.name,
                            price: priceNum,
                            qty: qty || 1
                          });
                          window.open(url, '_blank', 'noopener,noreferrer');
                        }}
                      >
                        <MessageSquare size={13} />
                        <span>Instant RFQ</span>
                      </button>

                      {qty > 0 ? (
                        <div className="dev-card-qty-stepper in-cart dev-mcard-stepper" onClick={(e) => e.stopPropagation()}>
                          <button
                            type="button"
                            className="dev-card-qty-btn minus"
                            onClick={() => handleUpdateQty(p.id, qty - 1)}
                            title="Decrease quantity in cart"
                            aria-label="Decrease quantity"
                          >
                            <Minus size={13} />
                          </button>
                          <div className="dev-card-qty-label" title={`In Cart: ${qty}`}>
                            <span className="dev-card-qty-count">{qty}</span>
                            <span className="dev-card-qty-subtext">in cart</span>
                          </div>
                          <button
                            type="button"
                            className="dev-card-qty-btn plus"
                            onClick={() => handleUpdateQty(p.id, qty + 1)}
                            title="Increase quantity in cart"
                            aria-label="Increase quantity"
                          >
                            <Plus size={14} />
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          className="btn-dev-mobile-add"
                          onClick={() => handleAddToCart(p)}
                        >
                          <ShoppingBag size={13} />
                          <span>Add to Cart</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ) : (
          /* High-Density Grid & Compact Grid View */
          <div className={`products-grid ${viewMode === 'compact' ? 'compact' : ''}`}>
            {paginatedProducts.map((p) => (
              <ProductCard
                key={p.id}
                product={p}
                onAddToCart={handleAddToCart}
                onUpdateQty={handleUpdateQty}
                onViewDetails={handleOpenProduct}
                cartQty={cartQtyMap[p.id] || 0}
                viewMode={viewMode}
              />
            ))}
          </div>
        )}
      </div>
      )}

        {/* Pagination */}
        <Pagination
          currentPage={currentPage}
          totalItems={filteredProducts.length}
          itemsPerPage={itemsPerPage}
          onPageChange={setCurrentPage}
        />
      </main>
      </>
      )}

      {/* Interactive Product Drawer / Modal */}
      <ProductModal
        product={selectedProduct}
        isOpen={Boolean(selectedProduct)}
        onClose={handleCloseProduct}
        onAddToCart={handleAddToCart}
        cartQty={selectedProduct ? (cartQtyMap[selectedProduct.id] || 0) : 0}
        onCatalogChanged={refreshOwnerEdits}
        showToast={showToast}
      />

      {/* Slide-out Cart Drawer */}
      <CartDrawer
        isOpen={cartOpen}
        onClose={handleCloseCart}
        items={cart}
        onRemove={handleRemoveFromCart}
        onUpdateQty={handleUpdateQty}
        total={cartTotal}
        onOpenCheckout={() => {
          // Close the drawer WITHOUT the history.back(). handleCloseCart calls
          // history.back(), which is correct for a plain dismiss (Back should
          // return to where the drawer was opened from) but wrong here: it runs
          // before navigateToView pushes {"view":"checkout"}, so the browser
          // traverses back to the pre-checkout entry and our state is replaced
          // by null. Checkout then rendered with no history entry of its own,
          // so pressing Back exited rather than returning to the store.
          // navigateToView already sets currentView, which unmounts the drawer.
          setCartOpen(false);
          navigateToView('checkout');
        }}
        totalProducts={allProducts.length}
      />


      {/* Auth / Login Modal */}
      <AuthModal
        isOpen={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
      />

      {/* Toast Notification */}
      {toast && (
        <div className="toast-box dev-toast" role="status" aria-live="polite">
          <span className="toast-icon">{toast.icon}</span>
          <span className="toast-msg">{toast.message}</span>
        </div>
      )}

      {/* Mobile Bottom Navigation */}
      <MobileBottomNav 
        currentView={currentView}
        onNavigate={navigateToView}
        cartCount={cartCount}
        onOpenCart={handleOpenCart}
        onOpenAuthModal={() => setAuthModalOpen(true)}
      />

      {/* Footer */}
      <SiteFooter
        onNavigateHome={() => navigateToView('catalog')}
        onOpenBOMMatcher={() => navigateToView('bom-matcher')}
        totalProducts={allProducts.length}
      />
        </div>
      )}
    </div>
  );
}

export default App;
