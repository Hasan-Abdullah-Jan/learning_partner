-- Core MVP schema (PRD §19.2): sources and chunks, sessions and messages, concepts and
-- mastery, practice and review, memory, artifacts, operations. RLS on every table.
-- Embedding dimension: 1536 (ADR-005 default). A model change bumps sources.index_version.

create schema if not exists extensions;
create extension if not exists vector with schema extensions;
create extension if not exists pg_trgm with schema extensions;
-- Supabase grants this already; repeated so plain PostgreSQL test databases match.
grant usage on schema extensions to anon, authenticated;

-- Internal helpers live in a schema the Data API does not expose.
create schema if not exists private;
revoke all on schema private from public;

-- True when the space exists and RLS lets the caller see it, i.e. the caller owns it.
-- Used in WITH CHECK clauses so rows can never point at another learner's Space.
create or replace function public.owns_space(p_space_id uuid)
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select exists (select 1 from public.spaces s where s.id = p_space_id and s.user_id = (select auth.uid()));
$$;


-- ---------------------------------------------------------------------------
-- Sources and chunks (FR-SRC-01..12)
-- ---------------------------------------------------------------------------
create table public.sources (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  space_id uuid not null references public.spaces (id) on delete cascade,
  kind text not null check (kind in ('pdf', 'docx', 'text', 'markdown', 'url', 'image')),
  title text not null check (char_length(title) between 1 and 300),
  storage_path text,
  url text,
  mime_type text,
  size_bytes bigint not null default 0 check (size_bytes >= 0),
  page_count int,
  status text not null default 'pending' check (status in ('pending', 'processing', 'ready', 'failed')),
  -- Human-readable progress while processing, e.g. 'Reading pages', 'Indexing 40 of 120 passages'.
  stage text,
  chunk_count int not null default 0,
  concepts_status text not null default 'pending'
    check (concepts_status in ('pending', 'processing', 'ready', 'failed', 'skipped')),
  error text,
  index_version int not null default 1,
  processed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index sources_space_idx on public.sources (space_id, created_at desc);
create index sources_user_idx on public.sources (user_id);
create trigger sources_set_updated_at before update on public.sources
  for each row execute function public.set_updated_at();

create table public.source_chunks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  source_id uuid not null references public.sources (id) on delete cascade,
  space_id uuid not null references public.spaces (id) on delete cascade,
  ordinal int not null,
  content text not null,
  context_header text,
  heading_path text[] not null default '{}',
  page_start int,
  page_end int,
  token_count int,
  index_version int not null default 1,
  embedding extensions.vector(1536),
  fts tsvector generated always as (
    to_tsvector('simple'::regconfig, coalesce(context_header, '') || ' ' || content)
  ) stored,
  created_at timestamptz not null default now(),
  unique (source_id, index_version, ordinal)
);
create index source_chunks_embedding_idx on public.source_chunks
  using hnsw (embedding extensions.vector_cosine_ops);
create index source_chunks_fts_idx on public.source_chunks using gin (fts);
create index source_chunks_space_idx on public.source_chunks (space_id);
create index source_chunks_source_idx on public.source_chunks (source_id, ordinal);

-- ---------------------------------------------------------------------------
-- Sessions and messages (FR-CHAT, FR-EVID)
-- ---------------------------------------------------------------------------
create table public.sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  space_id uuid not null references public.spaces (id) on delete cascade,
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  incognito boolean not null default false,
  summary text,
  rolling_summary text,
  created_at timestamptz not null default now()
);
create index sessions_space_idx on public.sessions (space_id, started_at desc);

create table public.messages (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  session_id uuid not null references public.sessions (id) on delete cascade,
  role text not null check (role in ('user', 'companion', 'system_event')),
  content text not null,
  segments jsonb,
  intent text check (intent in ('answer', 'understand', 'master')),
  stance text,
  strategy jsonb,
  prompt_version text,
  model_tier text,
  created_at timestamptz not null default now()
);
create index messages_session_idx on public.messages (session_id, created_at);

