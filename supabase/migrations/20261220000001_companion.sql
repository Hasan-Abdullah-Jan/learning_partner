-- Companion conversations (PRD Days 11–17): sessions and history, companion messages with
-- labelled segments and verified citations, AI usage metering and budgets, and the
-- "This is wrong" review queue.
--
-- Trust model: the web app talks to the database as the learner (no secret key). Learners
-- write their own messages; companion messages, citations and usage rows are written only
-- through the security-definer functions below, which check ownership and values.

-- ---------------------------------------------------------------------------
-- Sessions: listed by date and topic (FR-CHAT-02)
-- ---------------------------------------------------------------------------
alter table public.sessions
  add column title text check (char_length(title) <= 200),
  add column intent text not null default 'understand' check (intent in ('answer', 'understand', 'master')),
  add column last_message_at timestamptz not null default now();

create index sessions_recent_idx on public.sessions (space_id, last_message_at desc);

-- ---------------------------------------------------------------------------
-- Messages
-- ---------------------------------------------------------------------------
alter table public.messages
  -- complete: finished normally; stopped: the learner pressed Stop; error: generation failed.
  add column status text not null default 'complete' check (status in ('complete', 'stopped', 'error')),
  -- Citation Verifier state for the message as a whole (FR-EVID-03).
  add column verification text check (verification in ('pending', 'done', 'unavailable')),
  -- Passages retrieved for the turn (evidence drawer): [{ref, chunkId, sourceId, ...}].
  add column retrieval jsonb,
  add column model text,
  -- Set when the learner regenerates or edits: the message stays for audit and feedback.
  add column superseded_at timestamptz;

drop policy "messages: owner full access" on public.messages;

create policy "messages: owner read" on public.messages
  for select to authenticated using (user_id = (select auth.uid()));

-- Learners write their own turns only; companion turns come from save_companion_message.
create policy "messages: owner insert" on public.messages
  for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and role = 'user'
    and exists (select 1 from public.sessions s where s.id = session_id and s.user_id = (select auth.uid()))
  );

create policy "messages: owner delete" on public.messages
  for delete to authenticated using (user_id = (select auth.uid()));

revoke update on public.messages from anon, authenticated;

-- ---------------------------------------------------------------------------
-- Feedback queue (FR-OPS-06, FR-CHAT-09 "This is wrong")
-- ---------------------------------------------------------------------------
alter table public.feedback
  add column reason text check (reason in ('incorrect', 'not_in_sources', 'bad_citation', 'unclear', 'other')),
  add column status text not null default 'open' check (status in ('open', 'triaged', 'resolved')),
  add constraint feedback_note_length check (char_length(note) <= 2000);

create index feedback_open_idx on public.feedback (created_at) where status = 'open';

drop policy "feedback: owner full access" on public.feedback;
create policy "feedback: owner read" on public.feedback
  for select to authenticated using (user_id = (select auth.uid()));
create policy "feedback: owner insert" on public.feedback
  for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and status = 'open'
    and resolution is null
    and (message_id is null or exists (select 1 from public.messages m where m.id = message_id and m.user_id = (select auth.uid())))
  );
-- Triage (status, resolution) is done by the team, not the learner.
revoke update on public.feedback from anon, authenticated;

-- ---------------------------------------------------------------------------
-- Companion messages and citations
-- ---------------------------------------------------------------------------

