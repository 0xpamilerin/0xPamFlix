// =====================================================
// 0xPamFlix — script.js (v2)
// Features: Dark/Light · Watchlist · Genre Filter · Infinite Scroll
//           TV Shows · Cast/Similar in Modal · Where to Watch (JustWatch/TMDB)
//           Toast Notifications · Back-to-Top · Sort Bar
// =====================================================

const API_BASE  = '/api/tmdb';
const IMG_BASE  = 'https://image.tmdb.org/t/p/w500';
const IMG_W1280 = 'https://image.tmdb.org/t/p/w1280';
const IMG_W185  = 'https://image.tmdb.org/t/p/w185';
const IMG_LOGO  = 'https://image.tmdb.org/t/p/original';

// --- State ---
let currentCategory   = 'popular';
let lastRealCategory  = 'popular';  // last valid TMDb category (not genre_ or search)
let currentGenreId    = null;
let currentQuery      = '';
let currentPage       = 1;
let totalPages        = 1;
let isLoading         = false;      // guard against concurrent fetches
let currentMediaType  = 'movie';   // 'movie' | 'tv'
let currentSortBy     = 'popularity.desc';

// --- DOM element cache ---
const DOM = {
    grid:                 document.getElementById('moviesGrid'),
    spinner:              document.getElementById('loadingSpinner'),
    categoryTitle:        document.getElementById('categoryTitle'),
    searchInput:          document.getElementById('searchInput'),
    modal:                document.getElementById('movieModal'),
    modalContent:         document.getElementById('modalContent'),
    themeToggle:          document.getElementById('themeToggle'),
    genreBar:             document.getElementById('genreBar'),
    sentinel:             document.getElementById('scrollSentinel'),
    watchlistCount:       document.getElementById('watchlistCount'),
    watchlistCountMobile: document.getElementById('watchlistCountMobile'),
    toastContainer:       document.getElementById('toastContainer'),
    backToTop:            document.getElementById('backToTop'),
    sortBar:              document.getElementById('sortBar'),
    sortSelect:           document.getElementById('sortSelect'),
};

// --- Client-side response cache (TTL 5 min) ---
const _apiCache = new Map();
const CACHE_TTL = 5 * 60 * 1000;
function getCached(key) {
    const e = _apiCache.get(key);
    if (!e) return null;
    if (Date.now() - e.ts > CACHE_TTL) { _apiCache.delete(key); return null; }
    return e.data;
}
function setCached(key, data) { _apiCache.set(key, { data, ts: Date.now() }); }

// --- SVG fallbacks ---
const NO_POSTER_SVG = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="500" height="750" fill="%23374151"><rect width="500" height="750"/><text x="250" y="375" text-anchor="middle" fill="%239CA3AF" font-size="24">No Image</text></svg>')}`;
const NO_AVATAR_SVG = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="185" height="185" fill="%23374151"><rect width="185" height="185" rx="92"/><text x="92" y="100" text-anchor="middle" fill="%239CA3AF" font-size="32">?</text></svg>')}`;

// --- XSS escape (single-pass regex) ---
const _escMap = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' };
function escapeHTML(str) {
    if (str == null) return '';
    return String(str).replace(/[&<>"']/g, c => _escMap[c]);
}

// =====================================================
// THEME — Dark / Light Mode
// =====================================================
function initTheme() {
    const saved = localStorage.getItem('pamflix-theme') || 'dark';
    applyTheme(saved);
}
function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    DOM.themeToggle.textContent = theme === 'dark' ? '🌙' : '☀️';
    localStorage.setItem('pamflix-theme', theme);
}
DOM.themeToggle.addEventListener('click', () => {
    const current = document.documentElement.getAttribute('data-theme');
    applyTheme(current === 'dark' ? 'light' : 'dark');
});

// =====================================================
// TOAST NOTIFICATIONS
// =====================================================
let _toastTimer = null;
function showToast(message, accentColor = 'var(--accent-blue)') {
    const existing = DOM.toastContainer.querySelector('.toast');
    if (existing) {
        existing.classList.add('toast-out');
        existing.addEventListener('animationend', () => existing.remove(), { once: true });
    }
    if (_toastTimer) clearTimeout(_toastTimer);

    const toast = document.createElement('div');
    toast.className = 'toast';
    toast.style.borderLeftColor = accentColor;
    toast.textContent = message;
    DOM.toastContainer.appendChild(toast);

    _toastTimer = setTimeout(() => {
        toast.classList.add('toast-out');
        toast.addEventListener('animationend', () => toast.remove(), { once: true });
    }, 2500);
}

// =====================================================
// BACK TO TOP
// =====================================================
window.addEventListener('scroll', () => {
    DOM.backToTop.classList.toggle('hidden', window.scrollY < 400);
}, { passive: true });
DOM.backToTop.addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));

