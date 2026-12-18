-- Sources, quota, job enqueue, worker-only columns, hybrid search and concept merging.
-- Run after stub_auth.sql and all migrations. Grants are left as the migrations set them.
\set ON_ERROR_STOP on

insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'a@example.test'),
  ('22222222-2222-2222-2222-222222222222', 'b@example.test');

insert into public.spaces (id, user_id, title) values
  ('aaaaaaaa-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 'A: Biology'),
  ('bbbbbbbb-0000-0000-0000-000000000001', '22222222-2222-2222-2222-222222222222', 'B: History');

set role authenticated;
do $$ begin perform set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false); end $$;

-- Registering a source creates the row and enqueues exactly one ingest job.
select public.register_source(
  'cccccccc-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001', 'pdf', 'Cell biology',
  '11111111-1111-1111-1111-111111111111/cccccccc-0000-0000-0000-000000000001/cells.pdf',
  'application/pdf', 1024);

reset role;
do $$ begin
  assert (select count(*) from pgmq.q_ingest
           where message ->> 'source_id' = 'cccccccc-0000-0000-0000-000000000001') = 1,
    'register_source must enqueue one ingest job';
end $$;
set role authenticated;

do $$
declare
  v_a constant text := '11111111-1111-1111-1111-111111111111';
begin
  -- Not into another learner's Space.
  begin
    perform public.register_source(gen_random_uuid(), 'bbbbbbbb-0000-0000-0000-000000000001', 'pdf', 'x',
      v_a || '/x/y.pdf', 'application/pdf', 10);
    raise exception 'registered a source in another learner''s Space';
  exception when no_data_found then null;
  end;

  -- Storage path must be inside the caller's own folder for this source id.
  begin
    perform public.register_source('cccccccc-0000-0000-0000-000000000002', 'aaaaaaaa-0000-0000-0000-000000000001',
      'pdf', 'x', '22222222-2222-2222-2222-222222222222/cccccccc-0000-0000-0000-000000000002/y.pdf',
      'application/pdf', 10);
    raise exception 'accepted a storage path outside the caller''s folder';
  exception when invalid_parameter_value then null;
  end;

  -- File over 50 MB.
  begin
    perform public.register_source('cccccccc-0000-0000-0000-000000000003', 'aaaaaaaa-0000-0000-0000-000000000001',
      'pdf', 'big', v_a || '/cccccccc-0000-0000-0000-000000000003/big.pdf', 'application/pdf', 60 * 1024 * 1024);
    raise exception 'accepted a file over the size limit';
  exception when raise_exception then
    if sqlerrm <> 'quota:file_too_large' then raise; end if;
  end;

  -- Direct insert into another learner's Space is refused by RLS.
  begin
    insert into public.sources (user_id, space_id, kind, title)
    values (v_a::uuid, 'bbbbbbbb-0000-0000-0000-000000000001', 'text', 'sneaky');
    raise exception 'RLS allowed a source in another learner''s Space';
  exception when insufficient_privilege then null;
  end;

  -- Learners can rename a source but cannot touch worker-owned columns or write chunks.
  update public.sources set title = 'Cell biology (notes)' where id = 'cccccccc-0000-0000-0000-000000000001';
  begin
    update public.sources set status = 'ready' where id = 'cccccccc-0000-0000-0000-000000000001';
    raise exception 'learner changed a worker-owned column';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.source_chunks (user_id, source_id, space_id, ordinal, content)
    values (v_a::uuid, 'cccccccc-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001', 0, 'x');
    raise exception 'learner wrote a chunk';
  exception when insufficient_privilege then null;
  end;
end $$;

-- 50-source limit.
reset role;
insert into public.sources (user_id, space_id, kind, title, status)
select '11111111-1111-1111-1111-111111111111', 'aaaaaaaa-0000-0000-0000-000000000001', 'text', 'filler ' || g, 'ready'
from generate_series(1, 49) g;
set role authenticated;
do $$ begin
  begin
    perform public.register_source('cccccccc-0000-0000-0000-000000000004', 'aaaaaaaa-0000-0000-0000-000000000001',
      'text', 'one too many', '11111111-1111-1111-1111-111111111111/cccccccc-0000-0000-0000-000000000004/a.txt',
      'text/plain', 10);
    raise exception 'accepted a 51st source';
  exception when raise_exception then
    if sqlerrm <> 'quota:too_many_sources' then raise; end if;
  end;
  assert (select source_count from public.source_quota()) = 50, 'quota must count 50 sources';
end $$;

-- Worker (database owner) writes chunks; the learner can search them, B cannot.
reset role;
update public.sources set status = 'ready', index_version = 1 where id = 'cccccccc-0000-0000-0000-000000000001';
insert into public.source_chunks (user_id, source_id, space_id, ordinal, content, context_header, embedding)
values
  ('11111111-1111-1111-1111-111111111111', 'cccccccc-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001',
   0, 'Mitochondria produce ATP through oxidative phosphorylation.', 'Cell biology › Energy',
   array_fill(0.1::real, array[1536])::extensions.vector),
  ('11111111-1111-1111-1111-111111111111', 'cccccccc-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001',
   1, 'Ribosomes translate messenger RNA into proteins.', 'Cell biology › Proteins',
   array_fill(-0.1::real, array[1536])::extensions.vector);

