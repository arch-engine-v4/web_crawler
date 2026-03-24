// scripts/export-pdata.js — Export inverted index to data/storage/p.data
// Format: word url origin depth frequency (one entry per line)
import initSqlJs from 'sql.js';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DB_PATH = resolve(__dirname, '..', 'data', 'crawler.db');
const OUTPUT_DIR = resolve(__dirname, '..', 'data', 'storage');
const OUTPUT_PATH = resolve(OUTPUT_DIR, 'p.data');

async function main() {
  if (!existsSync(DB_PATH)) {
    console.error('Database not found at:', DB_PATH);
    process.exit(1);
  }

  const SQL = await initSqlJs();
  const buffer = readFileSync(DB_PATH);
  const db = new SQL.Database(buffer);

  // Query all page_terms joined with pages and crawl_jobs
  const result = db.exec(`
    SELECT 
      pt.term,
      p.url,
      cj.origin,
      p.depth,
      pt.frequency
    FROM page_terms pt
    JOIN pages p ON pt.page_id = p.id
    JOIN crawl_jobs cj ON p.job_id = cj.id
    WHERE p.status = 'crawled'
    ORDER BY pt.term, p.url
  `);

  if (result.length === 0) {
    console.log('No data found in database.');
    process.exit(0);
  }

  // Ensure output directory exists
  if (!existsSync(OUTPUT_DIR)) {
    mkdirSync(OUTPUT_DIR, { recursive: true });
  }

  // Write each row as: word url origin depth frequency
  const lines = result[0].values.map(row => {
    const [term, url, origin, depth, frequency] = row;
    return `${term} ${url} ${origin} ${depth} ${frequency}`;
  });

  writeFileSync(OUTPUT_PATH, lines.join('\n'), 'utf-8');
  console.log(`Exported ${lines.length} entries to ${OUTPUT_PATH}`);

  // Also print summary stats
  const termCounts = {};
  for (const row of result[0].values) {
    const term = row[0];
    const url = row[1];
    if (!termCounts[term]) termCounts[term] = new Set();
    termCounts[term].add(url);
  }

  // Find words that appear on multiple URLs
  console.log('\n--- Words appearing on 3+ different URLs ---');
  const multiUrlWords = Object.entries(termCounts)
    .filter(([, urls]) => urls.size >= 3)
    .sort((a, b) => b[1].size - a[1].size)
    .slice(0, 30);

  for (const [term, urls] of multiUrlWords) {
    console.log(`  ${term}: ${urls.size} URLs`);
  }

  db.close();
}

main().catch(err => {
  console.error('Error:', err);
  process.exit(1);
});
