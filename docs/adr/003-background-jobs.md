# ADR-003: Background jobs

- **Status:** Accepted
- **Date:** 2026-12-18
- **PRD references:** §17.1 ("everything slow is a job"), FR-SRC-06, FR-LM-02, Q3

## Context
Ingestion, embedding, concept extraction, memory writing and review generation must run outside the request path. Vercel functions have execution time limits, and ingestion of a 500-page PDF can take minutes.

## Options considered
1. **Supabase Queues (pgmq) + a small Node worker.** Jobs live in Postgres (transactional enqueue with the data that triggers them), no extra vendor. We must host the worker process.
2. **Hosted job runner (Inngest, Trigger.dev).** Retries, scheduling and a dashboard out of the box; adds a vendor, and job payloads leave our infrastructure.
3. **Vercel Cron + route handlers.** No long-running work; unsuitable for large documents.

## Decision
Option 1, matching the PRD default for Q3: **pgmq queues in Supabase, consumed by a Node worker** (`workers/`) that imports the same packages as the web app. Jobs carry IDs only (never document content), are idempotent and retried with exponential backoff; a job that fails 5 times moves to a dead-letter queue visible in the admin console.

The worker is hosted on any small always-on container host (decided at deploy time; it is a stateless Node process). For local development it runs with `pnpm --filter worker dev`.

## Consequences
- One fewer vendor and data processor.
- We own worker hosting and monitoring (health check + error tracking).
- Job enqueue can happen inside the same database transaction as the row that triggers it.

## Revisit when
We need complex workflows (fan-out/fan-in, long sleeps, human-in-the-loop steps) or the worker becomes an operational burden.
