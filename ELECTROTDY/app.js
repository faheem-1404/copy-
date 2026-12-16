(() => {
  'use strict';

  /* =========================================================================
     STATE
     ======================================================================== */
  const state = {
    allProducts: [],
    filteredProducts: [],
    selectedCategory: null,
    searchQuery: '',
    minPrice: 0,
    maxPrice: 500000,
    inStockOnly: false,
    sortBy: 'featured',
    currentPage: 1,
    itemsPerPage: 24,
    viewMode: 'grid',
    cart: [], // { product, qty }
    theme: localStorage.getItem('electrody_theme') || 'dark',
  };

  const DOM = {};

  /* =========================================================================
     UTILITIES
     ======================================================================== */
  function formatINR(amount) {
    if (amount === undefined || amount === null || isNaN(amount) || amount === 0) return null;
    return '\u20b9' + Number(amount).toLocaleString('en-IN', {
      minimumFractionDigits: 0,
      maximumFractionDigits: 0
    });
  }

  function formatINRDecimal(amount) {
    if (amount === undefined || amount === null || isNaN(amount) || amount === 0) return '\u20b9—';
    return '\u20b9' + Number(amount).toLocaleString('en-IN', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    });
  }

  function formatSku(id) {
    if (!id) return 'ETD-0000';
    const clean = String(id).replace(/^(om-|gorobo-)/i, '').replace(/[^a-zA-Z0-9]/g, '');
    return 'ETD-' + (clean.length > 8 ? clean.slice(0, 8).toUpperCase() : clean.toUpperCase().padStart(4, '0'));
  }

  function escapeHtml(str) {
    if (!str) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  const FALLBACK_SVG = '<div class="img-fallback-svg"><svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="1.2" style="width:44px;height:44px;opacity:0.2;"><rect x="12" y="12" width="24" height="24" rx="3"/><rect x="19" y="19" width="10" height="10"/><line x1="19" y1="8" x2="19" y2="12"/><line x1="24" y1="8" x2="24" y2="12"/><line x1="29" y1="8" x2="29" y2="12"/><line x1="19" y1="36" x2="19" y2="40"/><line x1="24" y1="36" x2="24" y2="40"/><line x1="29" y1="36" x2="29" y2="40"/><line x1="8" y1="19" x2="12" y2="19"/><line x1="8" y1="24" x2="12" y2="24"/><line x1="8" y1="29" x2="12" y2="29"/><line x1="36" y1="19" x2="40" y2="19"/><line x1="36" y1="24" x2="40" y2="24"/><line x1="36" y1="29" x2="40" y2="29"/></svg></div>';

  function imgErrorHandler(img) {
    img.onerror = null;
    img.style.display = 'none';
    const wrap = img.closest('.card-img-wrap') || img.parentNode;
    if (wrap && !wrap.querySelector('.img-fallback-svg')) {
      const fallback = document.createElement('div');
      fallback.innerHTML = FALLBACK_SVG;
      wrap.appendChild(fallback.firstChild);
    }
  }

  /* =========================================================================
     TOAST
     ======================================================================== */
  function showToast(message, type = 'success', icon = '✓') {
    const t = document.createElement('div');
    t.className = 'toast';
    t.innerHTML = `<span class="toast-icon ${type}">${icon}</span><span>${escapeHtml(message)}</span>`;
    DOM.toastContainer.appendChild(t);
    setTimeout(() => {
      t.style.opacity = '0';
      t.style.transform = 'translateX(20px)';
      t.style.transition = 'all 0.25s ease';
      setTimeout(() => t.remove(), 260);
    }, 3000);
  }

  /* =========================================================================
     CART
     ======================================================================== */
  function cartAdd(product) {
    const existing = state.cart.find(ci => ci.product.id === product.id);
    if (existing) {
      existing.qty++;
    } else {
      state.cart.push({ product, qty: 1 });
    }
    persistCart();
    updateCartBadge();
    renderCartPanel();
    showToast(`"${product.name.slice(0, 32)}…" added to cart!`, 'cart', '🛒');
  }

  function cartRemove(productId) {
    state.cart = state.cart.filter(ci => ci.product.id !== productId);
    persistCart();
    updateCartBadge();
    renderCartPanel();
  }

  function cartUpdateQty(productId, delta) {
    const item = state.cart.find(ci => ci.product.id === productId);
    if (!item) return;
    item.qty = Math.max(0, item.qty + delta);
    if (item.qty === 0) {
      state.cart = state.cart.filter(ci => ci.product.id !== productId);
    }
    persistCart();
    updateCartBadge();
    renderCartPanel();
  }

  function persistCart() {
    localStorage.setItem('electrody_cart', JSON.stringify(state.cart.map(ci => ({ id: ci.product.id, qty: ci.qty }))));
  }

  function loadCart() {
    try {
      const saved = JSON.parse(localStorage.getItem('electrody_cart') || '[]');
      state.cart = saved
        .map(s => {
          const product = state.allProducts.find(p => p.id === s.id);
          return product ? { product, qty: s.qty } : null;
        })
        .filter(Boolean);
    } catch (e) {
      state.cart = [];
    }
    updateCartBadge();
  }

  function updateCartBadge() {
    const total = state.cart.reduce((sum, ci) => sum + ci.qty, 0);
    if (DOM.navCartCount) DOM.navCartCount.textContent = total;
    if (DOM.cartBtn) {
      DOM.cartBtn.classList.toggle('has-items', total > 0);
    }
  }

  function cartTotal() {
    return state.cart.reduce((sum, ci) => {
      const price = ci.product.price || 0;
      return sum + price * ci.qty;
    }, 0);
  }

  function renderCartPanel() {
    if (!DOM.cartItemsList) return;
    const items = state.cart;

    if (items.length === 0) {
      DOM.cartItemsList.innerHTML = `
        <div class="cart-empty">
          <svg viewBox="0 0 24 24" width="40" height="40" fill="none" stroke="currentColor" stroke-width="1.5" style="opacity:0.25"><circle cx="9" cy="21" r="1"/><circle cx="20" cy="21" r="1"/><path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6"/></svg>
          <span>Your cart is empty</span>
          <small style="color:var(--text-muted)">Browse components and add them here</small>
        </div>
      `;
      if (DOM.cartTotalVal) DOM.cartTotalVal.textContent = '\u20b90';
    } else {
      DOM.cartItemsList.innerHTML = '';
      items.forEach(({ product, qty }) => {
        const el = document.createElement('div');
        el.className = 'cart-item';
        const imgSrc = product.image || '';
        const price = product.price;
        const lineTotal = price ? formatINR(price * qty) : 'Price on request';
        el.innerHTML = `
          ${imgSrc
            ? `<img class="cart-item-img" src="${escapeHtml(imgSrc)}" alt="${escapeHtml(product.name)}" referrerpolicy="no-referrer" onerror="this.src='data:image/svg+xml,<svg xmlns=%22http://www.w3.org/2000/svg%22 width=%2252%22 height=%2252%22/>';">`
            : `<div class="cart-item-img" style="display:flex;align-items:center;justify-content:center;color:var(--text-muted)">IC</div>`}
          <div class="cart-item-info">
            <div class="cart-item-name" title="${escapeHtml(product.name)}">${escapeHtml(product.name)}</div>
            <div class="cart-item-price">${lineTotal}</div>
          </div>
          <div class="cart-qty-controls">
            <button class="cart-qty-btn" data-id="${product.id}" data-delta="-1" title="Decrease">−</button>
            <span class="cart-qty-val">${qty}</span>
            <button class="cart-qty-btn" data-id="${product.id}" data-delta="1" title="Increase">+</button>
          </div>
          <button class="cart-item-remove" data-id="${product.id}" title="Remove">✕</button>
        `;
        DOM.cartItemsList.appendChild(el);
      });

      const total = cartTotal();
      if (DOM.cartTotalVal) {
        DOM.cartTotalVal.textContent = total > 0 ? formatINR(total) : 'Quote-based';
      }
    }
  }

  function openCart() {
    DOM.cartPanel.classList.add('open');
    DOM.cartOverlay.classList.add('open');
    renderCartPanel();
  }

  function closeCart() {
    DOM.cartPanel.classList.remove('open');
    DOM.cartOverlay.classList.remove('open');
  }

  /* =========================================================================
     DOM CACHE
     ======================================================================== */
  function cacheDom() {
    DOM.sidebar = document.getElementById('sidebar');
    DOM.sidebarToggle = document.getElementById('sidebarToggle');
    DOM.logoLink = document.getElementById('logoLink');
    DOM.logoLink2 = document.getElementById('logoLink2');
    DOM.navCatalogBtn = document.getElementById('navCatalogBtn');
    DOM.navCatalogCount = document.getElementById('navCatalogCount');
    DOM.navCartCount = document.getElementById('navCartCount');
    DOM.navCartBtn = document.getElementById('navCartBtn');
    DOM.categoriesList = document.getElementById('categoriesList');
    DOM.headerCompCount = document.getElementById('headerCompCount');
    DOM.headerCatCount = document.getElementById('headerCatCount');
    DOM.mainSearchInput = document.getElementById('mainSearchInput');
    DOM.clearSearchBtn = document.getElementById('clearSearchBtn');
    DOM.viewGridBtn = document.getElementById('viewGridBtn');
    DOM.viewListBtn = document.getElementById('viewListBtn');
    DOM.sortBtn = document.getElementById('sortBtn');
    DOM.filterBtn = document.getElementById('filterBtn');
    DOM.sortModal = document.getElementById('sortModal');
    DOM.sortModalClose = document.getElementById('sortModalClose');
    DOM.filterModal = document.getElementById('filterModal');
    DOM.filterModalClose = document.getElementById('filterModalClose');
    DOM.applyFiltersBtn = document.getElementById('applyFiltersBtn');
    DOM.inStockToggle = document.getElementById('inStockToggle');
    DOM.minPriceInput = document.getElementById('minPriceInput');
    DOM.maxPriceInput = document.getElementById('maxPriceInput');
    DOM.priceSlider = document.getElementById('priceSlider');
    DOM.priceDisplay = document.getElementById('priceDisplay');
    DOM.resultsCount = document.getElementById('resultsCount');
    DOM.activeFilterTags = document.getElementById('activeFilterTags');
    DOM.productsGrid = document.getElementById('productsGrid');
    DOM.emptyState = document.getElementById('emptyState');
    DOM.emptyResetBtn = document.getElementById('emptyResetBtn');
    DOM.paginationWrapper = document.getElementById('paginationWrapper');
    DOM.prevPageBtn = document.getElementById('prevPageBtn');
    DOM.nextPageBtn = document.getElementById('nextPageBtn');
    DOM.pageNumbers = document.getElementById('pageNumbers');
    DOM.productModal = document.getElementById('productModal');
    DOM.modalBody = document.getElementById('modalBody');
    DOM.modalCloseBtn = document.getElementById('modalCloseBtn');
    DOM.toastContainer = document.getElementById('toastContainer');
    DOM.themeToggleBtn = document.getElementById('themeToggleBtn');
    DOM.channelBtn = document.getElementById('channelBtn');
    DOM.loadingOverlay = document.getElementById('loadingOverlay');
    DOM.cartPanel = document.getElementById('cartPanel');
    DOM.cartOverlay = document.getElementById('cartOverlay');
    DOM.cartItemsList = document.getElementById('cartItemsList');
    DOM.cartTotalVal = document.getElementById('cartTotalVal');
    DOM.cartCloseBtn = document.getElementById('cartCloseBtn');
    DOM.cartBtn = document.getElementById('cartBtn');
    DOM.cartCheckoutBtn = document.getElementById('cartCheckoutBtn');
  }

  /* =========================================================================
     INIT
     ======================================================================== */
  async function init() {
    applyTheme(state.theme);
    cacheDom();
    setupEventListeners();

    try {
      if (window.__ELECTRODY_CATALOG__ && Array.isArray(window.__ELECTRODY_CATALOG__)) {
        state.allProducts = window.__ELECTRODY_CATALOG__;
      } else {
        const productsRes = await fetch('data/unified_catalog.json');
        if (!productsRes.ok) throw new Error(`HTTP error! status: ${productsRes.status}`);
        state.allProducts = await productsRes.json();
      }
      console.log(`[ELECTRODY] Catalog loaded: ${state.allProducts.length} items`);

      loadCart();
      updateHeaderStats();
      renderCategoryFilters();
      applyFilters();

    } catch (err) {
      console.error('Error loading catalog:', err);
      showToast('Error loading component catalog: ' + (err.message || 'File access restriction. Please view via local server.'), 'error', '⚠️');
    } finally {
      if (DOM.loadingOverlay) {
        setTimeout(() => {
          DOM.loadingOverlay.classList.add('hidden');
          setTimeout(() => DOM.loadingOverlay.remove(), 500);
        }, 600);
      }
    }
  }

  /* =========================================================================
     THEME
     ======================================================================== */
  function applyTheme(theme) {
    state.theme = theme;
    document.body.classList.toggle('light-theme', theme === 'light');
    localStorage.setItem('electrody_theme', theme);
    document.querySelectorAll('.theme-option').forEach(opt => {
      const val = opt.querySelector('input')?.value;
      opt.classList.toggle('active', val === theme);
    });
  }

  /* =========================================================================
     STATS
     ======================================================================== */
  function updateHeaderStats() {
    if (!state.allProducts.length) return;
    const totalItems = state.allProducts.length;
    if (DOM.navCatalogCount) DOM.navCatalogCount.textContent = totalItems.toLocaleString();
    if (DOM.headerCompCount) DOM.headerCompCount.textContent = totalItems.toLocaleString() + ' components';
    const uniqueCats = new Set(state.allProducts.map(p => p.category).filter(Boolean)).size;
    if (DOM.headerCatCount) DOM.headerCatCount.textContent = uniqueCats + ' categories';
  }

  /* =========================================================================
     CATEGORY FILTERS
     ======================================================================== */
  function renderCategoryFilters() {
    if (!state.allProducts.length) return;

    const counts = {};
    state.allProducts.forEach(p => {
      const cat = p.category || 'Other';
      counts[cat] = (counts[cat] || 0) + 1;
    });

    const sortedCats = Object.keys(counts).sort((a, b) => counts[b] - counts[a]);
    DOM.categoriesList.innerHTML = '';

    // "All" option
    const allItem = document.createElement('div');
    allItem.className = 'cat-item' + (!state.selectedCategory ? ' active' : '');
    allItem.innerHTML = `<span class="cat-name">All Products</span><span class="cat-badge">${state.allProducts.length.toLocaleString()}</span>`;
    allItem.addEventListener('click', () => {
      state.selectedCategory = null;
      renderCategoryFilters();
      applyFilters();
    });
    DOM.categoriesList.appendChild(allItem);

    sortedCats.forEach(cat => {
      const item = document.createElement('div');
      const isActive = state.selectedCategory === cat;
      item.className = 'cat-item' + (isActive ? ' active' : '');
      item.innerHTML = `<span class="cat-name" title="${escapeHtml(cat)}">${escapeHtml(cat)}</span><span class="cat-badge">${counts[cat].toLocaleString()}</span>`;
      item.addEventListener('click', () => {
        state.selectedCategory = (isActive ? null : cat);
        renderCategoryFilters();
        applyFilters();
      });
      DOM.categoriesList.appendChild(item);
    });
  }

  /* =========================================================================
     FILTERS & SORT
     ======================================================================== */
  function applyFilters() {
    const q = state.searchQuery.toLowerCase().trim();

    state.filteredProducts = state.allProducts.filter(item => {
      if (state.selectedCategory && item.category !== state.selectedCategory) return false;
      if (state.inStockOnly && !item.inStock) return false;

      const price = Number(item.price) || 0;
      if (price > 0 && (price < state.minPrice || price > state.maxPrice)) return false;

      if (q) {
        const nameMatch = item.name && item.name.toLowerCase().includes(q);
        const catMatch = item.category && item.category.toLowerCase().includes(q);
        const descMatch = item.description && item.description.toLowerCase().includes(q);
        const skuMatch = formatSku(item.id).toLowerCase().includes(q);
        if (!nameMatch && !catMatch && !descMatch && !skuMatch) return false;
      }

      return true;
    });

    sortProducts();
    state.currentPage = 1;
    renderProducts();
    renderActiveFilterTags();
  }

  function sortProducts() {
    switch (state.sortBy) {
      case 'price-asc':
        state.filteredProducts.sort((a, b) => {
          if (!a.price && !b.price) return 0;
          if (!a.price) return 1;
          if (!b.price) return -1;
          return a.price - b.price;
        });
        break;
      case 'price-desc':
        state.filteredProducts.sort((a, b) => {
          if (!a.price && !b.price) return 0;
          if (!a.price) return 1;
          if (!b.price) return -1;
          return b.price - a.price;
        });
        break;
      case 'name-asc':
        state.filteredProducts.sort((a, b) => (a.name || '').localeCompare(b.name || ''));
        break;
      default:
        // Featured / Curated ordering: keeps flagship dev boards & sensors front and center
        state.filteredProducts.sort((a, b) => {
          if (a.inStock !== b.inStock) return a.inStock ? -1 : 1;
          const indexA = state.allProducts.indexOf(a);
          const indexB = state.allProducts.indexOf(b);
          return indexA - indexB;
        });
    }
  }

  /* =========================================================================
     RENDER PRODUCTS
     ======================================================================== */
  function renderProducts() {
    const total = state.filteredProducts.length;

    if (total === 0) {
      DOM.productsGrid.style.display = 'none';
      DOM.emptyState.style.display = 'flex';
      DOM.paginationWrapper.style.display = 'none';
      DOM.resultsCount.innerHTML = 'Found <strong>0</strong> components';
      return;
    }

    DOM.productsGrid.style.display = 'grid';
    DOM.emptyState.style.display = 'none';
    DOM.paginationWrapper.style.display = 'flex';

    const startIdx = (state.currentPage - 1) * state.itemsPerPage;
    const endIdx = Math.min(startIdx + state.itemsPerPage, total);
    const pageItems = state.filteredProducts.slice(startIdx, endIdx);

    DOM.resultsCount.innerHTML = `Showing <strong>${(startIdx + 1).toLocaleString()} – ${endIdx.toLocaleString()}</strong> of <strong>${total.toLocaleString()}</strong> components`;

    DOM.productsGrid.innerHTML = '';

    // Set view class
    if (state.viewMode === 'list') {
      DOM.productsGrid.classList.add('list-view');
    } else {
      DOM.productsGrid.classList.remove('list-view');
    }

    const fragment = document.createDocumentFragment();
    pageItems.forEach((product, idx) => {
      const card = createProductCard(product, idx);
      fragment.appendChild(card);
    });
    DOM.productsGrid.appendChild(fragment);

    renderPagination(total);
  }

  /* =========================================================================
     PRODUCT CARD
     ======================================================================== */
  function createProductCard(p, animIdx = 0) {
    const card = document.createElement('article');
    card.className = 'product-card';
    card.id = 'card-' + p.id;
    card.style.animationDelay = Math.min(animIdx * 0.03, 0.4) + 's';

    const sku = formatSku(p.id);
    const formattedPrice = formatINR(p.price);

    const stockHtml = p.inStock
      ? '<span class="stock-indicator-pill in-stock">In Stock</span>'
      : '<span class="stock-indicator-pill out-stock">Pre-Order</span>';

    const imgHtml = p.image
      ? `<img src="${escapeHtml(p.image)}" alt="${escapeHtml(p.name)}" class="card-img" loading="lazy" referrerpolicy="no-referrer">`
      : FALLBACK_SVG;

    const priceHtml = formattedPrice
      ? `<div class="card-price">${formattedPrice}</div>`
      : `<div class="card-price-contact">Contact for price</div>`;

    if (state.viewMode === 'list') {
      card.innerHTML = `
        <div class="card-img-wrap">
          ${imgHtml}
        </div>
        <div class="card-body">
          <div class="card-pills">
            <span class="card-category-pill" title="${escapeHtml(p.category || 'Component')}" style="position:static;">${escapeHtml(p.category || 'Component')}</span>
            ${p.inStock
              ? '<span class="stock-indicator-pill in-stock" style="position:static;">In Stock</span>'
              : '<span class="stock-indicator-pill out-stock" style="position:static;">Pre-Order</span>'}
          </div>
          <h3 class="card-title" title="${escapeHtml(p.name)}">${escapeHtml(p.name)}</h3>
          ${priceHtml}
        </div>
        <div class="card-footer">
          <span class="card-sku">${sku}</span>
          <div class="card-actions">
            <button class="action-icon-btn whatsapp-btn" title="WhatsApp Inquiry" data-action="whatsapp" data-id="${p.id}">
              <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"/></svg>
            </button>
            <button class="action-icon-btn cart-btn" title="Add to cart" data-action="add-cart" data-id="${p.id}">
              <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2"><circle cx="9" cy="21" r="1"/><circle cx="20" cy="21" r="1"/><path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6"/></svg>
            </button>
            <button class="action-icon-btn" title="View details" data-action="view-details" data-id="${p.id}">
              <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
            </button>
          </div>
        </div>
      `;
    } else {
      card.innerHTML = `
        <div class="card-img-wrap">
          <span class="card-category-pill" title="${escapeHtml(p.category || 'Component')}">${escapeHtml((p.category || 'Component').length > 18 ? (p.category || 'Component').slice(0, 18) + '…' : (p.category || 'Component'))}</span>
          ${stockHtml}
          ${imgHtml}
        </div>
        <div class="card-body">
          <h3 class="card-title" title="${escapeHtml(p.name)}">${escapeHtml(p.name)}</h3>
          ${priceHtml}
        </div>
        <div class="card-footer">
          <span class="card-sku">${sku}</span>
          <div class="card-actions">
            <button class="action-icon-btn whatsapp-btn" title="WhatsApp Inquiry" data-action="whatsapp" data-id="${p.id}">
              <svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"/></svg>
            </button>
            <button class="action-icon-btn cart-btn" title="Add to cart" data-action="add-cart" data-id="${p.id}">
              <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2"><circle cx="9" cy="21" r="1"/><circle cx="20" cy="21" r="1"/><path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6"/></svg>
            </button>
          </div>
        </div>
      `;
    }

    // Add image error handler
    const img = card.querySelector('.card-img');
    if (img) img.onerror = () => imgErrorHandler(img);

    // Events
    card.querySelector('[data-action="whatsapp"]')?.addEventListener('click', e => {
      e.stopPropagation();
      openWhatsApp(p);
    });

    card.querySelector('[data-action="add-cart"]')?.addEventListener('click', e => {
      e.stopPropagation();
      cartAdd(p);
    });

    card.querySelector('[data-action="view-details"]')?.addEventListener('click', e => {
      e.stopPropagation();
      openDetailModal(p);
    });

    card.addEventListener('click', () => openDetailModal(p));

    return card;
  }

  /* =========================================================================
     WHATSAPP
     ======================================================================== */
  function openWhatsApp(product) {
    const sku = formatSku(product.id);
    const price = product.price ? formatINRDecimal(product.price) : 'price on request';
    const msg = `Hi ELECTRODY! 👋\n\nI'm interested in:\n*${product.name}*\nSKU: ${sku}\nPrice: ${price}\n\nPlease share availability and confirm my order. Thank you!`;
    window.open('https://wa.me/918825471588?text=' + encodeURIComponent(msg), '_blank', 'noopener');
  }

  function cartCheckoutWhatsApp() {
    if (state.cart.length === 0) {
      showToast('Your cart is empty!', 'error', '⚠️');
      return;
    }
    const lines = state.cart.map(({ product, qty }) => {
      const sku = formatSku(product.id);
      const price = product.price ? formatINRDecimal(product.price * qty) : 'quote needed';
      return `• ${product.name} (SKU: ${sku}) × ${qty} = ${price}`;
    }).join('\n');

    const total = cartTotal();
    const totalStr = total > 0 ? `\n*Total: ${formatINRDecimal(total)}*` : '\n(Some items need pricing)';

    const msg = `Hi ELECTRODY! 👋\n\n*My Order:*\n${lines}${totalStr}\n\nPlease confirm availability and share payment details. Thank you!`;
    window.open('https://wa.me/918825471588?text=' + encodeURIComponent(msg), '_blank', 'noopener');
  }

  /* =========================================================================
     FILTER TAGS
     ======================================================================== */
  function renderActiveFilterTags() {
    DOM.activeFilterTags.innerHTML = '';

    if (state.selectedCategory) {
      const tag = document.createElement('span');
      tag.className = 'filter-tag';
      tag.innerHTML = `Category: ${escapeHtml(state.selectedCategory)} <span class="tag-remove">×</span>`;
      tag.querySelector('.tag-remove').addEventListener('click', () => {
        state.selectedCategory = null;
        renderCategoryFilters();
        applyFilters();
      });
      DOM.activeFilterTags.appendChild(tag);
    }

    if (state.inStockOnly) {
      const tag = document.createElement('span');
      tag.className = 'filter-tag';
      tag.innerHTML = `In-Stock Only <span class="tag-remove">×</span>`;
      tag.querySelector('.tag-remove').addEventListener('click', () => {
        state.inStockOnly = false;
        if (DOM.inStockToggle) DOM.inStockToggle.checked = false;
        applyFilters();
      });
      DOM.activeFilterTags.appendChild(tag);
    }

    if (state.searchQuery) {
      const tag = document.createElement('span');
      tag.className = 'filter-tag';
      tag.innerHTML = `"${escapeHtml(state.searchQuery)}" <span class="tag-remove">×</span>`;
      tag.querySelector('.tag-remove').addEventListener('click', () => {
        state.searchQuery = '';
        DOM.mainSearchInput.value = '';
        DOM.clearSearchBtn.style.display = 'none';
        applyFilters();
      });
      DOM.activeFilterTags.appendChild(tag);
    }

    if (state.maxPrice < 500000) {
      const tag = document.createElement('span');
      tag.className = 'filter-tag';
      tag.innerHTML = `Max: \u20b9${state.maxPrice.toLocaleString()} <span class="tag-remove">×</span>`;
      tag.querySelector('.tag-remove').addEventListener('click', () => {
        state.maxPrice = 500000;
        if (DOM.maxPriceInput) DOM.maxPriceInput.value = 500000;
        if (DOM.priceSlider) DOM.priceSlider.value = 50000;
        if (DOM.priceDisplay) DOM.priceDisplay.textContent = '\u20b90 – \u20b95,00,000+';
        applyFilters();
      });
      DOM.activeFilterTags.appendChild(tag);
    }
  }

  /* =========================================================================
     PAGINATION
     ======================================================================== */
  function renderPagination(total) {
    const totalPages = Math.ceil(total / state.itemsPerPage);
    DOM.pageNumbers.innerHTML = '';

    DOM.prevPageBtn.disabled = state.currentPage <= 1;
    DOM.nextPageBtn.disabled = state.currentPage >= totalPages;

    const maxVisible = 5;
    let startPage = Math.max(1, state.currentPage - 2);
    let endPage = Math.min(totalPages, startPage + maxVisible - 1);
    if (endPage - startPage + 1 < maxVisible) {
      startPage = Math.max(1, endPage - maxVisible + 1);
    }

    if (startPage > 1) {
      createPageBtn(1);
      if (startPage > 2) {
        const ell = document.createElement('span');
        ell.className = 'page-ellipsis';
        ell.textContent = '…';
        DOM.pageNumbers.appendChild(ell);
      }
    }

    for (let i = startPage; i <= endPage; i++) createPageBtn(i);

    if (endPage < totalPages) {
      if (endPage < totalPages - 1) {
        const ell = document.createElement('span');
        ell.className = 'page-ellipsis';
        ell.textContent = '…';
        DOM.pageNumbers.appendChild(ell);
      }
      createPageBtn(totalPages);
    }
  }

  function createPageBtn(page) {
    const btn = document.createElement('button');
    btn.className = 'page-num-btn' + (page === state.currentPage ? ' active' : '');
    btn.textContent = page;
    btn.addEventListener('click', () => {
      state.currentPage = page;
      renderProducts();
      DOM.productsGrid.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    DOM.pageNumbers.appendChild(btn);
  }

  /* =========================================================================
     DETAIL MODAL
     ======================================================================== */
  function openDetailModal(product) {
    const sku = formatSku(product.id);
    const formattedPrice = formatINRDecimal(product.price);
    const waMsg = `Hi ELECTRODY! 👋\n\nI'm interested in:\n*${product.name}*\nSKU: ${sku}\nPrice: ${product.price ? formattedPrice : 'price on request'}\n\nPlease confirm availability. Thank you!`;
    const waUrl = 'https://wa.me/918825471588?text=' + encodeURIComponent(waMsg);

    let specsRows = `
      <tr><td class="spec-key">SKU</td><td class="spec-val" style="font-weight:700;color:var(--accent);font-family:monospace;">${sku}</td></tr>
      <tr><td class="spec-key">Source</td><td class="spec-val">${escapeHtml(product.source || 'ELECTRODY')}</td></tr>
      <tr><td class="spec-key">Category</td><td class="spec-val">${escapeHtml(product.category || 'General')}</td></tr>
      <tr><td class="spec-key">Availability</td><td class="spec-val" style="font-weight:600;color:${product.inStock ? 'var(--green)' : 'var(--red)'};">${product.inStock ? '✓ In Stock' : '⟳ Pre-Order'}</td></tr>
    `;

    if (product.price) {
      specsRows += `<tr><td class="spec-key">Price</td><td class="spec-val" style="color:var(--accent);font-weight:700;">${formattedPrice} <span style="font-size:.72rem;font-weight:400;color:var(--text-muted)">(Incl. all taxes)</span></td></tr>`;
    } else {
      specsRows += `<tr><td class="spec-key">Price</td><td class="spec-val" style="color:var(--text-muted);font-style:italic;">Contact for pricing</td></tr>`;
    }

    specsRows += `<tr><td class="spec-key">Dispatch</td><td class="spec-val">${product.inStock ? '⚡ Within 24 Hours' : '3–5 Business Days'}</td></tr>`;

    if (product.stockQuantity > 0) {
      specsRows += `<tr><td class="spec-key">In Warehouse</td><td class="spec-val">${product.stockQuantity} units</td></tr>`;
    }

    // Extra specs from specifications field
    if (product.specifications && typeof product.specifications === 'object') {
      Object.entries(product.specifications).forEach(([k, v]) => {
        if (v !== null && v !== '' && v !== undefined) {
          specsRows += `<tr><td class="spec-key">${escapeHtml(k)}</td><td class="spec-val">${escapeHtml(String(v))}</td></tr>`;
        }
      });
    }

    const priceBlock = product.price
      ? `<div class="modal-price-box">
          <span class="modal-price-val">${formattedPrice}</span>
          <span style="font-size:.78rem;color:var(--text-muted)">Incl. GST</span>
        </div>`
      : `<div class="modal-price-box" style="background:rgba(255,255,255,0.04);border-color:rgba(255,255,255,0.08);">
          <span style="font-size:1rem;color:var(--text-muted);font-style:italic">Contact for pricing</span>
        </div>`;

    DOM.modalBody.innerHTML = `
      <div class="modal-grid">
        <div class="modal-img-col">
          ${product.image
            ? `<img src="${escapeHtml(product.image)}" alt="${escapeHtml(product.name)}" referrerpolicy="no-referrer" onerror="this.style.display='none'">`
            : FALLBACK_SVG}
        </div>
        <div class="modal-info-col">
          <div class="modal-source-row">
            <span class="card-category-pill" style="position:static;">${escapeHtml(product.category || 'Component')}</span>
            <span class="stock-indicator-pill ${product.inStock ? 'in-stock' : 'out-stock'}" style="position:static;">${product.inStock ? 'In Stock' : 'Pre-Order'}</span>
          </div>
          <h2 class="modal-title">${escapeHtml(product.name)}</h2>
          ${priceBlock}
          <p class="modal-desc">${escapeHtml(product.description || 'Precision electronic component for robotics, DIY embedded systems, and professional prototyping.')}</p>
          <table class="modal-specs-table"><tbody>${specsRows}</tbody></table>
          <div class="modal-actions">
            <a href="${waUrl}" target="_blank" rel="noopener" class="btn-whatsapp" style="display:inline-flex;align-items:center;gap:8px;padding:11px 20px;border-radius:10px;font-size:.875rem;font-weight:700;text-decoration:none;background:#25d366;color:#fff;box-shadow:0 4px 16px rgba(37,211,102,0.3);transition:all .25s;">
              <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"/></svg>
              WhatsApp Inquiry
            </a>
            <button onclick="(function(){const p=document.getElementById('card-${product.id}');if(p)p.querySelector('[data-action=\\'add-cart\\']')?.click();})()" class="btn btn-primary" style="display:inline-flex;align-items:center;gap:7px;padding:11px 20px;">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><circle cx="9" cy="21" r="1"/><circle cx="20" cy="21" r="1"/><path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6"/></svg>
              Add to Cart
            </button>
          </div>
        </div>
      </div>
    `;

    // Fix the "Add to Cart" button in modal to use cartAdd directly
    const addCartModalBtn = DOM.modalBody.querySelector('.btn-primary');
    if (addCartModalBtn) {
      addCartModalBtn.onclick = () => {
        cartAdd(product);
        closeDetailModal();
      };
    }

    DOM.productModal.classList.add('active');
    DOM.productModal.setAttribute('aria-hidden', 'false');
    document.body.style.overflow = 'hidden';
  }

  function closeDetailModal() {
    DOM.productModal.classList.remove('active');
    DOM.productModal.setAttribute('aria-hidden', 'true');
    document.body.style.overflow = '';
  }

  /* =========================================================================
     RESET FILTERS
     ======================================================================== */
  function resetAllFilters() {
    state.selectedCategory = null;
    state.searchQuery = '';
    state.minPrice = 0;
    state.maxPrice = 500000;
    state.inStockOnly = false;
    state.sortBy = 'featured';

    if (DOM.inStockToggle) DOM.inStockToggle.checked = false;
    if (DOM.mainSearchInput) {
      DOM.mainSearchInput.value = '';
      DOM.clearSearchBtn.style.display = 'none';
    }
    if (DOM.minPriceInput) DOM.minPriceInput.value = 0;
    if (DOM.maxPriceInput) DOM.maxPriceInput.value = 500000;
    if (DOM.priceSlider) DOM.priceSlider.value = 50000;
    if (DOM.priceDisplay) DOM.priceDisplay.textContent = '\u20b90 – \u20b95,00,000+';

    document.querySelectorAll('.sort-option').forEach(b => b.classList.toggle('active', b.dataset.sort === 'featured'));

    renderCategoryFilters();
    applyFilters();
    showToast('All filters cleared.');
  }

  /* =========================================================================
     EVENT LISTENERS
     ======================================================================== */
  function setupEventListeners() {
    // Sidebar toggle
    if (DOM.sidebarToggle) DOM.sidebarToggle.addEventListener('click', () => {
      DOM.sidebar.classList.toggle('open');
    });

    // Logo resets
    [DOM.logoLink, DOM.logoLink2, DOM.navCatalogBtn].forEach(el => {
      if (el) el.addEventListener('click', e => {
        e.preventDefault();
        state.selectedCategory = null;
        renderCategoryFilters();
        applyFilters();
        if (DOM.sidebar.classList.contains('open')) DOM.sidebar.classList.remove('open');
      });
    });

    // Cart
    if (DOM.navCartBtn) DOM.navCartBtn.addEventListener('click', e => { e.preventDefault(); openCart(); });
    if (DOM.cartBtn) DOM.cartBtn.addEventListener('click', () => openCart());
    if (DOM.cartCloseBtn) DOM.cartCloseBtn.addEventListener('click', closeCart);
    if (DOM.cartOverlay) DOM.cartOverlay.addEventListener('click', closeCart);
    if (DOM.cartCheckoutBtn) DOM.cartCheckoutBtn.addEventListener('click', cartCheckoutWhatsApp);

    // Cart panel delegation
    document.addEventListener('click', e => {
      const qtyBtn = e.target.closest('.cart-qty-btn');
      if (qtyBtn) {
        const id = qtyBtn.dataset.id;
        const delta = parseInt(qtyBtn.dataset.delta, 10);
        cartUpdateQty(id, delta);
        return;
      }
      const removeBtn = e.target.closest('.cart-item-remove');
      if (removeBtn) {
        cartRemove(removeBtn.dataset.id);
        return;
      }
    });

    // Search
    let searchTimer = null;
    if (DOM.mainSearchInput) DOM.mainSearchInput.addEventListener('input', e => {
      clearTimeout(searchTimer);
      const val = e.target.value;
      DOM.clearSearchBtn.style.display = val ? 'block' : 'none';
      searchTimer = setTimeout(() => {
        state.searchQuery = val;
        applyFilters();
      }, 200);
    });

    if (DOM.clearSearchBtn) DOM.clearSearchBtn.addEventListener('click', () => {
      DOM.mainSearchInput.value = '';
      DOM.clearSearchBtn.style.display = 'none';
      state.searchQuery = '';
      applyFilters();
      DOM.mainSearchInput.focus();
    });

    // View toggle
    if (DOM.viewGridBtn) DOM.viewGridBtn.addEventListener('click', () => {
      state.viewMode = 'grid';
      DOM.viewGridBtn.classList.add('active');
      DOM.viewListBtn.classList.remove('active');
      renderProducts();
    });

    if (DOM.viewListBtn) DOM.viewListBtn.addEventListener('click', () => {
      state.viewMode = 'list';
      DOM.viewListBtn.classList.add('active');
      DOM.viewGridBtn.classList.remove('active');
      renderProducts();
    });

    // Sort modal
    if (DOM.sortBtn) DOM.sortBtn.addEventListener('click', () => {
      DOM.sortModal.classList.add('active');
      DOM.sortModal.setAttribute('aria-hidden', 'false');
    });

    if (DOM.sortModalClose) DOM.sortModalClose.addEventListener('click', () => {
      DOM.sortModal.classList.remove('active');
      DOM.sortModal.setAttribute('aria-hidden', 'true');
    });

    if (DOM.sortModal) DOM.sortModal.addEventListener('click', e => {
      if (e.target === DOM.sortModal) {
        DOM.sortModal.classList.remove('active');
        DOM.sortModal.setAttribute('aria-hidden', 'true');
      }
    });

    document.querySelectorAll('.sort-option').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.sort-option').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        state.sortBy = btn.dataset.sort;
        applyFilters();
        DOM.sortModal.classList.remove('active');
        DOM.sortModal.setAttribute('aria-hidden', 'true');
      });
    });

    // Filter modal
    if (DOM.filterBtn) DOM.filterBtn.addEventListener('click', () => {
      DOM.filterModal.classList.add('active');
      DOM.filterModal.setAttribute('aria-hidden', 'false');
    });

    if (DOM.filterModalClose) DOM.filterModalClose.addEventListener('click', () => {
      DOM.filterModal.classList.remove('active');
      DOM.filterModal.setAttribute('aria-hidden', 'true');
    });

    if (DOM.filterModal) DOM.filterModal.addEventListener('click', e => {
      if (e.target === DOM.filterModal) {
        DOM.filterModal.classList.remove('active');
        DOM.filterModal.setAttribute('aria-hidden', 'true');
      }
    });

    if (DOM.applyFiltersBtn) DOM.applyFiltersBtn.addEventListener('click', () => {
      state.inStockOnly = DOM.inStockToggle.checked;
      state.minPrice = Number(DOM.minPriceInput.value) || 0;
      state.maxPrice = Number(DOM.maxPriceInput.value) || 500000;
      applyFilters();
      DOM.filterModal.classList.remove('active');
      DOM.filterModal.setAttribute('aria-hidden', 'true');
    });

    if (DOM.priceSlider) DOM.priceSlider.addEventListener('input', e => {
      const val = Number(e.target.value);
      state.maxPrice = val;
      if (DOM.maxPriceInput) DOM.maxPriceInput.value = val;
      if (DOM.priceDisplay) DOM.priceDisplay.textContent = '\u20b9' + state.minPrice + ' – \u20b9' + val.toLocaleString();
    });

    if (DOM.minPriceInput) DOM.minPriceInput.addEventListener('change', e => {
      state.minPrice = Number(e.target.value) || 0;
    });

    if (DOM.maxPriceInput) DOM.maxPriceInput.addEventListener('change', e => {
      state.maxPrice = Number(e.target.value) || 500000;
      if (DOM.priceSlider) DOM.priceSlider.value = Math.min(state.maxPrice, 50000);
      if (DOM.priceDisplay) DOM.priceDisplay.textContent = '\u20b9' + state.minPrice + ' – \u20b9' + state.maxPrice.toLocaleString();
    });

    if (DOM.emptyResetBtn) DOM.emptyResetBtn.addEventListener('click', resetAllFilters);

    // Pagination
    if (DOM.prevPageBtn) DOM.prevPageBtn.addEventListener('click', () => {
      if (state.currentPage > 1) {
        state.currentPage--;
        renderProducts();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    });

    if (DOM.nextPageBtn) DOM.nextPageBtn.addEventListener('click', () => {
      const totalPages = Math.ceil(state.filteredProducts.length / state.itemsPerPage);
      if (state.currentPage < totalPages) {
        state.currentPage++;
        renderProducts();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    });

    // Product modal
    if (DOM.modalCloseBtn) DOM.modalCloseBtn.addEventListener('click', closeDetailModal);
    if (DOM.productModal) DOM.productModal.addEventListener('click', e => {
      if (e.target === DOM.productModal) closeDetailModal();
    });

    // Theme toggle button (header)
    if (DOM.themeToggleBtn) DOM.themeToggleBtn.addEventListener('click', () => {
      applyTheme(state.theme === 'dark' ? 'light' : 'dark');
    });

    // Theme option radios (sidebar)
    document.querySelectorAll('.theme-option').forEach(opt => {
      opt.addEventListener('click', () => {
        const val = opt.querySelector('input')?.value;
        if (val) applyTheme(val);
      });
    });

    // Channel button
    if (DOM.channelBtn) DOM.channelBtn.addEventListener('click', () => {
      window.open('https://youtube.com/@electrotdy', '_blank', 'noopener');
    });

    // Keyboard shortcuts
    window.addEventListener('keydown', e => {
      if (e.key === '/' && document.activeElement !== DOM.mainSearchInput && document.activeElement?.tagName !== 'INPUT') {
        e.preventDefault();
        DOM.mainSearchInput?.focus();
        DOM.mainSearchInput?.select();
      }
      if (e.key === 'Escape') {
        closeDetailModal();
        closeCart();
        if (DOM.sortModal) { DOM.sortModal.classList.remove('active'); DOM.sortModal.setAttribute('aria-hidden', 'true'); }
        if (DOM.filterModal) { DOM.filterModal.classList.remove('active'); DOM.filterModal.setAttribute('aria-hidden', 'true'); }
        if (DOM.sidebar.classList.contains('open')) DOM.sidebar.classList.remove('open');
      }
    });
  }

  /* =========================================================================
     BOOT
     ======================================================================== */
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