create table public.message_citations (
  message_id uuid not null references public.messages (id) on delete cascade,
  chunk_id uuid not null references public.source_chunks (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  segment_index int not null,
  verified text check (verified in ('yes', 'partial', 'no', 'pending')),
  primary key (message_id, chunk_id, segment_index)
);

-- ---------------------------------------------------------------------------
-- Concepts and mastery (FR-SRC-10, FR-MAST)
-- ---------------------------------------------------------------------------
create table public.concepts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  space_id uuid not null references public.spaces (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 200),
  definition text check (char_length(definition) <= 2000),
  definition_chunk_id uuid references public.source_chunks (id) on delete set null,
  -- Verbatim passage from the chunk that supports the definition (FR-SRC-10: cited definition).
  citation_quote text check (char_length(citation_quote) <= 1000),
  source_id uuid references public.sources (id) on delete set null,
  -- 'proposed' until the learner accepts it in the review UI.
  status text not null default 'proposed' check (status in ('proposed', 'accepted')),
  importance real not null default 0.5 check (importance between 0 and 1),
  exam_critical boolean not null default false,
  merged_into uuid references public.concepts (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index concepts_space_idx on public.concepts (space_id) where merged_into is null;
create trigger concepts_set_updated_at before update on public.concepts
  for each row execute function public.set_updated_at();

create or replace function public.owns_concept(p_concept_id uuid)
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select exists (select 1 from public.concepts c where c.id = p_concept_id and c.user_id = (select auth.uid()));
$$;

create table public.concept_edges (
  user_id uuid not null references auth.users (id) on delete cascade,
  from_concept uuid not null references public.concepts (id) on delete cascade, -- prerequisite
  to_concept uuid not null references public.concepts (id) on delete cascade,
  primary key (from_concept, to_concept),
  check (from_concept <> to_concept)
);

create table public.mastery_states (
  concept_id uuid primary key references public.concepts (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  level smallint not null default 0 check (level between 0 and 5),
  stability real,
  difficulty real,
  last_review_at timestamptz,
  next_review_at timestamptz,
  level_reached_at timestamptz,
  updated_at timestamptz not null default now()
);
create trigger mastery_states_set_updated_at before update on public.mastery_states
  for each row execute function public.set_updated_at();

create table public.practice_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  space_id uuid not null references public.spaces (id) on delete cascade,
  concept_ids uuid[] not null,
  type text not null check (type in ('mcq', 'short_answer', 'explain_back', 'cloze', 'problem', 'spot_error')),
  target_level smallint not null check (target_level between 1 and 5),
  stem text not null,
  options jsonb,
  answer_key text,
  rubric jsonb,
  source_chunk_ids uuid[] not null default '{}',
  difficulty real,
  generator_version text,
  created_at timestamptz not null default now()
);
create index practice_items_concepts_idx on public.practice_items using gin (concept_ids);

create table public.evidence_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  concept_id uuid not null references public.concepts (id) on delete cascade,
  practice_item_id uuid references public.practice_items (id) on delete set null,
  message_id uuid references public.messages (id) on delete set null,
  type text not null check (type in ('exposure', 'explain_back', 'retrieval', 'application', 'teach_back', 'self_report', 'prior_knowledge')),
  outcome text not null check (outcome in ('correct', 'partial', 'incorrect', 'skipped')),
  score real check (score between 0 and 1),
  assistance text not null default 'none'
    check (assistance in ('none', 'nudge', 'hint', 'partial_step', 'solution_shown', 'sources_open')),
  confidence_before smallint check (confidence_before between 1 and 4),
  latency_ms int,
  grader text,
  grader_version text,
  rationale text,
  context text check (context in ('review', 'session', 'exam_sim', 'diagnostic')),
  created_at timestamptz not null default now()
);
create index evidence_events_concept_idx on public.evidence_events (concept_id, created_at);

create table public.misconceptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  concept_id uuid not null references public.concepts (id) on delete cascade,
  statement text not null,
  status text not null default 'active' check (status in ('active', 'cleared')),
  first_event_id uuid references public.evidence_events (id) on delete set null,
  clearing_correct_count smallint not null default 0,
  created_at timestamptz not null default now(),
  cleared_at timestamptz
);
create index misconceptions_concept_idx on public.misconceptions (concept_id);

