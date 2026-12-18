-- Ingestion plumbing: job queues (ADR-003), the sources storage bucket, upload quota
-- (FR-SRC-12), live status via Realtime (FR-SRC-06), re-processing (FR-SRC-11) and
-- concept merging (FR-MAST-10).

create extension if not exists pgmq;

-- Queues carry IDs only, never document content (ADR-003).
do $$
begin
  if not exists (select 1 from pgmq.list_queues() where queue_name = 'ingest') then
    perform pgmq.create('ingest');
  end if;
  if not exists (select 1 from pgmq.list_queues() where queue_name = 'concepts') then
    perform pgmq.create('concepts');
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Upload quota (FR-SRC-12). Limits are set here; change them with a migration.
-- ---------------------------------------------------------------------------
create or replace function public.source_quota()
returns table (source_count int, source_limit int, bytes_used bigint, bytes_limit bigint, file_bytes_limit bigint)
language sql
stable
security invoker
set search_path = ''
as $$
  select count(*)::int,
         50,
         coalesce(sum(s.size_bytes), 0)::bigint,
         500::bigint * 1024 * 1024,
         50::bigint * 1024 * 1024
  from public.sources s
  where s.user_id = (select auth.uid());
$$;

-- Registers an uploaded file (or pasted text already written to storage) as a source.
-- The row insert enqueues the ingestion job in the same transaction (trigger below).
create or replace function public.register_source(
  p_source_id uuid,
  p_space_id uuid,
  p_kind text,
  p_title text,
  p_storage_path text,
  p_mime_type text,
  p_size_bytes bigint
) returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  q record;
begin
  if v_user is null then
    raise exception 'Not signed in' using errcode = '42501';
  end if;
  if not public.owns_space(p_space_id) then
    raise exception 'Space not found' using errcode = 'P0002';
  end if;
  if p_storage_path is null or p_storage_path not like v_user::text || '/' || p_source_id::text || '/%' then
    raise exception 'Invalid storage path' using errcode = '22023';
  end if;

  select * into q from public.source_quota();
  if p_size_bytes > q.file_bytes_limit then
    raise exception 'quota:file_too_large' using errcode = 'P0001';
  end if;
  if q.source_count >= q.source_limit then
    raise exception 'quota:too_many_sources' using errcode = 'P0001';
  end if;
  if q.bytes_used + p_size_bytes > q.bytes_limit then
    raise exception 'quota:storage_full' using errcode = 'P0001';
  end if;

  insert into public.sources (id, user_id, space_id, kind, title, storage_path, mime_type, size_bytes)
  values (p_source_id, v_user, p_space_id, p_kind, left(p_title, 300), p_storage_path, p_mime_type, p_size_bytes);
  return p_source_id;
end;
$$;

revoke execute on function public.register_source(uuid, uuid, text, text, text, text, bigint) from public, anon;
grant execute on function public.register_source(uuid, uuid, text, text, text, text, bigint) to authenticated;

-- ---------------------------------------------------------------------------
-- Enqueue: every source that becomes 'pending' gets an ingest job.
-- ---------------------------------------------------------------------------
create or replace function private.enqueue_source_ingest()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'pending' and (tg_op = 'INSERT' or old.status is distinct from 'pending') then
    perform pgmq.send('ingest', jsonb_build_object('source_id', new.id, 'index_version', new.index_version));
  end if;
  return new;
end;
$$;

revoke all on function private.enqueue_source_ingest() from public, anon, authenticated;

create trigger sources_enqueue_ingest
  after insert or update of status on public.sources
  for each row execute function private.enqueue_source_ingest();

