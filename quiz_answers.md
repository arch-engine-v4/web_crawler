# Web Crawler Quiz — Answers

---

## 1. Crawled Data & GitHub

✅ Crawled data is available and uploaded to GitHub.  
Raw storage file: `data/storage/p.data`

---

## 2. Word That Appears on Multiple Different URLs

**Word chosen: `books`**

(Appears on 111 different URLs across two origins: `books.toscrape.com` and `quotes.toscrape.com`)

---

## 3. Three Entries from p.data

Each line format: `word url origin depth frequency`

**Entry 1:**
```
books https://books.toscrape.com/ https://books.toscrape.com/ 0 0.020618556701030927
```

**Entry 2:**
```
books https://quotes.toscrape.com/tag/books/page/1 https://quotes.toscrape.com/ 1 0.0748663101604278
```

**Entry 3:**
```
books https://books.toscrape.com/catalogue/category/books/art_25/index.html https://books.toscrape.com/ 1 0.03759398496240601
```

---

## 4. API Search

```
GET http://localhost:3600/search?query=books&sortBy=relevance
```

---

## 5. #1 Result's URL and Relevance Score

- **URL:** `https://books.toscrape.com/`
- **relevance_score:** `1000.206`

---

## 6. Manual Score Calculation

**Formula:** `score = (frequency × 10) + 1000 (exact match bonus) − (depth × 5)`

**Entry 1 score:**  
( 0.020618556701030927 × 10 ) + 1000 − ( 0 × 5 ) = 0.206 + 1000 − 0 = **1000.206**

**Entry 2 score:**  
( 0.0748663101604278 × 10 ) + 1000 − ( 1 × 5 ) = 0.749 + 1000 − 5 = **995.749**

**Entry 3 score:**  
( 0.03759398496240601 × 10 ) + 1000 − ( 1 × 5 ) = 0.376 + 1000 − 5 = **995.376**

---

## 7. Does the Highest Calculated Score Match the API's #1 Result?

**Yes** ✅

The highest manually calculated score is **Entry 1 = 1000.206** for `https://books.toscrape.com/` (depth 0, frequency 0.0206). This exactly matches the API's #1 result URL and relevance_score of **1000.206**.

---

## 8. How Could You Enhance the Process in a Chain-of-Thought Manner?

The current search scoring uses a simple linear formula: `(frequency × 10) + 1000 − (depth × 5)`. We can enhance this through a **Chain-of-Thought (CoT)** reasoning approach — breaking the scoring pipeline into explicit, sequential reasoning steps that each refine the result:

**Step 1 — Query Understanding:**  
Before searching, analyze the query intent. Is the user looking for a specific topic, a phrase, or a broad category? A CoT system would first classify the query type (e.g., informational, navigational) and adjust scoring weights accordingly.

**Step 2 — Multi-Factor Relevance:**  
Instead of a single formula, decompose scoring into independent signals, each with its own reasoning:
- **Term Frequency (TF):** How often does the word appear? (current: frequency × 10)
- **Inverse Document Frequency (IDF):** Is this a rare or common word? Rare words should score higher because they are more discriminating.
- **Page Depth Penalty:** Deeper pages are less authoritative. (current: depth × 5)
- **Exact Match Bonus:** The word appears exactly. (current: +1000)

**Step 3 — Context-Aware Boosting:**  
Apply reasoning about *where* the term appears: title matches should be worth more than body matches, URL-path matches even more. A CoT approach would reason: "The term 'books' appears in the page *title* AND *URL path*, so this page is likely highly relevant."

**Step 4 — Cross-Document Reasoning:**  
Consider how many total documents contain the term. If "books" appears on 111/150 crawled pages, its IDF is low (it's not discriminating). A CoT engine would reason: "This word is very common across the corpus, so I should reduce its weight relative to rarer query terms."

**Step 5 — Result Verification:**  
After ranking, a CoT process would sanity-check results: "The #1 result is the homepage at depth 0 — this makes sense because homepages are the most authoritative entry point."

This multi-step, explainable reasoning pipeline — where each step's output feeds the next — is exactly what Chain-of-Thought brings: **transparency, debuggability, and opportunities to improve each reasoning step independently**, rather than relying on a single opaque formula.