set role authenticated;
do $$
declare
  v_top uuid;
begin
  select chunk_id into v_top
    from public.match_chunks('aaaaaaaa-0000-0000-0000-000000000001',
                             array_fill(0.1::real, array[1536])::extensions.vector, 'oxidative phosphorylation', 5)
   limit 1;
  assert (select content from public.source_chunks where id = v_top) like 'Mitochondria%',
    'hybrid search must rank the matching chunk first';

  perform set_config('request.jwt.claim.sub', '22222222-2222-2222-2222-222222222222', false);
  assert (select count(*) from public.source_chunks) = 0, 'B must not see A''s chunks';
  assert (select count(*) from public.match_chunks('aaaaaaaa-0000-0000-0000-000000000001',
            array_fill(0.1::real, array[1536])::extensions.vector, 'mitochondria', 5)) = 0,
    'B must not search A''s Space';
  perform set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);
end $$;

-- Re-processing bumps index_version and enqueues a new job; stale chunks drop out of search.
select public.reprocess_source('cccccccc-0000-0000-0000-000000000001');
do $$ begin
  assert (select index_version from public.sources where id = 'cccccccc-0000-0000-0000-000000000001') = 2,
    'reprocess must bump index_version';
  assert (select count(*) from public.match_chunks('aaaaaaaa-0000-0000-0000-000000000001',
            array_fill(0.1::real, array[1536])::extensions.vector, 'mitochondria', 5)) = 0,
    'chunks from an old index_version must not be searchable';
end $$;
reset role;
do $$ begin
  assert (select count(*) from pgmq.q_ingest
           where message ->> 'source_id' = 'cccccccc-0000-0000-0000-000000000001') = 2,
    'reprocess must enqueue a second job';
end $$;

-- Concept merge: evidence, reviews, edges and mastery follow the kept concept.
insert into public.concepts (id, user_id, space_id, name, status) values
  ('dddddddd-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 'aaaaaaaa-0000-0000-0000-000000000001', 'ATP synthesis', 'proposed'),
  ('dddddddd-0000-0000-0000-000000000002', '11111111-1111-1111-1111-111111111111', 'aaaaaaaa-0000-0000-0000-000000000001', 'ATP production', 'proposed'),
  ('dddddddd-0000-0000-0000-000000000003', '11111111-1111-1111-1111-111111111111', 'aaaaaaaa-0000-0000-0000-000000000001', 'Electron transport chain', 'accepted'),
  ('dddddddd-0000-0000-0000-000000000009', '22222222-2222-2222-2222-222222222222', 'bbbbbbbb-0000-0000-0000-000000000001', 'Treaty of Westphalia', 'accepted');
insert into public.evidence_events (user_id, concept_id, type, outcome) values
  ('11111111-1111-1111-1111-111111111111', 'dddddddd-0000-0000-0000-000000000002', 'retrieval', 'correct');
insert into public.review_queue (user_id, concept_id, due_at) values
  ('11111111-1111-1111-1111-111111111111', 'dddddddd-0000-0000-0000-000000000002', now());
insert into public.mastery_states (concept_id, user_id, level) values
  ('dddddddd-0000-0000-0000-000000000002', '11111111-1111-1111-1111-111111111111', 2);
insert into public.concept_edges (user_id, from_concept, to_concept) values
  ('11111111-1111-1111-1111-111111111111', 'dddddddd-0000-0000-0000-000000000003', 'dddddddd-0000-0000-0000-000000000002'),
  ('11111111-1111-1111-1111-111111111111', 'dddddddd-0000-0000-0000-000000000001', 'dddddddd-0000-0000-0000-000000000002');

set role authenticated;
select public.merge_concepts('dddddddd-0000-0000-0000-000000000001', array['dddddddd-0000-0000-0000-000000000002'::uuid]);
do $$ begin
  assert (select merged_into from public.concepts where id = 'dddddddd-0000-0000-0000-000000000002')
         = 'dddddddd-0000-0000-0000-000000000001', 'merged concept must point at the target';
  assert (select status from public.concepts where id = 'dddddddd-0000-0000-0000-000000000001') = 'accepted',
    'merge target becomes accepted';
  assert (select count(*) from public.evidence_events where concept_id = 'dddddddd-0000-0000-0000-000000000001') = 1,
    'evidence must follow the merged concept';
  assert (select count(*) from public.review_queue where concept_id = 'dddddddd-0000-0000-0000-000000000001') = 1,
    'reviews must follow the merged concept';
  assert (select level from public.mastery_states where concept_id = 'dddddddd-0000-0000-0000-000000000001') = 2,
    'mastery state must follow the merged concept';
  assert exists (select 1 from public.concept_edges where from_concept = 'dddddddd-0000-0000-0000-000000000003'
                   and to_concept = 'dddddddd-0000-0000-0000-000000000001'), 'edges must be re-pointed';
  assert not exists (select 1 from public.concept_edges where from_concept = to_concept), 'no self-loops';

  -- Cannot merge another learner's concept.
  begin
    perform public.merge_concepts('dddddddd-0000-0000-0000-000000000001', array['dddddddd-0000-0000-0000-000000000009'::uuid]);
    raise exception 'merged another learner''s concept';
  exception when invalid_parameter_value then null;
  end;
end $$;

reset role;
\echo 'Ingestion tests passed'
