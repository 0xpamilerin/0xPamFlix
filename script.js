// =====================================================
// 0xPamFlix — script.js
// Features: Dark/Light Mode · Watchlist · Genre Filter · Infinite Scroll
// =====================================================

// All requests go through the Netlify serverless proxy — API key is injected server-side
const API_BASE   = '/api/tmdb';
const IMG_BASE   = 'https://image.tmdb.org/t/p/w500';
const IMG_W1280  = 'https://image.tmdb.org/t/p/w1280';

// --- State ---
let currentCategory     = 'popular';
let lastRealCategory    = 'popular'; // tracks last valid TMDb category (not genre_ or search)
let currentGenreId      = null;   // active genre filter (null = all)
let currentQuery        = '';
let currentPage         = 1;
let totalPages          = 1;
let isLoading           = false;   // guard against concurrent fetches

// --- DOM element cache ---
const DOM = {
    grid:           document.getElementById('moviesGrid'),
    spinner:        document.getElementById('loadingSpinner'),
    categoryTitle:  document.getElementById('categoryTitle'),
    searchInput:    document.getElementById('searchInput'),
    modal:          document.getElementById('movieModal'),
    modalContent:   document.getElementById('modalContent'),
    themeToggle:    document.getElementById('themeToggle'),
    genreBar:       document.getElementById('genreBar'),
    sentinel:       document.getElementById('scrollSentinel'),
    watchlistCount: document.getElementById('watchlistCount'),
};

// --- Client-side response cache (TTL 5 min) ---
const _apiCache  = new Map();
const CACHE_TTL  = 5 * 60 * 1000;
function getCached(key) {
    const e = _apiCache.get(key);
    if (!e) return null;
    if (Date.now() - e.ts > CACHE_TTL) { _apiCache.delete(key); return null; }
    return e.data;
}
function setCached(key, data) { _apiCache.set(key, { data, ts: Date.now() }); }

// --- Pre-encoded SVG fallback poster (once, not per card) ---
const NO_POSTER_SVG = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="500" height="750" fill="%23374151"><rect width="500" height="750"/><text x="250" y="375" text-anchor="middle" fill="%239CA3AF" font-size="24">No Image</text></svg>')}`;

// --- XSS escape (single-pass regex) ---
const _escMap = { '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#039;' };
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

function isInWatchlist(movieId) {
    return getWatchlist().some(m => String(m.id) === String(movieId));
}

function toggleWatchlist(movie) {
    let list = getWatchlist();
    if (isInWatchlist(movie.id)) {
        list = list.filter(m => String(m.id) !== String(movie.id));
    } else {
        list.push({
            id:           movie.id,
            title:        movie.title,
            poster_path:  movie.poster_path,
            vote_average: movie.vote_average,
            release_date: movie.release_date,
        });
    }
    saveWatchlist(list);
    // Refresh the heart icon on any visible card with this id
    document.querySelectorAll(`[data-movie-id="${movie.id}"] .heart-btn`).forEach(btn => {
        btn.classList.toggle('in-watchlist', isInWatchlist(movie.id));
        btn.title = isInWatchlist(movie.id) ? 'Remove from Watchlist' : 'Add to Watchlist';
        btn.textContent = isInWatchlist(movie.id) ? '❤️' : '🤍';
    });
    // If we're viewing the watchlist, refresh it
    if (currentCategory === 'watchlist') showWatchlist();
}

function updateWatchlistBadge() {
    const count = getWatchlist().length;
    if (count > 0) {
        DOM.watchlistCount.textContent = count;
        DOM.watchlistCount.classList.remove('hidden');
    } else {
        DOM.watchlistCount.classList.add('hidden');
    }
}

