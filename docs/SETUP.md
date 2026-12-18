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

3. Every pull request then gets a preview deployment. Add the preview URL pattern to Supabase's redirect URLs (step 3 above), or sign-in links from previews will be refused.

Preview deployments share the production database until a separate staging project exists. Use test accounts there.

## Environment variables

| Variable | Where | Purpose |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | web | Supabase API URL |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | web | Publishable (anon-level) key. RLS protects all data. |
| `NEXT_PUBLIC_SITE_URL` | web | Origin used in magic-link and OAuth redirects |
| `AUTH_GOOGLE_ENABLED` | web | `true` shows Google sign-in; set it only after the provider is enabled |
| `SUPABASE_AUTH_EXTERNAL_GOOGLE_CLIENT_ID` / `_SECRET` | local Supabase CLI | Google provider for the local stack |

Never commit `.env.local` or any secret. The repository ignores `.env*` except `.env.example`.
