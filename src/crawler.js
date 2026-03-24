// src/crawler.js — Core crawling engine with BFS, back-pressure, and persistence
import * as cheerio from 'cheerio';
import { URL } from 'node:url';
import { fetchUrl, fetchRobotsTxt } from './fetcher.js';
import { RateLimiter } from './rate-limiter.js';
import { computeTermFrequencies } from './text-processor.js';
import {
  createJob, updateJobStatus, updateJobProgress,
  insertPage, updatePageContent, markPageFailed,
  enqueue, dequeue, removeFromQueue, getQueueDepth,
  getProcessingCount, getPageCount, insertTerms,
  isPageCrawled, resetProcessingToQueue, clearJobQueue, getDB, saveToDisk
} from './db.js';

// ─── Configuration ──────────────────────────────────────────

const CONFIG = {
  maxConcurrency: 10,        // Max simultaneous fetches
  maxQueueDepth: 10_000,     // Back-pressure: max items in queue
  tokensPerSecond: 2,        // Per-domain rate limit
  maxBurst: 5,               // Token bucket burst capacity
  fetchTimeout: 10_000,      // 10s per-request timeout
  saveInterval: 50,          // Save DB to disk every N pages crawled
};

// ─── Crawler State ──────────────────────────────────────────

const rateLimiter = new RateLimiter(CONFIG.tokensPerSecond, CONFIG.maxBurst);
const robotsCache = new Map();   // domain → Set<disallowedPaths>
let activeFetches = 0;
let isRunning = false;
let crawlLoop = null;
let totalCrawledSinceLastSave = 0;

// ─── Public API ─────────────────────────────────────────────

/**
 * Start a new crawl job.
 * @param {string} origin - Starting URL
 * @param {number} maxDepth - Maximum crawl depth (hops from origin)
 * @returns {number} - Job ID
 */
export function startCrawl(origin, maxDepth) {
  // Normalize URL
  let normalizedOrigin;
  try {
    normalizedOrigin = normalizeUrl(origin);
  } catch {
    throw new Error(`Invalid URL: ${origin}`);
  }

  const jobId = createJob(normalizedOrigin, maxDepth);
  const domain = extractDomain(normalizedOrigin);

  // Seed the queue with the origin URL
  enqueue(normalizedOrigin, jobId, 0, domain);
  insertPage(normalizedOrigin, jobId, 0);

  console.log(`[Crawler] Job #${jobId} started: ${normalizedOrigin} (depth: ${maxDepth})`);

  // Start the crawl loop if not already running
  if (!isRunning) {
    startCrawlLoop();
  }

  return jobId;
}

/**
 * Resume crawls on startup (for pending queue items from previous session).
 */
export function resumeCrawls() {
  resetProcessingToQueue();
  const pendingCount = getQueueDepth();
  if (pendingCount > 0) {
    console.log(`[Crawler] Resuming with ${pendingCount} pending URLs in queue`);
    startCrawlLoop();
  }
}

/**
 * Pause a specific crawl job.
 */
export function pauseJob(jobId) {
  updateJobStatus(jobId, 'paused');
  console.log(`[Crawler] Job #${jobId} paused`);
}

/**
 * Resume a paused crawl job.
 */
export function resumeJob(jobId) {
  updateJobStatus(jobId, 'running');
  console.log(`[Crawler] Job #${jobId} resumed`);
  if (!isRunning) {
    startCrawlLoop();
  }
}

/**
 * Cancel a crawl job and clear its queue.
 */
export function cancelJob(jobId) {
  updateJobStatus(jobId, 'cancelled');
  clearJobQueue(jobId);
  console.log(`[Crawler] Job #${jobId} cancelled`);
}

/**
 * Get current system stats for monitoring.
 */
export function getSystemStats() {
  return {
    isRunning,
    activeFetches,
    maxConcurrency: CONFIG.maxConcurrency,
    queueDepth: getQueueDepth(),
    processingCount: getProcessingCount(),
    maxQueueDepth: CONFIG.maxQueueDepth,
    rateLimiter: rateLimiter.getStats(),
    config: { ...CONFIG },
  };
}

