// src/text-processor.js — Tokenization, stop-word removal, and TF computation

/**
 * Common English stop words to exclude from indexing.
 * Keeps the inverted index lean and improves search relevance.
 */
const STOP_WORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'but', 'in', 'on', 'at', 'to', 'for',
  'of', 'with', 'by', 'from', 'as', 'is', 'was', 'are', 'were', 'be',
  'been', 'being', 'have', 'has', 'had', 'do', 'does', 'did', 'will',
  'would', 'could', 'should', 'may', 'might', 'shall', 'can', 'need',
  'must', 'it', 'its', 'i', 'me', 'my', 'we', 'our', 'you', 'your',
  'he', 'she', 'him', 'her', 'his', 'they', 'them', 'their', 'this',
  'that', 'these', 'those', 'what', 'which', 'who', 'whom', 'when',
  'where', 'why', 'how', 'not', 'no', 'nor', 'so', 'if', 'then',
  'than', 'too', 'very', 'just', 'about', 'above', 'after', 'again',
  'all', 'also', 'am', 'any', 'because', 'before', 'below', 'between',
  'both', 'each', 'few', 'further', 'get', 'got', 'here', 'into',
  'more', 'most', 'new', 'now', 'only', 'other', 'out', 'own', 'over',
  'same', 'some', 'such', 'there', 'through', 'under', 'until', 'up',
  'us', 'while', 'down', 'during', 'even', 'every', 'go', 'going',
]);

/**
 * Tokenize text into an array of normalized terms.
 * Lowercases, strips non-alphanumeric chars, and removes stop words.
 *
 * @param {string} text - Raw text to tokenize
 * @returns {string[]} - Array of cleaned tokens
 */
export function tokenize(text) {
  if (!text || typeof text !== 'string') return [];

  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')  // Replace non-alphanumeric with spaces
    .split(/\s+/)                   // Split on whitespace
    .filter(token =>
      token.length > 1 &&           // Minimum 2 chars
      token.length < 50 &&          // Not unreasonably long
      !STOP_WORDS.has(token) &&     // Not a stop word
      !/^\d+$/.test(token)          // Not pure numbers
    );
}

/**
 * Compute term frequencies (TF) for a document.
 * TF = (count of term in doc) / (total terms in doc)
 *
 * @param {string} text - Document text (title + body concatenated)
 * @returns {Object<string, number>} - Map of term → frequency
 */
export function computeTermFrequencies(text) {
  const tokens = tokenize(text);
  if (tokens.length === 0) return {};

  const counts = {};
  for (const token of tokens) {
    counts[token] = (counts[token] || 0) + 1;
  }

  const total = tokens.length;
  const frequencies = {};
  for (const [term, count] of Object.entries(counts)) {
    frequencies[term] = count / total;
  }
  return frequencies;
}

/**
 * Extract clean text content from HTML body, stripping tags
 * and excessive whitespace. Used as a fallback if cheerio
 * extraction needs a lightweight alternative.
 *
 * @param {string} html - Raw HTML string
 * @returns {string} - Plain text
 */
export function stripHtml(html) {
  if (!html) return '';
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, '')   // Remove scripts
    .replace(/<style[\s\S]*?<\/style>/gi, '')      // Remove styles
    .replace(/<[^>]+>/g, ' ')                       // Remove all tags
    .replace(/&[a-z]+;/gi, ' ')                     // Remove HTML entities
    .replace(/\s+/g, ' ')                           // Collapse whitespace
    .trim();
}