// =====================================================
// SORT BAR
// =====================================================
function showSortBar() { DOM.sortBar.classList.remove('hidden'); }
function hideSortBar() {
    DOM.sortBar.classList.add('hidden');
    DOM.sortSelect.value = 'popularity.desc';
    currentSortBy = 'popularity.desc';
}
DOM.sortSelect.addEventListener('change', () => {
    currentSortBy = DOM.sortSelect.value;
    if (currentGenreId !== null) {
        loadByGenre(currentGenreId, 1);
    }
});

// =====================================================
// WATCHLIST — localStorage persistence
// =====================================================
function getWatchlist() {
    try { return JSON.parse(localStorage.getItem('pamflix-watchlist') || '[]'); }
    catch { return []; }
}
function saveWatchlist(list) {
    localStorage.setItem('pamflix-watchlist', JSON.stringify(list));
    updateWatchlistBadge();
}
function isInWatchlist(itemId) {
    return getWatchlist().some(m => String(m.id) === String(itemId));
}
function toggleWatchlist(item) {
    let list = getWatchlist();
    const inList = isInWatchlist(item.id);
    if (inList) {
        list = list.filter(m => String(m.id) !== String(item.id));
        showToast('Removed from Watchlist', 'var(--accent-orange)');
    } else {
        list.push({
            id:           item.id,
            title:        item.title || item.name,
            poster_path:  item.poster_path,
            vote_average: item.vote_average,
            release_date: item.release_date || item.first_air_date,
            media_type:   item.media_type || currentMediaType,
        });
        showToast('Added to Watchlist ❤️', 'var(--accent-green)');
    }
    saveWatchlist(list);
    // Refresh heart icons on any visible card with this id
    document.querySelectorAll(`[data-movie-id="${item.id}"] .heart-btn`).forEach(btn => {
        const nowIn = isInWatchlist(item.id);
        btn.classList.toggle('in-watchlist', nowIn);
        btn.title = nowIn ? 'Remove from Watchlist' : 'Add to Watchlist';
        btn.textContent = nowIn ? '❤️' : '🤍';
    });
    if (currentCategory === 'watchlist') showWatchlist();
}
function updateWatchlistBadge() {
    const count = getWatchlist().length;
    [DOM.watchlistCount, DOM.watchlistCountMobile].forEach(el => {
        if (!el) return;
        if (count > 0) {
            el.textContent = count;
            el.classList.remove('hidden');
        } else {
            el.classList.add('hidden');
        }
    });
}
function showWatchlist() {
    currentCategory  = 'watchlist';
    currentQuery     = '';
    currentGenreId   = null;
    DOM.categoryTitle.textContent = '❤️ My Watchlist';
    setActiveNav('watchlist');
    clearGenreFilter();
    hideSortBar();
    DOM.grid.innerHTML = '';
    hideInfiniteScroll();

    const list = getWatchlist();
    if (list.length === 0) {
        DOM.grid.innerHTML = `
            <div class="watchlist-empty">
                <span>🎬</span>
                Your watchlist is empty.<br>
                <small>Click the ❤️ on any card to save it here.</small>
            </div>`;
        return;
    }
    appendMovies(list);
}

