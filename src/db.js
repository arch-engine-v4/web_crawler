// src/db.js — SQLite persistence layer using sql.js (pure JS)
import initSqlJs from 'sql.js';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DB_PATH = resolve(__dirname, '..', 'data', 'crawler.db');

let db = null;
let saveTimer = null;

/**
 * Initialize the SQLite database with schema.
 * Uses WAL-like behavior via periodic flushing to disk.
 */
export async function initDB() {
  const SQL = await initSqlJs();

  // Ensure data directory exists
  const dataDir = dirname(DB_PATH);
  if (!existsSync(dataDir)) {
    mkdirSync(dataDir, { recursive: true });
  }

  // Load existing database or create new
  if (existsSync(DB_PATH)) {
    const buffer = readFileSync(DB_PATH);
    db = new SQL.Database(buffer);
    console.log('[DB] Loaded existing database from disk');
  } else {
    db = new SQL.Database();
    console.log('[DB] Created new database');
  }

  // Create tables
  db.run(`
    CREATE TABLE IF NOT EXISTS crawl_jobs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      origin TEXT NOT NULL,
      max_depth INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'running',
      pages_found INTEGER NOT NULL DEFAULT 0,
      pages_crawled INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS pages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      url TEXT NOT NULL,
      job_id INTEGER NOT NULL,
      depth INTEGER NOT NULL,
      title TEXT,
      body_text TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (job_id) REFERENCES crawl_jobs(id),
      UNIQUE(url, job_id)
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS queue (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      url TEXT NOT NULL,
      job_id INTEGER NOT NULL,
      depth INTEGER NOT NULL,
      domain TEXT NOT NULL,
      priority INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(url, job_id)
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS page_terms (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      page_id INTEGER NOT NULL,
      term TEXT NOT NULL,
      frequency REAL NOT NULL,
      FOREIGN KEY (page_id) REFERENCES pages(id)
    )
  `);

  // Create indexes for query performance
  db.run(`CREATE INDEX IF NOT EXISTS idx_pages_url ON pages(url)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_pages_job ON pages(job_id)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_pages_status ON pages(status)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_queue_status ON queue(status)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_queue_job ON queue(job_id)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_page_terms_term ON page_terms(term)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_page_terms_page ON page_terms(page_id)`);

  // Periodic save to disk every 5 seconds
  saveTimer = setInterval(() => saveToDisk(), 5000);

  console.log('[DB] Schema initialized');
  return db;
}

/** Persist in-memory database to disk */
export function saveToDisk() {
  if (!db) return;
  try {
    const data = db.export();
    const buffer = Buffer.from(data);
    writeFileSync(DB_PATH, buffer);
  } catch (err) {
    console.error('[DB] Save error:', err.message);
  }
}

/** Get the database instance */
export function getDB() {
  if (!db) throw new Error('Database not initialized. Call initDB() first.');
  return db;
}

/** Graceful shutdown */
export function closeDB() {
  if (saveTimer) clearInterval(saveTimer);
  if (db) {
    saveToDisk();
    db.close();
    db = null;
    console.log('[DB] Closed');
  }
}

// ─── Crawl Jobs ─────────────────────────────────────────────

export function createJob(origin, maxDepth) {
  db.run(
    `INSERT INTO crawl_jobs (origin, max_depth) VALUES (?, ?)`,
    [origin, maxDepth]
  );
  const result = db.exec(`SELECT last_insert_rowid() as id`);
  return result[0].values[0][0];
}

export function getJob(id) {
  const result = db.exec(`SELECT * FROM crawl_jobs WHERE id = ?`, [id]);
  return resultToObject(result);
}

export function getAllJobs() {
  const result = db.exec(`SELECT * FROM crawl_jobs ORDER BY created_at DESC`);
  return resultToArray(result);
}

export function updateJobStatus(id, status) {
  db.run(
    `UPDATE crawl_jobs SET status = ?, updated_at = datetime('now') WHERE id = ?`,
    [status, id]
  );
}

export function updateJobProgress(id, pagesFound, pagesCrawled) {
  db.run(
    `UPDATE crawl_jobs SET pages_found = ?, pages_crawled = ?, updated_at = datetime('now') WHERE id = ?`,
    [pagesFound, pagesCrawled, id]
  );
}

// ─── Pages ──────────────────────────────────────────────────

export function insertPage(url, jobId, depth) {
  try {
    db.run(
      `INSERT OR IGNORE INTO pages (url, job_id, depth) VALUES (?, ?, ?)`,
      [url, jobId, depth]
    );
    const result = db.exec(
      `SELECT id FROM pages WHERE url = ? AND job_id = ?`,
      [url, jobId]
    );
    return result.length > 0 ? result[0].values[0][0] : null;
  } catch {
    return null; // duplicate
  }
}

export function updatePageContent(pageId, title, bodyText) {
  db.run(
    `UPDATE pages SET title = ?, body_text = ?, status = 'crawled' WHERE id = ?`,
    [title, bodyText, pageId]
  );
}

