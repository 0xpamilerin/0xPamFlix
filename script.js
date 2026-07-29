// All requests go through the Netlify serverless proxy — API key is injected server-side
const API_BASE = '/api/tmdb';
const IMG_BASE = 'https://image.tmdb.org/t/p/w500';
const IMG_W1280 = 'https://image.tmdb.org/t/p/w1280'; // Use w1280 instead of original (~5x smaller)

// Track current state for pagination
let currentCategory = 'popular';
let currentQuery = '';
let currentPage = 1;
let totalPages = 1;

// --- DOM element cache (avoid repeated getElementById calls) ---
const DOM = {
    grid: document.getElementById('moviesGrid'),
    spinner: document.getElementById('loadingSpinner'),
    categoryTitle: document.getElementById('categoryTitle'),
    searchInput: document.getElementById('searchInput'),
    modal: document.getElementById('movieModal'),
    modalContent: document.getElementById('modalContent'),
};

// --- Client-side response cache (category/search → data, TTL 5 min) ---
const _apiCache = new Map();
const CACHE_TTL_MS = 5 * 60 * 1000;
function getCached(key) {
    const entry = _apiCache.get(key);
    if (!entry) return null;
    if (Date.now() - entry.ts > CACHE_TTL_MS) { _apiCache.delete(key); return null; }
    return entry.data;
}
function setCached(key, data) {
    _apiCache.set(key, { data, ts: Date.now() });
}

// --- Pre-encoded SVG fallback poster (computed once, not per card) ---
const NO_POSTER_SVG = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="500" height="750" fill="%23374151"><rect width="500" height="750"/><text x="250" y="375" text-anchor="middle" fill="%239CA3AF" font-size="24">No Image</text></svg>')}`;

// Load movies on page load
loadMovies('popular');

