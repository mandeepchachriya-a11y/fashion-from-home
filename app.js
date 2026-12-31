/**
 * Fashion from Home — Client App Logic (Live Database + Auth + Admin Panel)
 * Zero-build ES module compatible with GitHub Pages and local Node.js server.
 */
import {
  auth,
  db,
  isAdminUser,
  signInWithGoogle,
  signOutUser,
  handleFirestoreError,
  OperationType,
  collection,
  doc,
  setDoc,
  addDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  limit,
  onSnapshot,
  onAuthStateChanged,
  writeBatch,
} from './firebase-service.js?v=5';

const CATEGORIES = window.FFH_CATEGORIES || [];
const SIZES = window.FFH_SIZES || [];
const PRESET_PHOTOS = window.FFH_PRESET_PHOTOS || [];
const categoryLabelMap = Object.fromEntries(CATEGORIES.map((c) => [c.id, c.label]));

const state = {
  user: null,
  isAdmin: false,
  publicShops: [],
  publicItems: [],
  myShops: [],
  myItems: [],
  myInquiries: [],
  adminShops: [],
  adminItems: [],
  adminInquiries: [],
  savedIds: [],
  followedShopIds: [],
  activeStudioShopId: '',
  publicLoaded: false,
};

let currentView = 'discover';
let currentProfileShopId = null;
let lastViewBeforeProfile = 'shops';
let selectedPostPhoto = PRESET_PHOTOS[0]?.src || './assets/kurti-set.jpg';
let selectedPostSizes = new Set(['M', 'L', 'XL']);
let pendingDeleteItemId = null;
let pendingAdminDeleteShopId = null;
let pendingAdminDeleteItemId = null;
let adminShopFilter = 'all';

const filters = {
  search: '',
  category: 'all',
  city: 'all',
  freshness: 'all',
  price: 'all',
  sort: 'newest',
  inStockOnly: false,
};

let authUnsubscribers = [];
let adminUnsubscribers = [];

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
  if (hours < 24) return { label: 'Today', bucket: 'today', isToday: true };
  const days = Math.floor(hours / 24);
  if (days === 1) return { label: 'Yesterday', bucket: 'week', isToday: false };
  if (days <= 7) return { label: `${days}d ago`, bucket: 'week', isToday: false };
  return { label: `${days}d ago`, bucket: 'older', isToday: false };
}

function formatDateTime(ts) {
  if (!ts) return '';
  try {
    return new Date(Number(ts)).toLocaleString('en-IN', {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

function getVisibleShopsPool() {
  const map = new Map();
  state.publicShops.forEach((s) => map.set(s.id, s));
  state.myShops.forEach((s) => map.set(s.id, s));
  if (state.isAdmin) state.adminShops.forEach((s) => map.set(s.id, s));
  return Array.from(map.values());
}

function getShopById(shopId) {
  return getVisibleShopsPool().find((s) => s.id === shopId) || null;
}

function getItemById(itemId) {
  const pools = [state.publicItems, state.myItems, state.isAdmin ? state.adminItems : []];
  for (const pool of pools) {
    const found = pool.find((i) => i.id === itemId);
    if (found) return found;
  }
  return null;
}

function getShopLocationLabel(shop) {
  if (!shop) return '';
  return [shop.area, shop.city].filter(Boolean).join(', ');
}

function getUniqueCities() {
  const set = new Set();
  state.publicShops.forEach((s) => {
    if (s.city && s.city.trim()) set.add(s.city.trim());
  });
  return Array.from(set).sort((a, b) => a.localeCompare(b));
}

function buildMapsUrl(shop) {
  const queryText = [shop.name, shop.address || shop.area, shop.city].filter(Boolean).join(', ');
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(queryText)}`;
}

function buildWhatsAppUrl(shop, item) {
  const digits = String(shop.phone || '').replace(/\D/g, '');
  const phone = digits.length === 10 ? `91${digits}` : digits;
  const message = item
    ? `Namaste ${shop.name}! Maine Fashion from Home par aapka "${item.title}" (${formatPriceRange(item.minPrice, item.maxPrice)}) dekha. Kya ye abhi available hai?`
    : `Namaste ${shop.name}! Maine Fashion from Home par aapki dukaan dekhi. Naya stock share karein.`;
  return `https://wa.me/${phone}?text=${encodeURIComponent(message)}`;
}

let toastTimer = null;
function showToast(msg) {
  const region = $('toastRegion');
  if (!region) return;
  region.innerHTML = '';
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = msg;
  region.appendChild(el);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.remove(), 3200);
}

function showAuthFallback(standaloneUrl, message) {
  const bar = $('authFallbackBar');
  const link = $('authFallbackLink');
  const text = $('authFallbackText');
  if (!bar || !link) return;
  text.textContent = message || 'Sign-in popup blocked or closed. Open this page in a browser tab to sign in.';
  link.href = standaloneUrl;
  bar.hidden = false;
}

async function ensureSignedIn() {
  if (state.user) return state.user;
  const res = await signInWithGoogle();
  if (res.redirected) return null;
  if (res.user) {
    showToast(`Signed in as ${res.user.displayName || res.user.email}`);
    return res.user;
  }
  if (res.needsExternalBrowser && res.standaloneUrl) {
    const msg =
      res.code === 'auth/unauthorized-domain'
        ? 'Domain not yet authorized for Google Sign-In. Open in browser or verify authorized domains.'
        : 'Popup blocked or closed. Click "Open in Browser to Sign In" to continue.';
    showAuthFallback(res.standaloneUrl, msg);
    showToast(msg);
  } else if (res.error) {
    showToast(res.error.message || 'Sign-in failed. Please try again.');
  }
  return null;
}

// ==================== Navigation ====================
function switchMainTab(tabName) {
  if (tabName === 'shop') switchView('studio');
  else if (tabName === 'admin') switchView('admin');
  else switchView('discover');
}

function switchView(viewName, options = {}) {
  currentView = viewName;
  const activeMainTab =
    viewName === 'studio' ? 'shop' : viewName === 'admin' ? 'admin' : 'clients';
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
      : viewName === 'admin'
      ? 'viewAdmin'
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

  if (viewName === 'shops') renderShopsDirectory();
  if (viewName === 'saved') renderSavedView();
  if (viewName === 'studio') renderStudio();
  if (viewName === 'admin') renderAdminPanel();
  if (viewName === 'discover') {
    renderHeroStats();
    renderStockGrid();
    renderFeaturedShops();
  }

  if (!options.keepScroll) window.scrollTo({ top: 0, behavior: 'smooth' });
}

function openShopProfile(shopId) {
  const shop = getShopById(shopId);
  if (!shop) return;
  if (currentView !== 'shop-profile') lastViewBeforeProfile = currentView;
  currentProfileShopId = shopId;
  renderShopProfile(shop);
  switchView('shop-profile');
}

// ==================== Firebase Subscriptions ====================
function startPublicListeners() {
  const shopsQ = query(collection(db, 'shops'), where('status', '==', 'approved'), limit(100));
  onSnapshot(
    shopsQ,
    (snap) => {
      state.publicShops = snap.docs
        .map((d) => ({ id: d.id, ...d.data() }))
        .sort((a, b) => Number(b.featured || 0) - Number(a.featured || 0) || Number(b.createdAt || 0) - Number(a.createdAt || 0));
      state.publicLoaded = true;
      populateCityFilters();
      renderHeroStats();
      renderFeaturedShops();
      if (currentView === 'shops') renderShopsDirectory();
      if (currentView === 'discover') renderStockGrid();
      if (currentView === 'saved') renderSavedView();
    },
    (err) => {
      handleFirestoreError(err, OperationType.LIST, 'shops');
      state.publicLoaded = true;
      renderStockGrid();
    }
  );

  const itemsQ = query(collection(db, 'items'), where('status', '==', 'active'), limit(200));
  onSnapshot(
    itemsQ,
    (snap) => {
      state.publicItems = snap.docs
        .map((d) => ({ id: d.id, ...d.data() }))
        .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));
      renderHeroStats();
      if (currentView === 'discover') renderStockGrid();
      if (currentView === 'saved') renderSavedView();
      if (currentView === 'shop-profile' && currentProfileShopId) {
        const shop = getShopById(currentProfileShopId);
        if (shop) renderShopProfile(shop);
      }
    },
    (err) => handleFirestoreError(err, OperationType.LIST, 'items')
  );
}