export function markPageFailed(pageId) {
  db.run(
    `UPDATE pages SET status = 'failed' WHERE id = ?`,
    [pageId]
  );
}

export function getPageCount(jobId) {
  const result = db.exec(
    `SELECT 
       COUNT(*) as total,
       SUM(CASE WHEN status = 'crawled' THEN 1 ELSE 0 END) as crawled,
       SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) as failed
     FROM pages WHERE job_id = ?`,
    [jobId]
  );
  if (result.length === 0) return { total: 0, crawled: 0, failed: 0 };
  const row = result[0].values[0];
  return { total: row[0], crawled: row[1] || 0, failed: row[2] || 0 };
}

export function isPageCrawled(url, jobId) {
  const result = db.exec(
    `SELECT 1 FROM pages WHERE url = ? AND job_id = ? AND status = 'crawled'`,
    [url, jobId]
  );
  return result.length > 0 && result[0].values.length > 0;
}

// ─── Queue ──────────────────────────────────────────────────

export function enqueue(url, jobId, depth, domain) {
  try {
    db.run(
      `INSERT OR IGNORE INTO queue (url, job_id, depth, domain, priority) VALUES (?, ?, ?, ?, ?)`,
      [url, jobId, depth, domain, depth] // priority = depth (lower = higher priority)
    );
    return true;
  } catch {
    return false; // duplicate
  }
}

export function dequeue(limit = 1) {
  const result = db.exec(
    `SELECT * FROM queue WHERE status = 'pending' ORDER BY priority ASC, id ASC LIMIT ?`,
    [limit]
  );
  const items = resultToArray(result);
  if (items.length > 0) {
    const ids = items.map(i => i.id).join(',');
    db.run(`UPDATE queue SET status = 'processing' WHERE id IN (${ids})`);
  }
  return items;
}

export function removeFromQueue(id) {
  db.run(`DELETE FROM queue WHERE id = ?`, [id]);
}

export function getQueueDepth(jobId = null) {
  let query = `SELECT COUNT(*) FROM queue WHERE status = 'pending'`;
  const params = [];
  if (jobId !== null) {
    query += ` AND job_id = ?`;
    params.push(jobId);
  }
  const result = db.exec(query, params);
  return result.length > 0 ? result[0].values[0][0] : 0;
}

export function getProcessingCount() {
  const result = db.exec(
    `SELECT COUNT(*) FROM queue WHERE status = 'processing'`
  );
  return result.length > 0 ? result[0].values[0][0] : 0;
}

export function clearJobQueue(jobId) {
  db.run(`DELETE FROM queue WHERE job_id = ?`, [jobId]);
}

export function resetProcessingToQueue() {
  // On restart, reset any items stuck in 'processing' back to 'pending'
  db.run(`UPDATE queue SET status = 'pending' WHERE status = 'processing'`);
}

// ─── Page Terms (Inverted Index) ────────────────────────────

export function insertTerms(pageId, terms) {
  for (const [term, frequency] of Object.entries(terms)) {
    db.run(
      `INSERT INTO page_terms (page_id, term, frequency) VALUES (?, ?, ?)`,
      [pageId, term, frequency]
    );
  }
}

export function getTotalPageCount() {
  const result = db.exec(
    `SELECT COUNT(*) FROM pages WHERE status = 'crawled'`
  );
  return result.length > 0 ? result[0].values[0][0] : 0;
}

export function searchTerms(terms) {
  if (terms.length === 0) return [];
  const placeholders = terms.map(() => '?').join(',');
  const result = db.exec(`
    SELECT 
      pt.page_id,
      pt.term,
      pt.frequency,
      p.url,
      p.title,
      p.depth,
      cj.origin,
      cj.max_depth
    FROM page_terms pt
    JOIN pages p ON pt.page_id = p.id
    JOIN crawl_jobs cj ON p.job_id = cj.id
    WHERE pt.term IN (${placeholders})
    AND p.status = 'crawled'
  `, terms);
  return resultToArray(result);
}

export function getTermDocumentCounts(terms) {
  if (terms.length === 0) return {};
  const placeholders = terms.map(() => '?').join(',');
  const result = db.exec(`
    SELECT term, COUNT(DISTINCT page_id) as doc_count
    FROM page_terms
    WHERE term IN (${placeholders})
    GROUP BY term
  `, terms);
  const counts = {};
  if (result.length > 0) {
    for (const row of result[0].values) {
      counts[row[0]] = row[1];
    }
  }
  return counts;
}

// ─── Helpers ────────────────────────────────────────────────

function resultToObject(result) {
  if (result.length === 0 || result[0].values.length === 0) return null;
  const cols = result[0].columns;
  const vals = result[0].values[0];
  const obj = {};
  cols.forEach((col, i) => { obj[col] = vals[i]; });
  return obj;
}

function resultToArray(result) {
  if (result.length === 0) return [];
  const cols = result[0].columns;
  return result[0].values.map(vals => {
    const obj = {};
    cols.forEach((col, i) => { obj[col] = vals[i]; });
    return obj;
  });
}
