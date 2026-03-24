// public/app.js — Dashboard client-side application
// Manages UI state, API calls, auto-refresh, and interactive controls

(() => {
  'use strict';

  // ─── Configuration ──────────────────────────────────────
  const API_BASE = '';
  const REFRESH_INTERVAL = 2000; // 2 seconds

  // ─── DOM Elements ───────────────────────────────────────
  const $id = (id) => document.getElementById(id);

  const statusPill = $id('system-status-pill');
  const statusText = statusPill?.querySelector('.status-text');

  const statQueue = $id('stat-queue');
  const statQueueBar = $id('stat-queue-bar');
  const statFetches = $id('stat-fetches');
  const statProcessing = $id('stat-processing');
  const statRate = $id('stat-rate');

  const indexForm = $id('index-form');
  const indexUrl = $id('index-url');
  const indexDepth = $id('index-depth');
  const indexFeedback = $id('index-feedback');

  const searchForm = $id('search-form');
  const searchQuery = $id('search-query');
  const searchResults = $id('search-results');

  const jobsList = $id('jobs-list');
  const refreshJobsBtn = $id('refresh-jobs');

  // ─── API Helpers ────────────────────────────────────────

  async function apiGet(path) {
    const res = await fetch(`${API_BASE}${path}`);
    if (!res.ok) throw new Error(`API error: ${res.status}`);
    return res.json();
  }

  async function apiPost(path, body = {}) {
    const res = await fetch(`${API_BASE}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || `API error: ${res.status}`);
    }
    return res.json();
  }

  // ─── Index Form ─────────────────────────────────────────

  indexForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const url = indexUrl.value.trim();
    const depth = parseInt(indexDepth.value, 10);

    if (!url) return;

    setFeedback(indexFeedback, 'Starting crawl...', '');

    try {
      const data = await apiPost('/api/index', { origin: url, depth });
      setFeedback(indexFeedback, `✓ ${data.message}`, 'success');
      indexUrl.value = '';
      // Refresh immediately
      refreshStatus();
      refreshJobs();
    } catch (err) {
      setFeedback(indexFeedback, `✗ ${err.message}`, 'error');
    }
  });

  // ─── Search Form ────────────────────────────────────────

  searchForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const query = searchQuery.value.trim();
    if (!query) return;

    searchResults.innerHTML = '<div class="loading-overlay"><span class="spinner"></span> Searching...</div>';

    try {
      const data = await apiGet(`/api/search?q=${encodeURIComponent(query)}`);
      renderSearchResults(data);
    } catch (err) {
      searchResults.innerHTML = `<div class="empty-state"><p style="color: var(--accent-red)">Error: ${escapeHtml(err.message)}</p></div>`;
    }
  });

  function renderSearchResults(data) {
    if (!data.results || data.results.length === 0) {
      searchResults.innerHTML = `
        <div class="empty-state">
          <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1" stroke-linecap="round" stroke-linejoin="round" opacity="0.3">
            <circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>
          </svg>
          <p>No results found for "${escapeHtml(data.query)}"</p>
        </div>`;
      return;
    }

    let html = `<div class="results-header">
      <span class="results-count">${data.total} result${data.total !== 1 ? 's' : ''} for "${escapeHtml(data.query)}"</span>
    </div>`;

    for (const r of data.results) {
      html += `
        <div class="result-item">
          <div class="result-title"><a href="${escapeHtml(r.relevant_url)}" target="_blank" rel="noopener">${escapeHtml(r.title || r.relevant_url)}</a></div>
          <div class="result-url">${escapeHtml(r.relevant_url)}</div>
          <div class="result-meta">
            <span>Origin: <strong>${escapeHtml(truncate(r.origin_url, 50))}</strong></span>
            <span>Depth: <strong>${r.depth}</strong></span>
            <span>Score: <span class="result-score">${r.score}</span></span>
          </div>
        </div>`;
    }

    searchResults.innerHTML = html;
  }

  // ─── Jobs List ──────────────────────────────────────────

  refreshJobsBtn?.addEventListener('click', refreshJobs);

  async function refreshJobs() {
    try {
      const data = await apiGet('/api/jobs');
      renderJobs(data.jobs);
    } catch (err) {
      console.error('Failed to refresh jobs:', err);
    }
  }

  function renderJobs(jobs) {
    if (!jobs || jobs.length === 0) {
      jobsList.innerHTML = `
        <div class="empty-state">
          <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1" stroke-linecap="round" stroke-linejoin="round" opacity="0.3">
            <rect x="2" y="7" width="20" height="14" rx="2" ry="2"/>
            <path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"/>
          </svg>
          <p>No crawl jobs yet. Start one above!</p>
        </div>`;
      return;
    }

    let html = '';
    for (const job of jobs) {
      const progress = job.pages_found > 0
        ? Math.round((job.pages_crawled / job.pages_found) * 100)
        : 0;
      const isComplete = job.status === 'completed';
      const isRunning = job.status === 'running';
      const isPaused = job.status === 'paused';

      html += `
        <div class="job-card">
          <div class="job-header">
            <span class="job-id">Job #${job.id}</span>
            <span class="job-badge ${job.status}">${job.status}</span>
          </div>
          <div class="job-url" title="${escapeHtml(job.origin)}">${escapeHtml(job.origin)}</div>
          <div class="job-stats">
            <span>Depth: <strong>${job.max_depth}</strong></span>
            <span>Found: <strong>${job.pages_found}</strong></span>
            <span>Crawled: <strong>${job.pages_crawled}</strong></span>
            <span>Queue: <strong>${job.queue_depth || 0}</strong></span>
          </div>
          <div class="job-progress">
            <div class="job-progress-fill ${isComplete ? 'complete' : ''}" style="width: ${progress}%"></div>
          </div>
          <div class="job-actions">
            ${isRunning ? `<button class="btn btn-sm btn-warning" onclick="window._pauseJob(${job.id})">Pause</button>` : ''}
            ${isPaused ? `<button class="btn btn-sm btn-success" onclick="window._resumeJob(${job.id})">Resume</button>` : ''}
            ${(isRunning || isPaused) ? `<button class="btn btn-sm btn-danger" onclick="window._cancelJob(${job.id})">Cancel</button>` : ''}
          </div>
        </div>`;
    }

    jobsList.innerHTML = html;
  }

  // ─── Job Actions (exposed to window for onclick) ──────
  window._pauseJob = async (id) => {
    try {
      await apiPost(`/api/jobs/${id}/pause`);
      refreshJobs();
    } catch (err) {
      alert('Failed to pause job: ' + err.message);
    }
  };

  window._resumeJob = async (id) => {
    try {
      await apiPost(`/api/jobs/${id}/resume`);
      refreshJobs();
    } catch (err) {
      alert('Failed to resume job: ' + err.message);
    }
  };

  window._cancelJob = async (id) => {
    try {
      await apiPost(`/api/jobs/${id}/cancel`);
      refreshJobs();
    } catch (err) {
      alert('Failed to cancel job: ' + err.message);
    }
  };

  // ─── Status Refresh ─────────────────────────────────────

  async function refreshStatus() {
    try {
      const stats = await apiGet('/api/status');

      // System status pill
      const active = stats.isRunning;
      statusPill?.classList.toggle('active', active);
      if (statusText) {
        statusText.textContent = active ? 'Crawling' : 'Idle';
      }

      // Stats cards
      if (statQueue) statQueue.textContent = stats.queueDepth.toLocaleString();
      if (statQueueBar) {
        const pct = Math.min(100, (stats.queueDepth / stats.maxQueueDepth) * 100);
        statQueueBar.style.width = pct + '%';
      }
      if (statFetches) {
        statFetches.innerHTML = `${stats.activeFetches} <small>/ ${stats.maxConcurrency}</small>`;
      }
      if (statProcessing) statProcessing.textContent = stats.processingCount;
      if (statRate) {
        statRate.innerHTML = `${stats.config.tokensPerSecond} <small>req/s/domain</small>`;
      }
    } catch (err) {
      console.error('Failed to refresh status:', err);
    }
  }

  // ─── Helpers ────────────────────────────────────────────

  function setFeedback(el, msg, type) {
    if (!el) return;
    el.textContent = msg;
    el.className = 'form-feedback' + (type ? ' ' + type : '');
  }

  function escapeHtml(str) {
    if (!str) return '';
    return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function truncate(str, max) {
    if (!str || str.length <= max) return str;
    return str.substring(0, max) + '…';
  }

  // ─── Auto-refresh Loop ─────────────────────────────────

  async function tick() {
    await Promise.all([refreshStatus(), refreshJobs()]);
  }

  // Initial load
  tick();

  // Periodic refresh
  setInterval(tick, REFRESH_INTERVAL);
})();