// =====================================================
// GENRE FILTER BAR
// =====================================================
async function loadGenres() {
    try {
        let data = getCached('genres');
        if (!data) {
            const res = await fetch(`${API_BASE}/genre/movie/list?language=en-US`);
            if (!res.ok) throw new Error();
            data = await res.json();
            setCached('genres', data);
        }
        renderGenreBar(data.genres || []);
    } catch {
        DOM.genreBar.innerHTML = ''; // Genre bar silently fails — not critical
    }
}
function renderGenreBar(genres) {
    const container = DOM.genreBar.querySelector('.flex');
    container.innerHTML = '';
    container.appendChild(makePill('All', null, true));
    genres.forEach(g => container.appendChild(makePill(g.name, g.id, false)));
}
function makePill(label, genreId, isActive) {
    const btn = document.createElement('button');
    btn.className = 'genre-pill' + (isActive ? ' active' : '');
    btn.textContent = label;
    btn.dataset.genreId = genreId ?? '';
    btn.addEventListener('click', () => onGenrePillClick(btn, genreId));
    return btn;
}
function onGenrePillClick(clickedBtn, genreId) {
    DOM.genreBar.querySelectorAll('.genre-pill').forEach(p => p.classList.remove('active'));
    clickedBtn.classList.add('active');
    currentGenreId = genreId;
    if (genreId === null) {
        hideSortBar();
        loadMovies(lastRealCategory);
    } else {
        showSortBar();
        loadByGenre(genreId);
    }
}
function clearGenreFilter() {
    currentGenreId = null;
    DOM.genreBar.querySelectorAll('.genre-pill').forEach((p, i) => p.classList.toggle('active', i === 0));
}

async function loadByGenre(genreId, page = 1) {
    currentCategory = `genre_${genreId}`;
    currentQuery    = '';
    currentPage     = page;
    if (page === 1) currentSortBy = DOM.sortSelect.value;

    const genreBtn = DOM.genreBar.querySelector(`.genre-pill[data-genre-id="${genreId}"]`);
    DOM.categoryTitle.textContent = genreBtn ? `${genreBtn.textContent} Movies` : 'Genre';
    setActiveNav('');
    if (page === 1) DOM.grid.innerHTML = '';
    showLoading();

    const cacheKey = `genre:${genreId}:${page}:${currentSortBy}`;
    try {
        let data = getCached(cacheKey);
        if (!data) {
            const res = await fetch(
                `${API_BASE}/discover/movie?language=en-US&with_genres=${genreId}&sort_by=${currentSortBy}&vote_count.gte=50&page=${page}`
            );
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            data = await res.json();
            setCached(cacheKey, data);
        }
        totalPages = data.total_pages || 1;
        if (data.results?.length) {
            appendMovies(data.results.map(m => ({ ...m, media_type: 'movie' })));
            enableInfiniteScroll();
        } else if (page === 1) {
            DOM.grid.innerHTML = '<p class="col-span-full text-center" style="color:var(--text-muted)">No movies found.</p>';
        }
    } catch (err) {
        if (page === 1) showGridError('Failed to load movies. Check your connection.', () => loadByGenre(currentGenreId));
        console.error('loadByGenre error:', err);
    }
    hideLoading();
}

// =====================================================
// LOAD MOVIES / TV SHOWS (category)
// =====================================================
const CATEGORY_TITLES = {
    popular:         'Popular Movies',
    top_rated:       'Top Rated Movies',
    now_playing:     'Now Playing',
    upcoming:        'Upcoming Movies',
    tv_popular:      'Popular TV Shows',
    tv_top_rated:    'Top Rated TV Shows',
    tv_airing_today: 'Airing Today',
    tv_on_the_air:   'On The Air',
};

async function loadMovies(category, page = 1) {
    if (category === 'watchlist') { showWatchlist(); return; }

    // Determine media type from category prefix
    const isTV        = category.startsWith('tv_');
    currentMediaType  = isTV ? 'tv' : 'movie';
    const apiCategory = isTV ? category.replace('tv_', '') : category;
    const endpoint    = `/${currentMediaType}/${apiCategory}`;

    DOM.categoryTitle.textContent = CATEGORY_TITLES[category] || category;
    setActiveNav(category);
    clearGenreFilter();
    hideSortBar();

    currentCategory  = category;
    lastRealCategory = category;
    currentQuery     = '';
    currentPage      = page;

    if (page === 1) { DOM.grid.innerHTML = ''; showSkeletons(10); }
    showLoading();

    const cacheKey = `cat:${category}:${page}`;
    try {
        let data = getCached(cacheKey);
        if (!data) {
            const res = await fetch(`${API_BASE}${endpoint}?language=en-US&page=${page}`);
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            data = await res.json();
            setCached(cacheKey, data);
        }
        totalPages = data.total_pages || 1;
        if (data.results?.length) {
            if (page === 1) DOM.grid.innerHTML = ''; // clear skeletons
            appendMovies(data.results.map(m => ({ ...m, media_type: currentMediaType })));
            enableInfiniteScroll();
        } else if (page === 1) {
            DOM.grid.innerHTML = '<p class="col-span-full text-center" style="color:var(--text-muted)">No content found.</p>';
        }
    } catch (err) {
        if (page === 1) showGridError('Failed to load content. Check your connection.', () => loadMovies(currentCategory));
        console.error('loadMovies error:', err);
    }
    hideLoading();
}