function showWatchlist() {
    currentCategory = 'watchlist';
    currentQuery    = '';
    currentGenreId  = null;
    DOM.categoryTitle.textContent = '❤️ My Watchlist';
    setActiveNav('watchlist');
    clearGenreFilter();
    DOM.grid.innerHTML = '';
    hideInfiniteScroll();

    const list = getWatchlist();
    if (list.length === 0) {
        DOM.grid.innerHTML = `
            <div class="watchlist-empty">
                <span>🎬</span>
                Your watchlist is empty.<br>
                <small>Click the ❤️ on any movie card to save it here.</small>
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
        // Genre bar silently fails — not critical
        DOM.genreBar.innerHTML = '';
    }
}

function renderGenreBar(genres) {
    const container = DOM.genreBar.querySelector('.flex');
    container.innerHTML = '';

    // "All" pill
    const allPill = makePill('All', null, true);
    container.appendChild(allPill);

    genres.forEach(g => {
        container.appendChild(makePill(g.name, g.id, false));
    });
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
    // Update active pill
    DOM.genreBar.querySelectorAll('.genre-pill').forEach(p => p.classList.remove('active'));
    clickedBtn.classList.add('active');

    currentGenreId = genreId;

    if (genreId === null) {
        // "All" pill — restore the last real category (popular/top_rated/etc)
        // Do NOT use currentCategory here — it may be 'genre_28' etc. after a genre filter
        loadMovies(lastRealCategory);
    } else {
        loadByGenre(genreId);
    }
}

function clearGenreFilter() {
    currentGenreId = null;
    DOM.genreBar.querySelectorAll('.genre-pill').forEach((p, i) => {
        p.classList.toggle('active', i === 0); // first pill = "All"
    });
}

async function loadByGenre(genreId, page = 1) {
    // Note: do NOT update lastRealCategory here — genre_ is not a valid TMDb category endpoint
    currentCategory = `genre_${genreId}`;
    currentQuery    = '';
    currentPage     = page;

    const genre = DOM.genreBar.querySelector(`.genre-pill[data-genre-id="${genreId}"]`);
    DOM.categoryTitle.textContent = genre ? `${genre.textContent} Movies` : 'Genre';
    setActiveNav('');

    if (page === 1) DOM.grid.innerHTML = '';
    showLoading();

    const cacheKey = `genre:${genreId}:${page}`;
    try {
        let data = getCached(cacheKey);
        if (!data) {
            const res = await fetch(`${API_BASE}/discover/movie?language=en-US&with_genres=${genreId}&sort_by=popularity.desc&page=${page}`);
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            data = await res.json();
            setCached(cacheKey, data);
        }
        totalPages = data.total_pages || 1;
        if (data.results?.length) {
            appendMovies(data.results);
            enableInfiniteScroll();
        } else if (page === 1) {
            DOM.grid.innerHTML = '<p class="col-span-full text-center" style="color:var(--text-muted)">No movies found.</p>';
        }
    } catch (err) {
        if (page === 1) DOM.grid.innerHTML = '<p class="col-span-full text-center" style="color:var(--text-muted)">Failed to load. Please try again.</p>';
        console.error('loadByGenre error:', err);
    }
    hideLoading();
}

// =====================================================
// LOAD MOVIES (category)
// =====================================================
const CATEGORY_TITLES = {
    popular:     'Popular Movies',
    top_rated:   'Top Rated Movies',
    now_playing: 'Now Playing',
    upcoming:    'Upcoming Movies',
};

async function loadMovies(category, page = 1) {
    if (category === 'watchlist') { showWatchlist(); return; }

    DOM.categoryTitle.textContent = CATEGORY_TITLES[category] || category;
    setActiveNav(category);
    clearGenreFilter();

    currentCategory  = category;
    lastRealCategory = category; // remember this for when user clicks "All" genre pill
    currentQuery     = '';
    currentPage      = page;

    if (page === 1) {
        DOM.grid.innerHTML = '';
        showSkeletons(10);
    }
    showLoading();

    const cacheKey = `cat:${category}:${page}`;
    try {
        let data = getCached(cacheKey);
        if (!data) {
            const res = await fetch(`${API_BASE}/movie/${category}?language=en-US&page=${page}`);
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            data = await res.json();
            setCached(cacheKey, data);
        }
        totalPages = data.total_pages || 1;
        if (data.results?.length) {
            if (page === 1) DOM.grid.innerHTML = ''; // remove skeletons
            appendMovies(data.results);
            enableInfiniteScroll();
        } else if (page === 1) {
            DOM.grid.innerHTML = '<p class="col-span-full text-center" style="color:var(--text-muted)">No movies found.</p>';
        }
    } catch (err) {
        if (page === 1) DOM.grid.innerHTML = '<p class="col-span-full text-center" style="color:var(--text-muted)">Failed to load movies. Please try again.</p>';
        console.error('loadMovies error:', err);
    }
    hideLoading();
}

// =====================================================
// MOVIE CARDS
// =====================================================
function getRatingClass(score) {
    if (score >= 7.5) return 'rating-high';
    if (score >= 5)   return 'rating-mid';
    return 'rating-low';
}

function createMovieCard(movie) {
    const title   = escapeHTML(movie.title);
    const rating  = parseFloat(movie.vote_average || 0);
    const ratingStr = rating.toFixed(1);
    const rClass  = getRatingClass(rating);
    const year    = movie.release_date ? movie.release_date.split('-')[0] : 'N/A';
    const poster  = movie.poster_path ? `${IMG_BASE}${movie.poster_path}` : NO_POSTER_SVG;
    const inList  = isInWatchlist(movie.id);

    return `
        <div class="movie-card cursor-pointer" data-movie-id="${movie.id}" role="button" tabindex="0" aria-label="View details for ${title}">
            <img
                src="${poster}"
                alt="${title} poster"
                class="w-full h-auto block"
                loading="lazy"
                decoding="async"
            />
            <button
                class="heart-btn ${inList ? 'in-watchlist' : ''}"
                data-heart-id="${movie.id}"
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

function appendMovies(movies) {
    const html = movies.map(createMovieCard).join('');
    DOM.grid.insertAdjacentHTML('beforeend', html);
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
        const movieId = heartBtn.dataset.heartId;
        // Build a minimal movie object from what's on the card
        const card = heartBtn.closest('[data-movie-id]');
        const img  = card?.querySelector('img');
        const title = card?.querySelector('.movie-card-title')?.textContent || '';
        const ratingText = card?.querySelector('.rating-badge')?.textContent?.replace('⭐','').trim();
        const yearText   = card?.querySelector('.movie-card-meta span:last-child')?.textContent?.trim();

        // Try to get full data from cache
        const cached = getCached(`movie:${movieId}`);
        const movieObj = cached?.movieData
            ? cached.movieData
            : {
                id: movieId,
                title,
                poster_path: img?.src?.includes('image.tmdb.org') ? img.src.replace(IMG_BASE,'') : null,
                vote_average: ratingText ? parseFloat(ratingText) : 0,
                release_date: yearText !== 'N/A' ? `${yearText}-01-01` : null,
            };

        toggleWatchlist(movieObj);
        return;
    }

    // Card click → open detail
    const card = e.target.closest('[data-movie-id]');
    if (card) showMovieDetails(card.dataset.movieId);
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
        const cat = btn.dataset.category;
        if (cat) {
            clearSearch();
            loadMovies(cat);
        }
    });
});