// Escape HTML to prevent XSS — single-pass regex for efficiency
const _escMap = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' };
function escapeHTML(str) {
    if (str == null) return '';
    return String(str).replace(/[&<>"']/g, c => _escMap[c]);
}

// Highlight the active nav button
function setActiveNav(category) {
    document.querySelectorAll('.nav-btn').forEach(btn => {
        btn.classList.remove('text-white', 'border-b-2', 'border-blue-500');
        btn.classList.add('text-gray-300');
    });
    document.querySelectorAll(`.nav-btn[data-category="${category}"]`).forEach(btn => {
        btn.classList.remove('text-gray-300');
        btn.classList.add('text-white', 'border-b-2', 'border-blue-500');
    });
}

async function loadMovies(category, page = 1) {
    const titles = {
        popular: 'Popular Movies',
        top_rated: 'Top Rated Movies',
        now_playing: 'Now Playing',
        upcoming: 'Upcoming Movies'
    };
    DOM.categoryTitle.textContent = titles[category] || category;
    
    setActiveNav(category);
    
    currentCategory = category;
    currentQuery = '';
    currentPage = page;

    if (page === 1) {
        DOM.grid.innerHTML = '';
    }

    showLoading();

    const cacheKey = `cat:${category}:${page}`;
    try {
        let data = getCached(cacheKey);
        if (!data) {
            const response = await fetch(`${API_BASE}/movie/${category}?language=en-US&page=${page}`);
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            data = await response.json();
            setCached(cacheKey, data);
        }

        if (data.results && data.results.length > 0) {
            totalPages = data.total_pages;
            appendMovies(data.results);
            updateLoadMoreButton();
        } else {
            if (page === 1) {
                DOM.grid.innerHTML = '<p class="col-span-full text-center text-gray-400">No movies found.</p>';
            }
        }
    } catch (error) {
        if (page === 1) {
            DOM.grid.innerHTML = '<p class="col-span-full text-center text-gray-400">Failed to load movies. Please try again.</p>';
        }
        console.error('loadMovies error:', error);
    }

    hideLoading();
}

function createMovieCard(movie) {
    const title = escapeHTML(movie.title);
    const rating = (movie.vote_average || 0).toFixed(1);
    const year = movie.release_date ? movie.release_date.split('-')[0] : 'N/A';
    // Use pre-encoded SVG constant — avoids calling encodeURIComponent() per card
    const poster = movie.poster_path ? `${IMG_BASE}${movie.poster_path}` : NO_POSTER_SVG;
    // Use data-id attribute instead of inline onclick for CSP safety
    return `
        <div class="movie-card cursor-pointer bg-gray-800 rounded-lg overflow-hidden" data-movie-id="${movie.id}" role="button" tabindex="0" aria-label="View details for ${title}">
            <img 
                src="${poster}" 
                alt="${title} poster"
                class="w-full h-auto"
                loading="lazy"
                decoding="async"
            />
            <div class="p-4">
                <h3 class="font-bold text-sm mb-2 line-clamp-2">${title}</h3>
                <div class="flex items-center justify-between text-xs text-gray-400">
                    <span>⭐ ${rating}</span>
                    <span>${year}</span>
                </div>
            </div>
        </div>
    `;
}

function appendMovies(movies) {
    const fragment = movies.map(createMovieCard).join('');
    DOM.grid.insertAdjacentHTML('beforeend', fragment);
}

// Delegate click/keydown on the grid to avoid per-card listeners
DOM.grid.addEventListener('click', handleCardActivation);
DOM.grid.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') handleCardActivation(e); });
function handleCardActivation(e) {
    const card = e.target.closest('[data-movie-id]');
    if (card) showMovieDetails(card.dataset.movieId);
}

function updateLoadMoreButton() {
    let btn = document.getElementById('loadMoreBtn');
    if (currentPage < totalPages) {
        if (!btn) {
            btn = document.createElement('button');
            btn.id = 'loadMoreBtn';
            btn.className = 'w-full mt-8 py-3 bg-blue-600 hover:bg-blue-700 rounded-lg font-semibold transition text-white';
            btn.textContent = 'Load More';
            btn.addEventListener('click', loadMore);
            // Append to <main>, not via fragile DOM walk on spinner's parent
            DOM.spinner.closest('main').appendChild(btn);
        }
        btn.classList.remove('hidden');
    } else if (btn) {
        btn.classList.add('hidden');
    }
}

function loadMore() {
    if (currentQuery) {
        searchMovies(currentQuery, currentPage + 1);
    } else {
        loadMovies(currentCategory, currentPage + 1);
    }
}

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
                fetch(`${API_BASE}/movie/${movieId}/videos?language=en-US`)
            ]);
            if (!movieRes.ok) throw new Error(`Movie fetch failed: HTTP ${movieRes.status}`);
            if (!videosRes.ok) throw new Error(`Videos fetch failed: HTTP ${videosRes.status}`);
            movieData = await movieRes.json();
            videosData = await videosRes.json();
            setCached(cacheKey, { movieData, videosData });
        }

        const trailer = videosData.results
            ? videosData.results.find(v => v.type === 'Trailer' && v.site === 'YouTube')
            : null;

        const title = escapeHTML(movieData.title);
        const overview = escapeHTML(movieData.overview);
        const rating = (movieData.vote_average || 0).toFixed(1);
        const releaseDate = escapeHTML(movieData.release_date || 'N/A');
        const runtime = movieData.runtime || 'N/A';
        const genres = (movieData.genres || [])
            .map(g => `<span class="px-3 py-1 bg-blue-600 rounded-full text-xs">${escapeHTML(g.name)}</span>`)
            .join('');

        // Fix: use w1280 (not original) for backdrop — ~5x smaller file size
        const backdropHTML = movieData.backdrop_path
            ? `<img src="${IMG_W1280}${movieData.backdrop_path}" alt="${title} backdrop" class="w-full h-64 object-cover rounded-t-lg" loading="eager"/>`
            : '';

        // Fix: use encodeURIComponent for trailer key (not escapeHTML which breaks URLs)
        const trailerHTML = trailer
            ? `<div class="mb-6">
                <h3 class="text-xl font-bold mb-3">Watch Trailer</h3>
                <div class="relative" style="padding-bottom: 56.25%;">
                    <iframe
                        class="absolute top-0 left-0 w-full h-full rounded-lg"
                        src="https://www.youtube.com/embed/${encodeURIComponent(trailer.key)}"
                        style="border: none;"
                        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                        allowfullscreen>
                    </iframe>
                </div>
            </div>`
            : '';

        DOM.modalContent.innerHTML = `
            <div class="relative">
                <button id="modalCloseBtn"
                    class="absolute top-4 right-4 z-10 bg-black/50 hover:bg-black/70 rounded-full w-10 h-10 flex items-center justify-center text-2xl"
                    aria-label="Close modal"
                >&times;</button>

                ${backdropHTML}

                <div class="p-6">
                    <h2 class="text-3xl font-bold mb-4">${title}</h2>

                    <div class="flex flex-wrap gap-4 mb-4 text-sm text-gray-400">
                        <span>⭐ ${rating}/10</span>
                        <span>📅 ${releaseDate}</span>
                        <span>⏱️ ${runtime} min</span>
                    </div>

                    <div class="flex flex-wrap gap-2 mb-4">${genres}</div>

                    <p class="text-gray-300 mb-6 leading-relaxed">${overview}</p>

                    ${trailerHTML}

                    <div class="flex gap-4">
                        <button id="streamBtn" class="flex-1 bg-blue-600 hover:bg-blue-700 px-6 py-3 rounded-lg font-semibold transition">
                            ▶️ Stream Now
                        </button>
                        <button id="downloadBtn" class="flex-1 bg-green-600 hover:bg-green-700 px-6 py-3 rounded-lg font-semibold transition">
                            ⬇️ Download
                        </button>
                    </div>

                    <p class="text-xs text-gray-500 mt-4 text-center">
                        Note: Actual streaming/downloading requires licensed content and backend infrastructure
                    </p>
                </div>
            </div>
        `;

        // Fix: addEventListener instead of inline onclick
        document.getElementById('modalCloseBtn').addEventListener('click', closeModal);
        document.getElementById('streamBtn').addEventListener('click', () =>
            alert('For legal streaming, this would connect to a licensed streaming service. This is a demo showing UI only.')
        );
        document.getElementById('downloadBtn').addEventListener('click', () =>
            alert('For legal downloads, this would require: 1) Licensed content rights 2) Backend server 3) Payment system. This is a demo showing UI only.')
        );

    } catch (error) {
        DOM.modalContent.innerHTML = '<p class="text-center py-12 text-gray-400">Failed to load movie details. Please try again.</p>';
        console.error('showMovieDetails error:', error);
    }
}

