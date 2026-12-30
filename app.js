/**
 * Fashion from Home — Client App Logic
 * Self-contained prototype using localStorage for instant customer & shopkeeper demo.
 */
(function () {
  'use strict';

  const STORAGE_KEY = 'ffh_state_v2';
  const MAX_ITEMS_STORED = 80;

  const CATEGORIES = window.FFH_CATEGORIES || [];
  const SIZES = window.FFH_SIZES || [];
  const PRESET_PHOTOS = window.FFH_PRESET_PHOTOS || [];

  const categoryLabelMap = Object.fromEntries(CATEGORIES.map((c) => [c.id, c.label]));

  const defaultState = () => ({
    shops: structuredClone(window.FFH_SEED_SHOPS),
    items: structuredClone(window.FFH_SEED_ITEMS),
    savedIds: ['item-2', 'item-4'],
    followedShopIds: ['narmada-vastra'],
    activeStudioShopId: window.FFH_SEED_SHOPS[0]?.id || '',
  });

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return defaultState();
      const parsed = JSON.parse(raw);
      if (!parsed || !Array.isArray(parsed.shops) || !Array.isArray(parsed.items)) {
        return defaultState();
      }
      return {
        shops: parsed.shops.map((s) => ({ ...s, city: s.city || 'Local City' })),
        items: parsed.items,
        savedIds: Array.isArray(parsed.savedIds) ? parsed.savedIds : [],
        followedShopIds: Array.isArray(parsed.followedShopIds) ? parsed.followedShopIds : [],
        activeStudioShopId: parsed.activeStudioShopId || parsed.shops[0]?.id || '',
      };
    } catch {
      return defaultState();
    }
  }

  let state = loadState();
  let currentView = 'discover';
  let currentProfileShopId = null;
  let lastViewBeforeProfile = 'shops';
  let selectedPostPhoto = PRESET_PHOTOS[0]?.src || './assets/kurti-set.jpg';
  let selectedPostSizes = new Set(['M', 'L', 'XL']);
  let pendingDeleteId = null;

  const filters = {
    search: '',
    category: 'all',
    city: 'all',
    freshness: 'all',
    price: 'all',
    sort: 'newest',
    inStockOnly: false,
  };

  function persistState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      showToast('Browser storage full. Try removing old uploaded photos.');
    }
  }

  // ==================== Helpers ====================
  const $ = (id) => document.getElementById(id);

  function escapeHtml(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatINR(num) {
    const n = Number(num) || 0;
    return '\u20B9' + n.toLocaleString('en-IN');
  }

  function formatPriceRange(minPrice, maxPrice) {
    const min = Number(minPrice) || 0;
    const max = Number(maxPrice) || 0;
    if (max && max > min) return `${formatINR(min)} \u2013 ${formatINR(max)}`;
    return formatINR(min);
  }

  function getFreshnessInfo(createdAt) {
    const diffMs = Math.max(0, Date.now() - Number(createdAt || Date.now()));
    const hours = diffMs / (1000 * 60 * 60);
    if (hours < 24) return { label: 'Aaj Aaya', bucket: 'today', isToday: true };
    const days = Math.floor(hours / 24);
    if (days === 1) return { label: 'Kal Aaya', bucket: 'week', isToday: false };
    if (days <= 7) return { label: `${days} din pehle`, bucket: 'week', isToday: false };
    return { label: `${days} din pehle`, bucket: 'older', isToday: false };
  }

  function getShopById(shopId) {
    return state.shops.find((s) => s.id === shopId) || null;
  }

  function getShopLocationLabel(shop) {
    if (!shop) return '';
    return [shop.area, shop.city].filter(Boolean).join(', ');
  }

  function getUniqueCities() {
    const set = new Set();
    state.shops.forEach((s) => {
      if (s.city && s.city.trim()) set.add(s.city.trim());
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }

  function buildMapsUrl(shop) {
    const query = [shop.name, shop.address || shop.area, shop.city].filter(Boolean).join(', ');
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
  }

  function buildWhatsAppUrl(shop, item) {
    const digits = String(shop.phone || '').replace(/\D/g, '');
    const phone = digits.length === 10 ? `91${digits}` : digits;
    const message = item
      ? `Namaste ${shop.name}! Maine Fashion from Home par aapka "${item.title}" (${formatPriceRange(item.minPrice, item.maxPrice)}) dekha. Kya ye abhi available hai?`
      : `Namaste ${shop.name}! Maine Fashion from Home app par aapki dukaan dekhi. Aaj ka naya stock share karein.`;
    return `https://wa.me/${phone}?text=${encodeURIComponent(message)}`;
  }

  let toastTimer = null;
  function showToast(msg) {
    const region = $('toastRegion');
    region.innerHTML = '';
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = msg;
    region.appendChild(el);
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.remove();
    }, 2800);
  }

  // ==================== Navigation ====================
  function switchMainTab(tabName) {
    if (tabName === 'shop') {
      switchView('studio');
    } else {
      switchView('discover');
    }
  }

  function switchView(viewName, options = {}) {
    currentView = viewName;
    const activeMainTab = viewName === 'studio' ? 'shop' : 'clients';
    document.body.dataset.mainTab = activeMainTab;

    const targetId =
      viewName === 'discover'
        ? 'viewDiscover'
        : viewName === 'shops'
        ? 'viewShops'
        : viewName === 'shop-profile'
        ? 'viewShopProfile'
        : viewName === 'saved'
        ? 'viewSaved'
        : 'viewStudio';

    document.querySelectorAll('.view-section').forEach((sec) => {
      const isTarget = sec.id === targetId;
      sec.classList.toggle('is-active', isTarget);
      sec.hidden = !isTarget;
    });

    document.querySelectorAll('[data-main-tab]').forEach((btn) => {
      const isMatch = btn.dataset.mainTab === activeMainTab;
      btn.classList.toggle('is-active', isMatch);
      if (btn.getAttribute('role') === 'tab') {
        btn.setAttribute('aria-selected', String(isMatch));
      }
    });

    document.querySelectorAll('.subnav-pill').forEach((btn) => {
      const matchView = viewName === 'shop-profile' ? 'shops' : viewName;
      btn.classList.toggle('is-active', btn.dataset.view === matchView);
    });

    try {
      if (viewName === 'shops') renderShopsDirectory();
      if (viewName === 'saved') renderSavedView();
      if (viewName === 'studio') renderStudio();
      if (viewName === 'discover') {
        renderHeroStats();
        renderStockGrid();
        renderFeaturedShops();
      }
    } catch (err) {
      console.error('View render error:', viewName, err);
    }

    if (!options.keepScroll) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }

  function openShopProfile(shopId) {
    const shop = getShopById(shopId);
    if (!shop) return;
    if (currentView !== 'shop-profile') {
      lastViewBeforeProfile = currentView;
    }
    currentProfileShopId = shopId;
    renderShopProfile(shop);
    switchView('shop-profile');
  }

  // ==================== Rendering Helpers ====================
  function updateSavedBadges() {
    const total = state.savedIds.length;
    const badge = $('savedCountBadge');
    if (badge) {
      badge.textContent = String(total);
      badge.hidden = total === 0;
    }
  }

  function renderHeroStats() {
    $('statShopsCount').textContent = String(state.shops.length);
    const freshCount = state.items.filter(
      (i) => !i.soldOut && getFreshnessInfo(i.createdAt).bucket !== 'older'
    ).length;
    $('statFreshCount').textContent = String(freshCount);
    $('statCategoriesCount').textContent = String(Math.max(0, CATEGORIES.length - 1));
  }

  function renderCategoryChips() {
    const container = $('categoryChips');
    container.innerHTML = CATEGORIES.map(
      (cat) => `
      <button
        type="button"
        role="tab"
        aria-selected="${filters.category === cat.id}"
        class="cat-chip ${filters.category === cat.id ? 'is-active' : ''}"
        data-category="${escapeHtml(cat.id)}"
      >
        ${escapeHtml(cat.label)}
      </button>`
    ).join('');
  }

  function populateCityFilters() {
    const cities = getUniqueCities();
    const prevDiscoverCity = $('marketFilterSelect').value || filters.city || 'all';
    const prevDirCity = $('shopDirMarketSelect').value || 'all';

    const cityHtmlAll =
      '<option value="all">All Cities</option>' +
      cities.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');

    $('marketFilterSelect').innerHTML = cityHtmlAll;
    $('shopDirMarketSelect').innerHTML = cityHtmlAll;

    $('marketFilterSelect').value = cities.includes(prevDiscoverCity) ? prevDiscoverCity : 'all';
    filters.city = $('marketFilterSelect').value;
    $('shopDirMarketSelect').value = cities.includes(prevDirCity) ? prevDirCity : 'all';
  }

  function populateSelectOptions() {
    populateCityFilters();

    const catNoAll = CATEGORIES.filter((c) => c.id !== 'all');
    const catHtmlAll =
      '<option value="all">All Categories</option>' +
      catNoAll.map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.label)}</option>`).join('');
    $('shopDirCategorySelect').innerHTML = catHtmlAll;

    const catHtmlReq = catNoAll
      .map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.label)}</option>`)
      .join('');
    $('postCategorySelect').innerHTML = catHtmlReq;
    $('newShopCategorySelect').innerHTML = catHtmlReq;
  }

  function getFilteredItems() {
    const q = filters.search.trim().toLowerCase();
    const list = state.items.filter((item) => {
      const shop = getShopById(item.shopId);
      if (!shop) return false;
      if (filters.inStockOnly && item.soldOut) return false;
      if (filters.category !== 'all' && item.category !== filters.category) return false;
      if (filters.city !== 'all' && (shop.city || '') !== filters.city) return false;

      if (filters.freshness !== 'all') {
        const fresh = getFreshnessInfo(item.createdAt);
        if (filters.freshness === 'today' && !fresh.isToday) return false;
        if (filters.freshness === 'week' && fresh.bucket === 'older') return false;
      }

      if (filters.price !== 'all') {
        const price = Number(item.minPrice) || 0;
        if (filters.price === 'under1000' && price >= 1000) return false;
        if (filters.price === '1000to2500' && (price < 1000 || price > 2500)) return false;
        if (filters.price === 'above2500' && price <= 2500) return false;
      }

      if (q) {
        const hay = [
          item.title,
          item.note,
          item.category,
          categoryLabelMap[item.category] || '',
          shop.name,
          shop.city,
          shop.area,
          shop.address,
          shop.specialty,
          (item.sizes || []).join(' '),
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    list.sort((a, b) => {
      if (filters.sort === 'popular') return (b.views || 0) - (a.views || 0);
      if (filters.sort === 'priceAsc') return (Number(a.minPrice) || 0) - (Number(b.minPrice) || 0);
      if (filters.sort === 'priceDesc') return (Number(b.minPrice) || 0) - (Number(a.minPrice) || 0);
      return Number(b.createdAt || 0) - Number(a.createdAt || 0);
    });
    return list;
  }

  function renderStockCardHtml(item) {
    const shop = getShopById(item.shopId);
    if (!shop) return '';
    const fresh = getFreshnessInfo(item.createdAt);
    const isSaved = state.savedIds.includes(item.id);
    const badgeClass = item.soldOut ? 'is-sold' : fresh.isToday ? 'is-today' : '';
    const badgeLabel = item.soldOut ? 'Sold Out' : fresh.label;
    const sizesStr = item.sizes?.length ? item.sizes.join(', ') : 'Ask at shop';

    return `
      <article class="stock-card ${item.soldOut ? 'is-sold-out' : ''}" data-item-id="${escapeHtml(item.id)}">
        <div class="card-media" data-open-item="${escapeHtml(item.id)}">
          <img src="${escapeHtml(item.image)}" alt="${escapeHtml(item.title)}" class="card-img" loading="lazy" />
          <span class="fresh-badge ${badgeClass}">${escapeHtml(badgeLabel)}</span>
          <button
            type="button"
            class="save-icon-btn ${isSaved ? 'is-saved' : ''}"
            data-toggle-save="${escapeHtml(item.id)}"
            aria-label="${isSaved ? 'Remove from saved' : 'Save item'}"
            aria-pressed="${isSaved}"
          >
            <svg viewBox="0 0 22 22" width="18" height="18" fill="${isSaved ? 'currentColor' : 'none'}" aria-hidden="true">
              <path d="M11 18.5s-7-4.4-7-9.6A4.1 4.1 0 0 1 11 6.3a4.1 4.1 0 0 1 7 2.6c0 5.2-7 9.6-7 9.6Z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>
            </svg>
          </button>
        </div>
        <div class="card-body">
          <div class="card-shop-row">
            <button type="button" class="card-shop-link" data-open-shop="${escapeHtml(shop.id)}">${escapeHtml(shop.name)}</button>
            <span class="card-area">${escapeHtml(shop.city || shop.area)}</span>
          </div>
          <button type="button" class="card-title-btn" data-open-item="${escapeHtml(item.id)}">${escapeHtml(item.title)}</button>
          <div class="card-price-row">
            <span class="card-price">${escapeHtml(formatPriceRange(item.minPrice, item.maxPrice))}</span>
            <span class="card-cat-label">${escapeHtml(categoryLabelMap[item.category] || item.category)}</span>
          </div>
          <div class="card-sizes">
            <span class="card-sizes-text">${escapeHtml(sizesStr)}</span>
            <span class="card-views" title="Views">
              <svg viewBox="0 0 16 16" width="12" height="12" fill="none" aria-hidden="true">
                <path d="M1.5 8s2.4-4.2 6.5-4.2S14.5 8 14.5 8s-2.4 4.2-6.5 4.2S1.5 8 1.5 8Z" stroke="currentColor" stroke-width="1.3"/>
                <circle cx="8" cy="8" r="1.8" fill="currentColor"/>
              </svg>
              ${Number(item.views || 0)}
            </span>
          </div>
        </div>
      </article>
    `;
  }

  function renderActiveFilterChips() {
    const chips = [];
    if (filters.search.trim()) chips.push(`Search: "${filters.search.trim()}"`);
    if (filters.category !== 'all') chips.push(categoryLabelMap[filters.category] || filters.category);
    if (filters.city !== 'all') chips.push(filters.city);
    if (filters.freshness === 'today') chips.push('Aaj Aaya');
    if (filters.freshness === 'week') chips.push('Last 7 Days');
    if (filters.price === 'under1000') chips.push('Under \u20B91,000');
    if (filters.price === '1000to2500') chips.push('\u20B91,000 \u2013 \u20B92,500');
    if (filters.price === 'above2500') chips.push('\u20B92,500+');
    if (filters.inStockOnly) chips.push('In Stock Only');

    const row = $('activeFiltersRow');
    row.hidden = chips.length === 0;
    $('activeFilterChips').innerHTML = chips
      .map((label) => `<span class="active-chip">${escapeHtml(label)}</span>`)
      .join('');
  }

  function renderStockGrid() {
    const items = getFilteredItems();
    const grid = $('stockGrid');
    const empty = $('stockEmptyState');

    const heading =
      filters.category === 'all'
        ? 'Fresh Arrivals'
        : `${categoryLabelMap[filters.category] || 'Category'} Arrivals`;
    $('feedHeading').textContent = filters.search.trim() ? 'Search Results' : heading;
    $('resultCountLabel').textContent = `${items.length} ${items.length === 1 ? 'item' : 'items'}`;
    renderActiveFilterChips();

    if (items.length === 0) {
      grid.innerHTML = '';
      empty.hidden = false;
      return;
    }
    empty.hidden = true;
    grid.innerHTML = items.map(renderStockCardHtml).join('');
  }

  function renderShopCardHtml(shop) {
    const items = state.items.filter((i) => i.shopId === shop.id);
    const activeCount = items.filter((i) => !i.soldOut).length;
    const isFollowed = state.followedShopIds.includes(shop.id);
    return `
      <button type="button" class="shop-card" data-open-shop="${escapeHtml(shop.id)}">
        <div class="shop-card-cover">
          <img src="${escapeHtml(shop.cover || './assets/hero-boutique.jpg')}" alt="${escapeHtml(shop.name)}" loading="lazy" />
          <span class="shop-area-pill">${escapeHtml(getShopLocationLabel(shop))}</span>
        </div>
        <div class="shop-card-body">
          <h3 class="shop-card-name">${escapeHtml(shop.name)}</h3>
          <p class="shop-card-specialty">${escapeHtml(shop.specialty)}</p>
          <p class="shop-card-tagline">${escapeHtml(shop.tagline || shop.address)}</p>
          <div class="shop-card-meta">
            <span><strong>${activeCount}</strong> fresh ${activeCount === 1 ? 'item' : 'items'}</span>
            <span>${isFollowed ? 'Following' : escapeHtml(shop.timings)}</span>
          </div>
        </div>
      </button>
    `;
  }

  function renderFeaturedShops() {
    $('featuredShopsGrid').innerHTML = state.shops.slice(0, 6).map(renderShopCardHtml).join('');
  }

  function renderShopsDirectory() {
    const q = $('shopDirSearchInput').value.trim().toLowerCase();
    const selectedCity = $('shopDirMarketSelect').value;
    const cat = $('shopDirCategorySelect').value;

    const list = state.shops.filter((shop) => {
      if (selectedCity !== 'all' && (shop.city || '') !== selectedCity) return false;
      if (cat !== 'all' && !(shop.categories || []).includes(cat)) return false;
      if (q) {
        const hay = `${shop.name} ${shop.city} ${shop.area} ${shop.specialty} ${shop.tagline} ${shop.address}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const grid = $('shopsDirectoryGrid');
    const empty = $('shopsEmptyState');
    if (list.length === 0) {
      grid.innerHTML = '';
      empty.hidden = false;
      return;
    }
    empty.hidden = true;
    grid.innerHTML = list.map(renderShopCardHtml).join('');
  }

  function renderShopProfile(shop) {
    const shopItems = state.items
      .filter((i) => i.shopId === shop.id)
      .sort((a, b) => Number(b.createdAt) - Number(a.createdAt));
    const activeCount = shopItems.filter((i) => !i.soldOut).length;
    const totalViews = shopItems.reduce((sum, i) => sum + Number(i.views || 0), 0);
    const isFollowed = state.followedShopIds.includes(shop.id);
    const displayFollowers = Number(shop.followers || 0) + (isFollowed ? 1 : 0);

    $('shopProfileBackBtn').textContent =
      lastViewBeforeProfile === 'discover'
        ? '\u2190 Back to Discover'
        : lastViewBeforeProfile === 'saved'
        ? '\u2190 Back to Saved'
        : lastViewBeforeProfile === 'studio'
        ? '\u2190 Back to Shop Tab'
        : '\u2190 Back to Shops';

    $('shopProfileContainer').innerHTML = `
      <div class="profile-banner">
        <div class="profile-cover">
          <img src="${escapeHtml(shop.cover || './assets/hero-boutique.jpg')}" alt="${escapeHtml(shop.name)}" />
        </div>
        <div class="profile-info">
          <div class="profile-top-row">
            <div>
              <p class="hero-eyebrow">${escapeHtml(getShopLocationLabel(shop))}</p>
              <h2 class="profile-name">${escapeHtml(shop.name)}</h2>
            </div>
            <button
              type="button"
              class="btn btn-sm ${isFollowed ? 'btn-primary' : 'btn-secondary'}"
              id="profileFollowBtn"
              data-toggle-follow="${escapeHtml(shop.id)}"
            >
              ${isFollowed ? 'Following' : '+ Follow Shop'}
            </button>
          </div>
          <p class="profile-tagline">${escapeHtml(shop.tagline || shop.specialty)}</p>
          <ul class="profile-meta-list">
            <li>${escapeHtml(shop.address)}</li>
            <li>Timings: ${escapeHtml(shop.timings)}</li>
            <li>Specialty: ${escapeHtml(shop.specialty)}</li>
          </ul>
          <div class="profile-actions">
            <a
              href="${escapeHtml(buildWhatsAppUrl(shop, null))}"
              target="_blank"
              rel="noopener noreferrer"
              class="btn btn-whatsapp btn-sm"
            >
              WhatsApp Shop
            </a>
            <a href="tel:${escapeHtml(shop.phone)}" class="btn btn-secondary btn-sm">Call</a>
            <a
              href="${escapeHtml(buildMapsUrl(shop))}"
              target="_blank"
              rel="noopener noreferrer"
              class="btn btn-secondary btn-sm"
            >
              Directions
            </a>
            <button type="button" class="btn btn-secondary btn-sm" id="profilePostToShopBtn">
              + Post Stock Here
            </button>
          </div>
          <div class="profile-stats-row">
            <span><strong>${activeCount}</strong> Fresh items</span>
            <span><strong>${totalViews}</strong> Total views</span>
            <span><strong>${displayFollowers}</strong> Followers</span>
            ${shop.demo ? '<span>Demo sample profile</span>' : ''}
          </div>
        </div>
      </div>

      <div class="section-header-row">
        <h3 class="section-title">Stock at ${escapeHtml(shop.name)}</h3>
        <span class="result-count">${shopItems.length} listings</span>
      </div>
      ${
        shopItems.length
          ? `<div class="stock-grid">${shopItems.map(renderStockCardHtml).join('')}</div>`
          : `<div class="empty-state">
               <h3 class="empty-title">No stock posted yet</h3>
               <p class="empty-desc">Use the Shopkeeper Panel to publish the first arrival for this shop.</p>
               <button type="button" class="btn btn-primary btn-sm" id="profileEmptyPostBtn">Post First Item</button>
             </div>`
      }
    `;

    $('profilePostToShopBtn')?.addEventListener('click', () => {
      state.activeStudioShopId = shop.id;
      persistState();
      switchView('studio');
    });
    $('profileEmptyPostBtn')?.addEventListener('click', () => {
      state.activeStudioShopId = shop.id;
      persistState();
      switchView('studio');
    });
  }

  function renderSavedView() {
    const followedShops = state.shops.filter((s) => state.followedShopIds.includes(s.id));
    $('followedShopsCount').textContent = String(followedShops.length);
    $('followedShopsGrid').innerHTML = followedShops.map(renderShopCardHtml).join('');
    $('followedShopsEmpty').hidden = followedShops.length > 0;

    const savedItems = state.items.filter((i) => state.savedIds.includes(i.id));
    $('savedItemsCount').textContent = String(savedItems.length);
    if (savedItems.length === 0) {
      $('savedItemsGrid').innerHTML = '';
      $('savedItemsEmpty').hidden = false;
    } else {
      $('savedItemsEmpty').hidden = true;
      $('savedItemsGrid').innerHTML = savedItems.map(renderStockCardHtml).join('');
    }
  }

  // ==================== Item Detail Modal ====================
  function openItemModal(itemId) {
    const item = state.items.find((i) => i.id === itemId);
    if (!item) return;
    const shop = getShopById(item.shopId);
    if (!shop) return;

    item.views = Number(item.views || 0) + 1;
    persistState();
    renderItemModalContent(item, shop);
    $('itemModalBackdrop').hidden = false;
    document.body.style.overflow = 'hidden';

    // Keep background grids view count in sync
    if (currentView === 'discover') renderStockGrid();
    if (currentView === 'shop-profile' && currentProfileShopId === shop.id) renderShopProfile(shop);
  }

  function renderItemModalContent(item, shop) {
    const fresh = getFreshnessInfo(item.createdAt);
    const isSaved = state.savedIds.includes(item.id);
    const badgeClass = item.soldOut ? 'is-sold' : fresh.isToday ? 'is-today' : '';
    const badgeText = item.soldOut ? 'Sold Out' : fresh.label;

    $('itemModalContent').innerHTML = `
      <div class="item-modal-media">
        <img src="${escapeHtml(item.image)}" alt="${escapeHtml(item.title)}" />
      </div>
      <div class="item-modal-details">
        <div class="modal-meta-top">
          <span class="inline-badge ${badgeClass}">${escapeHtml(badgeText)}</span>
          <span class="inline-badge">${escapeHtml(categoryLabelMap[item.category] || item.category)}</span>
        </div>
        <h2 class="item-modal-title" id="itemModalTitle">${escapeHtml(item.title)}</h2>
        <p class="item-modal-price">${escapeHtml(formatPriceRange(item.minPrice, item.maxPrice))}</p>
        ${item.note ? `<p class="item-modal-note">${escapeHtml(item.note)}</p>` : ''}

        <div>
          <span class="field-label">Available Sizes</span>
          <div class="modal-sizes-row" style="margin-top:6px;">
            ${(item.sizes?.length ? item.sizes : ['Ask at shop'])
              .map((sz) => `<span class="modal-size-pill">${escapeHtml(sz)}</span>`)
              .join('')}
          </div>
        </div>

        <div class="modal-shop-box">
          <div>
            <p class="modal-shop-name">${escapeHtml(shop.name)}</p>
            <p class="modal-shop-addr">${escapeHtml(shop.address)}</p>
          </div>
          <button type="button" class="text-link-btn" id="modalOpenShopBtn">View Shop</button>
        </div>

        <p class="modal-stats-note">
          ${Number(item.views || 0)} views &middot; ${Number(item.inquiries || 0)} WhatsApp inquiries${shop.demo ? ' &middot; Demo number' : ''}
        </p>

        <div class="modal-actions-stack">
          <a
            href="${escapeHtml(buildWhatsAppUrl(shop, item))}"
            target="_blank"
            rel="noopener noreferrer"
            class="btn btn-whatsapp btn-block"
            id="modalWhatsAppBtn"
          >
            Inquire on WhatsApp
          </a>
          <div class="modal-secondary-actions">
            <button type="button" class="btn btn-secondary btn-sm" id="modalSaveBtn">
              ${isSaved ? 'Saved' : 'Save'}
            </button>
            <a
              href="${escapeHtml(buildMapsUrl(shop))}"
              target="_blank"
              rel="noopener noreferrer"
              class="btn btn-secondary btn-sm"
            >
              Directions
            </a>
            <button type="button" class="btn btn-secondary btn-sm" id="modalShareBtn">Share</button>
          </div>
        </div>
      </div>
    `;

    $('modalOpenShopBtn').addEventListener('click', () => {
      closeItemModal();
      openShopProfile(shop.id);
    });

    $('modalWhatsAppBtn').addEventListener('click', () => {
      item.inquiries = Number(item.inquiries || 0) + 1;
      persistState();
      renderItemModalContent(item, shop);
      if (currentView === 'studio') renderStudioAnalytics();
      showToast('WhatsApp inquiry logged for shopkeeper.');
    });

    $('modalSaveBtn').addEventListener('click', () => {
      toggleSaveItem(item.id);
      renderItemModalContent(item, shop);
    });

    $('modalShareBtn').addEventListener('click', async () => {
      const locText = getShopLocationLabel(shop);
      const shareText = `${item.title} (${formatPriceRange(item.minPrice, item.maxPrice)}) at ${shop.name}, ${locText} — Fashion from Home`;
      if (navigator.share) {
        try {
          await navigator.share({ title: item.title, text: shareText, url: window.location.href });
          return;
        } catch {
          // User canceled or unsupported
        }
      }
      try {
        await navigator.clipboard.writeText(`${shareText} (${window.location.href})`);
        showToast('Item details copied for WhatsApp sharing!');
      } catch {
        showToast('Share link ready in browser bar.');
      }
    });
  }

  function closeItemModal() {
    $('itemModalBackdrop').hidden = true;
    document.body.style.overflow = '';
  }

  // ==================== Save & Follow ====================
  function toggleSaveItem(itemId) {
    const idx = state.savedIds.indexOf(itemId);
    if (idx >= 0) {
      state.savedIds.splice(idx, 1);
      showToast('Removed from Saved.');
    } else {
      state.savedIds.push(itemId);
      showToast('Saved for your market visit!');
    }
    persistState();
    updateSavedBadges();
    if (currentView === 'discover') renderStockGrid();
    if (currentView === 'saved') renderSavedView();
    if (currentView === 'shop-profile' && currentProfileShopId) {
      const shop = getShopById(currentProfileShopId);
      if (shop) renderShopProfile(shop);
    }
  }

  function toggleFollowShop(shopId) {
    const idx = state.followedShopIds.indexOf(shopId);
    if (idx >= 0) {
      state.followedShopIds.splice(idx, 1);
      showToast('Unfollowed shop.');
    } else {
      state.followedShopIds.push(shopId);
      showToast('Shop followed! Fresh stock saved to your list.');
    }
    persistState();
    if (currentView === 'shop-profile' && currentProfileShopId) {
      const shop = getShopById(currentProfileShopId);
      if (shop) renderShopProfile(shop);
    }
    if (currentView === 'saved') renderSavedView();
    if (currentView === 'studio') renderStudioAnalytics();
  }

  // ==================== Shopkeeper Studio ====================
  function initStudioControls() {
    $('presetThumbs').innerHTML = PRESET_PHOTOS.map(
      (p) => `
      <button
        type="button"
        class="preset-thumb-btn ${p.src === selectedPostPhoto ? 'is-selected' : ''}"
        data-preset-src="${escapeHtml(p.src)}"
        title="${escapeHtml(p.label)}"
        aria-label="Use ${escapeHtml(p.label)} sample photo"
      >
        <img src="${escapeHtml(p.src)}" alt="${escapeHtml(p.label)}" />
      </button>`
    ).join('');

    $('postSizeChips').innerHTML = SIZES.map(
      (sz) => `
      <button
        type="button"
        class="size-chip-btn ${selectedPostSizes.has(sz) ? 'is-selected' : ''}"
        data-size-chip="${escapeHtml(sz)}"
        aria-pressed="${selectedPostSizes.has(sz)}"
      >
        ${escapeHtml(sz)}
      </button>`
    ).join('');
  }

  function renderStudio() {
    const select = $('postShopSelect');
    if (!getShopById(state.activeStudioShopId) && state.shops[0]) {
      state.activeStudioShopId = state.shops[0].id;
    }
    select.innerHTML = state.shops
      .map(
        (s) =>
          `<option value="${escapeHtml(s.id)}" ${s.id === state.activeStudioShopId ? 'selected' : ''}>${escapeHtml(s.name)} — ${escapeHtml(getShopLocationLabel(s))}</option>`
      )
      .join('');
    renderStudioAnalytics();
    renderStudioManageList();
  }

  function renderStudioAnalytics() {
    const shop = getShopById(state.activeStudioShopId);
    if (!shop) return;
    const shopItems = state.items.filter((i) => i.shopId === shop.id);
    const activeItems = shopItems.filter((i) => !i.soldOut).length;
    const totalViews = shopItems.reduce((sum, i) => sum + Number(i.views || 0), 0);
    const totalInquiries = shopItems.reduce((sum, i) => sum + Number(i.inquiries || 0), 0);
    const isFollowed = state.followedShopIds.includes(shop.id);
    const followers = Number(shop.followers || 0) + (isFollowed ? 1 : 0);

    $('studioShopNameHeading').textContent = shop.name;
    $('studioShopAreaSub').textContent = getShopLocationLabel(shop);
    $('kpiActiveItems').textContent = String(activeItems);
    $('kpiTotalViews').textContent = String(totalViews);
    $('kpiTotalInquiries').textContent = String(totalInquiries);
    $('kpiShopFollowers').textContent = String(followers);
  }

  function renderStudioManageList() {
    const container = $('studioManageList');
    const shopItems = state.items
      .filter((i) => i.shopId === state.activeStudioShopId)
      .sort((a, b) => Number(b.createdAt) - Number(a.createdAt));

    if (shopItems.length === 0) {
      container.innerHTML = '<p class="field-hint">No items posted for this shop yet. Add your first stock arrival on the left!</p>';
      return;
    }

    container.innerHTML = shopItems
      .map((item) => {
        const isConfirming = pendingDeleteId === item.id;
        return `
          <div class="manage-row">
            <img src="${escapeHtml(item.image)}" alt="${escapeHtml(item.title)}" class="manage-row-thumb" />
            <div class="manage-row-info">
              <p class="manage-row-title">${escapeHtml(item.title)}</p>
              <p class="manage-row-meta">
                ${escapeHtml(formatPriceRange(item.minPrice, item.maxPrice))} &middot; ${Number(item.views || 0)} views &middot; ${Number(item.inquiries || 0)} WA
              </p>
              <div class="manage-row-actions">
                <button
                  type="button"
                  class="status-toggle-btn ${item.soldOut ? 'is-sold' : ''}"
                  data-toggle-sold="${escapeHtml(item.id)}"
                >
                  ${item.soldOut ? 'Restock Item' : 'Mark Sold Out'}
                </button>
                ${
                  isConfirming
                    ? `<button type="button" class="btn-danger-ghost" data-confirm-delete="${escapeHtml(item.id)}">Confirm Delete</button>
                       <button type="button" class="status-toggle-btn" data-cancel-delete="1">Cancel</button>`
                    : `<button type="button" class="btn-danger-ghost" data-ask-delete="${escapeHtml(item.id)}">Delete</button>`
                }
              </div>
            </div>
          </div>`;
      })
      .join('');
  }

  function compressUploadedImage(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Could not read photo.'));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('Invalid image file.'));
        img.onload = () => {
          const maxW = 720;
          const scale = img.width > maxW ? maxW / img.width : 1;
          const canvas = document.createElement('canvas');
          canvas.width = Math.round(img.width * scale);
          canvas.height = Math.round(img.height * scale);
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          resolve(canvas.toDataURL('image/jpeg', 0.78));
        };
        img.src = String(reader.result);
      };
      reader.readAsDataURL(file);
    });
  }

  // ==================== Add Shop Modal ====================
  function openAddShopModal() {
    $('addShopError').hidden = true;
    $('addShopModalBackdrop').hidden = false;
    document.body.style.overflow = 'hidden';
  }

  function closeAddShopModal() {
    $('addShopModalBackdrop').hidden = true;
    document.body.style.overflow = '';
  }

  // ==================== Reset All Filters ====================
  function clearAllFilters() {
    filters.search = '';
    filters.category = 'all';
    filters.city = 'all';
    filters.freshness = 'all';
    filters.price = 'all';
    filters.sort = 'newest';
    filters.inStockOnly = false;

    $('globalSearchInput').value = '';
    $('clearSearchBtn').hidden = true;
    $('marketFilterSelect').value = 'all';
    $('freshnessFilterSelect').value = 'all';
    $('priceFilterSelect').value = 'all';
    $('sortSelect').value = 'newest';
    $('hideSoldOutToggle').checked = false;

    renderCategoryChips();
    renderStockGrid();
  }

  // ==================== Event Bindings ====================
  function bindEvents() {
    $('brandHomeBtn').addEventListener('click', () => switchMainTab('clients'));

    document.querySelectorAll('[data-main-tab]').forEach((btn) => {
      btn.addEventListener('click', () => switchMainTab(btn.dataset.mainTab));
    });

    document.querySelectorAll('[data-view]').forEach((btn) => {
      btn.addEventListener('click', () => switchView(btn.dataset.view));
    });

    $('heroExploreBtn').addEventListener('click', () => {
      $('catalogAnchor')?.scrollIntoView({ behavior: 'smooth' });
    });
    $('heroShopPostBtn').addEventListener('click', () => switchView('studio'));
    $('seeAllShopsBtn').addEventListener('click', () => switchView('shops'));
    $('savedExploreBtn').addEventListener('click', () => switchView('discover'));
    $('shopProfileBackBtn').addEventListener('click', () => switchView(lastViewBeforeProfile || 'shops'));

    // Global Search
    const searchInput = $('globalSearchInput');
    searchInput.addEventListener('input', () => {
      filters.search = searchInput.value;
      $('clearSearchBtn').hidden = !searchInput.value.trim();
      if (currentView !== 'discover') switchView('discover', { keepScroll: true });
      renderStockGrid();
    });

    $('clearSearchBtn').addEventListener('click', () => {
      searchInput.value = '';
      filters.search = '';
      $('clearSearchBtn').hidden = true;
      renderStockGrid();
      searchInput.focus();
    });

    // Category Chips
    $('categoryChips').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-category]');
      if (!btn) return;
      filters.category = btn.dataset.category;
      renderCategoryChips();
      renderStockGrid();
    });

    // Toolbar filters
    $('marketFilterSelect').addEventListener('change', (e) => {
      filters.city = e.target.value;
      renderStockGrid();
    });
    $('freshnessFilterSelect').addEventListener('change', (e) => {
      filters.freshness = e.target.value;
      renderStockGrid();
    });
    $('priceFilterSelect').addEventListener('change', (e) => {
      filters.price = e.target.value;
      renderStockGrid();
    });
    $('sortSelect').addEventListener('change', (e) => {
      filters.sort = e.target.value;
      renderStockGrid();
    });
    $('hideSoldOutToggle').addEventListener('change', (e) => {
      filters.inStockOnly = e.target.checked;
      renderStockGrid();
    });

    $('resetFiltersBtn').addEventListener('click', clearAllFilters);
    $('emptyClearFiltersBtn').addEventListener('click', clearAllFilters);

    // Shops Directory filters
    $('shopDirSearchInput').addEventListener('input', renderShopsDirectory);
    $('shopDirMarketSelect').addEventListener('change', renderShopsDirectory);
    $('shopDirCategorySelect').addEventListener('change', renderShopsDirectory);
    $('shopsResetFiltersBtn').addEventListener('click', () => {
      $('shopDirSearchInput').value = '';
      $('shopDirMarketSelect').value = 'all';
      $('shopDirCategorySelect').value = 'all';
      renderShopsDirectory();
    });

    // Add Shop modal triggers
    $('shopsAddNewShopBtn').addEventListener('click', openAddShopModal);
    $('studioAddShopBtn').addEventListener('click', openAddShopModal);
    $('closeAddShopModalBtn').addEventListener('click', closeAddShopModal);
    $('addShopModalBackdrop').addEventListener('click', (e) => {
      if (e.target === $('addShopModalBackdrop')) closeAddShopModal();
    });

    // Item Modal close
    $('closeItemModalBtn').addEventListener('click', closeItemModal);
    $('itemModalBackdrop').addEventListener('click', (e) => {
      if (e.target === $('itemModalBackdrop')) closeItemModal();
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (!$('itemModalBackdrop').hidden) closeItemModal();
        if (!$('addShopModalBackdrop').hidden) closeAddShopModal();
      }
    });

    // Delegated clicks for main tabs, sub-views, cards, save buttons, shop links, follow buttons
    document.addEventListener('click', (e) => {
      const mainTabBtn = e.target.closest('[data-main-tab]');
      if (mainTabBtn) {
        e.preventDefault();
        switchMainTab(mainTabBtn.dataset.mainTab);
        return;
      }

      const viewBtn = e.target.closest('[data-view]');
      if (viewBtn) {
        e.preventDefault();
        switchView(viewBtn.dataset.view);
        return;
      }

      const saveBtn = e.target.closest('[data-toggle-save]');
      if (saveBtn) {
        e.stopPropagation();
        toggleSaveItem(saveBtn.dataset.toggleSave);
        return;
      }

      const followBtn = e.target.closest('[data-toggle-follow]');
      if (followBtn) {
        e.stopPropagation();
        toggleFollowShop(followBtn.dataset.toggleFollow);
        return;
      }

      const shopLink = e.target.closest('[data-open-shop]');
      if (shopLink) {
        e.stopPropagation();
        openShopProfile(shopLink.dataset.openShop);
        return;
      }

      const openItem = e.target.closest('[data-open-item]');
      if (openItem) {
        openItemModal(openItem.dataset.openItem);
      }
    });

    // Studio controls
    $('postShopSelect').addEventListener('change', (e) => {
      state.activeStudioShopId = e.target.value;
      pendingDeleteId = null;
      persistState();
      renderStudioAnalytics();
      renderStudioManageList();
    });

    $('studioViewPublicShopBtn').addEventListener('click', () => {
      if (state.activeStudioShopId) openShopProfile(state.activeStudioShopId);
    });

    $('presetThumbs').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-preset-src]');
      if (!btn) return;
      selectedPostPhoto = btn.dataset.presetSrc;
      $('photoPreviewImg').src = selectedPostPhoto;
      document.querySelectorAll('.preset-thumb-btn').forEach((b) => {
        b.classList.toggle('is-selected', b === btn);
      });
    });

    $('postPhotoInput').addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        selectedPostPhoto = await compressUploadedImage(file);
        $('photoPreviewImg').src = selectedPostPhoto;
        document.querySelectorAll('.preset-thumb-btn').forEach((b) => b.classList.remove('is-selected'));
        showToast('Photo attached & compressed!');
      } catch (err) {
        showToast(err.message || 'Could not load image.');
      }
    });

    $('postSizeChips').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-size-chip]');
      if (!btn) return;
      const sz = btn.dataset.sizeChip;
      if (selectedPostSizes.has(sz)) selectedPostSizes.delete(sz);
      else selectedPostSizes.add(sz);
      btn.classList.toggle('is-selected', selectedPostSizes.has(sz));
      btn.setAttribute('aria-pressed', String(selectedPostSizes.has(sz)));
    });

    // Publish Stock Form
    $('postStockForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const errEl = $('postFormError');
      errEl.hidden = true;

      const shopId = $('postShopSelect').value;
      const title = $('postTitleInput').value.trim();
      const category = $('postCategorySelect').value;
      const freshness = $('postFreshnessSelect').value;
      const minPrice = Number($('postMinPriceInput').value);
      const maxPriceRaw = $('postMaxPriceInput').value.trim();
      const maxPrice = maxPriceRaw ? Number(maxPriceRaw) : 0;
      const note = $('postNoteInput').value.trim();

      if (!shopId || !title || title.length < 3) {
        errEl.textContent = 'Please enter a short item name (at least 3 characters).';
        errEl.hidden = false;
        return;
      }
      if (!Number.isFinite(minPrice) || minPrice < 50) {
        errEl.textContent = 'Please enter a valid price (\u20B950 or above).';
        errEl.hidden = false;
        return;
      }
      if (maxPrice && maxPrice < minPrice) {
        errEl.textContent = 'Max price should be higher than or equal to min price.';
        errEl.hidden = false;
        return;
      }

      const now = Date.now();
      const createdAt =
        freshness === 'today'
          ? now
          : freshness === 'yesterday'
          ? now - 26 * 60 * 60 * 1000
          : now - 3 * 24 * 60 * 60 * 1000;

      const newItem = {
        id: `item-${now}`,
        shopId,
        title,
        category,
        minPrice,
        maxPrice: maxPrice > minPrice ? maxPrice : 0,
        sizes: Array.from(selectedPostSizes),
        note: note || 'Fresh stock available at store. Message on WhatsApp for colors & size check.',
        image: selectedPostPhoto,
        createdAt,
        soldOut: false,
        views: 1,
        inquiries: 0,
      };

      state.items.unshift(newItem);
      if (state.items.length > MAX_ITEMS_STORED) state.items = state.items.slice(0, MAX_ITEMS_STORED);
      persistState();

      $('postTitleInput').value = '';
      $('postMinPriceInput').value = '';
      $('postMaxPriceInput').value = '';
      $('postNoteInput').value = '';
      $('postPhotoInput').value = '';

      renderHeroStats();
      renderStudioAnalytics();
      renderStudioManageList();
      showToast('Stock published live on Fashion from Home!');
    });

    // Manage List actions (Sold Out / Delete with inline confirm)
    $('studioManageList').addEventListener('click', (e) => {
      const soldBtn = e.target.closest('[data-toggle-sold]');
      if (soldBtn) {
        const item = state.items.find((i) => i.id === soldBtn.dataset.toggleSold);
        if (!item) return;
        item.soldOut = !item.soldOut;
        persistState();
        renderStudioAnalytics();
        renderStudioManageList();
        renderHeroStats();
        showToast(item.soldOut ? 'Marked as Sold Out.' : 'Item is back in stock!');
        return;
      }

      const askDel = e.target.closest('[data-ask-delete]');
      if (askDel) {
        pendingDeleteId = askDel.dataset.askDelete;
        renderStudioManageList();
        return;
      }

      const cancelDel = e.target.closest('[data-cancel-delete]');
      if (cancelDel) {
        pendingDeleteId = null;
        renderStudioManageList();
        return;
      }

      const confirmDel = e.target.closest('[data-confirm-delete]');
      if (confirmDel) {
        const id = confirmDel.dataset.confirmDelete;
        state.items = state.items.filter((i) => i.id !== id);
        state.savedIds = state.savedIds.filter((s) => s !== id);
        pendingDeleteId = null;
        persistState();
        updateSavedBadges();
        renderHeroStats();
        renderStudioAnalytics();
        renderStudioManageList();
        showToast('Listing removed.');
      }
    });

    // Register New Shop Form
    $('addShopForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const errEl = $('addShopError');
      errEl.hidden = true;

      const name = $('newShopNameInput').value.trim();
      const city = $('newShopCityInput').value.trim();
      const area = $('newShopAreaInput').value.trim();
      const phone = $('newShopPhoneInput').value.replace(/\D/g, '');
      const address = $('newShopAddressInput').value.trim();
      const timings = $('newShopHoursInput').value.trim() || '10:30 AM – 9:00 PM';
      const primaryCat = $('newShopCategorySelect').value;
      const tagline = $('newShopTaglineInput').value.trim();

      if (name.length < 3) {
        errEl.textContent = 'Please enter your shop name (at least 3 characters).';
        errEl.hidden = false;
        return;
      }
      if (city.length < 2) {
        errEl.textContent = 'Please enter your city or town.';
        errEl.hidden = false;
        return;
      }
      if (area.length < 2) {
        errEl.textContent = 'Please enter your market or area name.';
        errEl.hidden = false;
        return;
      }
      if (phone.length < 10) {
        errEl.textContent = 'Please enter a valid 10-digit WhatsApp number.';
        errEl.hidden = false;
        return;
      }
      if (address.length < 5) {
        errEl.textContent = 'Please enter a short landmark or shop address.';
        errEl.hidden = false;
        return;
      }

      const slug = `${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 24)}-${Date.now().toString().slice(-4)}`;
      const catPhotoMap = {
        women: './assets/kurti-set.jpg',
        men: './assets/mens-shirt.jpg',
        ethnic: './assets/silk-saree.jpg',
        bridal: './assets/lehenga.jpg',
        kids: './assets/kids-wear.jpg',
        streetwear: './assets/denim-street.jpg',
        footwear: './assets/footwear.jpg',
        accessories: './assets/accessories.jpg',
      };

      const newShop = {
        id: slug,
        name,
        city,
        area,
        address,
        phone: phone.length === 10 ? `91${phone}` : phone,
        timings,
        specialty: categoryLabelMap[primaryCat] || 'Clothing Store',
        categories: [primaryCat],
        tagline: tagline || `Fresh ${categoryLabelMap[primaryCat] || 'clothing'} arrivals in ${area}, ${city}.`,
        cover: catPhotoMap[primaryCat] || './assets/hero-boutique.jpg',
        followers: 1,
        demo: false,
      };

      state.shops.unshift(newShop);
      state.activeStudioShopId = newShop.id;
      persistState();

      $('addShopForm').reset();
      closeAddShopModal();
      populateCityFilters();
      renderHeroStats();
      renderFeaturedShops();
      renderShopsDirectory();
      renderStudio();
      showToast(`"${newShop.name}" (${city}) registered! Ready to post stock.`);
    });

    // Reset Demo Data
    $('resetDemoDataBtn').addEventListener('click', () => {
      state = defaultState();
      pendingDeleteId = null;
      persistState();
      populateCityFilters();
      updateSavedBadges();
      renderHeroStats();
      renderStockGrid();
      renderFeaturedShops();
      renderStudio();
      showToast('Demo data restored.');
    });
  }

  // ==================== Boot ====================
  populateSelectOptions();
  renderCategoryChips();
  initStudioControls();
  updateSavedBadges();
  bindEvents();
  switchView('discover', { keepScroll: true });
})();