// =====================================================
// MOVIE / SHOW CARDS
// =====================================================
function getRatingClass(score) {
    if (score >= 7.5) return 'rating-high';
    if (score >= 5)   return 'rating-mid';
    return 'rating-low';
}

function createMovieCard(item) {
    const title     = escapeHTML(item.title || item.name);
    const rating    = parseFloat(item.vote_average || 0);
    const ratingStr = rating.toFixed(1);
    const rClass    = getRatingClass(rating);
    const rawDate   = item.release_date || item.first_air_date || '';
    const year      = rawDate ? rawDate.split('-')[0] : 'N/A';
    const poster    = item.poster_path ? `${IMG_BASE}${item.poster_path}` : NO_POSTER_SVG;
    const inList    = isInWatchlist(item.id);
    const mediaType = item.media_type || 'movie';

    return `
        <div class="movie-card cursor-pointer" data-movie-id="${item.id}" data-media-type="${mediaType}" role="button" tabindex="0" aria-label="View details for ${title}">
            <img
                src="${poster}"
                alt="${title} poster"
                class="w-full h-auto block"
                loading="lazy"
                decoding="async"
            />
            <button
                class="heart-btn ${inList ? 'in-watchlist' : ''}"
                data-heart-id="${item.id}"
                aria-label="${inList ? 'Remove from watchlist' : 'Add to watchlist'}"
                title="${inList ? 'Remove from Watchlist' : 'Add to Watchlist'}"
            >${inList ? '❤️' : '🤍'}</button>
            <div class="p-3">
                <p class="movie-card-title">${title}</p>
                <div class="movie-card-meta">
                    <span class="rating-badge ${rClass}">⭐ ${ratingStr}</span>
                    <span>${year}</span>
                </div>
            </div>
        </div>
    `;
}

function appendMovies(items) {
    DOM.grid.insertAdjacentHTML('beforeend', items.map(createMovieCard).join(''));
}

// Skeleton placeholders while data loads
function showSkeletons(n) {
    DOM.grid.innerHTML = Array.from({ length: n }, () => `
        <div class="skeleton-card">
            <div class="skeleton-img"></div>
            <div class="skeleton-line" style="margin-top:12px"></div>
            <div class="skeleton-line short"></div>
        </div>
    `).join('');
}

// Error state with retry button
function showGridError(message, retryFn) {
    DOM.grid.innerHTML = `
        <div class="col-span-full error-state">
            <span class="error-icon">&#9888;&#65039;</span>
            <p class="error-msg">${escapeHTML(message)}</p>
            <button class="retry-btn" id="retryBtn">&#8635; Try Again</button>
        </div>
    `;
    document.getElementById('retryBtn')?.addEventListener('click', retryFn, { once: true });
}

// =====================================================
// EVENT DELEGATION — grid clicks (card open + heart btn)
// =====================================================
DOM.grid.addEventListener('click', handleGridClick);
DOM.grid.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') handleGridClick(e); });