function closeModal() {
    DOM.modal.classList.remove('active');
    document.body.style.overflow = '';
    // Destroy the iframe so the YouTube player stops playing audio immediately.
    // Simply hiding the modal with CSS keeps the iframe alive in the DOM.
    DOM.modalContent.innerHTML = '';
}

// Search functionality
let searchTimeout;
DOM.searchInput.addEventListener('input', (e) => {
    clearTimeout(searchTimeout);
    const query = e.target.value.trim();

    if (query.length > 2) {
        // Debounce: wait 500ms after user stops typing
        searchTimeout = setTimeout(() => searchMovies(query), 500);
    } else if (query.length === 0) {
        loadMovies('popular');
    }
    // Fix: 1–2 char queries do nothing but stale results are cleared when query reaches 0
});

async function searchMovies(query, page = 1) {
    showLoading();

    currentQuery = query;
    currentPage = page;

    DOM.categoryTitle.textContent = `Search Results for "${escapeHTML(query)}"`;

    if (page === 1) {
        DOM.grid.innerHTML = '';
    }

    setActiveNav('');

    const cacheKey = `search:${query}:${page}`;
    try {
        let data = getCached(cacheKey);
        if (!data) {
            const response = await fetch(`${API_BASE}/search/movie?language=en-US&query=${encodeURIComponent(query)}&page=${page}`);
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            data = await response.json();
            setCached(cacheKey, data);
        }

        if (data.results && data.results.length > 0) {
            totalPages = data.total_pages;
            appendMovies(data.results);
            updateLoadMoreButton();
        } else if (page === 1) {
            DOM.grid.innerHTML = '<p class="col-span-full text-center text-gray-400">No movies found for that search.</p>';
        }
    } catch (error) {
        if (page === 1) {
            DOM.grid.innerHTML = '<p class="col-span-full text-center text-gray-400">Search failed. Please try again.</p>';
        }
        console.error('searchMovies error:', error);
    }

    hideLoading();
}

function showLoading() {
    DOM.spinner.classList.remove('hidden');
}

function hideLoading() {
    DOM.spinner.classList.add('hidden');
}

// Close modal when clicking outside
DOM.modal.addEventListener('click', (e) => {
    if (e.target === DOM.modal) closeModal();
});

// Close modal on Escape key
document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && DOM.modal.classList.contains('active')) {
        closeModal();
    }
});
