# ADR-005: Embedding model and vector dimension

- **Status:** Proposed (pilot eval pending; needs provider API keys)
- **Date:** 2026-12-18
- **PRD references:** §18.3 (`embed` tier), §18.5, §19.2 (`vector(N)`), FR-SRC-08

## Context
The embedding model fixes the `vector(N)` column dimension and determines retrieval quality. Changing it later requires re-embedding every chunk, so the choice is versioned (`sources.index_version`).

## Options considered
1. A hosted general-purpose embedding model from a major provider (good quality, low cost, data leaves our infrastructure under the provider's terms).
2. An open-weights embedding model self-hosted on the worker (no per-call cost or third-party processing; adds hosting and CPU/GPU cost).

## Decision (proposed)
- Use a **hosted embedding model behind the Gateway's `embed()`** for the MVP, chosen by a retrieval pilot on the golden set (recall@8 ≥ 0.85, MRR ≥ 0.6 with hybrid search).
- **Default dimension: 1536** (as in PRD §19.2). If the chosen model outputs a different size, set the column to that size, or use the model's dimension-reduction option if it supports one, before the first chunk is written. The vector migration is deliberately deferred to Days 6–10 so this choice is made first.
- Store `index_version` on sources; a model change bumps the version and re-embeds in the background.

## Consequences
- Retrieval quality is measured, not assumed.
- A future switch is a background re-index, not a schema rewrite.

## Revisit when
Retrieval eval misses target, embedding cost becomes material, or data-residency needs require self-hosting.