function handleGridClick(e) {
    // Heart button
    const heartBtn = e.target.closest('.heart-btn');
    if (heartBtn) {
        e.stopPropagation();
        const itemId    = heartBtn.dataset.heartId;
        const card      = heartBtn.closest('[data-movie-id]');
        const mediaType = card?.dataset.mediaType || currentMediaType;
        const img       = card?.querySelector('img');
        const title     = card?.querySelector('.movie-card-title')?.textContent || '';
        const ratingText = card?.querySelector('.rating-badge')?.textContent?.replace('⭐', '').trim();
        const yearText   = card?.querySelector('.movie-card-meta span:last-child')?.textContent?.trim();
        const cached    = getCached(`detail:${mediaType}:${itemId}`);
        const itemObj   = cached?.detailData || {
            id:           itemId,
            title,
            poster_path:  img?.src?.includes('image.tmdb.org') ? img.src.replace(IMG_BASE, '') : null,
            vote_average: ratingText ? parseFloat(ratingText) : 0,
            release_date: yearText !== 'N/A' ? `${yearText}-01-01` : null,
            media_type:   mediaType,
        };
        toggleWatchlist(itemObj);
        return;
    }

    // Card click → open detail modal
    const card = e.target.closest('[data-movie-id]');
    if (card) showMovieDetails(card.dataset.movieId, card.dataset.mediaType || currentMediaType);
}

// =====================================================
// NAV BUTTONS — delegated from both navbars
// =====================================================
function setActiveNav(category) {
    document.querySelectorAll('.nav-btn').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.category === category);
    });
}

['desktopNav', 'mobileNav'].forEach(id => {
    document.getElementById(id)?.addEventListener('click', e => {
        const btn = e.target.closest('.nav-btn');
        if (!btn) return;
        const cat   = btn.dataset.category;
        const media = btn.dataset.media || 'movie';
        if (cat) {
            clearSearch();
            currentMediaType = media;
            loadMovies(cat);
        }
    });
});

function clearSearch() { DOM.searchInput.value = ''; }

// =====================================================
// SEARCH — debounced, uses /search/multi for movies + TV
// =====================================================
let searchTimeout;
DOM.searchInput.addEventListener('input', e => {
    clearTimeout(searchTimeout);
    const query = e.target.value.trim();
    if (query.length > 2) {
        searchTimeout = setTimeout(() => searchContent(query), 500);
    } else if (query.length === 0) {
        loadMovies('popular');
    }
});

async function searchContent(query, page = 1) {
    currentQuery    = query;
    currentPage     = page;
    currentCategory = 'search';
    currentGenreId  = null;
    DOM.categoryTitle.textContent = `Search: "${escapeHTML(query)}"`;
    setActiveNav('');
    clearGenreFilter();
    hideSortBar();
    if (page === 1) { DOM.grid.innerHTML = ''; showSkeletons(10); }
    showLoading();

    const cacheKey = `search:${query}:${page}`;
    try {
        let data = getCached(cacheKey);
        if (!data) {
            const res = await fetch(
                `${API_BASE}/search/multi?language=en-US&query=${encodeURIComponent(query)}&page=${page}`
            );
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            data = await res.json();
            // Keep only movies and TV shows (exclude people etc.)
            data.results = (data.results || []).filter(r => r.media_type === 'movie' || r.media_type === 'tv');
            setCached(cacheKey, data);
        }
        totalPages = data.total_pages || 1;
        if (data.results?.length) {
            if (page === 1) DOM.grid.innerHTML = '';
            appendMovies(data.results);
            enableInfiniteScroll();
        } else if (page === 1) {
            DOM.grid.innerHTML = '<p class="col-span-full text-center" style="color:var(--text-muted)">No results found for that search.</p>';
        }
    } catch (err) {
        if (page === 1) showGridError('Search failed. Check your connection.', () => searchContent(currentQuery));
        console.error('searchContent error:', err);
    }
    hideLoading();
}

// =====================================================
// INFINITE SCROLL — IntersectionObserver
// =====================================================
let _observer = null;

function enableInfiniteScroll() {
    if (_observer) return; // already watching
    _observer = new IntersectionObserver(entries => {
        if (entries[0].isIntersecting && !isLoading && currentPage < totalPages) {
            loadNextPage();
        }
    }, { rootMargin: '200px' });
    _observer.observe(DOM.sentinel);
}

function hideInfiniteScroll() {
    if (_observer) { _observer.disconnect(); _observer = null; }
}

function loadNextPage() {
    isLoading = true;
    const next = currentPage + 1;
    if (currentQuery) {
        searchContent(currentQuery, next).finally(() => { isLoading = false; });
    } else if (currentCategory.startsWith('genre_')) {
        loadByGenre(currentGenreId, next).finally(() => { isLoading = false; });
    } else {
        loadMovies(currentCategory, next).finally(() => { isLoading = false; });
    }
}

