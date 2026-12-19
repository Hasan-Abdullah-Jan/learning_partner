# Learning Partner

A personal AI companion for learning, thinking and intellectual growth: one companion that knows you, teaches rather than merely answers, grounds what it says in evidence, and verifies that you have become more capable over time.

## Start here

- **[Product Requirements Document](docs/PRD.md)** is the master blueprint: vision, the Companion's behaviour, the Mastery Engine, architecture, data model, MVP requirements and the 30-day build plan.

If you are building from the PRD (human or AI coding tool), read [§0.1 Rules for anyone building from this PRD](docs/PRD.md#01-rules-for-anyone-human-or-ai-building-from-this-prd) first.

## Quick start

```bash
pnpm install
pnpm db:start                                   # local Supabase (needs Docker)
cp apps/web/.env.example apps/web/.env.local    # then add the key from `pnpm exec supabase status`
pnpm dev                                        # http://localhost:3000; sign-in emails at http://localhost:54324
```

To try the Companion without model keys, add `AI_TEXT_PROVIDER=local` and `AI_EMBED_PROVIDER=local` to `apps/web/.env.local` and run the worker (see SETUP); answers then come from offline stand-ins, clearly marked as such.

Full setup, including a hosted Supabase project, Google sign-in and Vercel, is in **[docs/SETUP.md](docs/SETUP.md)**. Architecture decisions are in **[docs/adr/](docs/adr/README.md)**.

## Repository

| Path | What it holds |
| --- | --- |
| `apps/web` | Next.js PWA: sign-in, onboarding, Today, Spaces, uploads, concept review, source reader, Companion chat (`/api/chat` streams labelled, cited answers) |
| `packages/shared` | Zod schemas and pure helpers shared across the app and the worker |
| `packages/ingestion` | Parsers (PDF, DOCX, Markdown, text) and the heading-aware chunker |
| `packages/ai` | AI Gateway (routing, fallback, budgets, usage), embeddings, concept extraction, the Companion turn (router, retrieval, rerank, segments, citation checks, verifier); golden set, retrieval and grounding evals in `evals/` |
| `workers/` | Queue worker: ingestion and concept jobs |
| `supabase/` | Migrations, RLS policies, auth email templates, SQL tests |
| `scripts/test-db.sh` | Applies every migration to fresh databases and runs the RLS gate and SQL tests |
| `.github/workflows/ci.yml` | Lint, typecheck, unit tests, build, database tests, retrieval report, grounding gate |
