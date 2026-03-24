// src/fetcher.js — HTTP/HTTPS fetcher using native Node.js modules
import http from 'node:http';
import https from 'node:https';
import { URL } from 'node:url';

const DEFAULT_TIMEOUT = 10_000; // 10 seconds
const MAX_REDIRECTS = 5;
const MAX_BODY_SIZE = 5 * 1024 * 1024; // 5MB max response body
const USER_AGENT = 'WebCrawler/1.0 (Educational Project)';

/**
 * Fetch a URL using native http/https modules.
 * Follows redirects (up to MAX_REDIRECTS), enforces timeout and max body size.
 *
 * @param {string} url - The URL to fetch
 * @param {object} options - Optional settings
 * @returns {Promise<{url: string, statusCode: number, headers: object, body: string}>}
 */
export function fetchUrl(url, options = {}) {
  const {
    timeout = DEFAULT_TIMEOUT,
    maxRedirects = MAX_REDIRECTS,
  } = options;

  return new Promise((resolve, reject) => {
    _fetch(url, timeout, maxRedirects, 0, resolve, reject);
  });
}

function _fetch(url, timeout, maxRedirects, redirectCount, resolve, reject) {
  let parsedUrl;
  try {
    parsedUrl = new URL(url);
  } catch {
    return reject(new Error(`Invalid URL: ${url}`));
  }

  // Only handle http and https
  if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
    return reject(new Error(`Unsupported protocol: ${parsedUrl.protocol}`));
  }

  const transport = parsedUrl.protocol === 'https:' ? https : http;

  const requestOptions = {
    hostname: parsedUrl.hostname,
    port: parsedUrl.port,
    path: parsedUrl.pathname + parsedUrl.search,
    method: 'GET',
    timeout,
    headers: {
      'User-Agent': USER_AGENT,
      'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'en-US,en;q=0.5',
    },
  };

  const req = transport.request(requestOptions, (res) => {
    // Handle redirects
    if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
      if (redirectCount >= maxRedirects) {
        return reject(new Error(`Too many redirects (max ${maxRedirects})`));
      }
      const redirectUrl = new URL(res.headers.location, url).toString();
      res.resume(); // Consume response body
      return _fetch(redirectUrl, timeout, maxRedirects, redirectCount + 1, resolve, reject);
    }

    // Collect response body
    const chunks = [];
    let totalSize = 0;

    res.on('data', (chunk) => {
      totalSize += chunk.length;
      if (totalSize > MAX_BODY_SIZE) {
        res.destroy();
        return reject(new Error(`Response too large (>${MAX_BODY_SIZE} bytes)`));
      }
      chunks.push(chunk);
    });

    res.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf-8');
      resolve({
        url: parsedUrl.toString(),
        statusCode: res.statusCode,
        headers: res.headers,
        body,
      });
    });

    res.on('error', reject);
  });

  req.on('timeout', () => {
    req.destroy();
    reject(new Error(`Request timed out after ${timeout}ms`));
  });

  req.on('error', reject);
  req.end();
}

/**
 * Fetch and parse robots.txt for a domain.
 * Returns a set of disallowed paths for our user agent.
 *
 * @param {string} domain - e.g. "https://example.com"
 * @returns {Promise<Set<string>>} - Set of disallowed path prefixes
 */
export async function fetchRobotsTxt(domain) {
  const disallowed = new Set();
  try {
    const robotsUrl = new URL('/robots.txt', domain).toString();
    const { body, statusCode } = await fetchUrl(robotsUrl, { timeout: 5000 });
    if (statusCode !== 200) return disallowed;

    let appliesToUs = false;
    for (const line of body.split('\n')) {
      const trimmed = line.trim();
      if (trimmed.startsWith('#') || trimmed === '') continue;

      const [directive, ...valueParts] = trimmed.split(':');
      const value = valueParts.join(':').trim();
      const dir = directive.trim().toLowerCase();

      if (dir === 'user-agent') {
        appliesToUs = value === '*' || value.toLowerCase().includes('webcrawler');
      } else if (dir === 'disallow' && appliesToUs && value) {
        disallowed.add(value);
      }
    }
  } catch {
    // robots.txt unavailable — allow all
  }
  return disallowed;
}