// =====================================================
// LOADING INDICATOR
// =====================================================
function showLoading() { isLoading = true;  DOM.spinner.classList.remove('hidden'); }
function hideLoading() { isLoading = false; DOM.spinner.classList.add('hidden'); }

// =====================================================
// GLOBAL KEYBOARD — Escape closes modal
// =====================================================
document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && DOM.modal.classList.contains('active')) closeModal();
});

// =====================================================
// WHERE TO WATCH — JustWatch data via TMDB
// =====================================================
function getUserRegion() {
    // Derive a 2-letter country code from the browser locale (e.g. 'en-GB' → 'GB')
    const lang  = navigator.language || 'en-US';
    const parts = lang.split('-');
    if (parts.length > 1) return parts[1].toUpperCase();
    const fallback = { en:'US', fr:'FR', de:'DE', es:'ES', pt:'BR', it:'IT', ja:'JP', ko:'KR', nl:'NL' };
    return fallback[parts[0]] || 'US';
}

function renderWatchProviders(providersData, itemId, mediaType) {
    const region   = getUserRegion();
    // Try user's region first, then US as fallback
    const regional = providersData.results?.[region] || providersData.results?.['US'];
    const tmdbLink = regional?.link
        || `https://www.themoviedb.org/${mediaType}/${itemId}/watch`;

    if (!regional) {
        return `<p class="no-providers">No streaming info available in your region.</p>
                <p class="justwatch-credit">Search on <a href="https://www.justwatch.com" target="_blank" rel="noopener">JustWatch</a></p>`;
    }

    const makeGroup = (providers, label) => {
        if (!providers?.length) return '';
        const logos = providers.slice(0, 8).map(p => `
            <a href="${tmdbLink}" target="_blank" rel="noopener noreferrer"
               class="provider-logo-link" title="${escapeHTML(p.provider_name)}">
                <img src="${IMG_LOGO}${p.logo_path}"
                     alt="${escapeHTML(p.provider_name)}"
                     class="provider-logo"
                     loading="lazy">
            </a>`).join('');
        return `<div class="provider-group">
                    <span class="provider-label">${label}</span>
                    <div class="provider-logos">${logos}</div>
                </div>`;
    };

    const stream  = makeGroup(regional.flatrate, 'Stream');
    const rent    = makeGroup(regional.rent,     'Rent');
    const buy     = makeGroup(regional.buy,      'Buy');

    if (!stream && !rent && !buy) {
        return `<p class="no-providers">Not available to stream in your region yet.</p>
                <p class="justwatch-credit">Check <a href="${tmdbLink}" target="_blank" rel="noopener">all options on TMDB</a></p>`;
    }

    return `<div class="watch-providers">${stream}${rent}${buy}</div>
            <p class="justwatch-credit">Data by <a href="${tmdbLink}" target="_blank" rel="noopener">JustWatch via TMDB</a></p>`;
}

