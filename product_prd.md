# Product Requirements Document — Web Crawler

## Overview

A web crawler system that exposes two core capabilities — **index** and **search** — through an HTTP API and a web dashboard. The system is designed for large-scale crawling on a single machine with controlled resource usage, persistent state, and real-time search over indexed content.

## Problem Statement

Given a URL, the system must be able to crawl linked pages up to a configurable depth, index their content, and support full-text search across all indexed pages. The system must handle scale gracefully through back-pressure mechanisms and survive interruptions without losing progress.

## Core Requirements

### R1: Index (`POST /api/index`)

| Requirement | Details |
|---|---|
| **Input** | `origin` (URL), `depth` (integer k, 0–10) |
| **Behavior** | BFS crawl from origin, discovering links up to k hops away |
| **Deduplication** | Never crawl the same URL twice within a job |
| **Back-pressure** | Max queue depth (10,000), per-domain rate limit (2 req/s), max concurrent fetches (10) |
| **Persistence** | Queue and crawl state stored in SQLite; resume after restart |
| **Compliance** | Respect `robots.txt` per domain |
| **Output** | Job ID, status tracking, progress metrics |

### R2: Search (`GET /api/search`)

| Requirement | Details |
|---|---|
| **Input** | `query` (string), optional `limit` |
| **Behavior** | Tokenize query, search inverted index, rank by TF-IDF score |
| **Output** | List of `(relevant_url, origin_url, depth)` triples with scores |
| **Concurrency** | Must work while indexing is active |
| **Relevancy** | TF-IDF scoring with title boost (3x weight) and multi-term coverage bonus |

### R3: Web Dashboard

| Requirement | Details |
|---|---|
| **Index panel** | URL input + depth selector to start crawl jobs |
| **Search panel** | Query input with ranked results table |
| **Status bar** | Live queue depth, active fetches, processing count, rate limit |
| **Job management** | List jobs with progress, pause/resume/cancel controls |
| **Auto-refresh** | Every 2 seconds while the page is open |

### R4: Persistence & Resume

| Requirement | Details |
|---|---|
| **Storage** | SQLite database at `data/crawler.db` |
| **Durability** | Periodic flush to disk (every 5s + every 50 pages) |
| **Resume** | On startup, pending queue items are restored and crawling resumes |

## Non-Functional Requirements

| Category | Requirement |
|---|---|
| **Performance** | Support 10+ concurrent fetches, efficient inverted index queries |
| **Scalability** | Designed for large crawls on a single machine; back-pressure prevents overload |
| **Reliability** | Graceful shutdown (SIGINT/SIGTERM), persistent state, error recovery per page |
| **Usability** | Clean API, premium dark-mode dashboard, sub-second search |
| **Security** | Path traversal prevention in static file serving, URL validation |
| **Dependencies** | Minimal (only sql.js + cheerio); native Node.js modules for HTTP, URL, filesystem |

## User Stories

1. **As a user**, I want to submit a URL and depth to start crawling, so that I can build a searchable index of web content.
2. **As a user**, I want to search indexed pages in real-time, so that I can find relevant content even while crawling is in progress.
3. **As a user**, I want to see system status (queue depth, active fetches), so that I can understand the load and pace of crawling.
4. **As a user**, I want to pause, resume, or cancel crawl jobs, so that I can manage system resources.
5. **As a user**, I want the system to resume crawling after a restart, so that I don't lose progress on large crawls.

## Technical Architecture

See [README.md](README.md) for detailed architecture diagram, API reference, and design decisions.