create table public.review_queue (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  concept_id uuid not null references public.concepts (id) on delete cascade,
  practice_item_id uuid references public.practice_items (id) on delete set null,
  due_at timestamptz not null,
  status text not null default 'due' check (status in ('due', 'done', 'skipped')),
  created_at timestamptz not null default now()
);
create index review_queue_due_idx on public.review_queue (user_id, due_at) where status = 'due';

-- ---------------------------------------------------------------------------
-- Learner model and memory (FR-LM). learner_assertions is in the foundation migration.
-- ---------------------------------------------------------------------------
create table public.strategy_stats (
  user_id uuid not null references auth.users (id) on delete cascade,
  domain text not null,
  dimension text not null,
  option text not null,
  successes int not null default 0,
  failures int not null default 0,
  primary key (user_id, domain, dimension, option)
);

create table public.memories (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  space_id uuid references public.spaces (id) on delete cascade, -- null = global
  kind text not null check (kind in ('episodic', 'project', 'profile')),
  content text not null,
  source_message_ids uuid[] not null default '{}',
  embedding extensions.vector(1536),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index memories_user_idx on public.memories (user_id, space_id);
create trigger memories_set_updated_at before update on public.memories
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Artifacts and operations
-- ---------------------------------------------------------------------------
create table public.artifacts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  space_id uuid not null references public.spaces (id) on delete cascade,
  kind text not null check (kind in ('note', 'plan', 'comparison', 'summary', 'cheatsheet')),
  title text not null,
  content jsonb not null,
  created_from_message_id uuid references public.messages (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index artifacts_space_idx on public.artifacts (space_id);
create trigger artifacts_set_updated_at before update on public.artifacts
  for each row execute function public.set_updated_at();

create table public.ai_usage (
  id bigserial primary key,
  user_id uuid references auth.users (id) on delete set null,
  task text not null,
  tier text not null,
  model text not null,
  prompt_version text,
  input_tokens int,
  output_tokens int,
  cached_input_tokens int,
  cost_usd numeric(10, 6),
  latency_ms int,
  status text,
  created_at timestamptz not null default now()
);
create index ai_usage_user_day_idx on public.ai_usage (user_id, created_at);

create table public.feedback (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  message_id uuid references public.messages (id) on delete cascade,
  evidence_event_id uuid references public.evidence_events (id) on delete cascade,
  kind text not null check (kind in ('wrong', 'thumbs_up', 'thumbs_down', 'grade_contest')),
  note text,
  resolution text,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Row-level security (PRD §19.3, §20.3)
-- ---------------------------------------------------------------------------
alter table public.sources enable row level security;
alter table public.source_chunks enable row level security;
alter table public.sessions enable row level security;
alter table public.messages enable row level security;
alter table public.message_citations enable row level security;
alter table public.concepts enable row level security;
alter table public.concept_edges enable row level security;
alter table public.mastery_states enable row level security;
alter table public.practice_items enable row level security;
alter table public.evidence_events enable row level security;
alter table public.misconceptions enable row level security;
alter table public.review_queue enable row level security;
alter table public.strategy_stats enable row level security;
alter table public.memories enable row level security;
alter table public.artifacts enable row level security;
alter table public.ai_usage enable row level security;
alter table public.feedback enable row level security;

-- Space-scoped tables: owner only, and the Space must be the caller's own.
create policy "sources: owner read" on public.sources
  for select to authenticated using (user_id = (select auth.uid()));
create policy "sources: owner insert" on public.sources
  for insert to authenticated
  with check (user_id = (select auth.uid()) and public.owns_space(space_id));
-- Learners may rename a source; processing fields are written by the worker only (column grants below).
create policy "sources: owner update" on public.sources
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()) and public.owns_space(space_id));
create policy "sources: owner delete" on public.sources
  for delete to authenticated using (user_id = (select auth.uid()));

-- Chunks are written by the ingestion worker; learners can read them (Source Reader, citations).
create policy "source_chunks: owner read" on public.source_chunks
  for select to authenticated using (user_id = (select auth.uid()));

create policy "sessions: owner full access" on public.sessions
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()) and public.owns_space(space_id));