// =====================================================
// MOVIE / SHOW DETAIL MODAL
// =====================================================
async function showMovieDetails(itemId, mediaType = 'movie') {
    DOM.modal.classList.add('active');
    document.body.style.overflow = 'hidden';
    DOM.modalContent.innerHTML = '<div class="text-center py-12"><div class="inline-block w-12 h-12 border-4 border-blue-500 border-t-transparent rounded-full animate-spin"></div></div>';
    // Update URL hash so this page is shareable / bookmarkable
    history.replaceState(null, '', `#${mediaType}/${itemId}`);

    const cacheKey = `detail:${mediaType}:${itemId}`;
    try {
        let detailData, videosData, creditsData, similarData, providersData;
        const cached = getCached(cacheKey);
        if (cached) {
            ({ detailData, videosData, creditsData, similarData, providersData } = cached);
        } else {
            const base = `${API_BASE}/${mediaType}/${itemId}`;
            // Parallel-fetch all 5 endpoints at once
            [detailData, videosData, creditsData, similarData, providersData] = await Promise.all([
                fetch(`${base}?language=en-US`).then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); }),
                fetch(`${base}/videos?language=en-US`).then(r => r.ok ? r.json() : { results: [] }),
                fetch(`${base}/credits?language=en-US`).then(r => r.ok ? r.json() : { cast: [] }),
                fetch(`${base}/similar?language=en-US&page=1`).then(r => r.ok ? r.json() : { results: [] }),
                fetch(`${base}/watch/providers`).then(r => r.ok ? r.json() : { results: {} }),
            ]);
            setCached(cacheKey, { detailData, videosData, creditsData, similarData, providersData });
        }

        const title       = escapeHTML(detailData.title || detailData.name);
        const overview    = escapeHTML(detailData.overview);
        const rating      = (detailData.vote_average || 0).toFixed(1);
        const rClass      = getRatingClass(parseFloat(rating));
        const releaseDate = escapeHTML(detailData.release_date || detailData.first_air_date || 'N/A');
        const runtime     = detailData.runtime || detailData.episode_run_time?.[0] || 'N/A';
        const inList      = isInWatchlist(itemId);
        const mediaBadge  = mediaType === 'tv' ? '📺 TV Show' : '🎬 Movie';

        const genres = (detailData.genres || [])
            .map(g => `<span style="background:var(--accent-blue);border-radius:999px;padding:3px 12px;font-size:12px;color:#fff">${escapeHTML(g.name)}</span>`)
            .join('');

        // Backdrop
        const backdropHTML = detailData.backdrop_path
            ? `<img src="${IMG_W1280}${detailData.backdrop_path}" alt="${title} backdrop" class="w-full h-64 object-cover rounded-t-lg" loading="eager"/>`
            : '';

        // Trailer (YouTube only)
        const trailer = videosData.results?.find(v => v.type === 'Trailer' && v.site === 'YouTube') ?? null;
        const trailerHTML = trailer
            ? `<div class="mb-6">
                <h3 class="text-lg font-bold mb-3">Watch Trailer</h3>
                <div class="relative" style="padding-bottom:56.25%">
                    <iframe class="absolute top-0 left-0 w-full h-full rounded-lg"
                        src="https://www.youtube.com/embed/${encodeURIComponent(trailer.key)}"
                        style="border:none"
                        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                        allowfullscreen></iframe>
                </div>
            </div>`
            : '';

        // Cast — top 10 billed
        const topCast = (creditsData.cast || []).slice(0, 10);
        const castHTML = topCast.length ? `
            <div class="mb-6">
                <h3 class="text-lg font-bold mb-3">Cast</h3>
                <div class="cast-scroll">
                    ${topCast.map(p => {
                        const photo = p.profile_path ? `${IMG_W185}${p.profile_path}` : NO_AVATAR_SVG;
                        return `<div class="cast-card">
                            <img src="${photo}" alt="${escapeHTML(p.name)}" class="cast-avatar" loading="lazy" onerror="this.src='${NO_AVATAR_SVG}'">
                            <p class="cast-name">${escapeHTML(p.name)}</p>
                            <p class="cast-char">${escapeHTML(p.character || '')}</p>
                        </div>`;
                    }).join('')}
                </div>
            </div>` : '';

        // Similar titles — up to 12
        const simResults = (similarData.results || []).slice(0, 12);
        const similarHTML = simResults.length ? `
            <div class="mb-6">
                <h3 class="text-lg font-bold mb-3">More Like This</h3>
                <div class="similar-scroll" id="similarScroll">
                    ${simResults.map(m => {
                        const simPoster = m.poster_path ? `${IMG_BASE}${m.poster_path}` : NO_POSTER_SVG;
                        const simTitle  = escapeHTML(m.title || m.name);
                        return `<div class="similar-card" data-similar-id="${m.id}" data-similar-media="${mediaType}" title="${simTitle}">
                            <img src="${simPoster}" alt="${simTitle}" loading="lazy">
                            <p class="similar-card-title">${simTitle}</p>
                        </div>`;
                    }).join('')}
                </div>
            </div>` : '';

        DOM.modalContent.innerHTML = `
            <div class="relative">
                <button id="modalCloseBtn"
                    class="absolute top-4 right-4 z-10 rounded-full w-10 h-10 flex items-center justify-center text-2xl"
                    style="background:rgba(0,0,0,0.55)"
                    aria-label="Close modal">&times;</button>

                ${backdropHTML}

                <div class="p-6">
                    <div class="flex items-start justify-between gap-4 mb-2">
                        <h2 class="text-3xl font-bold">${title}</h2>
                        <button id="modalHeartBtn"
                            class="heart-btn ${inList ? 'in-watchlist' : ''}"
                            style="position:static;opacity:1;width:40px;height:40px;font-size:20px;flex-shrink:0"
                            data-heart-id="${itemId}"
                            aria-label="${inList ? 'Remove from watchlist' : 'Add to watchlist'}"
                        >${inList ? '❤️' : '🤍'}</button>
                    </div>

                    <div class="flex flex-wrap items-center gap-3 mb-4 text-sm" style="color:var(--text-muted)">
                        <span class="rating-badge ${rClass}">⭐ ${rating}/10</span>
                        <span>📅 ${releaseDate}</span>
                        <span>⏱️ ${runtime} min</span>
                        <span class="media-type-badge">${mediaBadge}</span>
                    </div>

                    <div class="flex flex-wrap gap-2 mb-4">${genres}</div>

                    <p class="mb-6 leading-relaxed" style="color:var(--text-muted)">${overview}</p>

                    <div class="mb-8">
                        <h3 class="text-lg font-bold mb-3">&#127902;&#65039; Where to Watch</h3>
                        ${renderWatchProviders(providersData, itemId, mediaType)}
                    </div>

                    ${castHTML}
                    ${trailerHTML}
                    ${similarHTML}
                </div>
            </div>
        `;

        // — Close modal
        document.getElementById('modalCloseBtn').addEventListener('click', closeModal);

        // — Watchlist toggle (heart icon in modal header)
        document.getElementById('modalHeartBtn').addEventListener('click', () => {
            toggleWatchlist({ ...detailData, media_type: mediaType });
            const btn = document.getElementById('modalHeartBtn');
            if (btn) {
                const nowIn = isInWatchlist(itemId);
                btn.classList.toggle('in-watchlist', nowIn);
                btn.textContent = nowIn ? '❤️' : '🤍';
                btn.setAttribute('aria-label', nowIn ? 'Remove from watchlist' : 'Add to watchlist');
            }
        });

        // — Similar card clicks → drill into that title
        document.getElementById('similarScroll')?.addEventListener('click', e => {
            const card = e.target.closest('.similar-card');
            if (card) showMovieDetails(card.dataset.similarId, card.dataset.similarMedia || mediaType);
        });

    } catch (err) {
        DOM.modalContent.innerHTML = `
            <div class="modal-error-state">
                <span class="error-icon">&#9888;&#65039;</span>
                <p class="error-msg">Failed to load details. Please try again.</p>
                <button class="retry-btn" id="modalRetryBtn">&#8635; Try Again</button>
            </div>
        `;
        document.getElementById('modalRetryBtn')?.addEventListener('click', () => showMovieDetails(itemId, mediaType), { once: true });
        console.error('showMovieDetails error:', err);
    }
}

