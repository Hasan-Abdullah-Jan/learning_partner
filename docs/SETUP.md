# Setup

How to run Learning Partner locally and how to connect a hosted Supabase project and Vercel. Decisions behind this layout are in [ADR-001](adr/001-monorepo-and-tooling.md).

## Prerequisites

- Node.js 22 (`.nvmrc`) and pnpm 10 (`corepack enable` picks up the pinned version).
- Docker, for the local Supabase stack.
- `psql`, only for running the SQL tests outside CI.

## Local development

```bash
pnpm install
pnpm db:start                      # local Supabase: API :54321, Postgres :54322, Mailpit :54324
cp apps/web/.env.example apps/web/.env.local
pnpm exec supabase status          # copy the publishable key into apps/web/.env.local
pnpm dev                           # http://localhost:3000
```

- **Signing in.** Request a magic link on `/sign-in`, then open it from Mailpit at <http://localhost:54324>. Every email sent by the local stack lands there.
- **Migrations** live in `supabase/migrations/`. `pnpm db:start` applies them; `pnpm db:reset` rebuilds the local database from scratch.
- **Without Supabase settings** the app still builds and serves the landing page. Sign-in shows a setup notice instead of failing.
- **Database types.** After changing a migration, run `pnpm db:types` to regenerate `apps/web/lib/database.types.ts` from the local database.

### Background worker

Uploads are processed by the worker in `workers/` ([ADR-003](adr/003-background-jobs.md)): it reads the `ingest` and `concepts` queues, parses and chunks each source, stores embeddings and proposes concepts. Without it, uploads stay at *Queued*.

```bash
cp workers/.env.example workers/.env.local   # then add the secret key from `pnpm exec supabase status`
pnpm --filter worker dev                     # or `start`; `drain` processes what is queued and exits
```

- `SUPABASE_SECRET_KEY` lets the worker read uploaded files from storage. It is server-only: never put it in `apps/web` or in any `NEXT_PUBLIC_` variable.
- **AI providers.** Set `OPENAI_API_KEY` for embeddings and `ANTHROPIC_API_KEY` for concept extraction (routing in `packages/ai/routing.yaml`, [ADR-002](adr/002-model-routing.md)). Without the Anthropic key, sources still become *Ready* and the Space page says concepts were skipped; you can add concepts by hand.
- **`AI_EMBED_PROVIDER=local`** swaps in a deterministic hash embedder (`local/hash-v1`) that needs no key or network. It is for local development and CI only: its retrieval quality is far below a real model. Never set it in production.
- Status changes reach the browser over Supabase Realtime (`public.sources` is in the `supabase_realtime` publication), so the Space page updates without a reload.

### Companion (ask questions about a Space)

The Companion runs inside the web app at `/spaces/<id>/chat` ([ADR-006](adr/006-companion-turns-and-evidence.md)). It needs a text model and query embeddings in the **web app's** environment (`apps/web/.env.local`, or Vercel):