function clearAuthListeners() {
  authUnsubscribers.forEach((fn) => fn());
  authUnsubscribers = [];
  adminUnsubscribers.forEach((fn) => fn());
  adminUnsubscribers = [];
  state.myShops = [];
  state.myItems = [];
  state.myInquiries = [];
  state.adminShops = [];
  state.adminItems = [];
  state.adminInquiries = [];
  state.savedIds = [];
  state.followedShopIds = [];
}

function startUserListeners(user) {
  clearAuthListeners();

  // Owner-scoped shops
  const myShopsQ = query(collection(db, 'shops'), where('ownerId', '==', user.uid), limit(50));
  authUnsubscribers.push(
    onSnapshot(
      myShopsQ,
      (snap) => {
        state.myShops = snap.docs
          .map((d) => ({ id: d.id, ...d.data() }))
          .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));
        if (!state.myShops.some((s) => s.id === state.activeStudioShopId)) {
          state.activeStudioShopId = state.myShops[0]?.id || '';
        }
        if (currentView === 'studio') renderStudio();
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'shops (mine)')
    )
  );

  // Owner-scoped items
  const myItemsQ = query(collection(db, 'items'), where('ownerId', '==', user.uid), limit(150));
  authUnsubscribers.push(
    onSnapshot(
      myItemsQ,
      (snap) => {
        state.myItems = snap.docs
          .map((d) => ({ id: d.id, ...d.data() }))
          .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));
        if (currentView === 'studio') renderStudio();
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'items (mine)')
    )
  );

  // Owner-scoped inquiries
  const myInqQ = query(collection(db, 'inquiries'), where('shopOwnerId', '==', user.uid), limit(150));
  authUnsubscribers.push(
    onSnapshot(
      myInqQ,
      (snap) => {
        state.myInquiries = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        if (currentView === 'studio') renderStudioAnalytics();
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'inquiries (mine)')
    )
  );

  // Owner-only saved items & followed shops subcollections
  const savedItemsQ = query(collection(db, 'userProfiles', user.uid, 'savedItems'), limit(200));
  authUnsubscribers.push(
    onSnapshot(
      savedItemsQ,
      (snap) => {
        state.savedIds = snap.docs.map((d) => d.id);
        updateSavedBadges();
        if (currentView === 'discover') renderStockGrid();
        if (currentView === 'saved') renderSavedView();
      },
      (err) => handleFirestoreError(err, OperationType.LIST, `userProfiles/${user.uid}/savedItems`)
    )
  );

  const followedShopsQ = query(collection(db, 'userProfiles', user.uid, 'followedShops'), limit(200));
  authUnsubscribers.push(
    onSnapshot(
      followedShopsQ,
      (snap) => {
        state.followedShopIds = snap.docs.map((d) => d.id);
        if (currentView === 'shops') renderShopsDirectory();
        if (currentView === 'saved') renderSavedView();
        if (currentView === 'shop-profile' && currentProfileShopId) {
          const shop = getShopById(currentProfileShopId);
          if (shop) renderShopProfile(shop);
        }
      },
      (err) => handleFirestoreError(err, OperationType.LIST, `userProfiles/${user.uid}/followedShops`)
    )
  );

  // Admin-only live moderation listeners
  if (isAdminUser(user)) {
    adminUnsubscribers.push(
      onSnapshot(
        query(collection(db, 'shops'), limit(200)),
        (snap) => {
          state.adminShops = snap.docs
            .map((d) => ({ id: d.id, ...d.data() }))
            .sort((a, b) => {
              const pA = a.status === 'pending' ? 0 : 1;
              const pB = b.status === 'pending' ? 0 : 1;
              return pA - pB || Number(b.createdAt || 0) - Number(a.createdAt || 0);
            });
          if (currentView === 'admin') renderAdminPanel();
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'shops (admin)')
      )
    );

    adminUnsubscribers.push(
      onSnapshot(
        query(collection(db, 'items'), limit(300)),
        (snap) => {
          state.adminItems = snap.docs
            .map((d) => ({ id: d.id, ...d.data() }))
            .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));
          if (currentView === 'admin') renderAdminPanel();
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'items (admin)')
      )
    );

    adminUnsubscribers.push(
      onSnapshot(
        query(collection(db, 'inquiries'), limit(200)),
        (snap) => {
          state.adminInquiries = snap.docs
            .map((d) => ({ id: d.id, ...d.data() }))
            .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));
          if (currentView === 'admin') renderAdminPanel();
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'inquiries (admin)')
      )
    );
  }
}

function updateAuthUI() {
  const user = state.user;
  $('headerSignInBtn').hidden = Boolean(user);
  $('headerUserPill').hidden = !user;
  if (user) {
    const label = user.displayName || user.email?.split('@')[0] || 'Account';
    $('headerUserName').textContent = label.split(' ')[0];
    $('headerUserAvatar').textContent = label.charAt(0).toUpperCase();
  }

  $('mainTabAdminBtn').hidden = !state.isAdmin;
  $('mobileTabAdminBtn').hidden = !state.isAdmin;
  $('mobileBottomNav').classList.toggle('has-admin', state.isAdmin);

  if (currentView === 'studio') renderStudio();
  if (currentView === 'saved') renderSavedView();
  if (currentView === 'admin') renderAdminPanel();
  updateSavedBadges();
}

// ==================== UI Rendering ====================
function updateSavedBadges() {
  const total = state.savedIds.length;
  const badge = $('savedCountBadge');
  if (badge) {
    badge.textContent = String(total);
    badge.hidden = total === 0;
  }
}

function renderHeroStats() {
  $('statShopsCount').textContent = String(state.publicShops.length);
  const approvedShopIds = new Set(state.publicShops.map((s) => s.id));
  const freshCount = state.publicItems.filter(
    (i) => approvedShopIds.has(i.shopId) && !i.soldOut && getFreshnessInfo(i.createdAt).bucket !== 'older'
  ).length;
  $('statFreshCount').textContent = String(freshCount);
  $('statCategoriesCount').textContent = String(Math.max(0, CATEGORIES.length - 1));
}

function renderCategoryChips() {
  $('categoryChips').innerHTML = CATEGORIES.map(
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
  $('shopDirCategorySelect').innerHTML =
    '<option value="all">All Categories</option>' +
    catNoAll.map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.label)}</option>`).join('');
  const catHtmlReq = catNoAll
    .map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.label)}</option>`)
    .join('');
  $('postCategorySelect').innerHTML = catHtmlReq;
  $('newShopCategorySelect').innerHTML = catHtmlReq;
}

function getFilteredItems() {
  const q = filters.search.trim().toLowerCase();
  const approvedIds = new Set(state.publicShops.map((s) => s.id));
  const list = state.publicItems.filter((item) => {
    if (!approvedIds.has(item.shopId)) return false;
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
    if (filters.sort === 'priceAsc') return (Number(a.minPrice) || 0) - (Number(b.minPrice) || 0);
    if (filters.sort === 'priceDesc') return (Number(b.minPrice) || 0) - (Number(a.minPrice) || 0);
    return Number(b.createdAt || 0) - Number(a.createdAt || 0);
  });
  return list;
}

