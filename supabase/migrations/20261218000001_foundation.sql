-- Foundation schema for Days 1–5: profiles, spaces, learner assertions.
-- PRD refs: §19.2, FR-AUTH-01..05, FR-SPACE-03, FR-LM-01.
-- Vector tables (sources, chunks, memories) arrive in Days 6–10, after ADR-005 fixes the dimension.

-- ---------------------------------------------------------------------------
-- Shared helpers
-- ---------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Profiles: one row per auth user, created automatically on sign-up.
-- ---------------------------------------------------------------------------
create table public.profiles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  display_name text check (char_length(display_name) <= 80),
  companion_name text check (char_length(companion_name) <= 40),
  timezone text not null default 'UTC' check (char_length(timezone) <= 64),
  daily_minutes int check (daily_minutes between 5 and 600),
  default_intent text not null default 'understand'
    check (default_intent in ('answer', 'understand', 'master')),
  memory_enabled boolean not null default true,
  -- FR-AUTH-02: 18+ attestation. Null until the learner confirms during onboarding.
  age_attested_at timestamptz,
  onboarded_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint onboarding_requires_age check (onboarded_at is null or age_attested_at is not null)
);

create trigger profiles_set_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Spaces: a container for one goal or project (PRD §6.1).
-- ---------------------------------------------------------------------------
create table public.spaces (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 120),
  goal text check (char_length(goal) <= 2000),
  deadline timestamptz,
  default_intent text check (default_intent in ('answer', 'understand', 'master')),
  memory_enabled boolean not null default true,
  is_general boolean not null default false,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index spaces_user_id_idx on public.spaces (user_id) where archived_at is null;
-- FR-SPACE-03: exactly one General Space per learner.
create unique index spaces_one_general_per_user on public.spaces (user_id) where is_general;

create trigger spaces_set_updated_at
  before update on public.spaces
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Learner assertions: the evidence-backed learner model (PRD §8.3).
-- Days 1–5 only write onboarding and stated preferences.
-- ---------------------------------------------------------------------------
create table public.learner_assertions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  layer text not null check (layer in ('knowledge', 'behaviour', 'thinking', 'goals')),
  key text not null check (char_length(key) <= 120),
  statement text not null check (char_length(statement) <= 1000),
  confidence real not null check (confidence between 0 and 1),
  scope text not null default 'global',
  source text not null check (source in ('observed', 'stated_by_learner', 'onboarding')),
  evidence_ids uuid[] not null default '{}',
  user_visible boolean not null default true,
  disabled_by_user boolean not null default false,
  last_confirmed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, key, scope)
);

create trigger learner_assertions_set_updated_at
  before update on public.learner_assertions
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Row-level security (PRD §19.3, §20.3). Every user-owned table: owner only.
-- ---------------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.spaces enable row level security;
alter table public.learner_assertions enable row level security;

-- Profiles are created by the sign-up trigger and removed by account deletion,
-- so learners may only read and update their own row.
create policy "profiles: owner can read" on public.profiles
  for select to authenticated using (user_id = (select auth.uid()));
create policy "profiles: owner can update" on public.profiles
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy "spaces: owner full access" on public.spaces
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy "learner_assertions: owner full access" on public.learner_assertions
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- The General Space is part of the account and cannot be deleted on its own.
create or replace function public.prevent_general_space_delete()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Allowed when the owning auth user is being deleted (cascade).
  if old.is_general and exists (select 1 from auth.users u where u.id = old.user_id) then
    raise exception 'The General Space cannot be deleted';
  end if;
  return old;
end;
$$;

revoke execute on function public.prevent_general_space_delete() from public, anon, authenticated;

create trigger spaces_protect_general
  before delete on public.spaces
  for each row execute function public.prevent_general_space_delete();

-- ---------------------------------------------------------------------------
-- Sign-up hook: create the profile and the General Space for every new user.
-- ---------------------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (user_id) values (new.id);
  insert into public.spaces (user_id, title, is_general) values (new.id, 'General', true);
  return new;
end;
$$;

revoke execute on function public.handle_new_user() from public, anon, authenticated;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();