- **Real models:** `ANTHROPIC_API_KEY` (answers, router, reranker, Citation Verifier) and `OPENAI_API_KEY` (query embeddings; must match the embedder the worker used for the Space's sources).
- **No keys:** `AI_TEXT_PROVIDER=local` and `AI_EMBED_PROVIDER=local` switch to the development stand-ins. Answers are extractive copies of the best-matching sentences, marked in the app as "Development stand-in, not a real AI answer". Use them for local work, demos of the interface and CI only; never in production.
- Without either, the chat page says the AI isn't set up and the composer is disabled.
- **Budgets.** Each learner has a daily allowance (`budgets` in `packages/ai/routing.yaml`; $3.00 per UTC day). From 80% the gateway steps down a tier; at 100% the companion refuses politely until the next day. Usage is in `public.ai_usage`; feedback from "This is wrong" is in `public.feedback` (status `open`).
- **Routing changes.** After editing `packages/ai/routing.yaml`, run `pnpm --filter @lp/ai gen:routing`; a unit test fails if you forget.

### Golden set and retrieval eval

`packages/ai/evals/golden/` holds 5 documents across 3 domains and 60 questions with verbatim evidence ([README](../packages/ai/evals/golden/README.md)). The eval loads them into a rolled-back transaction and reports recall@k, MRR and hit@1/3 for `match_chunks`:

```bash
DATABASE_URL=postgres://postgres:postgres@127.0.0.1:54322/postgres AI_EMBED_PROVIDER=local pnpm --filter @lp/ai eval:retrieval
```

Flags: `--k 8` (default), `--json <file>`, and `--gate` to fail below the ADR-005 targets (use it with the real embedding model only). Drop `AI_EMBED_PROVIDER=local` and set `OPENAI_API_KEY` to measure the real embedding model. CI runs it with the local embedder as a report, not a gate.

### Grounding eval

Runs every golden question through a full Companion turn against the golden Space and reports the pipeline's guarantees (no invalid citation, unverified quotation or uncited "from your sources" claim shown; fabricated references), evidence recall, honesty on unanswerable questions, cost and latency:

```bash
DATABASE_URL=postgres://postgres:postgres@127.0.0.1:54322/postgres AI_EMBED_PROVIDER=local AI_TEXT_PROVIDER=local pnpm --filter @lp/ai eval:grounding
```

Flags: `--gate`, `--limit <n>`, `--json <file>`. With `ANTHROPIC_API_KEY` (and without `AI_TEXT_PROVIDER=local`), an entailment judge (task `eval.judge`) adds citation precision and faithfulness, and `--gate` enforces the PRD §22.3 thresholds (≥ 95% and ≥ 90%). A full run with real models makes about five model calls per question; the report prints the cost. CI runs it with the stand-ins and gates the invariants only.

### Checks

```bash
pnpm lint
pnpm typecheck
pnpm test                          # unit tests (Vitest)
DATABASE_URL=postgres://postgres:postgres@127.0.0.1:54322/postgres pnpm db:test
```

`pnpm db:test` needs a PostgreSQL server with the `vector` and `pgmq` extensions; the local Supabase database (`postgres://postgres:postgres@127.0.0.1:54322/postgres`) works. For each test file it creates a fresh database, loads a minimal `auth` stub (`supabase/sql-tests/stub_auth.sql`) and every migration, and then runs:

- the RLS gate: every `public` table with a `user_id` column must have row-level security enabled;
- the SQL tests in `supabase/sql-tests/*_test.sql`.

It drops the databases it creates. CI runs the same steps (`.github/workflows/ci.yml`) against `supabase/postgres` (the image `supabase start` runs), because the schema needs vector and pgmq.

## Hosted Supabase project

1. Create a project at supabase.com. Pick the region closest to your learners.
2. Link it and push the migrations:

   ```bash
   pnpm exec supabase login
   pnpm exec supabase link --project-ref <project-ref>
   pnpm exec supabase db push
   ```

3. **Authentication → URL Configuration**
   - Site URL: the production origin, e.g. `https://learning-partner.example`.
   - Redirect URLs: `https://learning-partner.example/**`, and the Vercel preview pattern `https://*-<team>.vercel.app/**`.
4. **Authentication → Email Templates.** Paste `supabase/templates/magic_link.html` into *Magic Link* and `supabase/templates/confirmation.html` into *Confirm signup*.

   The link is `{{ .RedirectTo }}&token_hash=…`. It works when the email is opened on a different device or browser from the one that asked for it, which the default PKCE link does not. The app always sends a redirect URL that already has a query string (`/auth/callback?next=…`), so the `&` is correct.
5. **Authentication → Emails → SMTP.** Set up a custom SMTP provider before inviting pilot learners. The built-in sender is rate-limited and meant for testing only.
6. Copy the project URL and the **publishable** key (Project Settings → API keys) for the app's environment. The secret key is never needed by the web app.

## Google sign-in (FR-AUTH-01)

1. In Google Cloud console, open **APIs & Services → OAuth consent screen**. Configure it with app name *Learning Partner* and scopes `openid`, `email` and `profile`.
2. Open **Credentials → Create credentials → OAuth client ID** and choose *Web application*.
   - Authorised JavaScript origins: your production origin and `http://localhost:3000`.
   - Authorised redirect URIs: `https://<project-ref>.supabase.co/auth/v1/callback`. For the local stack, add `http://127.0.0.1:54321/auth/v1/callback`.
3. **Hosted:** in Supabase **Authentication → Sign In / Providers → Google**, paste the client ID and secret and enable the provider.
4. **Local:** export the client ID and secret, set `"enabled": true` under `auth.external.google` in `supabase/config.jsonc`, then restart the stack:

   ```bash
   export SUPABASE_AUTH_EXTERNAL_GOOGLE_CLIENT_ID=...
   export SUPABASE_AUTH_EXTERNAL_GOOGLE_SECRET=...
   pnpm db:stop && pnpm db:start
   ```

5. Set `AUTH_GOOGLE_ENABLED=true` in the app's environment (`apps/web/.env.local`, or Vercel). The "Continue with Google" button appears only when it is set. Supabase answers a disabled provider with a bare JSON error, so leave the flag off until the provider is on. Magic links work either way.

## Vercel

1. Import the repository and set **Root Directory** to `apps/web`. Vercel detects Next.js and pnpm.
2. Add the environment variables below for Production and Preview:

   | Variable | Value |
   | --- | --- |
   | `NEXT_PUBLIC_SUPABASE_URL` | `https://<project-ref>.supabase.co` |
   | `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | the project's publishable key |
   | `NEXT_PUBLIC_SITE_URL` | the production origin; leave unset on Preview, so the preview's own URL is used |
   | `AUTH_GOOGLE_ENABLED` | `true` once Google sign-in is set up |
   | `ANTHROPIC_API_KEY` | server-only: the Companion's model key |
   | `OPENAI_API_KEY` | server-only: query embeddings (same model as the worker) |

3. Every pull request then gets a preview deployment. Add the preview URL pattern to Supabase's redirect URLs (step 3 above), or sign-in links from previews will be refused.

Preview deployments share the production database until a separate staging project exists. Use test accounts there.

## Worker hosting

The worker is a stateless Node process that needs `DATABASE_URL` (the hosted project's connection string, Project Settings → Database), `SUPABASE_URL`, `SUPABASE_SECRET_KEY` and the AI provider keys. Run `pnpm --filter worker start` on any small always-on container host. Run one instance to start; pgmq visibility timeouts make more instances safe. Do not set `AI_EMBED_PROVIDER` there.

## Environment variables

| Variable | Where | Purpose |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | web | Supabase API URL |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | web | Publishable (anon-level) key. RLS protects all data. |
| `NEXT_PUBLIC_SITE_URL` | web | Origin used in magic-link and OAuth redirects |
| `AUTH_GOOGLE_ENABLED` | web | `true` shows Google sign-in; set it only after the provider is enabled |
| `SUPABASE_AUTH_EXTERNAL_GOOGLE_CLIENT_ID` / `_SECRET` | local Supabase CLI | Google provider for the local stack |
| `DATABASE_URL` | worker, evals | Postgres connection for the queue and the eval |
| `SUPABASE_URL` | worker | Supabase API URL, for storage downloads |
| `SUPABASE_SECRET_KEY` | worker | Server-only secret key. Never in the web app. |
| `OPENAI_API_KEY` | web, worker, evals | Embeddings (sources in the worker, questions in the web app) |
| `ANTHROPIC_API_KEY` | web, worker, evals | The Companion (web) and concept extraction (worker) |
| `AI_EMBED_PROVIDER` | web, worker, evals | `local` for the offline dev embedder; unset in production |
| `AI_TEXT_PROVIDER` | web, evals | `local` for the development stand-ins (no model); unset in production |

Never commit `.env.local` or any secret. The repository ignores `.env*` except `.env.example`.
