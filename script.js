// All requests go through the Netlify serverless proxy — API key is injected server-side
const API_BASE = '/api/tmdb';
const IMG_BASE = 'https://image.tmdb.org/t/p/w500';
const IMG_ORIGINAL = 'https://image.tmdb.org/t/p/original';

// Track current state for pagination
let currentCategory = 'popular';
let currentQuery = '';
let currentPage = 1;
let totalPages = 1;

// Load movies on page load
loadMovies('popular');

// Escape HTML to prevent XSS
function escapeHTML(str) {
    if (str == null) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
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
    const grid = document.getElementById('moviesGrid');
    const titles = {
        popular: 'Popular Movies',
        top_rated: 'Top Rated Movies',
        now_playing: 'Now Playing',
        upcoming: 'Upcoming Movies'
    };
    document.getElementById('categoryTitle').textContent = titles[category];
    
    setActiveNav(category);
    
    currentCategory = category;
    currentQuery = '';
    currentPage = page;

    if (page === 1) {
        grid.innerHTML = '';
    }

    showLoading();
    
    try {
        const response = await fetch(`${API_BASE}/movie/${category}?language=en-US&page=${page}`);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const data = await response.json();
        
        if (data.results && data.results.length > 0) {
            totalPages = data.total_pages;
            appendMovies(data.results);
            updateLoadMoreButton();
        } else {
            if (page === 1) {
                grid.innerHTML = '<p class="col-span-full text-center text-gray-400">No movies found.</p>';
            }
        }
    } catch (error) {
        if (page === 1) {
            grid.innerHTML = '<p class="col-span-full text-center text-gray-400">Failed to load movies. Please try again.</p>';
        }
        console.error('loadMovies error:', error);
    }
    
    hideLoading();
}

