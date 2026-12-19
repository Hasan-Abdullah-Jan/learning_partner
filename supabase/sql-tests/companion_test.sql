-- Companion messages, citations, regenerate/edit, usage metering, budgets and feedback.
-- Run after stub_auth.sql and all migrations.
\set ON_ERROR_STOP on

insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'a@example.test'),
  ('22222222-2222-2222-2222-222222222222', 'b@example.test');

insert into public.spaces (id, user_id, title) values
  ('aaaaaaaa-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 'A: Econometrics'),
  ('aaaaaaaa-0000-0000-0000-000000000002', '11111111-1111-1111-1111-111111111111', 'A: Other'),
  ('bbbbbbbb-0000-0000-0000-000000000001', '22222222-2222-2222-2222-222222222222', 'B: History');

-- Ready sources with one chunk each (written by the worker, which bypasses RLS).
insert into public.sources (id, user_id, space_id, kind, title, status) values
  ('cccccccc-0000-0000-0000-00000000000a', '11111111-1111-1111-1111-111111111111', 'aaaaaaaa-0000-0000-0000-000000000001', 'markdown', 'IV notes', 'ready'),
  ('cccccccc-0000-0000-0000-00000000000c', '11111111-1111-1111-1111-111111111111', 'aaaaaaaa-0000-0000-0000-000000000002', 'markdown', 'Other', 'ready'),
  ('cccccccc-0000-0000-0000-00000000000b', '22222222-2222-2222-2222-222222222222', 'bbbbbbbb-0000-0000-0000-000000000001', 'markdown', 'Hansa', 'ready');
insert into public.source_chunks (id, user_id, space_id, source_id, ordinal, content, token_count) values
  ('dddddddd-0000-0000-0000-00000000000a', '11111111-1111-1111-1111-111111111111', 'aaaaaaaa-0000-0000-0000-000000000001', 'cccccccc-0000-0000-0000-00000000000a', 0, 'Weak instruments bias 2SLS towards OLS.', 8),
  ('dddddddd-0000-0000-0000-00000000000c', '11111111-1111-1111-1111-111111111111', 'aaaaaaaa-0000-0000-0000-000000000002', 'cccccccc-0000-0000-0000-00000000000c', 0, 'Other Space.', 2),
  ('dddddddd-0000-0000-0000-00000000000b', '22222222-2222-2222-2222-222222222222', 'bbbbbbbb-0000-0000-0000-000000000001', 'cccccccc-0000-0000-0000-00000000000b', 0, 'Lübeck.', 2);

set role authenticated;
do $$ begin perform set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false); end $$;