-- Inserts citations after checking each cited chunk is the caller's and in the session's Space.
create or replace function private.insert_citations(p_message_id uuid, p_space_id uuid, p_citations jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_bad int;
begin
  select count(*) into v_bad
  from jsonb_array_elements(coalesce(p_citations, '[]'::jsonb)) c
  where not exists (
    select 1 from public.source_chunks sc
    where sc.id = (c ->> 'chunk_id')::uuid and sc.user_id = v_uid and sc.space_id = p_space_id
  );
  if v_bad > 0 then
    raise exception 'citation to a passage outside this Space' using errcode = 'insufficient_privilege';
  end if;

  insert into public.message_citations (message_id, chunk_id, user_id, segment_index, verified)
  select p_message_id, (c ->> 'chunk_id')::uuid, v_uid, (c ->> 'segment_index')::int, c ->> 'verified'
  from jsonb_array_elements(coalesce(p_citations, '[]'::jsonb)) c
  on conflict (message_id, chunk_id, segment_index) do update set verified = excluded.verified;
end;
$$;
revoke all on function private.insert_citations(uuid, uuid, jsonb) from public, anon, authenticated;

create or replace function public.save_companion_message(
  p_session_id uuid,
  p_message_id uuid,
  p_content text,
  p_segments jsonb,
  p_retrieval jsonb,
  p_citations jsonb,
  p_intent text,
  p_stance text,
  p_status text,
  p_verification text,
  p_prompt_version text,
  p_model text,
  p_model_tier text
) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_space uuid;
begin
  select s.space_id into v_space from public.sessions s where s.id = p_session_id and s.user_id = v_uid;
  if v_space is null then
    raise exception 'session not found' using errcode = 'no_data_found';
  end if;
  if jsonb_typeof(p_segments) <> 'array' then
    raise exception 'segments must be an array' using errcode = 'invalid_parameter_value';
  end if;

  insert into public.messages (
    id, user_id, session_id, role, content, segments, retrieval, intent, stance, status, verification,
    prompt_version, model, model_tier
  ) values (
    p_message_id, v_uid, p_session_id, 'companion', p_content, p_segments, p_retrieval, p_intent, p_stance,
    p_status, p_verification, p_prompt_version, p_model, p_model_tier
  );
  perform private.insert_citations(p_message_id, v_space, p_citations);
  update public.sessions set last_message_at = now() where id = p_session_id;
end;
$$;
revoke execute on function public.save_companion_message(uuid, uuid, text, jsonb, jsonb, jsonb, text, text, text, text, text, text, text)
  from public, anon;
grant execute on function public.save_companion_message(uuid, uuid, text, jsonb, jsonb, jsonb, text, text, text, text, text, text, text)
  to authenticated;

-- Citation Verifier result, written a moment after the message (PRD §11.2).
-- The optional arguments fill in what was not known when the message was first saved.
create or replace function public.update_message_verification(
  p_message_id uuid,
  p_segments jsonb,
  p_verification text,
  p_citations jsonb,
  p_retrieval jsonb default null,
  p_stance text default null,
  p_prompt_version text default null,
  p_model text default null,
  p_model_tier text default null
) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_space uuid;
begin
  select s.space_id into v_space
  from public.messages m join public.sessions s on s.id = m.session_id
  where m.id = p_message_id and m.user_id = v_uid and m.role = 'companion';
  if v_space is null then
    raise exception 'message not found' using errcode = 'no_data_found';
  end if;
  if jsonb_typeof(p_segments) <> 'array' then
    raise exception 'segments must be an array' using errcode = 'invalid_parameter_value';
  end if;
  update public.messages set
    segments = p_segments,
    verification = p_verification,
    retrieval = coalesce(p_retrieval, retrieval),
    stance = coalesce(p_stance, stance),
    prompt_version = coalesce(p_prompt_version, prompt_version),
    model = coalesce(p_model, model),
    model_tier = coalesce(p_model_tier, model_tier)
  where id = p_message_id;
  delete from public.message_citations where message_id = p_message_id;
  perform private.insert_citations(p_message_id, v_space, p_citations);
end;
$$;
revoke execute on function public.update_message_verification(uuid, jsonb, text, jsonb, jsonb, text, text, text, text) from public, anon;
grant execute on function public.update_message_verification(uuid, jsonb, text, jsonb, jsonb, text, text, text, text) to authenticated;

-- Regenerate / edit last message (FR-CHAT-12): retires the latest companion reply and, when
-- given new text, replaces the learner's latest message. Returns the learner message to answer.
create or replace function public.supersede_last_turn(p_session_id uuid, p_new_content text default null)
returns table (message_id uuid, content text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_user public.messages;
begin
  if not exists (select 1 from public.sessions s where s.id = p_session_id and s.user_id = v_uid) then
    raise exception 'session not found' using errcode = 'no_data_found';
  end if;

  select * into v_user from public.messages m
  where m.session_id = p_session_id and m.role = 'user' and m.superseded_at is null
  order by m.created_at desc limit 1;
  if v_user.id is null then
    raise exception 'nothing to regenerate' using errcode = 'no_data_found';
  end if;

  update public.messages m set superseded_at = now()
  where m.session_id = p_session_id and m.role = 'companion' and m.superseded_at is null
    and m.created_at > v_user.created_at;

  if p_new_content is not null then
    if char_length(btrim(p_new_content)) = 0 or char_length(p_new_content) > 20000 then
      raise exception 'invalid message' using errcode = 'invalid_parameter_value';
    end if;
    -- The original stays for audit; the edited text becomes a new learner message.
    update public.messages set superseded_at = now() where id = v_user.id;
    insert into public.messages (user_id, session_id, role, content, intent)
    values (v_uid, p_session_id, 'user', p_new_content, v_user.intent)
    returning * into v_user;
  end if;

  return query select v_user.id, v_user.content;
end;
$$;
revoke execute on function public.supersede_last_turn(uuid, text) from public, anon;
grant execute on function public.supersede_last_turn(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- AI usage metering and daily budget (FR-OPS-01, 02)
-- ---------------------------------------------------------------------------

-- A learner can only add usage to their own account, which only lowers their own allowance.
create or replace function public.record_ai_usage(
  p_task text,
  p_tier text,
  p_model text,
  p_prompt_version text,
  p_input_tokens int,
  p_output_tokens int,
  p_cached_input_tokens int,
  p_cost_usd numeric,
  p_latency_ms int,
  p_status text
) returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null then
    raise exception 'not signed in' using errcode = 'insufficient_privilege';
  end if;
  if least(p_input_tokens, p_output_tokens, p_cached_input_tokens, p_latency_ms) < 0 or p_cost_usd < 0 then
    raise exception 'usage values must not be negative' using errcode = 'invalid_parameter_value';
  end if;
  insert into public.ai_usage (
    user_id, task, tier, model, prompt_version, input_tokens, output_tokens, cached_input_tokens, cost_usd,
    latency_ms, status
  ) values (
    (select auth.uid()), left(p_task, 100), left(p_tier, 20), left(p_model, 100), left(p_prompt_version, 100),
    p_input_tokens, p_output_tokens, p_cached_input_tokens, p_cost_usd, p_latency_ms, left(p_status, 20)
  );
end;
$$;
revoke execute on function public.record_ai_usage(text, text, text, text, int, int, int, numeric, int, text) from public, anon;
grant execute on function public.record_ai_usage(text, text, text, text, int, int, int, numeric, int, text) to authenticated;

-- Spend for the caller's current UTC day.
create or replace function public.ai_spend_today()
returns numeric
language sql
stable
security invoker
set search_path = ''
as $$
  select coalesce(sum(cost_usd), 0)
  from public.ai_usage
  where user_id = (select auth.uid())
    and created_at >= date_trunc('day', now() at time zone 'utc') at time zone 'utc';
$$;
revoke execute on function public.ai_spend_today() from public, anon;
grant execute on function public.ai_spend_today() to authenticated;
