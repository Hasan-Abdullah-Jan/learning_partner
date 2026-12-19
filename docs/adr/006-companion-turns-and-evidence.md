# ADR-006: Companion turns, streamed evidence and verification

- **Status:** Accepted (model choices stay under ADR-002's pilot eval)
- **Date:** 2026-12-19
- **PRD references:** §11.2, §11.3, §18.2, §18.5, §18.7, §22.3, Appendix A; FR-CHAT-01..03, 09, 12; FR-EVID-01..03, 07; FR-SRC-08, 09; FR-OPS-01, 02, 06

## Context

The Companion's promise is that every claim says where it comes from, and that a citation always leads to a real passage that says it. That has to hold while the reply streams, when the model misbehaves (an invented passage id, a misquote), when the learner presses Stop, and when the learner is near their daily budget. The web app talks to the database as the learner, with no secret key (ADR-001), so the server must not be able to write anything the learner could not justify.

## Options considered

1. **Free text with inline markers** (`[S1:c3]` in prose), parsed after the fact. Natural to stream; but labels are hard to attach to spans, markers get mangled, and checks must reparse prose.
2. **Structured output: a list of labelled segments**, each with its citation ids and an optional note, streamed as JSON and parsed tolerantly as it arrives. Labels and citations are data; checks are simple; streaming needs a partial-JSON reader.
3. **Two passes** (draft, then a labeller). Better labels in theory; double latency and cost on every turn.

## Decision

Option 2.

- **Turn pipeline** (`packages/ai/src/companion/orchestrator.ts`): the router (fast tier, which also writes up to three search rewrites) runs in parallel with the first hybrid search; rewrites are searched and fused with reciprocal rank fusion; a fast-tier reranker keeps up to 8 passages; the main tier writes the segments; deterministic checks run; then the fast-tier Citation Verifier.
- **Context**: passages are sent as `<source id="S{n}:c{k}">` data blocks inside the learner's message, with `</source` escaped so passage text cannot close its block. Turn instructions (intent, stance, Space brief, safety) follow as a mid-conversation system message, so they carry operator authority and the system prompt stays a stable cached prefix.
- **Segments** carry `sourced | corroborated | inferred | background | uncertain`, citation ids and a note. They are shown as separate blocks, each with its label in words (colour is never the only cue).
- **Deterministic checks** (`verify.ts`), instant and always on: unknown citation ids are removed and counted (fabricated references); a sourced or corroborated segment left without a valid citation becomes uncertain; corroborated needs two sources; background with citations becomes inferred; any quotation of four or more words must appear in the cited passages, or it loses its quotation marks and gains a note.
- **Citation Verifier**: claims still marked grounded are checked against their cited passages. Partly supported → inferred; unsupported → uncertain, with the verifier's reason. If the verifier cannot run, claims are marked *not verified* rather than hidden.
- **Streaming**: `/api/chat` returns NDJSON events (`start`, `stage`, `passages`, `partial`, `restart`, `checked`, `verified`, `done`, `error`). Partial segments are emitted at most every 40 ms. If the gateway falls back to another model mid-stream, `restart` clears what was shown.
- **Persistence and trust**: the learner's message is inserted under RLS. The reply is saved through `save_companion_message` as soon as the checks pass, then completed by `update_message_verification`; both are security-definer functions that refuse citations to passages outside the session's Space or owned by someone else. Usage goes through `record_ai_usage` (non-negative values, own account only). Learners cannot update messages or feedback directly.
- **Stop** saves what was written with status `stopped`, verification `unavailable`, citations still resolved against the turn's passages. **Regenerate** and **edit** retire the old turn (`superseded_at`) instead of deleting it, so feedback and audit keep their target.
- **Budgets**: a daily allowance per learner (`routing.yaml`, `budgets`): at 80% spent, tiers step down (deep → main, main → fast); at 100%, the turn is refused with a friendly message before anything is saved.
- **Model safety net**: Claude requests set server-side fallbacks (`fallbacks: "default"`), and the gateway has its own fallback chain per tier.
- **Development stand-ins** (`AI_TEXT_PROVIDER=local`): extractive handlers for every Companion task, so the app, the end-to-end checks and CI run with no keys. Replies carry a visible "Development stand-in" badge.

## Consequences

- Every claim the learner sees is either cited to a passage given that turn, or labelled as not from their sources. The grounding eval checks this on every golden question in CI.
- Structured output costs a little latency before the first visible words (the JSON prefix) and needs the partial-JSON reader (`partial-json.ts`), which is tested on every prefix of real outputs.
- A turn makes four model calls (router, reranker, answer, verifier). Router and first search overlap; the reranker and verifier are on the fast tier. First-token latency must be measured with real models against the FR-CHAT-01 target (first token under 2 s p50, 4 s p95) before launch; the grounding eval reports it.
- `routing.yaml` is embedded into `src/routing.generated.ts` at development time (`pnpm --filter @lp/ai gen:routing`), because bundlers rewrite file URLs; a unit test fails if the two differ.

## Revisit when

- First-token latency with real models misses the FR-CHAT-01 target: candidates are skipping the reranker for short Spaces, or streaming plain text with markers (option 1) for the first segment.
- The verifier's downgrades disagree with human spot checks by more than 10%.
- The grounding eval's judge-based gates (citation precision ≥ 95%, faithfulness ≥ 90%) fail with the chosen models.