insert into public.sessions (id, user_id, space_id, title)
values ('eeeeeeee-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 'aaaaaaaa-0000-0000-0000-000000000001', 'Weak instruments');
insert into public.messages (user_id, session_id, role, content, intent)
values ('11111111-1111-1111-1111-111111111111', 'eeeeeeee-0000-0000-0000-000000000001', 'user', 'Why?', 'understand');

do $$
declare
  v_a constant uuid := '11111111-1111-1111-1111-111111111111';
  v_session constant uuid := 'eeeeeeee-0000-0000-0000-000000000001';
  v_msg constant uuid := 'ffffffff-0000-0000-0000-000000000001';
  v_cite constant jsonb := '[{"chunk_id":"dddddddd-0000-0000-0000-00000000000a","segment_index":0,"verified":"pending"}]';
begin
  -- Learners cannot write companion turns directly.
  begin
    insert into public.messages (user_id, session_id, role, content) values (v_a, v_session, 'companion', 'forged');
    raise exception 'inserted a companion message directly';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.message_citations (message_id, chunk_id, user_id, segment_index)
    values (gen_random_uuid(), 'dddddddd-0000-0000-0000-00000000000a', v_a, 0);
    raise exception 'inserted a citation directly';
  exception when insufficient_privilege then null;
  end;

  -- Through the function, with a citation to a passage in this Space.
  perform public.save_companion_message(v_session, v_msg, 'Because…', '[{"text":"Because…","label":"sourced"}]', '[]',
    v_cite, 'understand', 'explainer', 'complete', 'pending', 'v', 'local/dev-v1', 'main');
  assert (select count(*) from public.message_citations where message_id = v_msg and verified = 'pending') = 1, 'citation saved';
  assert (select last_message_at > created_at from public.sessions where id = v_session), 'session touched';

  -- A citation to another Space (even the learner's own) or another learner is refused.
  begin
    perform public.save_companion_message(v_session, gen_random_uuid(), 'x', '[]', '[]',
      '[{"chunk_id":"dddddddd-0000-0000-0000-00000000000c","segment_index":0,"verified":"pending"}]',
      'understand', null, 'complete', 'pending', 'v', 'm', 'main');
    raise exception 'cited a passage from another Space';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.save_companion_message(v_session, gen_random_uuid(), 'x', '[]', '[]',
      '[{"chunk_id":"dddddddd-0000-0000-0000-00000000000b","segment_index":0,"verified":"pending"}]',
      'understand', null, 'complete', 'pending', 'v', 'm', 'main');
    raise exception 'cited another learner''s passage';
  exception when insufficient_privilege then null;
  end;

  -- Verifier result replaces the citation states.
  perform public.update_message_verification(v_msg, '[{"text":"Because…","label":"inferred"}]', 'done',
    '[{"chunk_id":"dddddddd-0000-0000-0000-00000000000a","segment_index":0,"verified":"partial"}]');
  assert (select verified from public.message_citations where message_id = v_msg) = 'partial', 'verification saved';
  assert (select verification from public.messages where id = v_msg) = 'done', 'message verification saved';

  -- Learners cannot rewrite messages in place.
  begin
    update public.messages set content = 'changed' where id = v_msg;
    raise exception 'updated a message directly';
  exception when insufficient_privilege then null;
  end;

  -- Regenerate retires the reply; edit also replaces the learner's message.
  perform public.supersede_last_turn(v_session);
  assert (select superseded_at is not null from public.messages where id = v_msg), 'reply superseded';
  assert (select content from public.supersede_last_turn(v_session, 'Why, exactly?')) = 'Why, exactly?', 'edited message returned';
  assert (select count(*) from public.messages where session_id = v_session and role = 'user' and superseded_at is null) = 1,
    'one live learner message after edit';

  -- Usage: own rows only, never negative; spend sums today's cost.
  perform public.record_ai_usage('companion.turn', 'main', 'anthropic/claude-opus-5-5', 'v', 1000, 200, 0, 0.25, 900, 'ok');
  perform public.record_ai_usage('companion.verify', 'fast', 'anthropic/claude-haiku-5-5', 'v', 500, 50, 0, 0.5, 300, 'ok');
  begin
    perform public.record_ai_usage('x', 'fast', 'm', null, 1, 1, 0, -5, 1, 'ok');
    raise exception 'accepted a negative cost';
  exception when invalid_parameter_value then null;
  end;
  assert public.ai_spend_today() = 0.75, 'spend today';

  -- "This is wrong" goes into the open queue; triage fields are not the learner's.
  insert into public.feedback (user_id, message_id, kind, reason, note) values (v_a, v_msg, 'wrong', 'bad_citation', 'Page is wrong');
  begin
    update public.feedback set status = 'resolved' where message_id = v_msg;
    raise exception 'learner resolved their own feedback';
  exception when insufficient_privilege then null;
  end;
end $$;

-- Learner B sees none of it and cannot act on A's session.
do $$ begin perform set_config('request.jwt.claim.sub', '22222222-2222-2222-2222-222222222222', false); end $$;
do $$
begin
  assert (select count(*) from public.messages) = 0, 'B sees no messages';
  assert (select count(*) from public.message_citations) = 0, 'B sees no citations';
  assert (select count(*) from public.feedback) = 0, 'B sees no feedback';
  assert public.ai_spend_today() = 0, 'B has spent nothing';
  begin
    perform public.save_companion_message('eeeeeeee-0000-0000-0000-000000000001', gen_random_uuid(), 'x', '[]', '[]', '[]',
      'understand', null, 'complete', 'done', 'v', 'm', 'main');
    raise exception 'B wrote into A''s session';
  exception when no_data_found then null;
  end;
  begin
    perform public.supersede_last_turn('eeeeeeee-0000-0000-0000-000000000001');
    raise exception 'B regenerated in A''s session';
  exception when no_data_found then null;
  end;
  begin
    insert into public.feedback (user_id, message_id, kind) values ('22222222-2222-2222-2222-222222222222', 'ffffffff-0000-0000-0000-000000000001', 'wrong');
    raise exception 'B filed feedback on A''s message';
  exception when insufficient_privilege then null;
  end;
end $$;

reset role;
\echo 'companion_test: ok'