function clearSearch() {
    DOM.searchInput.value = '';
}

// =====================================================
// SEARCH — debounced
// =====================================================
let searchTimeout;
DOM.searchInput.addEventListener('input', e => {
    clearTimeout(searchTimeout);
    const query = e.target.value.trim();
    if (query.length > 2) {
        searchTimeout = setTimeout(() => searchMovies(query), 500);
    } else if (query.length === 0) {
        loadMovies('popular');
    }
});

async function searchMovies(query, page = 1) {
    currentQuery    = query;
    currentPage     = page;
    currentCategory = 'search';
    currentGenreId  = null;
    DOM.categoryTitle.textContent = `Search: "${escapeHTML(query)}"`;
    setActiveNav('');
    clearGenreFilter();
    if (page === 1) {
        DOM.grid.innerHTML = '';
        showSkeletons(10);
    }
    showLoading();

    const cacheKey = `search:${query}:${page}`;
    try {
        let data = getCached(cacheKey);
        if (!data) {
            const res = await fetch(`${API_BASE}/search/movie?language=en-US&query=${encodeURIComponent(query)}&page=${page}`);
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            data = await res.json();
            setCached(cacheKey, data);
        }
        totalPages = data.total_pages || 1;
        if (data.results?.length) {
            if (page === 1) DOM.grid.innerHTML = '';
            appendMovies(data.results);
            enableInfiniteScroll();
        } else if (page === 1) {
            DOM.grid.innerHTML = '<p class="col-span-full text-center" style="color:var(--text-muted)">No movies found for that search.</p>';
        }
    } catch (err) {
        if (page === 1) DOM.grid.innerHTML = '<p class="col-span-full text-center" style="color:var(--text-muted)">Search failed. Please try again.</p>';
        console.error('searchMovies error:', err);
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
        searchMovies(currentQuery, next).finally(() => { isLoading = false; });
    } else if (currentCategory.startsWith('genre_')) {
        loadByGenre(currentGenreId, next).finally(() => { isLoading = false; });
    } else {
        loadMovies(currentCategory, next).finally(() => { isLoading = false; });
    }
}

