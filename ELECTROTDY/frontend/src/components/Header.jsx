import { memo, useState, useRef, useEffect, useMemo, Fragment } from 'react';
import { useAuth } from '../context/AuthContext';
import { 
  Cpu, 
  Search, 
  Sun, 
  Moon, 
  ShoppingBag, 
  MessageSquare, 
  ChevronDown, 
  LogOut, 
  Zap, 
  FileSpreadsheet, 
  Truck, 
  Users,
  Timer,
  Clock,
  TrendingUp,
  RadioTower,
  BatteryCharging,
  Wifi,
  Cog,
  ArrowRight,
  CornerDownLeft,
  SlidersHorizontal,
  ExternalLink,
  Tag,
  Settings2,
  Package,
  GraduationCap,
  LayoutDashboard,
  ShieldCheck
} from 'lucide-react';
import { formatSku } from '../utils/specExtractor';
import { PRIMARY_WHATSAPP, WHATSAPP_DESKS, whatsappLink } from '../utils/contacts';

function formatINR(amount) {
  if (amount === undefined || amount === null || isNaN(amount)) return '₹0';
  return '₹' + Math.round(Number(amount)).toLocaleString('en-IN');
}

const POPULAR_SEARCHES = [
  'Arduino Uno R3 DIP Version',
  'L298N Dual H-Bridge Motor Driver',
  // The old first entry here read "ESP32 WROOM DevKit V1", naming a listing
  // that no longer exists: it was hidden as a duplicate of the single ESP32
  // DevKit record, so the top chip led customers to a search with no results.
  // This phrasing matches a board that is on sale.
  'ESP32 Dev Kit V1'
];

// Lucide components, not emoji. The emoji set rendered as full-colour glyphs
// inside an otherwise monochrome dark panel - the only saturated pixels on the
// screen, at 11px, next to 11px monochrome type everywhere else.
const DOMAIN_QUICK_FILTERS = [
  { name: 'Dev Boards & MCUs', cat: 'Development Boards & Microcontrollers', Icon: Cpu },
  { name: 'Sensors & Transducers', cat: 'Sensors & Transducers', Icon: RadioTower },
  { name: 'Motors & Drivers', cat: 'Motors, Drivers & Robotics', Icon: Cog },
  { name: 'Power & Batteries', cat: 'Power Supplies & Batteries', Icon: BatteryCharging },
  { name: 'Wireless & RF', cat: 'Wireless & Communication', Icon: Wifi }
];

/**
 * Marks the part of a name that matched the query.
 *
 * It used to wrap every matched character in a violet <mark>, which turned
 * "Raspberry" into seven separate violet blocks - the row then read as a
 * confetti of colours rather than as one product name. The match is carried by
 * weight and a hairline underline in the name's own colour instead, so it
 * stays legible on the always-dark dropdown panel without adding a second hue.
 */
