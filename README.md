# 0xPamFlix

A fully-featured movie and TV show discovery app built with vanilla HTML, CSS, and JavaScript — deployed on Netlify with a serverless API proxy to keep your TMDB key secret.

---

## Table of Contents

1. [Overview](#overview)
2. [Live Features](#live-features)
3. [Tech Stack](#tech-stack)
4. [Project Structure](#project-structure)
5. [Getting Started](#getting-started)
6. [Environment Variables](#environment-variables)
7. [Architecture](#architecture)
8. [API Reference](#api-reference)
9. [Feature Deep-Dives](#feature-deep-dives)
10. [Deployment](#deployment)
11. [Known Limitations](#known-limitations)
12. [Roadmap](#roadmap)

---

## Overview

0xPamFlix is a client-side movie and TV show browser powered by [The Movie Database (TMDB)](https://www.themoviedb.org/). It lets users discover content by category, filter by genre, search across movies and TV shows simultaneously, manage a personal watchlist, and find out where to stream each title legally — all without a backend database or authentication system.

The TMDB API key is never exposed to the browser. All requests are proxied through a Netlify serverless function that injects the key server-side.

---

## Live Features

### Browse & Discover
- **Category navigation** — Popular, Top Rated, Now Playing, Upcoming (Movies) + Popular TV Shows
- **Genre filter bar** — Filter any category by genre using pill buttons
- **Sort bar** — Within a genre view, sort by Most Popular, Highest Rated, Newest First, or Title A–Z
- **Infinite scroll** — New pages load automatically as you scroll, powered by `IntersectionObserver`
- **Skeleton loading cards** — Animated shimmer placeholders while content fetches

### Search
- **Multi-search** — Searches both movies and TV shows simultaneously via `/search/multi`
- **Debounced input** — API calls are held back 500ms after the user stops typing to avoid excess requests
- **Live results** — Grid updates in place without a page reload

### Movie / TV Show Detail Modal
Clicking any card opens a rich detail panel with:
- **Backdrop image** — Wide-format hero image from TMDB
- **Metadata** — Rating badge (colour-coded green/amber/red), release date, runtime, media type badge
- **Genre tags** — Clickable label pills
- **Overview** — Full plot summary
- **Where to Watch** — Streaming, rental, and purchase provider logos pulled from TMDB's JustWatch dataset, region-detected from your browser locale
- **Cast row** — Top 10 billed actors with circular avatar photos and character names, horizontally scrollable
- **YouTube Trailer** — Embedded in-page if available
- **More Like This** — Up to 12 similar titles as scrollable poster thumbnails; clicking any opens that title's detail

### Watchlist
- **Heart toggle** — Add/remove any card or modal to a personal watchlist with the ❤️ button
- **Persistent storage** — Saved to `localStorage`; survives page refreshes and browser restarts
- **Badge count** — Live counter on the Watchlist nav button on both desktop and mobile
- **Dedicated view** — Clicking Watchlist shows a grid of saved titles with an empty-state illustration

### URL / Deep Links
- **Shareable modal URLs** — Opening a detail modal updates the URL hash (e.g. `#movie/550`, `#tv/1396`)
- **Direct links** — Visiting a URL with a valid hash auto-opens the corresponding modal
- **Browser back button** — Closing the modal via Escape or the × button clears the hash; pressing back from the hash state closes the modal

### UX & Polish
- **Dark / Light mode** — Toggle persisted to `localStorage`; defaults to dark
- **Toast notifications** — Slide-in confirmation on every watchlist add/remove
- **Back-to-top button** — Appears after scrolling 400 px; smooth-scrolls to the top
- **Error retry** — On any failed fetch, a styled error card with a ↻ Try Again button re-attempts the exact same request
- **Client-side response cache** — 5-minute in-memory TTL cache prevents duplicate API calls within the same session
- **XSS protection** — All user-facing strings are escaped through a single-pass `escapeHTML()` before being injected into the DOM

---

## Tech Stack

| Layer | Technology |
|---|---|
| Markup | HTML5 (semantic) |
| Styling | Vanilla CSS + Tailwind CDN (utility classes) |
| Logic | Vanilla JavaScript (ES2022, no bundler) |
| Serverless proxy | Netlify Functions (Node.js) |
| Hosting | Netlify (static site + functions) |
| Data | TMDB API v3 |
| Streaming info | JustWatch via TMDB `/watch/providers` |
| Trailer embeds | YouTube iframe API |

No build step, no npm, no framework dependencies. The entire frontend is three files.

---

## Project Structure

```
0xPamFlix/
├── index.html                  # Single-page shell — all structure, no inline logic
├── style.css                   # All styles, theming, and animations
├── script.js                   # All client-side logic (~820 lines)
│
├── netlify/
│   └── functions/
│       └── tmdb.js             # Serverless proxy — injects TMDB_API_KEY server-side
│
├── netlify.toml                # Netlify config — function directory + /api/tmdb/* redirect
├── .env                        # Local secrets (git-ignored)
├── .env.example                # Template for required environment variables
└── .gitignore                  # Excludes .env, .netlify/, node_modules/
```

---

## Getting Started

### Prerequisites
- [Node.js](https://nodejs.org/) v18 or later
- [Netlify CLI](https://docs.netlify.com/cli/get-started/) — `npm install -g netlify-cli`
- A free [TMDB API key](https://www.themoviedb.org/settings/api)

### 1 — Clone the repository

```bash
git clone https://github.com/yourname/0xPamFlix.git
cd 0xPamFlix
```

### 2 — Add your API key

Copy the example env file and fill in your key:

```bash
cp .env.example .env
```

Edit `.env`:

```env
TMDB_API_KEY=your_api_key_here
```

> ⚠️ Never commit `.env` — it is already listed in `.gitignore`.

### 3 — Start the local dev server

```bash
netlify dev
```

Netlify CLI will:
- Load `.env` and inject `TMDB_API_KEY` into the function environment
- Serve static files (HTML/CSS/JS)
- Run the serverless function locally
- Apply the `/api/tmdb/*` redirect from `netlify.toml`

The app is available at **http://localhost:8888**

---

## Environment Variables

| Variable | Required | Description |
|---|---|---|
| `TMDB_API_KEY` | ✅ Yes | Your TMDB v3 API key. Set in `.env` locally; set in Netlify site settings for production. |

To set the key in Netlify for production:

```
Netlify Dashboard → Your Site → Site configuration → Environment variables → Add variable
```

---

## Architecture

### Request Flow

```
Browser                   Netlify CDN / Function        TMDB API
  │                              │                          │
  │  GET /api/tmdb/movie/popular │                          │
  │─────────────────────────────►│                          │
  │                              │  GET /3/movie/popular    │
  │                              │  ?api_key=SECRET         │
  │                              │─────────────────────────►│
  │                              │◄─────────────────────────│
  │◄─────────────────────────────│                          │
  │  JSON response (no key leak) │                          │
```

The browser **never sees** `TMDB_API_KEY`. The key is injected inside `netlify/functions/tmdb.js` at request time.

### Caching Strategy

Two layers of caching prevent redundant API calls:

1. **Netlify CDN (`Cache-Control`)** — The serverless function sets `s-maxage=300, max-age=300` on all responses, meaning the CDN caches responses for 5 minutes at the edge.
2. **Client-side in-memory cache** — `script.js` maintains a `Map` keyed by endpoint + page. Any identical request within 5 minutes is served from memory, skipping the network entirely.

### State Management

All application state lives in module-level variables:

```js
let currentCategory   = 'popular';    // active nav section
let lastRealCategory  = 'popular';    // last non-genre/search category
let currentGenreId    = null;         // active genre pill (null = All)
let currentQuery      = '';           // active search string
let currentPage       = 1;           // current pagination page
let totalPages        = 1;           // total pages from TMDB response
let isLoading         = false;        // fetch guard (prevents concurrent requests)
let currentMediaType  = 'movie';      // 'movie' | 'tv'
let currentSortBy     = 'popularity.desc'; // discover sort parameter
```

---

## API Reference

All requests go through the Netlify proxy at `/api/tmdb/*`. The proxy strips the prefix and forwards to `https://api.themoviedb.org/3/*`, appending `?api_key=...` automatically.

### Endpoints Used

| Endpoint | Used for |
|---|---|
| `GET /movie/popular` | Popular movies |
| `GET /movie/top_rated` | Top rated movies |
| `GET /movie/now_playing` | Now playing movies |
| `GET /movie/upcoming` | Upcoming movies |
| `GET /tv/popular` | Popular TV shows |
| `GET /tv/top_rated` | Top rated TV shows |
| `GET /tv/airing_today` | TV shows airing today |
| `GET /tv/on_the_air` | Currently airing TV shows |
| `GET /genre/movie/list` | Genre list for filter bar |
| `GET /discover/movie` | Genre-filtered movie results with sort |
| `GET /search/multi` | Combined movie + TV text search |
| `GET /movie/{id}` | Movie detail (title, overview, runtime…) |
| `GET /tv/{id}` | TV show detail |
| `GET /movie/{id}/videos` | YouTube trailers |
| `GET /tv/{id}/videos` | YouTube trailers |
| `GET /movie/{id}/credits` | Cast and crew |
| `GET /tv/{id}/credits` | Cast and crew |
| `GET /movie/{id}/similar` | Similar movie recommendations |
| `GET /tv/{id}/similar` | Similar TV show recommendations |
| `GET /movie/{id}/watch/providers` | JustWatch streaming/rental/purchase data |
| `GET /tv/{id}/watch/providers` | JustWatch streaming/rental/purchase data |

### Image Base URLs

| Constant | Value | Used for |
|---|---|---|
| `IMG_BASE` | `https://image.tmdb.org/t/p/w500` | Card posters |
| `IMG_W1280` | `https://image.tmdb.org/t/p/w1280` | Modal backdrop |
| `IMG_W185` | `https://image.tmdb.org/t/p/w185` | Cast avatars |
| `IMG_LOGO` | `https://image.tmdb.org/t/p/original` | Provider logos |

---

## Feature Deep-Dives

### Genre Filter + Sort Bar

The genre bar is populated on init from `/genre/movie/list`. Genre pill clicks call `/discover/movie?with_genres={id}&sort_by={sort}`. The sort bar is hidden by default and only becomes visible when a genre pill is active.

Clicking the **All** pill restores `lastRealCategory` (the last real TMDB category nav, not a genre or search state).

### Where to Watch

TMDB partners with JustWatch to expose streaming availability per region. The response is keyed by ISO 3166-1 alpha-2 country code:

```js
providersData.results['GB'] = {
  link: 'https://www.themoviedb.org/movie/550/watch?locale=GB',
  flatrate: [{ provider_name: 'Netflix', logo_path: '/...' }],
  rent: [...],
  buy: [...]
}
```

The `getUserRegion()` function extracts the country from `navigator.language` (e.g. `'en-GB'` → `'GB'`). If the user's region has no data, it falls back to `'US'`. All provider logos link to the TMDB JustWatch page.

### Shareable URLs

Hash routing uses `history.replaceState` (not `pushState`) to update the URL without adding browser history entries, keeping the Back button behaviour intuitive.

| Event | URL change |
|---|---|
| Modal opens | `/#movie/550` or `/#tv/1396` |
| Modal closes | Hash cleared → `/` |
| Page loads with hash | `parseHash()` auto-opens modal |
| Browser back on hash | `hashchange` listener closes modal |

### Infinite Scroll

An `IntersectionObserver` watches a 1px sentinel `div` at the bottom of the grid. When it enters the viewport (with a 200px `rootMargin` look-ahead), `loadNextPage()` fires. A guard variable `isLoading` prevents concurrent page fetches.

The observer is created fresh on each category/genre/search load and torn down on any state-changing navigation (watchlist, new category, etc.).

---

## Deployment

### Deploy to Netlify (Recommended)

1. Push your code to a GitHub repository
2. Log in to [netlify.com](https://netlify.com) and click **Add new site → Import an existing project**
3. Connect your GitHub repo
4. Leave the build command empty (no build step needed)
5. Set publish directory to `/` (root)
6. Add `TMDB_API_KEY` under **Site configuration → Environment variables**
7. Click **Deploy site**

Netlify automatically detects `netlify.toml` and deploys the function from `netlify/functions/`.

### Manual Deploy via CLI

```bash
netlify deploy --prod
```

---

## Known Limitations

| Limitation | Detail |
|---|---|
| Genre bar is movies-only | TMDB has `/genre/tv/list` but TV genres aren't currently wired to the filter bar |
| Watchlist has no sort/filter | Items display in the order they were added with no controls |
| No user accounts | Watchlist is device-local via `localStorage` — not synced across devices |
| Provider data may lag | JustWatch data in TMDB can be a few days behind real availability |
| TV season details | Clicking a TV show shows series-level info only; no per-season/episode breakdown |

---

## Roadmap

| Feature | Priority |
|---|---|
| Keyboard focus trap in modal | Low — Accessibility: Tab key should cycle within the open modal |
| PWA / Offline support | Low — Service Worker + `manifest.json` for installability |
| TV genre filter | Medium — Wire genre bar to `/genre/tv/list` when TV mode is active |
| Watchlist sorting | Low — Add sort controls to the watchlist view |
| Season/episode detail | Low — Expand TV show modal to browse seasons and episodes |

---

## Credits

- Movie and TV data — [The Movie Database (TMDB)](https://www.themoviedb.org/)
- Streaming availability data — [JustWatch](https://www.justwatch.com/) via TMDB
- Hosting & serverless functions — [Netlify](https://www.netlify.com/)

> This product uses the TMDB API but is not endorsed or certified by TMDB.