// =====================================================
// LOADING INDICATOR
// =====================================================
function showLoading() {
    isLoading = true;
    DOM.spinner.classList.remove('hidden');
}
function hideLoading() {
    isLoading = false;
    DOM.spinner.classList.add('hidden');
}

// =====================================================
// MOVIE DETAIL MODAL
// =====================================================
async function showMovieDetails(movieId) {
    DOM.modal.classList.add('active');
    document.body.style.overflow = 'hidden';
    DOM.modalContent.innerHTML = '<div class="text-center py-12"><div class="inline-block w-12 h-12 border-4 border-blue-500 border-t-transparent rounded-full animate-spin"></div></div>';

    const cacheKey = `movie:${movieId}`;
    try {
        let movieData, videosData;
        const cached = getCached(cacheKey);
        if (cached) {
            ({ movieData, videosData } = cached);
        } else {
            const [movieRes, videosRes] = await Promise.all([
                fetch(`${API_BASE}/movie/${movieId}?language=en-US`),
                fetch(`${API_BASE}/movie/${movieId}/videos?language=en-US`),
            ]);
            if (!movieRes.ok) throw new Error(`Movie fetch failed: HTTP ${movieRes.status}`);
            if (!videosRes.ok) throw new Error(`Videos fetch failed: HTTP ${videosRes.status}`);
            movieData  = await movieRes.json();
            videosData = await videosRes.json();
            setCached(cacheKey, { movieData, videosData });
        }

        const trailer = videosData.results?.find(v => v.type === 'Trailer' && v.site === 'YouTube') ?? null;
        const title   = escapeHTML(movieData.title);
        const overview = escapeHTML(movieData.overview);
        const rating  = (movieData.vote_average || 0).toFixed(1);
        const rClass  = getRatingClass(parseFloat(rating));
        const releaseDate = escapeHTML(movieData.release_date || 'N/A');
        const runtime = movieData.runtime || 'N/A';
        const genres  = (movieData.genres || [])
            .map(g => `<span style="background:var(--accent-blue);border-radius:999px;padding:3px 12px;font-size:12px;color:#fff">${escapeHTML(g.name)}</span>`)
            .join('');
        const inList  = isInWatchlist(movieId);

        const backdropHTML = movieData.backdrop_path
            ? `<img src="${IMG_W1280}${movieData.backdrop_path}" alt="${title} backdrop" class="w-full h-64 object-cover rounded-t-lg" loading="eager"/>`
            : '';

        const trailerHTML = trailer
            ? `<div class="mb-6">
                <h3 class="text-xl font-bold mb-3">Watch Trailer</h3>
                <div class="relative" style="padding-bottom:56.25%">
                    <iframe class="absolute top-0 left-0 w-full h-full rounded-lg"
                        src="https://www.youtube.com/embed/${encodeURIComponent(trailer.key)}"
                        style="border:none"
                        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                        allowfullscreen></iframe>
                </div>
            </div>`
            : '';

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
                            data-heart-id="${movieId}"
                            aria-label="${inList ? 'Remove from watchlist' : 'Add to watchlist'}"
                        >${inList ? '❤️' : '🤍'}</button>
                    </div>

                    <div class="flex flex-wrap gap-4 mb-4 text-sm" style="color:var(--text-muted)">
                        <span class="rating-badge ${rClass}">⭐ ${rating}/10</span>
                        <span>📅 ${releaseDate}</span>
                        <span>⏱️ ${runtime} min</span>
                    </div>

                    <div class="flex flex-wrap gap-2 mb-4">${genres}</div>

                    <p class="mb-6 leading-relaxed" style="color:var(--text-muted)">${overview}</p>

                    ${trailerHTML}

                    <div class="flex gap-4">
                        <button id="streamBtn" class="flex-1 py-3 rounded-lg font-semibold transition" style="background:var(--accent-blue);color:#fff">
                            ▶️ Stream Now
                        </button>
                        <button id="downloadBtn" class="flex-1 py-3 rounded-lg font-semibold transition" style="background:var(--accent-green);color:#fff">
                            ⬇️ Download
                        </button>
                    </div>
                    <p class="text-xs mt-4 text-center" style="color:var(--text-muted)">
                        Note: Actual streaming/downloading requires licensed content and backend infrastructure.
                    </p>
                </div>
            </div>
        `;

        document.getElementById('modalCloseBtn').addEventListener('click', closeModal);
        document.getElementById('streamBtn').addEventListener('click', () =>
            alert('For legal streaming, this would connect to a licensed streaming service. This is a demo showing UI only.')
        );
        document.getElementById('downloadBtn').addEventListener('click', () =>
            alert('For legal downloads, this would require: 1) Licensed content rights 2) Backend server 3) Payment system. This is a demo showing UI only.')
        );

        // Watchlist toggle inside modal
        document.getElementById('modalHeartBtn').addEventListener('click', () => {
            toggleWatchlist(movieData);
            const btn = document.getElementById('modalHeartBtn');
            if (btn) {
                const nowIn = isInWatchlist(movieId);
                btn.classList.toggle('in-watchlist', nowIn);
                btn.textContent = nowIn ? '❤️' : '🤍';
                btn.setAttribute('aria-label', nowIn ? 'Remove from watchlist' : 'Add to watchlist');
            }
        });

    } catch (err) {
        DOM.modalContent.innerHTML = '<p class="text-center py-12" style="color:var(--text-muted)">Failed to load movie details. Please try again.</p>';
        console.error('showMovieDetails error:', err);
    }
}

function closeModal() {
    DOM.modal.classList.remove('active');
    document.body.style.overflow = '';
    // Destroy iframe to stop audio playback
    DOM.modalContent.innerHTML = '';
}

// Close modal on outside click or Escape
DOM.modal.addEventListener('click', e => { if (e.target === DOM.modal) closeModal(); });
document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && DOM.modal.classList.contains('active')) closeModal();
});

// =====================================================
// INIT
// =====================================================
initTheme();
updateWatchlistBadge();
loadGenres();
loadMovies('popular');