create policy "messages: owner full access" on public.messages
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (
    user_id = (select auth.uid())
    and exists (select 1 from public.sessions s where s.id = session_id and s.user_id = (select auth.uid()))
  );

create policy "message_citations: owner read" on public.message_citations
  for select to authenticated using (user_id = (select auth.uid()));

create policy "concepts: owner full access" on public.concepts
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()) and public.owns_space(space_id));

create policy "concept_edges: owner full access" on public.concept_edges
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (
    user_id = (select auth.uid()) and public.owns_concept(from_concept) and public.owns_concept(to_concept)
  );

create policy "mastery_states: owner read" on public.mastery_states
  for select to authenticated using (user_id = (select auth.uid()));

create policy "practice_items: owner read" on public.practice_items
  for select to authenticated using (user_id = (select auth.uid()));

create policy "evidence_events: owner read" on public.evidence_events
  for select to authenticated using (user_id = (select auth.uid()));

create policy "misconceptions: owner read" on public.misconceptions
  for select to authenticated using (user_id = (select auth.uid()));

create policy "review_queue: owner read" on public.review_queue
  for select to authenticated using (user_id = (select auth.uid()));

create policy "strategy_stats: owner read" on public.strategy_stats
  for select to authenticated using (user_id = (select auth.uid()));

-- Learners can see and delete what the Companion remembers (FR-LM-05).
create policy "memories: owner read" on public.memories
  for select to authenticated using (user_id = (select auth.uid()));
create policy "memories: owner delete" on public.memories
  for delete to authenticated using (user_id = (select auth.uid()));

create policy "artifacts: owner full access" on public.artifacts
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()) and public.owns_space(space_id));

create policy "ai_usage: owner read" on public.ai_usage
  for select to authenticated using (user_id = (select auth.uid()));

create policy "feedback: owner full access" on public.feedback
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- Learners may only change the editable columns of a source; status, counts and paths
-- belong to the worker (which connects as the database owner and bypasses RLS).
revoke update on public.sources from anon, authenticated;
grant update (title) on public.sources to authenticated;

-- Evidence, mastery and grading are written by trusted server code, never by the browser.
revoke insert, update, delete on public.source_chunks, public.message_citations, public.mastery_states,
  public.practice_items, public.evidence_events, public.misconceptions, public.review_queue,
  public.strategy_stats, public.ai_usage
  from anon, authenticated;
revoke insert, update on public.memories from anon, authenticated;
revoke all on public.ai_usage_id_seq from anon, authenticated;

-- ---------------------------------------------------------------------------
-- Hybrid search (PRD §19.4). Security invoker: RLS applies to the caller.
-- ---------------------------------------------------------------------------
create or replace function public.match_chunks(
  p_space_id uuid,
  p_query_embedding extensions.vector(1536),
  p_query_text text,
  p_k int default 30
) returns table (chunk_id uuid, rrf_score real)
language sql
stable
security invoker
set search_path = ''
as $$
  with v as (
    select c.id,
           row_number() over (order by c.embedding operator(extensions.<=>) p_query_embedding) as r
    from public.source_chunks c
    join public.sources s on s.id = c.source_id and s.index_version = c.index_version
    where c.space_id = p_space_id and c.embedding is not null
    order by c.embedding operator(extensions.<=>) p_query_embedding
    limit p_k
  ), q as (
    select websearch_to_tsquery('simple'::regconfig, p_query_text) as query
  ), k as (
    select c.id,
           row_number() over (order by ts_rank(c.fts, q.query) desc) as r
    from public.source_chunks c
    join public.sources s on s.id = c.source_id and s.index_version = c.index_version
    cross join q
    where c.space_id = p_space_id and c.fts @@ q.query
    order by ts_rank(c.fts, q.query) desc
    limit p_k
  )
  select coalesce(v.id, k.id) as chunk_id,
         (coalesce(1.0 / (60 + v.r), 0) + coalesce(1.0 / (60 + k.r), 0))::real as rrf_score
  from v
  full outer join k on v.id = k.id
  order by rrf_score desc
  limit p_k;
$$;