/**
 * Graceful shutdown — stop the crawl loop.
 */
export function stopCrawler() {
  isRunning = false;
  if (crawlLoop) {
    clearTimeout(crawlLoop);
    crawlLoop = null;
  }
  console.log('[Crawler] Stopped');
}

// ─── Crawl Loop ─────────────────────────────────────────────

function startCrawlLoop() {
  isRunning = true;
  processTick();
}

function processTick() {
  if (!isRunning) return;

  // Dequeue items up to available concurrency slots
  const available = CONFIG.maxConcurrency - activeFetches;
  if (available <= 0) {
    crawlLoop = setTimeout(processTick, 100);
    return;
  }

  const items = dequeue(available);

  if (items.length === 0) {
    // Check if any fetches are still active
    if (activeFetches === 0) {
      // Check if queue is truly empty
      const remaining = getQueueDepth();
      if (remaining === 0) {
        finishCompletedJobs();
        isRunning = false;
        console.log('[Crawler] All jobs complete');
        return;
      }
    }
    crawlLoop = setTimeout(processTick, 200);
    return;
  }

  // Process each item asynchronously
  for (const item of items) {
    processQueueItem(item).catch(err => {
      console.error(`[Crawler] Error processing ${item.url}:`, err.message);
    });
  }

  // Continue the loop
  crawlLoop = setTimeout(processTick, 50);
}

async function processQueueItem(item) {
  const { id, url, job_id: jobId, depth, domain } = item;
  activeFetches++;

  try {
    // Check if already crawled (dedup)
    if (isPageCrawled(url, jobId)) {
      removeFromQueue(id);
      return;
    }

    // Check job status (might be paused or cancelled)
    const db = getDB();
    const jobResult = db.exec(`SELECT status FROM crawl_jobs WHERE id = ?`, [jobId]);
    if (jobResult.length > 0) {
      const jobStatus = jobResult[0].values[0][0];
      if (jobStatus === 'paused') {
        // Put back in queue
        db.run(`UPDATE queue SET status = 'pending' WHERE id = ?`, [id]);
        return;
      }
      if (jobStatus === 'cancelled') {
        removeFromQueue(id);
        return;
      }
    }

    // Rate limit per domain
    await rateLimiter.acquire(domain);

    // Check robots.txt
    if (!(await isAllowedByRobots(url, domain))) {
      removeFromQueue(id);
      markPageFailed(getOrInsertPageId(url, jobId, depth));
      return;
    }

    // Fetch the page
    const response = await fetchUrl(url, { timeout: CONFIG.fetchTimeout });

    if (response.statusCode !== 200) {
      removeFromQueue(id);
      markPageFailed(getOrInsertPageId(url, jobId, depth));
      return;
    }

    // Only process HTML content
    const contentType = response.headers['content-type'] || '';
    if (!contentType.includes('text/html') && !contentType.includes('application/xhtml')) {
      removeFromQueue(id);
      return;
    }

    // Parse HTML
    const $ = cheerio.load(response.body);

    // Extract title and text content
    const title = $('title').first().text().trim() || '';
    // Remove script and style elements before extracting text
    $('script, style, nav, footer, header').remove();
    const bodyText = $('body').text().replace(/\s+/g, ' ').trim().substring(0, 10_000);

    // Store page content
    const pageId = getOrInsertPageId(url, jobId, depth);
    if (pageId) {
      updatePageContent(pageId, title, bodyText);

      // Build inverted index: index title with higher weight
      const textToIndex = (title + ' ' + title + ' ' + title + ' ' + bodyText); // Title gets 3x weight
      const termFreqs = computeTermFrequencies(textToIndex);
      insertTerms(pageId, termFreqs);
    }

    // Get the job's max depth
    const jobInfo = db.exec(`SELECT max_depth FROM crawl_jobs WHERE id = ?`, [jobId]);
    const maxDepth = jobInfo.length > 0 ? jobInfo[0].values[0][0] : 0;

    // Extract and enqueue links (if within depth limit)
    if (depth < maxDepth) {
      const links = extractLinks($, url);
      const currentQueueDepth = getQueueDepth();

      for (const link of links) {
        // Back-pressure check
        if (currentQueueDepth + links.length > CONFIG.maxQueueDepth) {
          console.log(`[Crawler] Queue depth limit reached (${CONFIG.maxQueueDepth}), skipping further links`);
          break;
        }

        const linkDomain = extractDomain(link);
        enqueue(link, jobId, depth + 1, linkDomain);
        insertPage(link, jobId, depth + 1);
      }
    }

    // Update job progress
    const counts = getPageCount(jobId);
    updateJobProgress(jobId, counts.total, counts.crawled);

    // Periodic save to disk
    totalCrawledSinceLastSave++;
    if (totalCrawledSinceLastSave >= CONFIG.saveInterval) {
      saveToDisk();
      totalCrawledSinceLastSave = 0;
    }

    removeFromQueue(id);
  } catch (err) {
    console.error(`[Crawler] Failed to fetch ${url}:`, err.message);
    removeFromQueue(id);
    const pageId = getOrInsertPageId(url, jobId, depth);
    if (pageId) markPageFailed(pageId);
  } finally {
    activeFetches--;
  }
}