function renderStockCardHtml(item) {
  const shop = getShopById(item.shopId);
  const shopName = shop?.name || item.shopName || 'Local Shop';
  const cityLabel = shop?.city || item.city || item.area || '';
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
          <button type="button" class="card-shop-link" data-open-shop="${escapeHtml(item.shopId)}">${escapeHtml(shopName)}</button>
          <span class="card-area">${escapeHtml(cityLabel)}</span>
        </div>
        <button type="button" class="card-title-btn" data-open-item="${escapeHtml(item.id)}">${escapeHtml(item.title)}</button>
        <div class="card-price-row">
          <span class="card-price">${escapeHtml(formatPriceRange(item.minPrice, item.maxPrice))}</span>
          <span class="card-cat-label">${escapeHtml(categoryLabelMap[item.category] || item.category)}</span>
        </div>
        <div class="card-sizes">
          <span class="card-sizes-text">${escapeHtml(sizesStr)}</span>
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
  if (filters.freshness === 'today') chips.push('Today');
  if (filters.freshness === 'week') chips.push('Last 7 Days');
  if (filters.price === 'under1000') chips.push('Under \u20B91,000');
  if (filters.price === '1000to2500') chips.push('\u20B91,000 \u2013 \u20B92,500');
  if (filters.price === 'above2500') chips.push('\u20B92,500+');
  if (filters.inStockOnly) chips.push('In Stock Only');
  $('activeFiltersRow').hidden = chips.length === 0;
  $('activeFilterChips').innerHTML = chips.map((l) => `<span class="active-chip">${escapeHtml(l)}</span>`).join('');
}

function renderStockGrid() {
  const items = getFilteredItems();
  const grid = $('stockGrid');
  const empty = $('stockEmptyState');

  const heading =
    filters.category === 'all' ? 'Fresh Arrivals' : `${categoryLabelMap[filters.category] || 'Category'} Arrivals`;
  $('feedHeading').textContent = filters.search.trim() ? 'Search Results' : heading;
  $('resultCountLabel').textContent = state.publicLoaded
    ? `${items.length} ${items.length === 1 ? 'item' : 'items'}`
    : 'Loading live stock...';
  renderActiveFilterChips();

  if (items.length === 0) {
    grid.innerHTML = '';
    empty.hidden = false;
    if (!state.publicLoaded) {
      $('stockEmptyTitle').textContent = 'Loading fresh arrivals...';
      $('stockEmptyDesc').textContent = 'Fetching approved shops and latest stock.';
    } else if (state.publicItems.length === 0) {
      $('stockEmptyTitle').textContent = 'Abhi koi approved stock live nahi hai';
      $('stockEmptyDesc').textContent = state.isAdmin
        ? 'Open the Admin tab and click "Load Sample Catalog" to add sample shops and stock right away.'
        : 'Be the first shopkeeper to register your shop and upload fresh stock in the Shop tab!';
    } else {
      $('stockEmptyTitle').textContent = 'empty stock';
      $('stockEmptyDesc').textContent = 'Try searching another city or item like "saree", "kurta", or clear filters.';
    }
    return;
  }
  empty.hidden = true;
  grid.innerHTML = items.map(renderStockCardHtml).join('');
}

function renderShopCardHtml(shop) {
  const activeCount = state.publicItems.filter((i) => i.shopId === shop.id && !i.soldOut).length;
  const isFollowed = state.followedShopIds.includes(shop.id);
  return `
    <button type="button" class="shop-card" data-open-shop="${escapeHtml(shop.id)}">
      <div class="shop-card-cover">
        <img src="${escapeHtml(shop.cover || './assets/hero-boutique.jpg')}" alt="${escapeHtml(shop.name)}" loading="lazy" />
        <span class="shop-area-pill">${escapeHtml(getShopLocationLabel(shop))}</span>
      </div>
      <div class="shop-card-body">
        <h3 class="shop-card-name">
          ${escapeHtml(shop.name)}
          ${shop.verified ? '<span class="status-tag is-verified" style="margin-left:4px;">Verified</span>' : ''}
        </h3>
        <p class="shop-card-specialty">${escapeHtml(shop.specialty)}</p>
        <p class="shop-card-tagline">${escapeHtml(shop.tagline || shop.address)}</p>
        <div class="shop-card-meta">
          <span><strong>${activeCount}</strong> fresh ${activeCount === 1 ? 'item' : 'items'}</span>
          <span>${isFollowed ? 'Following' : escapeHtml(shop.timings || '')}</span>
        </div>
      </div>
    </button>
  `;
}

function renderFeaturedShops() {
  const grid = $('featuredShopsGrid');
  if (state.publicShops.length === 0) {
    grid.innerHTML = state.publicLoaded
      ? '<p class="inline-empty-note">No approved shops live yet. Register your shop in the Shop tab!</p>'
      : '';
    return;
  }
  grid.innerHTML = state.publicShops.slice(0, 6).map(renderShopCardHtml).join('');
}