function createMovieCard(movie) {
    const title = escapeHTML(movie.title);
    const rating = (movie.vote_average || 0).toFixed(1);
    const year = movie.release_date ? movie.release_date.split('-')[0] : 'N/A';
    const poster = movie.poster_path
        ? `${IMG_BASE}${movie.poster_path}`
        : `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="500" height="750" fill="%23374151"><rect width="500" height="750"/><text x="250" y="375" text-anchor="middle" fill="%239CA3AF" font-size="24">No Image</text></svg>')}`;

    return `
        <div class="movie-card cursor-pointer bg-gray-800 rounded-lg overflow-hidden" onclick="showMovieDetails(${movie.id})">
            <img 
                src="${poster}" 
                alt="${title}"
                class="w-full h-auto"
                loading="lazy"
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
    const grid = document.getElementById('moviesGrid');
    const fragment = movies.map(movie => createMovieCard(movie)).join('');
    grid.insertAdjacentHTML('beforeend', fragment);
}

function displayMovies(movies) {
    const grid = document.getElementById('moviesGrid');
    grid.innerHTML = movies.map(movie => createMovieCard(movie)).join('');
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
            document.getElementById('loadingSpinner').parentElement.appendChild(btn);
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
    const modal = document.getElementById('movieModal');
    const content = document.getElementById('modalContent');
    
    modal.classList.add('active');
    document.body.style.overflow = 'hidden';

    content.innerHTML = '<div class="text-center py-12"><div class="inline-block w-12 h-12 border-4 border-blue-500 border-t-transparent rounded-full animate-spin"></div></div>';
    
    try {
        const [movieRes, videosRes] = await Promise.all([
            fetch(`${API_BASE}/movie/${movieId}?language=en-US`),
            fetch(`${API_BASE}/movie/${movieId}/videos?language=en-US`)
        ]);

        if (!movieRes.ok) throw new Error(`Movie fetch failed: HTTP ${movieRes.status}`);
        if (!videosRes.ok) throw new Error(`Videos fetch failed: HTTP ${videosRes.status}`);

        const movieData = await movieRes.json();
        const videosData = await videosRes.json();
        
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

        content.innerHTML = `
            <div class="relative">
                <button 
                    onclick="closeModal()"
                    class="absolute top-4 right-4 z-10 bg-black/50 hover:bg-black/70 rounded-full w-10 h-10 flex items-center justify-center text-2xl"
                >
                    ×
                </button>
                
                ${movieData.backdrop_path ? `
                    <img src="${IMG_ORIGINAL + movieData.backdrop_path}" alt="${title}" class="w-full h-64 object-cover rounded-t-lg"/>
                ` : ''}
                
                <div class="p-6">
                    <h2 class="text-3xl font-bold mb-4">${title}</h2>
                    
                    <div class="flex flex-wrap gap-4 mb-4 text-sm text-gray-400">
                        <span>⭐ ${rating}/10</span>
                        <span>📅 ${releaseDate}</span>
                        <span>⏱️ ${runtime} min</span>
                    </div>
                    
                    <div class="flex flex-wrap gap-2 mb-4">
                        ${genres}
                    </div>
                    
                    <p class="text-gray-300 mb-6 leading-relaxed">${overview}</p>
                    
                    ${trailer ? `
                        <div class="mb-6">
                            <h3 class="text-xl font-bold mb-3">Watch Trailer</h3>
                            <div class="relative" style="padding-bottom: 56.25%;">
                                <iframe 
                                    class="absolute top-0 left-0 w-full h-full rounded-lg"
                                    src="https://www.youtube.com/embed/${escapeHTML(trailer.key)}" 
                                    style="border: none;"
                                    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" 
                                    allowfullscreen>
                                </iframe>
                            </div>
                        </div>
                    ` : ''}
                    
                    <div class="flex gap-4">
                        <button 
                            onclick="alert('For legal streaming, this would connect to a licensed streaming service. This is a demo showing UI only.')"
                            class="flex-1 bg-blue-600 hover:bg-blue-700 px-6 py-3 rounded-lg font-semibold transition"
                        >
                            ▶️ Stream Now
                        </button>
                        <button 
                            onclick="alert('For legal downloads, this would require: 1) Licensed content rights 2) Backend server 3) Payment system. This is a demo showing UI only.')"
                            class="flex-1 bg-green-600 hover:bg-green-700 px-6 py-3 rounded-lg font-semibold transition"
                        >
                            ⬇️ Download
                        </button>
                    </div>
                    
                    <p class="text-xs text-gray-500 mt-4 text-center">
                        Note: Actual streaming/downloading requires licensed content and backend infrastructure
                    </p>
                </div>
            </div>
        `;
    } catch (error) {
        content.innerHTML = '<p class="text-center py-12 text-gray-400">Failed to load movie details. Please try again.</p>';
        console.error('showMovieDetails error:', error);
    }
}

function closeModal() {
    document.getElementById('movieModal').classList.remove('active');
    document.body.style.overflow = '';
}

// Search functionality
let searchTimeout;
document.getElementById('searchInput').addEventListener('input', (e) => {
    clearTimeout(searchTimeout);
    const query = e.target.value.trim();
    
    if (query.length > 2) {
        searchTimeout = setTimeout(() => searchMovies(query), 500);
    } else if (query.length === 0) {
        loadMovies('popular');
    }
});

async function searchMovies(query, page = 1) {
    showLoading();

    currentQuery = query;
    currentPage = page;

    document.getElementById('categoryTitle').textContent = `Search Results for "${escapeHTML(query)}"`;
    
    if (page === 1) {
        document.getElementById('moviesGrid').innerHTML = '';
    }

    setActiveNav('');

    try {
        const response = await fetch(`${API_BASE}/search/movie?language=en-US&query=${encodeURIComponent(query)}&page=${page}`);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const data = await response.json();

        if (data.results && data.results.length > 0) {
            totalPages = data.total_pages;
            appendMovies(data.results);
            updateLoadMoreButton();
        } else if (page === 1) {
            document.getElementById('moviesGrid').innerHTML = '<p class="col-span-full text-center text-gray-400">No movies found for that search.</p>';
        }
    } catch (error) {
        if (page === 1) {
            document.getElementById('moviesGrid').innerHTML = '<p class="col-span-full text-center text-gray-400">Search failed. Please try again.</p>';
        }
        console.error('searchMovies error:', error);
    }
    
    hideLoading();
}

function showLoading() {
    document.getElementById('loadingSpinner').classList.remove('hidden');
}

function hideLoading() {
    document.getElementById('loadingSpinner').classList.add('hidden');
}

// Close modal when clicking outside
document.getElementById('movieModal').addEventListener('click', (e) => {
    if (e.target.id === 'movieModal') {
        closeModal();
    }
});

// Close modal on Escape key
document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
        const modal = document.getElementById('movieModal');
        if (modal.classList.contains('active')) {
            closeModal();
        }
    }
});