// ─── Helpers ────────────────────────────────────────────────

function getOrInsertPageId(url, jobId, depth) {
  return insertPage(url, jobId, depth);
}

function finishCompletedJobs() {
  const db = getDB();
  db.run(`
    UPDATE crawl_jobs SET status = 'completed', updated_at = datetime('now')
    WHERE status = 'running'
    AND id NOT IN (SELECT DISTINCT job_id FROM queue WHERE status IN ('pending', 'processing'))
  `);
  saveToDisk();
}

/**
 * Normalize a URL: lowercase scheme + host, remove fragment, trailing slash.
 */
export function normalizeUrl(urlStr) {
  const u = new URL(urlStr);
  // Only crawl http/https
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw new Error(`Unsupported protocol: ${u.protocol}`);
  }
  // Remove fragment
  u.hash = '';
  // Remove trailing slash from path (except root)
  if (u.pathname.length > 1 && u.pathname.endsWith('/')) {
    u.pathname = u.pathname.slice(0, -1);
  }
  return u.toString();
}

/**
 * Extract the domain (origin) from a URL.
 */
function extractDomain(urlStr) {
  try {
    return new URL(urlStr).origin;
  } catch {
    return urlStr;
  }
}

/**
 * Extract all valid, absolute links from a parsed HTML document.
 */
function extractLinks($, baseUrl) {
  const links = new Set();
  $('a[href]').each((_, el) => {
    const href = $(el).attr('href');
    if (!href) return;
    // Skip non-http links
    if (href.startsWith('javascript:') || href.startsWith('mailto:') ||
        href.startsWith('tel:') || href.startsWith('#') ||
        href.startsWith('data:')) return;

    try {
      const resolved = new URL(href, baseUrl);
      // Only http/https
      if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') return;
      resolved.hash = '';
      // Normalize trailing slash
      if (resolved.pathname.length > 1 && resolved.pathname.endsWith('/')) {
        resolved.pathname = resolved.pathname.slice(0, -1);
      }
      links.add(resolved.toString());
    } catch {
      // Invalid URL — skip
    }
  });
  return [...links];
}

/**
 * Check if a URL is allowed by robots.txt.
 */
async function isAllowedByRobots(url, domain) {
  if (!robotsCache.has(domain)) {
    const disallowed = await fetchRobotsTxt(domain);
    robotsCache.set(domain, disallowed);
  }
  const disallowed = robotsCache.get(domain);
  const parsedUrl = new URL(url);
  for (const path of disallowed) {
    if (parsedUrl.pathname.startsWith(path)) {
      return false;
    }
  }
  return true;
}
