-- RLS and trigger tests. Run after stub_auth.sql and all migrations.
-- Any failed assertion raises an exception and stops the run (ON_ERROR_STOP).
\set ON_ERROR_STOP on

grant select, insert, update, delete on all tables in schema public to anon, authenticated;

insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'a@example.test'),
  ('22222222-2222-2222-2222-222222222222', 'b@example.test');

-- Sign-up trigger created a profile and exactly one General Space per user.
do $$ begin
  assert (select count(*) from public.profiles) = 2, 'expected 2 profiles';
  assert (select count(*) from public.spaces where is_general) = 2, 'expected 2 General Spaces';
end $$;

-- Act as user A.
set role authenticated;
do $$ begin perform set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false); end $$;

do $$ begin
  assert (select count(*) from public.profiles) = 1, 'A must see only own profile';
  assert (select count(*) from public.spaces) = 1, 'A must see only own spaces';
end $$;

insert into public.spaces (user_id, title, goal)
  values ('11111111-1111-1111-1111-111111111111', 'Econometrics II', 'Pass the exam');

-- A cannot create rows owned by B.
do $$ begin
  begin
    insert into public.spaces (user_id, title) values ('22222222-2222-2222-2222-222222222222', 'Hijack');
    raise exception 'RLS allowed cross-user insert';
  exception when insufficient_privilege then null;
  end;
end $$;

-- A cannot update or delete B's rows (they are invisible, so zero rows change).
update public.profiles set companion_name = 'x' where user_id = '22222222-2222-2222-2222-222222222222';
delete from public.spaces where user_id = '22222222-2222-2222-2222-222222222222';

-- A cannot delete their General Space.
do $$ begin
  begin
    delete from public.spaces where is_general;
    raise exception 'General Space delete was allowed';
  exception when raise_exception then
    if sqlerrm <> 'The General Space cannot be deleted' then raise; end if;
  end;
end $$;

-- Onboarding cannot complete without age attestation.
do $$ begin
  begin
    update public.profiles set onboarded_at = now();
    raise exception 'onboarding without age attestation was allowed';
  exception when check_violation then null;
  end;
end $$;
update public.profiles set age_attested_at = now(), onboarded_at = now(), companion_name = 'Ada';

-- Anonymous users see nothing.
reset role;
set role anon;
do $$ begin perform set_config('request.jwt.claim.sub', '', false); end $$;
do $$ begin
  assert (select count(*) from public.profiles) = 0, 'anon must see no profiles';
  assert (select count(*) from public.spaces) = 0, 'anon must see no spaces';
end $$;

-- Verify as superuser that B's data is untouched and A's changes landed.
reset role;
do $$ begin
  assert (select companion_name from public.profiles where user_id = '22222222-2222-2222-2222-222222222222') is null,
    'B profile was modified';
  assert (select count(*) from public.spaces where user_id = '22222222-2222-2222-2222-222222222222') = 1,
    'B space was deleted';
  assert (select count(*) from public.spaces where user_id = '11111111-1111-1111-1111-111111111111') = 2,
    'A should have 2 spaces';
end $$;

-- Account deletion cascades everything, including the General Space.
delete from auth.users where id = '11111111-1111-1111-1111-111111111111';
do $$ begin
  assert (select count(*) from public.spaces where user_id = '11111111-1111-1111-1111-111111111111') = 0,
    'cascade delete failed';
  assert (select count(*) from public.profiles where user_id = '11111111-1111-1111-1111-111111111111') = 0,
    'profile cascade failed';
end $$;

\echo 'RLS tests passed'