function highlightText(text = '', query = '') {
  const q = query.trim();
  if (!q) return text;
  const needle = q.toLowerCase();
  const parts = text.split(new RegExp(`(${q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi'));
  return parts.map((part, i) =>
    part.toLowerCase() === needle ? (
      <mark key={i} className="search-highlight-mark">{part}</mark>
    ) : part
  );
}

function Header({ 
  searchQuery, 
  onSearchChange, 
  searchResults = [],
  totalMatchCount = 0,
  darkMode, 
  onToggleTheme, 
  cartCount, 
  cartSubtotal = 0,
  onOpenCart, 
  totalProducts = 1200,
  allProducts = [],
  onSelectProduct,
  onSelectCategory,
  onOpenBOMMatcher, 
  onOpenAdmin,
  onNavigateHome,
  onOpenOrders,
  onOpenCoordinator,
  onOpenDesk,
  onOpenAccessControl,
  onOpenAuthModal,
  currentView = 'catalog',
  isProductModalOpen = false
}) {
  const { user, customerData, signInWithGoogle, logOut, isAdmin, isSuperAdmin, canAccessDesk, canAccessCoordinatorHub, coordinatorProfile } = useAuth();
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [searchFocused, setSearchFocused] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(-1);

  // Recently searched items state backed by localStorage
  const [recentSearches, setRecentSearches] = useState(() => {
    try {
      const saved = localStorage.getItem('electrody_recent_searches');
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });

  const addRecentSearch = (term) => {
    if (!term || typeof term !== 'string') return;
    const clean = term.trim();
    if (!clean) return;
    setRecentSearches(prev => {
      const updated = [clean, ...prev.filter(t => t.toLowerCase() !== clean.toLowerCase())].slice(0, 5);
      try {
        localStorage.setItem('electrody_recent_searches', JSON.stringify(updated));
      } catch {}
      return updated;
    });
  };

  const clearRecentSearches = (e) => {
    if (e) e.stopPropagation();
    setRecentSearches([]);
    try {
      localStorage.removeItem('electrody_recent_searches');
    } catch {}
  };

  const userMenuRef = useRef(null);
  const searchInputRef = useRef(null);
  const searchContainerRef = useRef(null);
  const prevModalOpen = useRef(false);

  // Typing must not re-render the whole application.
  const [localQuery, setLocalQuery] = useState(searchQuery);

  // Keep the page still while the search box has focus.
  //
  // THE BUG THIS FIXES
  // Pressing Backspace in the search box moved the page. Measured on the
  // running site: scrolled to the bottom at y=2674, one Backspace jumped the
  // viewport to y=1519 - a 1,155px lurch, and ~15px on every further keystroke.
  //
  // WHY IT HAPPENED
  // Nothing in the search code scrolled. Typing shrinks the result set (25
  // cards -> 13 -> 6), so the document gets shorter: scrollHeight fell
  // 4,841 -> 3,574 -> 3,011. The viewport was then standing past the new
  // maximum scroll offset, so the browser clamped the position to keep it
  // valid. The page appears to jump upward because content disappeared beneath
  // it, not because anything asked to scroll.
  //
  // THE FIX
  // While the search box is focused, remember where the reader was and restore
  // it as the query settles. Nothing is anchored when the box is not focused, so
  // ordinary scrolling and jumping to the catalog from a category are untouched.
  // Locking is skipped when the reader is already at the top, because pinning
  // someone at y=0 would be worse than the original bug.
  const searchScrollLockRef = useRef(null);

  // Capture the position the moment the reader reaches for the box, BEFORE the
  // browser scrolls. Focusing a sticky-header input can nudge the viewport
  // (the header settling, the dropdown reserving space) and that nudge lands
  // before the effect below runs, so locking there captured the already-moved
  // value and the page still crept upward by ~15px. Reading it on pointerdown
  // captures where they actually were.
  const captureSearchScroll = () => {
    if (searchScrollLockRef.current === null && window.scrollY > 8) {
      searchScrollLockRef.current = window.scrollY;
    }
  };

  useEffect(() => {
    if (!searchFocused) {
      searchScrollLockRef.current = null;
      return undefined;
    }
    // No pointerdown (keyboard focus via "/" or Cmd+K): fall back to wherever
    // the viewport is now, which for those paths is stable.
    if (searchScrollLockRef.current === null) {
      if (window.scrollY > 8) searchScrollLockRef.current = window.scrollY;
      else return undefined;
    }
    const locked = searchScrollLockRef.current;

    // Re-apply over several frames: results land after the 120ms debounce plus
    // ranking, and the browser clamps whenever the document next shrinks. One
    // rAF would fire before that reflow.
    let frames = 0;
    let raf = 0;
    const hold = () => {
      if (Math.abs(window.scrollY - locked) > 1) window.scrollTo(0, locked);
      frames += 1;
      if (frames < 12) raf = requestAnimationFrame(hold);
    };
    raf = requestAnimationFrame(hold);
    return () => cancelAnimationFrame(raf);
  }, [searchFocused, localQuery]);

  // Re-open/retain search dropdown focus when product modal is closed if user was searching
  useEffect(() => {
    if (prevModalOpen.current && !isProductModalOpen) {
      if (localQuery && localQuery.trim().length > 0) {
        setSearchFocused(true);
      }
    }
    prevModalOpen.current = isProductModalOpen;
  }, [isProductModalOpen, localQuery]);

  // Click outside to close menus
  useEffect(() => {
    function handleClickOutside(e) {
      if (userMenuRef.current && !userMenuRef.current.contains(e.target)) {
        setUserMenuOpen(false);
      }
      // If modal is open, clicks in modal or drawer shouldn't close search state
      if (isProductModalOpen) return;
      if (searchContainerRef.current && !searchContainerRef.current.contains(e.target)) {
        setSearchFocused(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isProductModalOpen]);

  // Keyboard shortcut: Cmd/Ctrl + K or '/' to focus search
  useEffect(() => {
    function handleKeyDown(e) {
      if ((e.key === '/' || (e.metaKey && e.key === 'k') || (e.ctrlKey && e.key === 'k')) && 
          document.activeElement !== searchInputRef.current) {
        e.preventDefault();
        searchInputRef.current?.focus();
        setSearchFocused(true);
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  // Typing must not re-render the whole application.
  //
  // The input previously called onSearchChange() on every keystroke, which
  // updated state in App and re-rendered HeroSection, the toolbar, the grid and
  // all 25 product cards - React cannot skip that because the props genuinely
  // changed. The visible cost was a stutter on every single character.
  //
  // So the text lives here, locally, and the app is only told after a pause:
  //   keystroke -> setLocalQuery      (only this component re-renders)
  //   120 ms idle -> rank + notify    (the app re-renders once)
  // The box therefore stays instant and the heavy tree is untouched while you
  // type. The pause is also what stops each keystroke triggering a full scan.

  // Follow the app when it changes the query for us (Reset All Filters, or a
  // category click). Comparing against localQuery keeps this from fighting the
  // user's own typing.
  useEffect(() => {
    if (searchQuery !== localQuery) setLocalQuery(searchQuery);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchQuery]);

  useEffect(() => {
    const timer = setTimeout(() => {
      if (localQuery !== searchQuery) onSearchChange(localQuery);
    }, 120);
    return () => clearTimeout(timer);
  }, [localQuery]); // eslint-disable-line react-hooks/exhaustive-deps

  // The ranking is computed once in App and handed down, rather than being
  // recomputed here. Two consumers ranking the same query meant walking and
  // sorting the whole catalog twice per search, and it let the dropdown and the
  // grid drift apart.

  // Reset keyboard highlight on search change
  useEffect(() => {
    setHighlightedIndex(-1);
  }, [searchQuery]);

  // Keyboard navigation inside search dropdown
  const handleSearchKeyDown = (e) => {
    if (!searchFocused) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (searchResults.length > 0) {
        setHighlightedIndex(prev => (prev + 1) % searchResults.length);
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (searchResults.length > 0) {
        setHighlightedIndex(prev => (prev <= 0 ? searchResults.length - 1 : prev - 1));
      }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      // Prefer the highlighted suggestion; if nothing is highlighted but matches
      // exist, open the first one. Previously this fell through to scrolling the
      // page down to the catalog, so the same keypress behaved differently
      // depending on whether the arrow keys had been used.
      const target =
        highlightedIndex >= 0 ? searchResults[highlightedIndex] : searchResults[0];

      if (target) {
        handleSelectProductItem(target);
      } else {
        if (localQuery && localQuery.trim().length > 0) {
          addRecentSearch(localQuery.trim());
        }
        // No matches at all: reveal the catalog so the empty state is visible.
        setSearchFocused(false);
        if (localQuery !== searchQuery) onSearchChange(localQuery);
        if (currentView !== 'catalog' && onNavigateHome) {
          onNavigateHome();
        }
        const el = document.getElementById('catalog-section');
        if (el) el.scrollIntoView({ behavior: 'smooth' });
      }
    } else if (e.key === 'Escape') {
      setSearchFocused(false);
      searchInputRef.current?.blur();
    }
  };

  const handleSelectProductItem = (product) => {
    if (localQuery && localQuery.trim().length > 0) {
      addRecentSearch(localQuery.trim());
      // Flush the debounce before navigating: a view change remounts Header, and
      // the fresh instance reads searchQuery — without this the term could be lost.
      if (localQuery !== searchQuery) onSearchChange(localQuery);
    } else if (product && product.name) {
      addRecentSearch(product.name);
    }
    setSearchFocused(false);
    if (onSelectProduct) {
      onSelectProduct(product);
    }
  };

  const handleQuickSearchClick = (term) => {
    addRecentSearch(term);
    // Fill the box and rank results in place — no forced trip to the catalog,
    // so the search bar stays open on whatever section is behind it.
    setLocalQuery(term);
    onSearchChange(term);
    setSearchFocused(true);
    searchInputRef.current?.focus();
  };

  const handleDomainFilterClick = (catName) => {
    setSearchFocused(false);
    if (onSelectCategory) {
      onSelectCategory(catName, true);
    }
    if (currentView !== 'catalog' && onNavigateHome) {
      onNavigateHome();
    }
  };

  // The strip is a row of self-contained pills, not one run-on sentence.
  //
  // It used to be four loose nodes on a single nowrap line, so the numbers were
  // pushed off the right edge and wrapped/split mid-number by the marquee. Three
  // rules fix that: every pill never shrinks or wraps, the separator is a drawn
  // dot rather than a text character that can end up stranded, and each desk is
  // its own pill with its own wa.me link - two numbers in one string ("+91
  // 88254 71588 · +91 89250 25737") read as one broken token and could only ever
  // link to one desk.
  //
  // The strip content is rendered twice so the phone marquee can loop with no
  // gap. The duplicate is hidden from assistive tech and the tab order, and CSS
  // hides it entirely on desktop where nothing scrolls.
  const renderAnnouncementTrack = (isDuplicate = false) => (
    <div
      className={`announcement-track${isDuplicate ? ' announcement-track--dup' : ''}`}
      aria-hidden={isDuplicate ? 'true' : undefined}
    >
      <span className="announcement-pill announcement-pill--dispatch">
        <Zap size={13} />
        <span>
          Same-day dispatch on orders placed before&nbsp;4&nbsp;PM
        </span>
      </span>

      <span className="announcement-dot" aria-hidden="true" />

      <a
        href="https://chat.whatsapp.com/EQHFdKbQ8vN6JTd5vFtE4P"
        target="_blank"
        rel="noopener noreferrer"
        className="announcement-pill announcement-community-link"
        title="Join WhatsApp Community Channel for Stock Drops & Exclusive Lab Offers"
        tabIndex={isDuplicate ? -1 : undefined}
      >
        <Users size={13} />
        <span>Join WhatsApp Community</span>
      </a>

      <span className="announcement-dot" aria-hidden="true" />

      {/* The hard promise, stated as a number. The opening pill says same-day
          for anything placed before 4 PM; this is the commitment underneath it -
          seven hours - which is the only version of the claim a buyer can
          actually hold you to. */}
      <span className="announcement-pill announcement-pill--reach">
        <Timer size={13} />
        <span>
          Guaranteed shipping within&nbsp;7&nbsp;hours of ordering
        </span>
      </span>

      {WHATSAPP_DESKS.map((desk) => (
        <Fragment key={desk.phone}>
          <span className="announcement-dot" aria-hidden="true" />
          <a
            href={whatsappLink(desk.phone)}
            target="_blank"
            rel="noopener noreferrer"
            className="announcement-pill announcement-link"
            title={`WhatsApp ${desk.label} — ${desk.display}`}
            tabIndex={isDuplicate ? -1 : undefined}
          >
            <MessageSquare size={13} />
            <span className="announcement-phone">
              {/* NBSP-joined: a plain-spaced phone number is a legal line break,
                  and that is what produced "+91 88254" / "71588" in the bar. */}
              {desk.display.replace(/\s+/g, '\u00A0')}
            </span>
          </a>
        </Fragment>
      ))}
    </div>
  );

  return (
    <header className="site-header">
      {/* ── Top Announcement Banner (Robocraze Style) ── */}
      <div className="top-announcement-strip">
        <div className="store-container announcement-inner">
          {renderAnnouncementTrack(false)}
          {renderAnnouncementTrack(true)}
        </div>
      </div>

      {/* ── Main Header Navbar ── */}
      <div className="store-container">
        <div className="header-inner">
          {/* Brand Logo */}
          <div className="brand-group" onClick={onNavigateHome || (() => window.scrollTo({ top: 0, behavior: 'smooth' }))}>
            {/* ZyphraVision's mark, not a generic chip glyph: the storefront is
                their platform, and the header mark is the one piece of identity
                a buyer sees before they read anything else. */}
            <span className="brand-icon-box brand-icon-box--mark">
              <img
                src="/images/zyphravision-logo.png"
                alt="ZyphraVision"
                className="brand-mark-img"
                width="22"
                height="22"
              />
            </span>
            <div className="brand-text">
              <span className="brand-name">ELECTRO<span className="brand-accent">DY</span></span>
              <span className="brand-sub">ROBOTICS & AI PLATFORM</span>
            </div>
          </div>

          {/* Center Search Bar with Instant Autocomplete Omnibar */}
          <div className="header-search-wrap" ref={searchContainerRef}>
            <div className={`header-search-box ${searchFocused ? 'is-active' : ''}`}>
              <Search size={16} color="var(--text-muted)" />
              <input
                ref={searchInputRef}
                type="text"
                className="header-search-input"
                placeholder={`Search ${totalProducts.toLocaleString()}+ parts (e.g. ESP32, MPU9250, APM 2.8, L298N, Relay)...`}
                value={localQuery}
                onFocus={() => setSearchFocused(true)}
                onPointerDown={captureSearchScroll}
                onKeyDown={handleSearchKeyDown}
                onChange={(e) => {
                  // Typing must never yank the shopper to the catalog: the
                  // dropdown ranks live results for the view already on screen.
                  // Navigation only happens for deliberate picks (result, category,
                  // "View all") — see handleSelectProductItem & friends.
                  setLocalQuery(e.target.value);
                  setSearchFocused(true);
                }}
              />
              {localQuery ? (
                <button 
                  type="button" 
                  onClick={() => {
                    setLocalQuery('');
                    onSearchChange('');
                    searchInputRef.current?.focus();
                  }}
                  className="search-clear-btn"
                  title="Clear search"
                >
                  &times;
                </button>
              ) : (
                <span className="search-shortcut-pill">⌘K</span>
              )}
            </div>

            {/* ── Instant Search Autocomplete Dropdown ── */}
            {searchFocused && (
              <div className="instant-search-dropdown" onMouseDown={(e) => e.stopPropagation()}>
                {(localQuery || '').trim().length === 0 ? (
                  /* State A: Zero-query recent/popular suggestions */
                  <div className="search-dropdown-empty-state">
                    {recentSearches && recentSearches.length > 0 && (
                      <>
                        <div className="search-dropdown-section-title recent-search-title">
                          <div className="recent-title-group">
                            <Clock size={13} className="search-section-icon text-cyan" />
                            <span>Recently Searched</span>
                          </div>
                          <button
                            type="button"
                            className="clear-recent-btn"
                            onClick={clearRecentSearches}
                            title="Clear recent searches"
                          >
                            Clear
                          </button>
                        </div>
                        <ul className="popular-searches-list recent-searches-list">
                          {recentSearches.map((term, i) => (
                            <li key={i}>
                              <button
                                type="button"
                                className="popular-search-item"
                                onClick={() => handleQuickSearchClick(term)}
                              >
                                <Clock size={13} className="search-item-clock text-muted" />
                                <span className="search-item-text">{term}</span>
                                <ArrowRight size={14} className="search-item-arrow" />
                              </button>
                            </li>
                          ))}
                        </ul>
                        <div className="search-dropdown-divider" />
                      </>
                    )}

                    <div className="search-dropdown-section-title">
                      <TrendingUp size={13} className="search-section-icon" />
                      <span>Popular Prototyping Searches</span>
                    </div>
                    <ul className="popular-searches-list">
                      {POPULAR_SEARCHES.map((term, i) => (
                        <li key={i}>
                          <button
                            type="button"
                            className="popular-search-item"
                            onClick={() => handleQuickSearchClick(term)}
                          >
                            <span className="search-item-rank">{i + 1}</span>
                            <span className="search-item-text">{term}</span>
                            <ArrowRight size={14} className="search-item-arrow" />
                          </button>
                        </li>
                      ))}
                    </ul>

                    <div className="search-dropdown-divider" />

                    <div className="search-dropdown-section-title">
                      <SlidersHorizontal size={13} className="search-section-icon" />
                      <span>Explore by Hardware Domain</span>
                    </div>
                    <div className="domain-chips-grid">
                      {DOMAIN_QUICK_FILTERS.map(({ name, cat, Icon }) => (
                        <button
                          key={cat}
                          type="button"
                          className="domain-quick-chip"
                          onClick={() => handleDomainFilterClick(cat)}
                        >
                          <Icon size={13} className="domain-chip-icon" />
                          <span className="domain-chip-name">{name}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                ) : (
                  /* State B: Live matching items */
                  <div className="search-dropdown-results-state">
                    {searchResults.length > 0 ? (
                      <>
                        <div className="search-dropdown-section-title">
                          <Tag size={13} className="text-emerald" />
                          <span>Matching Hardware Components ({searchResults.length} shown of {totalMatchCount})</span>
                        </div>
                        <div className="search-results-list">
                          {searchResults.map((product, idx) => {
                            const isHighlighted = idx === highlightedIndex;
                            const sku = formatSku(product.id);
                            const unitPrice = Number(product.price) || 0;

                            return (
                              <div
                                key={product.id || idx}
                                className={`search-result-row ${isHighlighted ? 'is-highlighted' : ''}`}
                                onMouseEnter={() => setHighlightedIndex(idx)}
                                onClick={() => handleSelectProductItem(product)}
                              >
                                <div className="result-thumb-box">
                                  {product.image ? (
                                    <img 
                                      src={product.image} 
                                      alt={product.name} 
                                      className="result-thumb-img"
                                      referrerPolicy="no-referrer"
                                    />
                                  ) : (
                                    <Cpu size={18} className="result-thumb-fallback" />
                                  )}
                                </div>

                                <div className="result-meta-box">
                                  <div className="result-name-row">
                                    <span className="result-name">
                                      {highlightText(product.name, searchQuery)}
                                    </span>
                                  </div>
                                  <div className="result-tags-row">
                                    <span className="result-sku-tag">{sku}</span>
                                    <span className="result-cat-tag">{product.category}</span>
                                    <span className={`result-stock-dot ${product.inStock ? 'in' : 'out'}`}>
                                      {product.inStock ? '● In Stock' : '● Pre-Order'}
                                    </span>
                                  </div>
                                </div>

                                <div className="result-price-box">
                                  <span className="result-price-val">{formatINR(unitPrice)}</span>
                                </div>
                              </div>
                            );
                          })}
                        </div>

                        {/* Dropdown Action Footer */}
                        <div className="search-dropdown-footer">
                          <button
                            type="button"
                            className="search-footer-action-btn"
                            onClick={() => {
                              setSearchFocused(false);
                              if (localQuery !== searchQuery) onSearchChange(localQuery);
                              if (currentView !== 'catalog' && onNavigateHome) {
                                onNavigateHome();
                              }
                              const el = document.getElementById('catalog-section');
                              if (el) el.scrollIntoView({ behavior: 'smooth' });
                            }}
                          >
                            <span>View all {totalMatchCount} matching components in Catalog</span>
                            <CornerDownLeft size={13} className="enter-key-icon" />
                          </button>
                        </div>
                      </>
                    ) : (
                      <div className="search-no-results">
                        <div className="no-results-icon">
                          <Search size={24} opacity={0.4} />
                        </div>
                        <p className="no-results-text">No exact components found for <strong>"{searchQuery}"</strong></p>
                        <p className="no-results-sub">Try searching by part name, sensor model (e.g. <code>MPU6050</code>, <code>ESP32</code>), or upload a BOM.</p>
                        <button
                          type="button"
                          className="btn-bom-fallback"
                          onClick={() => {
                            setSearchFocused(false);
                            onOpenBOMMatcher();
                          }}
                        >
                          <FileSpreadsheet size={14} />
                          <span>Match via B2B BOM Matcher</span>
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Right Action Controls */}
          <div className="header-actions">
            {/* Owner-only catalog cleanup. Gated on the signed-in account being
                on the allowlist. Writes go to Firestore, whose security rules
                (isCatalogAdmin in firestore.rules) enforce the same list
                server-side, so hiding this button is presentation, not the
                boundary. It is no longer dev-only: the panel has to work on the
                deployed site too. */}
            {/* Owner/Super-Admin catalog cleanup */}
            {isSuperAdmin && (
              <button
                type="button"
                className={`btn-bom-tool ${currentView === 'admin' ? 'active-view' : ''}`}
                onClick={onOpenAdmin}
                title="Hide or restore catalog items (local only)"
              >
                <Settings2 size={15} />
                <span>Cleanup</span>
              </button>
            )}

            {/* Campus Coordinator Dashboard Button for authorized Google Accounts */}
            {canAccessCoordinatorHub && (
              <button
                type="button"
                className={`btn-bom-tool ${currentView === 'coordinator' ? 'active-view' : ''}`}
                onClick={onOpenCoordinator}
                title="Campus Coordinator Commission & Delivery Dashboard"
                style={{
                  background: currentView === 'coordinator' ? 'rgba(16, 185, 129, 0.22)' : 'rgba(16, 185, 129, 0.1)',
                  borderColor: 'rgba(16, 185, 129, 0.4)',
                  color: '#059669',
                  fontWeight: 700,
                }}
              >
                <GraduationCap size={15} />
                <span>Coordinator Hub</span>
              </button>
            )}

            {/* Quick WhatsApp RFQ Button */}
            <a
              href={`${whatsappLink(PRIMARY_WHATSAPP.phone)}?text=${encodeURIComponent('Hi ELECTRODY, I am looking for a bulk quote for components.')}`}
              target="_blank"
              rel="noopener noreferrer"
              className="btn-rfq"
              title="Instant WhatsApp Engineer Support"
            >
              <Zap size={14} />
              <span>WhatsApp RFQ</span>
            </a>

            {/* Google Auth Menu */}
            {user ? (
              <div style={{ position: 'relative' }} ref={userMenuRef}>
                <button
                  type="button"
                  className="user-profile-pill"
                  onClick={() => setUserMenuOpen(prev => !prev)}
                  title={`Logged in as ${user.displayName || user.email}`}
                >
                  {user.photoURL ? (
                    <img 
                      src={user.photoURL} 
                      alt={user.displayName || 'User'} 
                      className="user-avatar-img" 
                      referrerPolicy="no-referrer"
                    />
                  ) : (
                    <div className="user-avatar-fallback">
                      {(user.displayName || user.email || 'U')[0].toUpperCase()}
                    </div>
                  )}
                  <span className="user-name-text">{(user.displayName || user.email || 'User').split(' ')[0]}</span>
                  <ChevronDown size={13} className="user-dropdown-arrow" />
                </button>

                {userMenuOpen && (
                  <div className="user-dropdown-menu">
                    <div className="user-dropdown-name">{user.displayName || 'Hardware Builder'}</div>
                    <div className="user-dropdown-email">{user.email}</div>
                    {customerData?.college && (
                      <div className="user-dropdown-college">
                        🎓 {customerData.college}
                      </div>
                    )}
                    <div className="user-dropdown-divider" />
                    <button
                      type="button"
                      onClick={() => { setUserMenuOpen(false); onOpenOrders?.(); }}
                      className="user-dropdown-btn user-dropdown-btn--orders"
                    >
                      <Package size={14} />
                      <span>My Orders &amp; Cart</span>
                    </button>
                    {canAccessCoordinatorHub && (
                      <button
                        type="button"
                        onClick={() => { setUserMenuOpen(false); onOpenCoordinator?.(); }}
                        className="user-dropdown-btn user-dropdown-btn--coord"
                      >
                        <GraduationCap size={14} />
                        <span>Coordinator Hub {coordinatorProfile ? `(${coordinatorProfile.promoCode})` : ''}</span>
                      </button>
                    )}
                    {canAccessDesk && (
                      <button
                        type="button"
                        onClick={() => { setUserMenuOpen(false); onOpenDesk?.(); }}
                        className="user-dropdown-btn user-dropdown-btn--desk"
                      >
                        <LayoutDashboard size={14} />
                        <span>Desk · Vendor Quote &amp; Bills</span>
                      </button>
                    )}
                    {user?.email?.toLowerCase() === 'faheemabd1404@gmail.com' && (
                      <button
                        type="button"
                        onClick={() => { setUserMenuOpen(false); onOpenAccessControl?.(); }}
                        className="user-dropdown-btn user-dropdown-btn--access"
                      >
                        <ShieldCheck size={14} />
                        <span>Staff Access &amp; Permissions</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => { logOut(); setUserMenuOpen(false); }}
                      className="user-dropdown-btn user-dropdown-signout"
                    >
                      <LogOut size={14} />
                      <span>Sign Out</span>
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <button
                type="button"
                className="btn-login"
                onClick={onOpenAuthModal || signInWithGoogle}
              >
                <span>Login</span>
              </button>
            )}

            {/* Dark / Light Mode Switcher */}
            <button
              type="button"
              className="btn-icon theme-toggle"
              onClick={onToggleTheme}
              title={darkMode ? "Switch to Day Light Mode" : "Switch to Obsidian Dark Mode"}
            >
              {darkMode ? <Sun size={17} /> : <Moon size={17} />}
            </button>

            {/* Cart Button with Count and Price */}
            <button
              type="button"
              className="btn-cart-header"
              onClick={onOpenCart}
              title="Open Shopping Cart"
            >
              <div className="cart-icon-wrap">
                <ShoppingBag size={18} />
                {cartCount > 0 && <span className="cart-badge">{cartCount}</span>}
              </div>
              <div className="cart-header-text">
                <span className="cart-header-sub">My Cart</span>
                <span className="cart-header-total">{formatINR(cartSubtotal)}</span>
              </div>
            </button>
          </div>
        </div>
      </div>
    </header>
  );
}

export default memo(Header);
