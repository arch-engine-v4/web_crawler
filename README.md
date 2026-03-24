# Web Crawler

A production-quality web crawler built with Node.js that exposes **index** and **search** capabilities through an HTTP API and a polished web dashboard. Designed for large-scale single-machine crawling with back-pressure controls, persistent state, and resume-after-interruption support.

## Architecture

```
┌───────────────────────────────────────────────────────┐
│                   Web Dashboard                       │
│        (HTML/CSS/JS, auto-refresh every 2s)           │
└───────────────────┬───────────────────────────────────┘
                    │ HTTP
┌───────────────────▼───────────────────────────────────┐
│              API Server (node:http)                    │
│   POST /api/index  │  GET /api/search  │ GET /api/*   │
└────────┬───────────┴──────────┬────────┴──────────────┘
         │                      │
┌────────▼──────────┐  ┌───────▼─────────┐
│  Crawler Engine   │  │  Search Engine   │
│  - BFS traversal  │  │  - TF-IDF score  │
│  - Rate limiter   │  │  - Inverted idx  │
│  - Back-pressure  │  │  - Ranked output │
│  - robots.txt     │  │                  │
└────────┬──────────┘  └───────┬─────────┘
         │                      │
┌────────▼──────────────────────▼────────┐
│          SQLite (sql.js, WAL-like)      │
│  crawl_jobs │ pages │ queue │ page_terms │
└────────────────────────────────────────┘
```

## Quick Start

### Prerequisites
- **Node.js** ≥ 18.0.0
- **npm**

### Installation
```bash
git clone <repository-url>
cd web_crawler
npm install
```

### Run
```bash
npm start
```

Open **http://localhost:3000** in your browser.

## Features

### Core Capabilities

| Feature | Details |
|---|---|
| **Index** | BFS crawl from a URL to configurable depth (0–10) |
| **Search** | TF-IDF ranked search across all indexed pages |
| **Back-pressure** | Max queue depth (10K), per-domain rate limit (2 req/s), max concurrency (10) |
| **Persistence** | SQLite-backed queue and index — survives restarts |
| **robots.txt** | Fetches and respects per-domain `robots.txt` |
| **Deduplication** | URL normalization + DB unique index prevents duplicate crawls |

### API Endpoints

| Method | Path | Description |
|---|---|---|
| `POST` | `/api/index` | Start a crawl job `{ origin, depth }` |
| `GET` | `/api/search?q=` | Search indexed pages |
| `GET` | `/api/status` | System status (queue, fetches, rate limiter) |
| `GET` | `/api/jobs` | List all crawl jobs |
| `GET` | `/api/jobs/:id` | Get specific job details |
| `POST` | `/api/jobs/:id/pause` | Pause a running job |
| `POST` | `/api/jobs/:id/resume` | Resume a paused job |
| `POST` | `/api/jobs/:id/cancel` | Cancel a job |

### Web Dashboard

The dashboard provides:
- **Start Indexing** panel — URL input + depth selector
- **Search** panel — query input with ranked results table
- **System Status** bar — live queue depth, active fetches, processing count, rate limit
- **Jobs List** — all crawl jobs with progress bars, status badges, pause/resume/cancel
- Auto-refreshes every 2 seconds

## Design Decisions

### Why SQLite (sql.js)?
- Zero-infrastructure: single-file database, no external services needed
- Persistence: crawl state and index survive process restarts
- The system periodically flushes the in-memory database to disk (every 5s and every 50 pages)
- `sql.js` is a pure JavaScript SQLite implementation — no native build tools required

### How Search Works During Active Indexing
The search engine reads directly from the same SQLite database that the crawler writes to. Since `sql.js` runs in-process and we read committed state, search results update in real-time as the crawler indexes new pages. This is simple and correct for a single-machine system.

### Back-Pressure Mechanisms
Three independent controls prevent the crawler from overwhelming targets or the local machine:
1. **Queue depth limit** (10,000 URLs) — stops enqueuing when the frontier grows too large
2. **Per-domain rate limiter** — token-bucket algorithm limits to 2 requests/second per domain
3. **Max concurrency** (10 simultaneous fetches) — caps in-flight HTTP requests

### Resume After Interruption
On startup, the system:
1. Loads the existing SQLite database from disk
2. Resets any items stuck in `processing` state back to `pending`
3. Resumes the crawl loop if there are pending items

## Project Structure

```
web_crawler/
├── src/
│   ├── server.js          # HTTP API server (node:http)
│   ├── db.js              # SQLite persistence layer
│   ├── crawler.js         # BFS crawl engine with back-pressure
│   ├── search.js          # TF-IDF search engine
│   ├── fetcher.js         # Native HTTP/HTTPS fetcher
│   ├── rate-limiter.js    # Token-bucket rate limiter
│   └── text-processor.js  # Tokenization and term frequency
├── public/
│   ├── index.html         # Dashboard HTML
│   ├── styles.css         # Premium dark-mode styles
│   └── app.js             # Dashboard client JS
├── data/                  # SQLite database (auto-created)
├── package.json
├── product_prd.md         # Product requirements document
├── recommendation.md      # Production deployment recommendations
└── README.md              # This file
```

## Dependencies

Only **two** runtime dependencies (everything else uses native `node:*` modules):

| Package | Purpose | Why Not Native? |
|---|---|---|
| `sql.js` | Pure-JS SQLite | No built-in database in Node.js |
| `cheerio` | HTML parsing + link extraction | DOM parsing from scratch is impractical |

## License

MIT
