# ADR-001: Monorepo layout and tooling

- **Status:** Accepted
- **Date:** 2026-12-18
- **PRD references:** §17.1, §17.4, §16 (Maintainability)

## Context
The PRD calls for one app, one backend and one database (a modular monolith), TypeScript end to end for the MVP, and clear boundaries around the AI layer and the mastery logic so they can be tested in isolation.

## Options considered
1. **Single Next.js app, everything in `src/`.** Simplest, but the AI, mastery and ingestion code would mingle with UI code and be hard to test or reuse from workers.
2. **pnpm workspaces monorepo (`apps/*`, `packages/*`).** One repository and one install, with module boundaries enforced by package dependencies. Workers can import the same packages.
3. **Turborepo/Nx on top of workspaces.** Adds build caching; unnecessary at our size.

## Decision
Option 2: a **pnpm workspaces** monorepo.

- `apps/web`: Next.js (App Router), React, TypeScript strict, Tailwind CSS, shadcn/ui.
- `packages/shared`: shared types, Zod schemas and pure helpers (redirect safety, time zones).
- `supabase/`: SQL migrations, RLS policies, auth email templates and local-stack config, where the Supabase CLI expects them. SQL tests live in `supabase/sql-tests/` and run through `scripts/test-db.sh`.
- `packages/mastery`: pure TypeScript mastery rules and scheduling (no I/O).
- `packages/ai`: AI Gateway, orchestrator, prompts, evals (filled from Days 11–17).
- `packages/ingestion`: parsing, chunking, embedding jobs (filled from Days 6–10).
- A package is created when its first code lands, not ahead of time. On Day 5 only `apps/web` and `packages/shared` exist.
- Packages are consumed as TypeScript source (no separate build step) via Next.js `transpilePackages`.
- Tooling: TypeScript `strict`, ESLint, Prettier, Vitest for unit tests, GitHub Actions for CI.
- Node.js 22 LTS; pnpm pinned through the `packageManager` field.

## Consequences
- Database types are hand-written in `apps/web/lib/database.types.ts` until a linked project lets `supabase gen types` replace them.
- Module boundaries are visible in `package.json` dependencies.
- No build orchestration tool to learn yet. If CI exceeds ~10 minutes, add Turborepo caching.

## Revisit when
CI time exceeds 10 minutes, or a non-TypeScript service (e.g. a Python worker) is introduced.