function renderShopsDirectory() {
  const q = $('shopDirSearchInput').value.trim().toLowerCase();
  const selectedCity = $('shopDirMarketSelect').value;
  const cat = $('shopDirCategorySelect').value;

  const list = state.publicShops.filter((shop) => {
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
  const itemsPool = shop.ownerId === state.user?.uid || state.isAdmin
    ? [...state.myItems, ...state.publicItems, ...(state.isAdmin ? state.adminItems : [])]
    : state.publicItems;
  const uniqueMap = new Map();
  itemsPool.forEach((i) => {
    if (i.shopId === shop.id) uniqueMap.set(i.id, i);
  });
  const shopItems = Array.from(uniqueMap.values()).sort((a, b) => Number(b.createdAt) - Number(a.createdAt));
  const activeCount = shopItems.filter((i) => !i.soldOut && i.status === 'active').length;
  const isFollowed = state.followedShopIds.includes(shop.id);
  const canPost = state.user && (shop.ownerId === state.user.uid || state.isAdmin);

  $('shopProfileBackBtn').textContent =
    lastViewBeforeProfile === 'discover'
      ? '\u2190 Back to Search Clothes'
      : lastViewBeforeProfile === 'saved'
      ? '\u2190 Back to Saved'
      : lastViewBeforeProfile === 'studio'
      ? '\u2190 Back to Shop Tab'
      : lastViewBeforeProfile === 'admin'
      ? '\u2190 Back to Admin'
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
            <h2 class="profile-name">
              ${escapeHtml(shop.name)}
              ${shop.verified ? '<span class="status-tag is-verified" style="margin-left:6px;vertical-align:middle;">Verified</span>' : ''}
              ${shop.status !== 'approved' ? `<span class="status-tag is-${escapeHtml(shop.status)}" style="margin-left:6px;vertical-align:middle;">${escapeHtml(shop.status)}</span>` : ''}
            </h2>
          </div>
          <button
            type="button"
            class="btn btn-sm ${isFollowed ? 'btn-primary' : 'btn-secondary'}"
            data-toggle-follow="${escapeHtml(shop.id)}"
          >
            ${isFollowed ? 'Following' : '+ Follow Shop'}
          </button>
        </div>
        <p class="profile-tagline">${escapeHtml(shop.tagline || shop.specialty)}</p>
        <ul class="profile-meta-list">
          <li>${escapeHtml(shop.address)}</li>
          <li>Timings: ${escapeHtml(shop.timings || 'Ask on WhatsApp')}</li>
          <li>Specialty: ${escapeHtml(shop.specialty)}</li>
        </ul>
        <div class="profile-actions">
          <a
            href="${escapeHtml(buildWhatsAppUrl(shop, null))}"
            target="_blank"
            rel="noopener noreferrer"
            class="btn btn-whatsapp btn-sm"
            data-log-wa-shop="${escapeHtml(shop.id)}"
          >
            WhatsApp Shop
          </a>
          <a href="tel:${escapeHtml(shop.phone)}" class="btn btn-secondary btn-sm">Call</a>
          <a href="${escapeHtml(buildMapsUrl(shop))}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm">Directions</a>
          ${canPost ? '<button type="button" class="btn btn-secondary btn-sm" id="profilePostToShopBtn">+ Upload Stock</button>' : ''}
        </div>
        <div class="profile-stats-row">
          <span><strong>${activeCount}</strong> Fresh items</span>
          ${shop.featured ? '<span class="status-tag is-featured">Featured</span>' : ''}
          ${shop.demo ? '<span>Sample profile</span>' : ''}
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
        : '<div class="empty-state"><h3 class="empty-title">No stock posted yet</h3><p class="empty-desc">Check back soon for fresh arrivals.</p></div>'
    }
  `;

  $('profilePostToShopBtn')?.addEventListener('click', () => {
    state.activeStudioShopId = shop.id;
    switchView('studio');
  });
}

function renderSavedView() {
  const signedIn = Boolean(state.user);
  $('savedAuthPrompt').hidden = signedIn;
  $('savedSignedInContent').hidden = !signedIn;
  if (!signedIn) return;

  const followedShops = state.publicShops.filter((s) => state.followedShopIds.includes(s.id));
  $('followedShopsCount').textContent = String(followedShops.length);
  $('followedShopsGrid').innerHTML = followedShops.map(renderShopCardHtml).join('');
  $('followedShopsEmpty').hidden = followedShops.length > 0;

  const savedItems = state.publicItems.filter((i) => state.savedIds.includes(i.id));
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
  const item = getItemById(itemId);
  if (!item) return;
  const shop = getShopById(item.shopId);
  if (!shop) return;
  renderItemModalContent(item, shop);
  $('itemModalBackdrop').hidden = false;
  document.body.style.overflow = 'hidden';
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
          <a href="${escapeHtml(buildMapsUrl(shop))}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm">Directions</a>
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
    logInquiry(shop, item);
  });

  $('modalSaveBtn').addEventListener('click', async () => {
    await toggleSaveItem(item.id);
    renderItemModalContent(item, shop);
  });

  $('modalShareBtn').addEventListener('click', async () => {
    const shareText = `${item.title} (${formatPriceRange(item.minPrice, item.maxPrice)}) at ${shop.name}, ${getShopLocationLabel(shop)} — Fashion from Home`;
    if (navigator.share) {
      try {
        await navigator.share({ title: item.title, text: shareText, url: window.location.href });
        return;
      } catch {
        // canceled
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

// ==================== Firestore Mutations ====================
async function toggleSaveItem(itemId) {
  const user = await ensureSignedIn();
  if (!user) return;
  const ref = doc(db, 'userProfiles', user.uid, 'savedItems', itemId);
  const removed = state.savedIds.includes(itemId);
  try {
    if (removed) {
      await deleteDoc(ref);
      showToast('Removed from Saved.');
    } else {
      await setDoc(ref, { itemId, createdAt: Date.now() });
      showToast('Saved to your wishlist!');
    }
  } catch (err) {
    handleFirestoreError(err, removed ? OperationType.DELETE : OperationType.CREATE, `userProfiles/${user.uid}/savedItems/${itemId}`);
    showToast('Could not update wishlist. Please try again.');
  }
}

async function toggleFollowShop(shopId) {
  const user = await ensureSignedIn();
  if (!user) return;
  const ref = doc(db, 'userProfiles', user.uid, 'followedShops', shopId);
  const removed = state.followedShopIds.includes(shopId);
  try {
    if (removed) {
      await deleteDoc(ref);
      showToast('Unfollowed shop.');
    } else {
      await setDoc(ref, { shopId, createdAt: Date.now() });
      showToast('Shop followed!');
    }
  } catch (err) {
    handleFirestoreError(err, removed ? OperationType.DELETE : OperationType.CREATE, `userProfiles/${user.uid}/followedShops/${shopId}`);
    showToast('Could not update followed shop. Please try again.');
  }
}

async function logInquiry(shop, item) {
  if (!state.user || !shop?.id || !shop?.ownerId) return;
  if (shop.status !== 'approved' || shop.ownerId === state.user.uid) return;
  if (item && (item.status !== 'active' || item.shopId !== shop.id)) return;
  try {
    await addDoc(collection(db, 'inquiries'), {
      userId: state.user.uid,
      shopId: shop.id,
      shopOwnerId: shop.ownerId,
      shopName: String(shop.name || ''),
      itemId: item ? String(item.id) : '',
      itemTitle: item ? String(item.title || '') : 'General Shop Inquiry',
      createdAt: Date.now(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, 'inquiries');
  }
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

function getManageableShopsForStudio() {
  if (state.isAdmin) return state.adminShops.length ? state.adminShops : state.myShops;
  return state.myShops;
}

function renderStudio() {
  const signedIn = Boolean(state.user);
  $('studioAuthGate').hidden = signedIn;
  $('studioWorkspace').hidden = !signedIn;
  if (!signedIn) return;

  const shops = getManageableShopsForStudio();
  if (!shops.some((s) => s.id === state.activeStudioShopId)) {
    state.activeStudioShopId = shops[0]?.id || '';
  }

  const strip = $('myShopsStrip');
  if (shops.length === 0) {
    strip.innerHTML =
      '<p class="inline-empty-note">No shop registered yet. Click <strong>+ Register New Shop</strong> above to create your shop profile.</p>';
  } else {
    strip.innerHTML = shops
      .map(
        (s) => `
        <button type="button" class="my-shop-chip ${s.id === state.activeStudioShopId ? 'is-selected' : ''}" data-select-studio-shop="${escapeHtml(s.id)}">
          <span>${escapeHtml(s.name)}</span>
          <span class="status-tag is-${escapeHtml(s.status)}">${escapeHtml(s.status)}</span>
        </button>`
      )
      .join('');
  }

  const select = $('postShopSelect');
  if (shops.length === 0) {
    select.innerHTML = '<option value="">Register a shop first</option>';
    select.disabled = true;
    $('publishStockBtn').disabled = true;
  } else {
    select.disabled = false;
    $('publishStockBtn').disabled = false;
    select.innerHTML = shops
      .map(
        (s) =>
          `<option value="${escapeHtml(s.id)}" ${s.id === state.activeStudioShopId ? 'selected' : ''}>${escapeHtml(s.name)} — ${escapeHtml(getShopLocationLabel(s))} (${escapeHtml(s.status)})</option>`
      )
      .join('');
  }

  renderStudioAnalytics();
  renderStudioManageList();
}

function renderStudioAnalytics() {
  const shop = getShopById(state.activeStudioShopId);
  if (!shop) {
    $('studioShopNameHeading').textContent = 'Shop Analytics';
    $('studioShopAreaSub').textContent = 'Register a shop to begin';
    $('kpiActiveItems').textContent = '0';
    $('kpiSoldOutItems').textContent = '0';
    $('kpiTotalInquiries').textContent = '0';
    $('kpiShopStatus').textContent = '—';
    return;
  }
  const sourceItems = state.isAdmin ? state.adminItems : state.myItems;
  const shopItems = sourceItems.filter((i) => i.shopId === shop.id);
  const inqSource = state.isAdmin ? state.adminInquiries : state.myInquiries;
  const shopInqs = inqSource.filter((q) => q.shopId === shop.id).length;

  $('studioShopNameHeading').textContent = shop.name;
  $('studioShopAreaSub').textContent = getShopLocationLabel(shop);
  $('kpiActiveItems').textContent = String(shopItems.filter((i) => !i.soldOut && i.status === 'active').length);
  $('kpiSoldOutItems').textContent = String(shopItems.filter((i) => i.soldOut).length);
  $('kpiTotalInquiries').textContent = String(shopInqs);
  $('kpiShopStatus').textContent = shop.status;
}

function renderStudioManageList() {
  const container = $('studioManageList');
  if (!state.activeStudioShopId) {
    container.innerHTML = '<p class="field-hint">Register your first shop to upload and manage stock items.</p>';
    return;
  }
  const sourceItems = state.isAdmin ? state.adminItems : state.myItems;
  const shopItems = sourceItems
    .filter((i) => i.shopId === state.activeStudioShopId)
    .sort((a, b) => Number(b.createdAt) - Number(a.createdAt));

  if (shopItems.length === 0) {
    container.innerHTML = '<p class="field-hint">No items uploaded for this shop yet. Add your first item on the left!</p>';
    return;
  }

  container.innerHTML = shopItems
    .map((item) => {
      const confirming = pendingDeleteItemId === item.id;
      const statusLabel = item.status === 'awaiting_approval' ? 'Pending Approval' : item.status;
      const canToggleSold = state.isAdmin || item.status === 'active';
      const canDelete = state.isAdmin || item.status !== 'hidden';
      return `
        <div class="manage-row">
          <img src="${escapeHtml(item.image)}" alt="${escapeHtml(item.title)}" class="manage-row-thumb" />
          <div class="manage-row-info">
            <p class="manage-row-title">
              ${escapeHtml(item.title)}
              <span class="status-tag is-${escapeHtml(item.status)}">${escapeHtml(statusLabel)}</span>
            </p>
            <p class="manage-row-meta">${escapeHtml(formatPriceRange(item.minPrice, item.maxPrice))} &middot; ${item.soldOut ? 'Sold Out' : 'In Stock'}</p>
            <div class="manage-row-actions">
              ${
                canToggleSold
                  ? `<button type="button" class="status-toggle-btn ${item.soldOut ? 'is-sold' : ''}" data-toggle-sold="${escapeHtml(item.id)}">
                      ${item.soldOut ? 'Restock Item' : 'Mark Sold Out'}
                    </button>`
                  : `<span class="field-hint">Awaiting admin review</span>`
              }
              ${
                canDelete
                  ? confirming
                    ? `<button type="button" class="btn-danger-ghost" data-confirm-delete-item="${escapeHtml(item.id)}">Confirm Delete</button>
                       <button type="button" class="status-toggle-btn" data-cancel-delete-item="1">Cancel</button>`
                    : `<button type="button" class="btn-danger-ghost" data-ask-delete-item="${escapeHtml(item.id)}">Delete</button>`
                  : ''
              }
            </div>
          </div>
        </div>`;
    })
    .join('');
}

// ==================== Admin Control Panel ====================
function renderAdminPanel() {
  $('adminDeniedState').hidden = state.isAdmin;
  $('adminWorkspace').hidden = !state.isAdmin;
  if (!state.isAdmin) return;

  const shops = state.adminShops;
  const pendingCount = shops.filter((s) => s.status === 'pending').length;
  const liveItemsCount = state.adminItems.filter((i) => i.status === 'active').length;

  $('adminKpiShops').textContent = String(shops.length);
  $('adminKpiPending').textContent = String(pendingCount);
  $('adminKpiItems').textContent = String(liveItemsCount);
  $('adminKpiInquiries').textContent = String(state.adminInquiries.length);

  document.querySelectorAll('[data-admin-shop-filter]').forEach((b) => {
    b.classList.toggle('is-active', b.dataset.adminShopFilter === adminShopFilter);
  });

  const filteredShops =
    adminShopFilter === 'all' ? shops : shops.filter((s) => s.status === adminShopFilter);

  const shopsEl = $('adminShopsList');
  if (filteredShops.length === 0) {
    shopsEl.innerHTML =
      '<p class="field-hint">No shops in this filter. Click "Load Sample Catalog" above to add multi-city sample shops.</p>';
  } else {
    shopsEl.innerHTML = filteredShops
      .map((s) => {
        const confirming = pendingAdminDeleteShopId === s.id;
        return `
          <div class="admin-row">
            <div class="admin-row-main">
              <img src="${escapeHtml(s.cover || './assets/hero-boutique.jpg')}" alt="${escapeHtml(s.name)}" class="admin-row-thumb" />
              <div class="admin-row-info">
                <p class="admin-row-title">
                  <span>${escapeHtml(s.name)}</span>
                  <span class="status-tag is-${escapeHtml(s.status)}">${escapeHtml(s.status)}</span>
                  ${s.verified ? '<span class="status-tag is-verified">Verified</span>' : ''}
                  ${s.featured ? '<span class="status-tag is-featured">Featured</span>' : ''}
                </p>
                <p class="admin-row-sub">${escapeHtml(getShopLocationLabel(s))} &middot; ${escapeHtml(s.phone)} &middot; ${escapeHtml(s.specialty)}</p>
              </div>
            </div>
            <div class="admin-row-actions">
              ${s.status !== 'approved' ? `<button type="button" class="status-toggle-btn is-sold" data-admin-shop-id="${escapeHtml(s.id)}" data-admin-next-status="approved">Approve</button>` : ''}
              ${s.status !== 'blocked' ? `<button type="button" class="status-toggle-btn" data-admin-shop-id="${escapeHtml(s.id)}" data-admin-next-status="blocked">Block</button>` : ''}
              <button type="button" class="status-toggle-btn" data-admin-shop-verify="${escapeHtml(s.id)}">${s.verified ? 'Unverify' : 'Verify'}</button>
              <button type="button" class="status-toggle-btn" data-admin-shop-feature="${escapeHtml(s.id)}">${s.featured ? 'Unfeature' : 'Feature'}</button>
              ${
                confirming
                  ? `<button type="button" class="btn-danger-ghost" data-admin-confirm-del-shop="${escapeHtml(s.id)}">Confirm Delete</button>
                     <button type="button" class="status-toggle-btn" data-admin-cancel-del-shop="1">Cancel</button>`
                  : `<button type="button" class="btn-danger-ghost" data-admin-ask-del-shop="${escapeHtml(s.id)}">Delete</button>`
              }
            </div>
          </div>`;
      })
      .join('');
  }

  const itemsEl = $('adminItemsList');
  if (state.adminItems.length === 0) {
    itemsEl.innerHTML = '<p class="field-hint">No stock listings uploaded yet.</p>';
  } else {
    itemsEl.innerHTML = state.adminItems
      .map((item) => {
        const confirming = pendingAdminDeleteItemId === item.id;
        const statusLabel = item.status === 'awaiting_approval' ? 'Pending Approval' : item.status;
        return `
          <div class="admin-row">
            <div class="admin-row-main">
              <img src="${escapeHtml(item.image)}" alt="${escapeHtml(item.title)}" class="admin-row-thumb" />
              <div class="admin-row-info">
                <p class="admin-row-title">
                  <span>${escapeHtml(item.title)}</span>
                  <span class="status-tag is-${escapeHtml(item.status)}">${escapeHtml(statusLabel)}</span>
                  ${item.soldOut ? '<span class="status-tag is-hidden">Sold Out</span>' : ''}
                </p>
                <p class="admin-row-sub">${escapeHtml(item.shopName)} (${escapeHtml(item.city)}) &middot; ${escapeHtml(formatPriceRange(item.minPrice, item.maxPrice))}</p>
              </div>
            </div>
            <div class="admin-row-actions">
              <button type="button" class="status-toggle-btn" data-admin-item-toggle-status="${escapeHtml(item.id)}">
                ${item.status === 'active' ? 'Hide' : 'Restore'}
              </button>
              <button type="button" class="status-toggle-btn" data-toggle-sold="${escapeHtml(item.id)}">
                ${item.soldOut ? 'Restock' : 'Sold Out'}
              </button>
              ${
                confirming
                  ? `<button type="button" class="btn-danger-ghost" data-admin-confirm-del-item="${escapeHtml(item.id)}">Confirm Delete</button>
                     <button type="button" class="status-toggle-btn" data-admin-cancel-del-item="1">Cancel</button>`
                  : `<button type="button" class="btn-danger-ghost" data-admin-ask-del-item="${escapeHtml(item.id)}">Delete</button>`
              }
            </div>
          </div>`;
      })
      .join('');
  }

  const inqEl = $('adminInquiriesList');
  if (state.adminInquiries.length === 0) {
    inqEl.innerHTML = '<p class="field-hint">No WhatsApp inquiries logged yet.</p>';
  } else {
    inqEl.innerHTML = state.adminInquiries
      .slice(0, 20)
      .map(
        (q) => `
        <div class="admin-row">
          <div class="admin-row-info">
            <p class="admin-row-title">${escapeHtml(q.itemTitle || 'Shop Inquiry')}</p>
            <p class="admin-row-sub">Shop: ${escapeHtml(q.shopName)} &middot; ${escapeHtml(formatDateTime(q.createdAt))}</p>
          </div>
          <div class="admin-row-actions">
            <button type="button" class="btn-danger-ghost" data-admin-del-inquiry="${escapeHtml(q.id)}">Delete</button>
          </div>
        </div>`
      )
      .join('');
  }
}

async function seedSampleCatalogAsAdmin() {
  if (!state.isAdmin || !state.user) return;
  const seedShops = window.FFH_SEED_SHOPS || [];
  const seedItems = window.FFH_SEED_ITEMS || [];
  const existingShopIds = new Set(state.adminShops.map((s) => s.id));
  const existingItemIds = new Set(state.adminItems.map((i) => i.id));
  const shopsToCreate = seedShops.filter((s) => !existingShopIds.has(s.id));
  const itemsToCreate = seedItems.filter((i) => !existingItemIds.has(i.id));

  if (shopsToCreate.length === 0 && itemsToCreate.length === 0) {
    showToast('All sample shops and items are already loaded!');
    return;
  }

  try {
    const now = Date.now();
    if (shopsToCreate.length > 0) {
      const shopsBatch = writeBatch(db);
      shopsToCreate.forEach((s) => {
        shopsBatch.set(doc(db, 'shops', s.id), {
          ownerId: state.user.uid,
          name: String(s.name).slice(0, 60),
          city: String(s.city).slice(0, 40),
          area: String(s.area).slice(0, 50),
          address: String(s.address).slice(0, 140),
          phone: String(s.phone).replace(/\D/g, '').slice(0, 13),
          timings: String(s.timings || '10:30 AM – 9:00 PM').slice(0, 60),
          specialty: String(s.specialty).slice(0, 60),
          categories: Array.from(new Set(s.categories || ['women'])).slice(0, 8),
          tagline: String(s.tagline || '').slice(0, 160),
          cover: String(s.cover || './assets/hero-boutique.jpg'),
          status: 'approved',
          verified: true,
          featured: s.id === 'narmada-vastra' || s.id === 'looms-and-kurtis',
          demo: true,
          createdAt: now - 3600000,
          updatedAt: now,
        });
      });
      await shopsBatch.commit();
    }

    if (itemsToCreate.length > 0) {
      const itemsBatch = writeBatch(db);
      itemsToCreate.forEach((item) => {
        const parentShop =
          state.adminShops.find((s) => s.id === item.shopId) ||
          seedShops.find((s) => s.id === item.shopId);
        if (!parentShop) return;
        const createdAt = Math.min(Number(item.createdAt || now), now);
        itemsBatch.set(doc(db, 'items', item.id), {
          ownerId: parentShop.ownerId || state.user.uid,
          shopId: item.shopId,
          shopName: String(parentShop.name).slice(0, 60),
          city: String(parentShop.city).slice(0, 40),
          area: String(parentShop.area).slice(0, 50),
          title: String(item.title).slice(0, 80),
          category: item.category,
          minPrice: Number(item.minPrice),
          maxPrice: Number(item.maxPrice || 0),
          sizes: (item.sizes || []).slice(0, 12),
          note: String(item.note || '').slice(0, 240),
          image: String(item.image),
          soldOut: Boolean(item.soldOut),
          status: 'active',
          createdAt,
          updatedAt: now,
        });
      });
      await itemsBatch.commit();
    }
    showToast(`Loaded ${shopsToCreate.length} sample shops and ${itemsToCreate.length} items!`);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'batch seed');
    showToast('Could not load sample catalog.');
  }
}

// ==================== Image Compression ====================
function compressUploadedImage(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read photo.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image file.'));
      img.onload = () => {
        const maxW = 540;
        const scale = img.width > maxW ? maxW / img.width : 1;
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.7);
        if (dataUrl.length > 175000) {
          resolve(canvas.toDataURL('image/jpeg', 0.5));
        } else {
          resolve(dataUrl);
        }
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

// ==================== Add Shop Modal ====================
async function openAddShopModal() {
  const user = await ensureSignedIn();
  if (!user) return;
  $('addShopError').hidden = true;
  $('addShopModalBackdrop').hidden = false;
  document.body.style.overflow = 'hidden';
}

function closeAddShopModal() {
  $('addShopModalBackdrop').hidden = true;
  document.body.style.overflow = '';
}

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
  $('headerSignInBtn').addEventListener('click', () => ensureSignedIn());
  $('studioSignInBtn').addEventListener('click', () => ensureSignedIn());
  $('savedSignInBtn').addEventListener('click', () => ensureSignedIn());
  $('headerSignOutBtn').addEventListener('click', async () => {
    await signOutUser();
    showToast('Signed out.');
    if (currentView === 'admin') switchView('discover');
  });
  $('authFallbackDismissBtn').addEventListener('click', () => {
    $('authFallbackBar').hidden = true;
  });

  $('heroExploreBtn').addEventListener('click', () => $('catalogAnchor')?.scrollIntoView({ behavior: 'smooth' }));
  $('heroShopPostBtn').addEventListener('click', () => switchView('studio'));
  $('emptyGoShopBtn').addEventListener('click', () => switchView('studio'));
  $('seeAllShopsBtn').addEventListener('click', () => switchView('shops'));
  $('savedExploreBtn').addEventListener('click', () => switchView('discover'));
  $('shopProfileBackBtn').addEventListener('click', () => switchView(lastViewBeforeProfile || 'shops'));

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

  $('categoryChips').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-category]');
    if (!btn) return;
    filters.category = btn.dataset.category;
    renderCategoryChips();
    renderStockGrid();
  });

  $('marketFilterSelect').addEventListener('change', (e) => { filters.city = e.target.value; renderStockGrid(); });
  $('freshnessFilterSelect').addEventListener('change', (e) => { filters.freshness = e.target.value; renderStockGrid(); });
  $('priceFilterSelect').addEventListener('change', (e) => { filters.price = e.target.value; renderStockGrid(); });
  $('sortSelect').addEventListener('change', (e) => { filters.sort = e.target.value; renderStockGrid(); });
  $('hideSoldOutToggle').addEventListener('change', (e) => { filters.inStockOnly = e.target.checked; renderStockGrid(); });
  $('resetFiltersBtn').addEventListener('click', clearAllFilters);
  $('emptyClearFiltersBtn').addEventListener('click', clearAllFilters);

  $('shopDirSearchInput').addEventListener('input', renderShopsDirectory);
  $('shopDirMarketSelect').addEventListener('change', renderShopsDirectory);
  $('shopDirCategorySelect').addEventListener('change', renderShopsDirectory);
  $('shopsResetFiltersBtn').addEventListener('click', () => {
    $('shopDirSearchInput').value = '';
    $('shopDirMarketSelect').value = 'all';
    $('shopDirCategorySelect').value = 'all';
    renderShopsDirectory();
  });

  $('shopsAddNewShopBtn').addEventListener('click', openAddShopModal);
  $('studioAddShopBtn').addEventListener('click', openAddShopModal);
  $('closeAddShopModalBtn').addEventListener('click', closeAddShopModal);
  $('addShopModalBackdrop').addEventListener('click', (e) => {
    if (e.target === $('addShopModalBackdrop')) closeAddShopModal();
  });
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

  // Global delegated click routing
  document.addEventListener('click', async (e) => {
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

    const selectShopChip = e.target.closest('[data-select-studio-shop]');
    if (selectShopChip) {
      state.activeStudioShopId = selectShopChip.dataset.selectStudioShop;
      pendingDeleteItemId = null;
      renderStudio();
      return;
    }

    const saveBtn = e.target.closest('[data-toggle-save]');
    if (saveBtn) {
      e.stopPropagation();
      await toggleSaveItem(saveBtn.dataset.toggleSave);
      return;
    }

    const followBtn = e.target.closest('[data-toggle-follow]');
    if (followBtn) {
      e.stopPropagation();
      await toggleFollowShop(followBtn.dataset.toggleFollow);
      return;
    }

    const waShopLink = e.target.closest('[data-log-wa-shop]');
    if (waShopLink) {
      const shop = getShopById(waShopLink.dataset.logWaShop);
      if (shop) logInquiry(shop, null);
    }

    const soldBtn = e.target.closest('[data-toggle-sold]');
    if (soldBtn) {
      const item = getItemById(soldBtn.dataset.toggleSold);
      if (!item) return;
      try {
        await updateDoc(doc(db, 'items', item.id), { soldOut: !item.soldOut, updatedAt: Date.now() });
        showToast(item.soldOut ? 'Item restocked!' : 'Marked as Sold Out.');
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `items/${item.id}`);
        showToast('Could not update stock status.');
      }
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
      return;
    }

    // Studio manage item delete
    const askDelItem = e.target.closest('[data-ask-delete-item]');
    if (askDelItem) { pendingDeleteItemId = askDelItem.dataset.askDeleteItem; renderStudioManageList(); return; }
    if (e.target.closest('[data-cancel-delete-item]')) { pendingDeleteItemId = null; renderStudioManageList(); return; }
    const confDelItem = e.target.closest('[data-confirm-delete-item]');
    if (confDelItem) {
      const id = confDelItem.dataset.confirmDeleteItem;
      try {
        await deleteDoc(doc(db, 'items', id));
        pendingDeleteItemId = null;
        showToast('Listing removed.');
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, `items/${id}`);
        showToast('Could not delete item.');
      }
      return;
    }

    // Admin actions
    const adminFilter = e.target.closest('[data-admin-shop-filter]');
    if (adminFilter) { adminShopFilter = adminFilter.dataset.adminShopFilter; renderAdminPanel(); return; }

    const statusBtn = e.target.closest('[data-admin-shop-id][data-admin-next-status]');
    if (statusBtn) {
      const shopId = statusBtn.dataset.adminShopId;
      const nextStatus = statusBtn.dataset.adminNextStatus;
      try {
        const now = Date.now();
        const batch = writeBatch(db);
        batch.update(doc(db, 'shops', shopId), { status: nextStatus, updatedAt: now });
        const relatedItems = state.adminItems.filter((i) => i.shopId === shopId);
        if (nextStatus === 'blocked') {
          relatedItems
            .filter((i) => i.status === 'active')
            .forEach((i) => batch.update(doc(db, 'items', i.id), { status: 'awaiting_approval', updatedAt: now }));
        } else if (nextStatus === 'approved') {
          relatedItems
            .filter((i) => i.status === 'awaiting_approval')
            .forEach((i) => batch.update(doc(db, 'items', i.id), { status: 'active', updatedAt: now }));
        }
        await batch.commit();
        showToast(`Shop marked ${nextStatus}.`);
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `shops/${shopId}`);
        showToast('Admin update failed.');
      }
      return;
    }

    const verifyBtn = e.target.closest('[data-admin-shop-verify]');
    if (verifyBtn) {
      const s = state.adminShops.find((x) => x.id === verifyBtn.dataset.adminShopVerify);
      if (!s) return;
      try {
        await updateDoc(doc(db, 'shops', s.id), { verified: !s.verified, updatedAt: Date.now() });
        showToast(s.verified ? 'Verification removed.' : 'Shop verified!');
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `shops/${s.id}`);
      }
      return;
    }

    const featureBtn = e.target.closest('[data-admin-shop-feature]');
    if (featureBtn) {
      const s = state.adminShops.find((x) => x.id === featureBtn.dataset.adminShopFeature);
      if (!s) return;
      try {
        await updateDoc(doc(db, 'shops', s.id), { featured: !s.featured, updatedAt: Date.now() });
        showToast(s.featured ? 'Unfeatured shop.' : 'Shop featured at top!');
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `shops/${s.id}`);
      }
      return;
    }

    const askAdminDelShop = e.target.closest('[data-admin-ask-del-shop]');
    if (askAdminDelShop) { pendingAdminDeleteShopId = askAdminDelShop.dataset.adminAskDelShop; renderAdminPanel(); return; }
    if (e.target.closest('[data-admin-cancel-del-shop]')) { pendingAdminDeleteShopId = null; renderAdminPanel(); return; }
    const confAdminDelShop = e.target.closest('[data-admin-confirm-del-shop]');
    if (confAdminDelShop) {
      const id = confAdminDelShop.dataset.adminConfirmDelShop;
      try {
        const batch = writeBatch(db);
        state.adminItems
          .filter((i) => i.shopId === id)
          .forEach((i) => batch.delete(doc(db, 'items', i.id)));
        batch.delete(doc(db, 'shops', id));
        await batch.commit();
        pendingAdminDeleteShopId = null;
        showToast('Shop and its listings deleted.');
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, `shops/${id}`);
      }
      return;
    }

    const toggleItemStatus = e.target.closest('[data-admin-item-toggle-status]');
    if (toggleItemStatus) {
      const item = state.adminItems.find((i) => i.id === toggleItemStatus.dataset.adminItemToggleStatus);
      if (!item) return;
      const nextStatus = item.status === 'active' ? 'hidden' : 'active';
      try {
        await updateDoc(doc(db, 'items', item.id), { status: nextStatus, updatedAt: Date.now() });
        showToast(`Item marked ${nextStatus}.`);
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `items/${item.id}`);
      }
      return;
    }

    const askAdminDelItem = e.target.closest('[data-admin-ask-del-item]');
    if (askAdminDelItem) { pendingAdminDeleteItemId = askAdminDelItem.dataset.adminAskDelItem; renderAdminPanel(); return; }
    if (e.target.closest('[data-admin-cancel-del-item]')) { pendingAdminDeleteItemId = null; renderAdminPanel(); return; }
    const confAdminDelItem = e.target.closest('[data-admin-confirm-del-item]');
    if (confAdminDelItem) {
      const id = confAdminDelItem.dataset.adminConfirmDelItem;
      try {
        await deleteDoc(doc(db, 'items', id));
        pendingAdminDeleteItemId = null;
        showToast('Item deleted by Admin.');
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, `items/${id}`);
      }
      return;
    }

    const delInquiryBtn = e.target.closest('[data-admin-del-inquiry]');
    if (delInquiryBtn) {
      const id = delInquiryBtn.dataset.adminDelInquiry;
      try {
        await deleteDoc(doc(db, 'inquiries', id));
        showToast('Inquiry deleted.');
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, `inquiries/${id}`);
      }
    }
  });

  // Studio controls
  $('postShopSelect').addEventListener('change', (e) => {
    state.activeStudioShopId = e.target.value;
    pendingDeleteItemId = null;
    renderStudio();
  });
  $('studioViewPublicShopBtn').addEventListener('click', () => {
    if (state.activeStudioShopId) openShopProfile(state.activeStudioShopId);
  });
  $('adminSeedDemoBtn').addEventListener('click', seedSampleCatalogAsAdmin);

  $('presetThumbs').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-preset-src]');
    if (!btn) return;
    selectedPostPhoto = btn.dataset.presetSrc;
    $('photoPreviewImg').src = selectedPostPhoto;
    document.querySelectorAll('.preset-thumb-btn').forEach((b) => b.classList.toggle('is-selected', b === btn));
  });

  $('postPhotoInput').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const compressed = await compressUploadedImage(file);
      if (compressed.length > 179000) {
        showToast('Photo is too large. Please pick a smaller image.');
        return;
      }
      selectedPostPhoto = compressed;
      $('photoPreviewImg').src = selectedPostPhoto;
      document.querySelectorAll('.preset-thumb-btn').forEach((b) => b.classList.remove('is-selected'));
      showToast('Photo compressed & ready!');
    } catch (err) {
      showToast(err.message || 'Could not read image.');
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
  $('postStockForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = $('postFormError');
    errEl.hidden = true;
    const user = await ensureSignedIn();
    if (!user) return;

    const shopId = $('postShopSelect').value;
    const shop = getShopById(shopId);
    const title = $('postTitleInput').value.trim();
    const category = $('postCategorySelect').value;
    const freshness = $('postFreshnessSelect').value;
    const minPrice = Number($('postMinPriceInput').value);
    const maxPriceRaw = $('postMaxPriceInput').value.trim();
    const maxPrice = maxPriceRaw ? Number(maxPriceRaw) : 0;
    const note = $('postNoteInput').value.trim();

    if (!shop) { errEl.textContent = 'Please register or select a shop first.'; errEl.hidden = false; return; }
    if (title.length < 3) { errEl.textContent = 'Please enter an item name (at least 3 characters).'; errEl.hidden = false; return; }
    if (!Number.isFinite(minPrice) || minPrice < 50 || minPrice > 500000) {
      errEl.textContent = 'Please enter a valid price between \u20B950 and \u20B95,00,000.';
      errEl.hidden = false;
      return;
    }
    if (!state.isAdmin && shop.status === 'blocked') {
      errEl.textContent = 'This shop is currently blocked by admin and cannot publish new stock.';
      errEl.hidden = false;
      return;
    }
    if (maxPrice && maxPrice < minPrice) {
      errEl.textContent = 'Max price must be greater than or equal to min price.';
      errEl.hidden = false;
      return;
    }
    if (maxPrice > 500000) {
      errEl.textContent = 'Max price cannot exceed \u20B95,00,000.';
      errEl.hidden = false;
      return;
    }

    const now = Date.now();
    const createdAt =
      freshness === 'today' ? now : freshness === 'yesterday' ? now - 26 * 3600000 : now - 3 * 86400000;
    const itemStatus = state.isAdmin || shop.status === 'approved' ? 'active' : 'awaiting_approval';

    $('publishStockBtn').disabled = true;
    try {
      await addDoc(collection(db, 'items'), {
        ownerId: state.isAdmin ? shop.ownerId : user.uid,
        shopId: shop.id,
        shopName: String(shop.name).slice(0, 60),
        city: String(shop.city).slice(0, 40),
        area: String(shop.area).slice(0, 50),
        title,
        category,
        minPrice,
        maxPrice: maxPrice > minPrice ? maxPrice : 0,
        sizes: Array.from(selectedPostSizes).slice(0, 12),
        note: (note || 'Fresh stock available at store. Message on WhatsApp for colors & sizes.').slice(0, 240),
        image: selectedPostPhoto,
        soldOut: false,
        status: itemStatus,
        createdAt,
        updatedAt: now,
      });

      $('postTitleInput').value = '';
      $('postMinPriceInput').value = '';
      $('postMaxPriceInput').value = '';
      $('postNoteInput').value = '';
      $('postPhotoInput').value = '';
      showToast(
        itemStatus === 'active'
          ? 'Stock published live!'
          : 'Stock saved! It will go live once admin approves your shop.'
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'items');
      errEl.textContent = 'Could not publish stock. Make sure you own this shop and photo is small.';
      errEl.hidden = false;
    } finally {
      $('publishStockBtn').disabled = false;
    }
  });

  // Register New Shop Form
  $('addShopForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = $('addShopError');
    errEl.hidden = true;
    const user = await ensureSignedIn();
    if (!user) return;

    const name = $('newShopNameInput').value.trim();
    const city = $('newShopCityInput').value.trim();
    const area = $('newShopAreaInput').value.trim();
    const phoneDigits = $('newShopPhoneInput').value.replace(/\D/g, '');
    const phone = phoneDigits.length === 10 ? `91${phoneDigits}` : phoneDigits;
    const address = $('newShopAddressInput').value.trim();
    const timings = $('newShopHoursInput').value.trim() || '10:30 AM – 9:00 PM';
    const primaryCat = $('newShopCategorySelect').value;
    const tagline = $('newShopTaglineInput').value.trim();

    if (name.length < 3) { errEl.textContent = 'Enter a shop name (min 3 characters).'; errEl.hidden = false; return; }
    if (city.length < 2) { errEl.textContent = 'Enter your city or town.'; errEl.hidden = false; return; }
    if (area.length < 2) { errEl.textContent = 'Enter your market or area name.'; errEl.hidden = false; return; }
    if (!/^[0-9]{10,13}$/.test(phone)) { errEl.textContent = 'Enter a valid 10-digit WhatsApp number.'; errEl.hidden = false; return; }
    if (address.length < 5) { errEl.textContent = 'Enter a short landmark or shop address.'; errEl.hidden = false; return; }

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

    const now = Date.now();
    const initialStatus = state.isAdmin ? 'approved' : 'pending';
    $('createShopSubmitBtn').disabled = true;
    try {
      const ref = await addDoc(collection(db, 'shops'), {
        ownerId: user.uid,
        name,
        city,
        area,
        address,
        phone,
        timings,
        specialty: (categoryLabelMap[primaryCat] || 'Clothing Store').slice(0, 60),
        categories: [primaryCat],
        tagline: (tagline || `Fresh ${categoryLabelMap[primaryCat] || 'clothing'} arrivals in ${area}, ${city}.`).slice(0, 160),
        cover: catPhotoMap[primaryCat] || './assets/hero-boutique.jpg',
        status: initialStatus,
        verified: false,
        featured: false,
        demo: false,
        createdAt: now,
        updatedAt: now,
      });
      state.activeStudioShopId = ref.id;
      $('addShopForm').reset();
      closeAddShopModal();
      switchView('studio');
      showToast(
        initialStatus === 'approved'
          ? `"${name}" (${city}) is now live!`
          : `"${name}" submitted! Pending admin approval.`
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'shops');
      errEl.textContent = 'Could not register shop. Please try again.';
      errEl.hidden = false;
    } finally {
      $('createShopSubmitBtn').disabled = false;
    }
  });
}

// ==================== Boot ====================
populateSelectOptions();
renderCategoryChips();
initStudioControls();
updateAuthUI();
bindEvents();
switchView('discover', { keepScroll: true });
startPublicListeners();

onAuthStateChanged(auth, (user) => {
  state.user = user || null;
  state.isAdmin = isAdminUser(user);
  if (user) {
    startUserListeners(user);
  } else {
    clearAuthListeners();
  }
  updateAuthUI();
});