-- FR-SRC-11: re-process. Bumps index_version so stale chunks and jobs are ignored.
create or replace function public.reprocess_source(p_source_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.sources
     set status = 'pending', stage = null, error = null, chunk_count = 0,
         concepts_status = 'pending', index_version = index_version + 1, processed_at = null
   where id = p_source_id and user_id = (select auth.uid()) and status in ('ready', 'failed');
  if not found then
    raise exception 'Source not found or still processing' using errcode = 'P0002';
  end if;
end;
$$;

revoke execute on function public.reprocess_source(uuid) from public, anon;
grant execute on function public.reprocess_source(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- FR-MAST-10: merge concepts. Evidence, misconceptions, reviews, practice items and
-- prerequisite edges follow the merged concept. Security definer because learners cannot
-- write evidence directly; ownership of every concept is checked first.
-- ---------------------------------------------------------------------------
create or replace function public.merge_concepts(p_target uuid, p_merge uuid[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_space uuid;
  v_ids uuid[];
begin
  if v_user is null then
    raise exception 'Not signed in' using errcode = '42501';
  end if;
  v_ids := array(select distinct x from unnest(p_merge) x where x is not null and x <> p_target);
  if cardinality(v_ids) = 0 then
    raise exception 'Choose at least one concept to merge' using errcode = '22023';
  end if;

  select space_id into v_space
    from public.concepts
   where id = p_target and user_id = v_user and merged_into is null;
  if v_space is null then
    raise exception 'Concept not found' using errcode = 'P0002';
  end if;
  if (select count(*) from public.concepts
       where id = any (v_ids) and user_id = v_user and space_id = v_space and merged_into is null)
     <> cardinality(v_ids) then
    raise exception 'Concepts must belong to the same Space' using errcode = '22023';
  end if;

  update public.evidence_events set concept_id = p_target where concept_id = any (v_ids);
  update public.misconceptions set concept_id = p_target where concept_id = any (v_ids);
  update public.review_queue set concept_id = p_target where concept_id = any (v_ids);
  update public.practice_items
     set concept_ids = array(
       select distinct case when c = any (v_ids) then p_target else c end from unnest(concept_ids) c)
   where concept_ids && v_ids;

  insert into public.concept_edges (user_id, from_concept, to_concept)
  select v_user,
         case when e.from_concept = any (v_ids) then p_target else e.from_concept end,
         case when e.to_concept = any (v_ids) then p_target else e.to_concept end
    from public.concept_edges e
   where (e.from_concept = any (v_ids) or e.to_concept = any (v_ids))
     -- An edge between the target and a merged concept would become a self-loop: drop it.
     and (case when e.from_concept = any (v_ids) then p_target else e.from_concept end)
         <> (case when e.to_concept = any (v_ids) then p_target else e.to_concept end)
  on conflict do nothing;
  delete from public.concept_edges where from_concept = any (v_ids) or to_concept = any (v_ids);

  -- Keep the target's mastery state; otherwise adopt the strongest one being merged.
  -- Levels are recomputed from evidence by the Mastery Engine (Days 24–27).
  if not exists (select 1 from public.mastery_states where concept_id = p_target) then
    update public.mastery_states set concept_id = p_target
     where concept_id = (select concept_id from public.mastery_states
                          where concept_id = any (v_ids) order by level desc, updated_at desc limit 1);
  end if;
  delete from public.mastery_states where concept_id = any (v_ids);

  update public.concepts set merged_into = p_target where merged_into = any (v_ids);
  update public.concepts set merged_into = p_target where id = any (v_ids);
  update public.concepts set status = 'accepted' where id = p_target;
end;
$$;

revoke execute on function public.merge_concepts(uuid, uuid[]) from public, anon;
grant execute on function public.merge_concepts(uuid, uuid[]) to authenticated;

-- ---------------------------------------------------------------------------
-- Supabase-only parts: storage bucket and policies, Realtime publication.
-- Guarded so the migrations also run on plain PostgreSQL in tests.
-- ---------------------------------------------------------------------------
do $$
begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('sources', 'sources', false, 52428800, array[
      'application/pdf',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'text/plain',
      'text/markdown'
    ])
    on conflict (id) do update
      set public = false,
          file_size_limit = excluded.file_size_limit,
          allowed_mime_types = excluded.allowed_mime_types;

    -- Objects live at {user_id}/{source_id}/{file name}; learners reach only their own folder.
    execute $p$
      create policy "sources bucket: owner insert" on storage.objects
        for insert to authenticated
        with check (bucket_id = 'sources' and (storage.foldername(name))[1] = (select auth.uid())::text)
    $p$;
    execute $p$
      create policy "sources bucket: owner read" on storage.objects
        for select to authenticated
        using (bucket_id = 'sources' and (storage.foldername(name))[1] = (select auth.uid())::text)
    $p$;
    execute $p$
      create policy "sources bucket: owner delete" on storage.objects
        for delete to authenticated
        using (bucket_id = 'sources' and (storage.foldername(name))[1] = (select auth.uid())::text)
    $p$;
  end if;

  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.sources;
  end if;
end $$;
