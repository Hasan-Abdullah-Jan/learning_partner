-- FR-AUTH-02, FR-AUTH-03, FR-LM-01: finish onboarding in one transaction.
-- SECURITY INVOKER: runs as the calling learner, so RLS applies to every write.

create or replace function public.complete_onboarding(
  p_timezone text,
  p_companion_name text default null,
  p_goal text default null,
  p_space_title text default null,
  p_deadline timestamptz default null,
  p_assertions jsonb default '[]'::jsonb
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_space uuid;
  v_item jsonb;
begin
  if v_user is null then
    raise exception 'Not signed in' using errcode = '28000';
  end if;

  if exists (select 1 from public.profiles where user_id = v_user and onboarded_at is not null) then
    raise exception 'Onboarding already completed' using errcode = 'P0001';
  end if;

  if p_goal is not null then
    insert into public.spaces (user_id, title, goal, deadline)
    values (v_user, coalesce(nullif(p_space_title, ''), 'My first Space'), p_goal, p_deadline)
    returning id into v_space;
  end if;

  for v_item in select * from jsonb_array_elements(p_assertions) loop
    insert into public.learner_assertions (user_id, layer, key, statement, confidence, scope, source)
    values (
      v_user,
      v_item->>'layer',
      v_item->>'key',
      v_item->>'statement',
      (v_item->>'confidence')::real,
      case
        when coalesce((v_item->>'space_scoped')::boolean, false) and v_space is not null then 'space:' || v_space
        else 'global'
      end,
      v_item->>'source'
    )
    on conflict (user_id, key, scope) do update
      set statement = excluded.statement,
          confidence = excluded.confidence,
          source = excluded.source,
          last_confirmed_at = now();
  end loop;

  update public.profiles
     set timezone = p_timezone,
         companion_name = nullif(p_companion_name, ''),
         age_attested_at = now(),
         onboarded_at = now()
   where user_id = v_user;

  return v_space;
end;
$$;

revoke execute on function public.complete_onboarding(text, text, text, text, timestamptz, jsonb) from public, anon;
grant execute on function public.complete_onboarding(text, text, text, text, timestamptz, jsonb) to authenticated;
