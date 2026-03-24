// src/server.js — HTTP API server using native node:http
import http from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { resolve, extname, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execSync } from 'node:child_process';
import { initDB, closeDB, getAllJobs, getJob, getPageCount, getQueueDepth } from './db.js';
import { startCrawl, resumeCrawls, pauseJob, resumeJob, cancelJob, getSystemStats, stopCrawler } from './crawler.js';
import { search } from './search.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = resolve(__dirname, '..', 'public');
const PORT = process.env.PORT || 3600;

/**
 * Kill any existing process using the target port.
 * Works on Windows, macOS, and Linux.
 */
function killProcessOnPort(port) {
  try {
    if (process.platform === 'win32') {
      const result = execSync(`netstat -ano | findstr :${port} | findstr LISTENING`, { encoding: 'utf-8' });
      const lines = result.trim().split('\n');
      const pids = new Set();
      for (const line of lines) {
        const parts = line.trim().split(/\s+/);
        const pid = parts[parts.length - 1];
        if (pid && pid !== '0' && pid !== String(process.pid)) pids.add(pid);
      }
      for (const pid of pids) {
        try { execSync(`taskkill /PID ${pid} /F`, { stdio: 'ignore' }); } catch {}
      }
    } else {
      execSync(`lsof -ti:${port} | xargs kill -9 2>/dev/null || true`, { stdio: 'ignore' });
    }
    console.log(`[Server] Killed previous process on port ${port}`);
    return true;
  } catch {
    return false;
  }
}

// MIME types for static file serving
const MIME_TYPES = {
  '.html': 'text/html',
  '.css': 'text/css',
  '.js': 'application/javascript',
  '.json': 'application/json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

/**
 * Parse JSON request body.
 */
function parseBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      if (!body) return resolve({});
      try {
        resolve(JSON.parse(body));
      } catch (e) {
        reject(new Error('Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

/**
 * Send JSON response.
 */
function sendJson(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
  });
  res.end(JSON.stringify(data));
}

/**
 * Serve a static file from the public directory.
 */
function serveStatic(res, urlPath) {
  // Default to index.html
  if (urlPath === '/' || urlPath === '') urlPath = '/index.html';

  const filePath = resolve(PUBLIC_DIR, urlPath.slice(1));

  // Security: prevent path traversal
  if (!filePath.startsWith(PUBLIC_DIR)) {
    sendJson(res, 403, { error: 'Forbidden' });
    return;
  }

  if (!existsSync(filePath)) {
    // SPA fallback — serve index.html for any unmatched route
    const indexPath = resolve(PUBLIC_DIR, 'index.html');
    if (existsSync(indexPath)) {
      const content = readFileSync(indexPath, 'utf-8');
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end(content);
    } else {
      sendJson(res, 404, { error: 'Not found' });
    }
    return;
  }

  const ext = extname(filePath);
  const mimeType = MIME_TYPES[ext] || 'application/octet-stream';
  const content = readFileSync(filePath);
  res.writeHead(200, { 'Content-Type': mimeType });
  res.end(content);
}

/**
 * Route handler.
 */
async function handleRequest(req, res) {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  const path = url.pathname;
  const method = req.method;

  // CORS preflight
  if (method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    });
    res.end();
    return;
  }

  try {
    // ── API Routes ──────────────────────────────────────

    // POST /api/index — Start a new crawl job
    if (method === 'POST' && path === '/api/index') {
      const body = await parseBody(req);
      const { origin, depth } = body;

      if (!origin || typeof origin !== 'string') {
        return sendJson(res, 400, { error: 'Missing required field: origin (URL string)' });
      }

      const maxDepth = parseInt(depth, 10);
      if (isNaN(maxDepth) || maxDepth < 0 || maxDepth > 10) {
        return sendJson(res, 400, { error: 'depth must be an integer between 0 and 10' });
      }

      const jobId = startCrawl(origin, maxDepth);
      return sendJson(res, 201, {
        job_id: jobId,
        message: `Crawl job #${jobId} started`,
        origin,
        depth: maxDepth,
      });
    }

    // GET /api/search?q=... — Search indexed pages
    if (method === 'GET' && path === '/api/search') {
      const query = url.searchParams.get('q') || '';
      const limit = parseInt(url.searchParams.get('limit') || '50', 10);

      if (!query.trim()) {
        return sendJson(res, 400, { error: 'Missing required query parameter: q' });
      }

      const results = search(query, limit);
      return sendJson(res, 200, {
        query,
        total: results.length,
        results,
      });
    }

    // GET /search?query=...&sortBy=relevance — Quiz-compatible search endpoint
    if (method === 'GET' && path === '/search') {
      const query = url.searchParams.get('query') || '';
      const sortBy = url.searchParams.get('sortBy') || 'relevance';
      const limit = parseInt(url.searchParams.get('limit') || '50', 10);

      if (!query.trim()) {
        return sendJson(res, 400, { error: 'Missing required query parameter: query' });
      }

      // Use the quiz scoring formula: score = (frequency x 10) + 1000 - (depth x 5)
      const { tokenize } = await import('./text-processor.js');
      const { searchTerms } = await import('./db.js');
      const queryTerms = tokenize(query);
      if (queryTerms.length === 0) {
        return sendJson(res, 200, { query, total: 0, results: [] });
      }

      const matches = searchTerms(queryTerms);
      // Group by page and compute quiz-formula score
      const pageScores = new Map();
      for (const match of matches) {
        const pageId = match.page_id;
        const isExact = queryTerms.includes(match.term);
        const quizScore = (match.frequency * 10) + (isExact ? 1000 : 0) - (match.depth * 5);

        if (!pageScores.has(pageId)) {
          pageScores.set(pageId, {
            url: match.url,
            origin_url: match.origin,
            depth: match.depth,
            title: match.title || '',
            relevance_score: 0,
            frequency: 0,
            matched_terms: [],
          });
        }
        const entry = pageScores.get(pageId);
        entry.relevance_score += quizScore;
        entry.frequency += match.frequency;
        entry.matched_terms.push(match.term);
      }

      let results = [...pageScores.values()];
      if (sortBy === 'relevance') {
        results.sort((a, b) => b.relevance_score - a.relevance_score);
      }
      results = results.slice(0, limit).map(r => ({
        ...r,
        relevance_score: Math.round(r.relevance_score * 1000) / 1000,
        frequency: Math.round(r.frequency * 1000000) / 1000000,
      }));

      return sendJson(res, 200, {
        query,
        sortBy,
        total: results.length,
        results,
      });
    }

    // GET /api/status — System status
    if (method === 'GET' && path === '/api/status') {
      const stats = getSystemStats();
      return sendJson(res, 200, stats);
    }

    // GET /api/jobs — List all crawl jobs
    if (method === 'GET' && path === '/api/jobs') {
      const jobs = getAllJobs();
      // Enrich with queue depth info
      const enriched = jobs.map(job => ({
        ...job,
        queue_depth: getQueueDepth(job.id),
      }));
      return sendJson(res, 200, { jobs: enriched });
    }

    // GET /api/jobs/:id — Get a specific job
    if (method === 'GET' && path.match(/^\/api\/jobs\/\d+$/)) {
      const id = parseInt(path.split('/').pop(), 10);
      const job = getJob(id);
      if (!job) return sendJson(res, 404, { error: 'Job not found' });
      job.queue_depth = getQueueDepth(id);
      job.page_counts = getPageCount(id);
      return sendJson(res, 200, job);
    }

    // POST /api/jobs/:id/pause — Pause a job
    if (method === 'POST' && path.match(/^\/api\/jobs\/\d+\/pause$/)) {
      const id = parseInt(path.split('/')[3], 10);
      pauseJob(id);
      return sendJson(res, 200, { message: `Job #${id} paused` });
    }

    // POST /api/jobs/:id/resume — Resume a job
    if (method === 'POST' && path.match(/^\/api\/jobs\/\d+\/resume$/)) {
      const id = parseInt(path.split('/')[3], 10);
      resumeJob(id);
      return sendJson(res, 200, { message: `Job #${id} resumed` });
    }

    // POST /api/jobs/:id/cancel — Cancel a job
    if (method === 'POST' && path.match(/^\/api\/jobs\/\d+\/cancel$/)) {
      const id = parseInt(path.split('/')[3], 10);
      cancelJob(id);
      return sendJson(res, 200, { message: `Job #${id} cancelled` });
    }

    // ── Static Files ────────────────────────────────────
    if (method === 'GET') {
      return serveStatic(res, path);
    }

    // ── 404 ─────────────────────────────────────────────
    sendJson(res, 404, { error: 'Not found' });

  } catch (err) {
    console.error('[Server] Error:', err);
    sendJson(res, 500, { error: err.message || 'Internal server error' });
  }
}