function closeModal() {
    DOM.modal.classList.remove('active');
    document.body.style.overflow = '';
    DOM.modalContent.innerHTML = ''; // destroy iframes to stop audio
    // Clear the hash without adding a history entry
    history.replaceState(null, '', window.location.pathname + window.location.search);
}

DOM.modal.addEventListener('click', e => { if (e.target === DOM.modal) closeModal(); });

// =====================================================
// HASH ROUTING — shareable / bookmarkable movie URLs
// =====================================================
function parseHash() {
    const match = window.location.hash.match(/^#(movie|tv)\/([0-9]+)$/);
    if (match) showMovieDetails(match[2], match[1]);
}

// Handle browser back / forward when hash changes
window.addEventListener('hashchange', () => {
    if (!window.location.hash || window.location.hash === '#') {
        if (DOM.modal.classList.contains('active')) {
            // Prevent infinite loop: close without clearing hash again
            DOM.modal.classList.remove('active');
            document.body.style.overflow = '';
            DOM.modalContent.innerHTML = '';
        }
    } else {
        parseHash();
    }
});

// =====================================================
// INIT
// =====================================================
initTheme();
updateWatchlistBadge();
loadGenres();
loadMovies('popular');
// Open modal if page loaded with a hash (e.g. shared link)
parseHash();
