import { memo, useRef, useState, useEffect } from 'react';
import { 
  ChevronLeft, 
  ChevronRight, 
  LayoutGrid, 
  Grid3X3, 
  List, 
  X, 
  SlidersHorizontal,
  Zap,
  Cpu,
  Check,
  RotateCcw
} from 'lucide-react';

import CATEGORY_SHORT_NAMES from '../utils/categoryLabels';


// These must be labels extractSpecs() can actually produce. The rail used to
// offer "12V", which no product is ever labelled - 12 V parts are classified as
// the "5V - 24V DC" range - so that button always returned zero results.
const VOLTAGE_RAILS = ['all', '3.3V', '5.0V', '6-24V'];
const BUS_PROTOCOLS = ['all', 'I2C', 'SPI', 'UART', 'PWM', 'WiFi'];

function CatalogToolbar({
  categories = [],
  subCategories = [],
  selectedCategory,
  onSelectCategory,
  selectedSubCategory,
  onSelectSubCategory,
  totalItemsCount,
  filteredCount,
  priceBracket,
  onSelectPriceBracket,
  selectedVoltage = 'all',
  onSelectVoltage,
  selectedProtocol = 'all',
  onSelectProtocol,
  inStockOnly,
  onToggleInStockOnly,
  sortBy,
  onSelectSortBy,
  viewMode,
  onSelectViewMode,
  onResetFilters,
  hasActiveFilters
}) {
  const scrollRef = useRef(null);
  const toolbarRef = useRef(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(true);

  const checkScroll = () => {
    if (!scrollRef.current) return;
    const { scrollLeft, scrollWidth, clientWidth } = scrollRef.current;
    setCanScrollLeft(scrollLeft > 10);
    setCanScrollRight(scrollLeft + clientWidth < scrollWidth - 10);
  };

  useEffect(() => {
    checkScroll();
    window.addEventListener('resize', checkScroll);
    return () => window.removeEventListener('resize', checkScroll);
  }, [categories]);

  useEffect(() => {
    const updateStickyOffset = () => {
      const header = document.querySelector('.site-header');
      const headerH = header ? header.offsetHeight : 92;
      const paramStrip = toolbarRef.current?.querySelector('.dev-parametric-strip');
      const topOffset = paramStrip ? paramStrip.offsetTop : 56;
      document.documentElement.style.setProperty('--site-header-h', `${headerH}px`);
      document.documentElement.style.setProperty('--toolbar-top-offset', `${topOffset}px`);
    };

    updateStickyOffset();
    window.addEventListener('resize', updateStickyOffset);
    return () => window.removeEventListener('resize', updateStickyOffset);
  }, [categories, subCategories]);

  const handleScroll = (dir) => {
    if (!scrollRef.current) return;
    const amount = dir === 'left' ? -260 : 260;
    scrollRef.current.scrollBy({ left: amount, behavior: 'smooth' });
    setTimeout(checkScroll, 350);
  };

  return (
    <div className="catalog-toolbar dev-toolbar" ref={toolbarRef}>
      {/* ── Top Row: Category Pills Scroll ── */}
      <div className="toolbar-top-row">
        <div className="cat-scroll-container">
          {canScrollLeft && (
            <button
              type="button"
              className="cat-scroll-arrow left"
              onClick={() => handleScroll('left')}
              title="Scroll Left"
            >
              <ChevronLeft size={16} />
            </button>
          )}

          <div
            className="category-pill-scroll"
            ref={scrollRef}
            onScroll={checkScroll}
          >
            {/* All Components Pill */}
            <button
              type="button"
              className={`cat-pill-btn ${selectedCategory === null ? 'active' : ''}`}
              onClick={() => onSelectCategory(null)}
            >
              <span>All Components</span>
              <span className="cat-pill-count">{totalItemsCount}</span>
            </button>

            {/* Individual Categories */}
            {categories.map((cat) => {
              const isActive = selectedCategory === cat.name;
              const shortLabel = CATEGORY_SHORT_NAMES[cat.name] || cat.name;
              return (
                <button
                  key={cat.name}
                  type="button"
                  className={`cat-pill-btn ${isActive ? 'active' : ''}`}
                  onClick={() => onSelectCategory(isActive ? null : cat.name)}
                  title={cat.name}
                >
                  <span>{shortLabel}</span>
                  <span className="cat-pill-count">{cat.count}</span>
                </button>
              );
            })}
          </div>

          {canScrollRight && (
            <button
              type="button"
              className="cat-scroll-arrow right"
              onClick={() => handleScroll('right')}
              title="Scroll Right"
            >
              <ChevronRight size={16} />
            </button>
          )}
        </div>
      </div>

      {/* ── Sub-category row ──
          Only categories that carry their own grouping show this. Drone
          Components holds 80 parts across 16 component groups (Propeller,
          ESC, GPS, Frame...), and without this row the category would be one
          undifferentiated 80-item list. Hidden for every other category, which
          have no `_droneCategory` and would render an empty strip. */}
      {subCategories.length > 0 && (
        <div className="dev-subcat-strip">
          <span className="dev-subcat-label">{selectedCategory}:</span>
          <div className="dev-subcat-pills">
            <button
              type="button"
              className={`dev-subcat-pill ${selectedSubCategory === null ? 'active' : ''}`}
              onClick={() => onSelectSubCategory(null)}
            >
              All
              <span className="cat-pill-count">
                {subCategories.reduce((a, s) => a + s.count, 0)}
              </span>
            </button>
            {subCategories.map((sub) => (
              <button
                key={sub.name}
                type="button"
                className={`dev-subcat-pill ${selectedSubCategory === sub.name ? 'active' : ''}`}
                onClick={() => onSelectSubCategory(selectedSubCategory === sub.name ? null : sub.name)}
                title={sub.name}
              >
                {sub.name}
                <span className="cat-pill-count">{sub.count}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* ── Parametric Spec Filter Strip ── */}
      <div className="dev-parametric-strip">
        {/* Voltage Rail Filter */}
        <div className="dev-param-group">
          <span className="dev-param-label">
            <Zap size={11} className="text-amber" /> Voltage:
          </span>
          <div className="dev-param-pills">
            {VOLTAGE_RAILS.map((v) => (
              <button
                key={v}
                type="button"
                className={`dev-param-pill ${selectedVoltage === v ? 'active-amber' : ''}`}
                onClick={() => onSelectVoltage(v)}
              >
                {v === 'all' ? 'All' : v}
              </button>
            ))}
          </div>
        </div>

        {/* Bus Protocol Filter */}
        <div className="dev-param-group">
          <span className="dev-param-label">
            <Cpu size={11} className="text-cyan" /> Bus:
          </span>
          <div className="dev-param-pills">
            {BUS_PROTOCOLS.map((p) => (
              <button
                key={p}
                type="button"
                className={`dev-param-pill ${selectedProtocol === p ? 'active-cyan' : ''}`}
                onClick={() => onSelectProtocol(p)}
              >
                {p === 'all' ? 'All' : p}
              </button>
            ))}
          </div>
        </div>

        {/* Live Filter Telemetry */}
        <div className="dev-param-telemetry">
          <span>Showing:</span>
          <strong>{filteredCount}</strong>
          <span className="text-muted">/ {totalItemsCount} Components</span>
        </div>
      </div>

      {/* ── Bottom Controls Row: Source, Price, Stock & View Mode ── */}
      <div className="toolbar-controls-row dev-controls-row">
        {/* Left Controls */}
        <div className="filter-left-group">
          {/* Price Bracket Dropdown */}
          <div className="select-wrapper">
            <select
              className="filter-select dev-select"
              value={priceBracket}
              onChange={(e) => onSelectPriceBracket(e.target.value)}
            >
              <option value="all">Any Price</option>
              <option value="under100">Under ₹100</option>
              <option value="100to500">₹100 to ₹500</option>
              <option value="500to2000">₹500 to ₹2,000</option>
              <option value="over2000">₹2,000 & Above</option>
            </select>
          </div>

          {/* In Stock Only Switch */}
          <button
            type="button"
            className={`dev-stock-toggle-btn ${inStockOnly ? 'active' : ''}`}
            onClick={() => onToggleInStockOnly(!inStockOnly)}
            title="Toggle In-Stock components only"
            role="switch"
            aria-checked={inStockOnly}
          >
            <span className="dev-stock-switch-track">
              <span className="dev-stock-switch-thumb" />
            </span>
            <span className="dev-stock-toggle-label">In-Stock Only</span>
          </button>

          {/* Reset Filters Pill */}
          {hasActiveFilters && (
            <button
              type="button"
              className="btn-reset-filters dev-reset-btn"
              onClick={onResetFilters}
              title="Reset all active filters"
            >
              <RotateCcw size={12} />
              <span>Reset</span>
            </button>
          )}
        </div>

        {/* Right Controls */}
        <div className="filter-right-group">
          {/* Sort Dropdown */}
          <div className="select-wrapper">
            <select
              className="filter-select dev-select"
              value={sortBy}
              onChange={(e) => onSelectSortBy(e.target.value)}
            >
              <option value="price-asc">Price: Low to High (default)</option>
              <option value="featured">Featured / Best Availability</option>
              <option value="price-desc">Price: High to Low</option>
              <option value="name-asc">Part Name: A to Z</option>
            </select>
          </div>

          {/* View Mode Segmented Switcher */}
          <div className="view-mode-group dev-view-modes">
            <button
              type="button"
              className={`view-mode-btn ${viewMode === 'grid' ? 'active' : ''}`}
              onClick={() => onSelectViewMode('grid')}
              title="Engineering Grid View"
            >
              <LayoutGrid size={14} />
            </button>
            <button
              type="button"
              className={`view-mode-btn ${viewMode === 'table' ? 'active' : ''}`}
              onClick={() => onSelectViewMode('table')}
              title="Parametric BOM Table View"
            >
              <List size={14} />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export default memo(CatalogToolbar);