// ─── Server Bootstrap ───────────────────────────────────────

async function main() {
  console.log('═══════════════════════════════════════');
  console.log('  Web Crawler — Starting Up');
  console.log('═══════════════════════════════════════');

  // Initialize database
  await initDB();

  // Resume any pending crawls from previous session
  resumeCrawls();

  // Create HTTP server
  const server = http.createServer(handleRequest);

  // Handle port-in-use: kill old process and retry
  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      console.log(`\n[Server] Port ${PORT} is already in use. Killing old process...`);
      if (killProcessOnPort(PORT)) {
        setTimeout(() => {
          console.log('[Server] Retrying...');
          server.listen(PORT);
        }, 1500);
      } else {
        console.error(`[Server] Could not free port ${PORT}. Try: npx kill-port ${PORT}`);
        process.exit(1);
      }
    } else {
      console.error('[Server] Error:', err);
      process.exit(1);
    }
  });

  server.listen(PORT, () => {
    console.log(`\n  🌐 Dashboard: http://localhost:${PORT}`);
    console.log(`  📡 API:       http://localhost:${PORT}/api`);
    console.log(`\n  API Endpoints:`);
    console.log(`    POST /api/index      — Start crawling`);
    console.log(`    GET  /api/search?q=  — Search pages`);
    console.log(`    GET  /api/status     — System status`);
    console.log(`    GET  /api/jobs       — List all jobs`);
    console.log('═══════════════════════════════════════\n');
  });

  // Graceful shutdown
  const shutdown = () => {
    console.log('\n[Server] Shutting down gracefully...');
    stopCrawler();
    closeDB();
    server.close(() => {
      console.log('[Server] Done');
      process.exit(0);
    });
    // Force exit after 5 seconds
    setTimeout(() => process.exit(0), 5000);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch(err => {
  console.error('Fatal error:', err);
  process.exit(1);
});
