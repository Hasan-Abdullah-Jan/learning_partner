-- Tests for public.complete_onboarding. Run after stub_auth.sql and all migrations.
\set ON_ERROR_STOP on

grant select, insert, update, delete on all tables in schema public to anon, authenticated;

insert into auth.users (id, email) values
  ('33333333-3333-3333-3333-333333333333', 'c@example.test'),
  ('44444444-4444-4444-4444-444444444444', 'd@example.test');

set role authenticated;
do $$ begin perform set_config('request.jwt.claim.sub', '33333333-3333-3333-3333-333333333333', false); end $$;

do $$
declare v_space uuid;
begin
  v_space := public.complete_onboarding(
    'Europe/London', 'Ada', 'Pass Econometrics II', 'Pass Econometrics II', '2027-01-14 23:59+00',
    '[{"layer":"goals","key":"goal.primary","statement":"Pass Econometrics II","confidence":1,"source":"onboarding","space_scoped":true},
      {"layer":"behaviour","key":"preference.teaching_order","statement":"Prefers examples first.","confidence":0.9,"source":"stated_by_learner"}]'
  );
  assert v_space is not null, 'space id expected';
  assert (select count(*) from public.spaces) = 2, 'General + new Space expected';
  assert (select scope from public.learner_assertions where key = 'goal.primary') = 'space:' || v_space, 'goal scoped to space';
  assert (select scope from public.learner_assertions where key = 'preference.teaching_order') = 'global', 'preference global';
  assert (select onboarded_at is not null and age_attested_at is not null and companion_name = 'Ada' and timezone = 'Europe/London'
          from public.profiles), 'profile updated';
end $$;

-- A second call is rejected and changes nothing.
do $$ begin
  begin
    perform public.complete_onboarding('UTC');
    raise exception 'second onboarding allowed';
  exception when raise_exception then
    if sqlerrm <> 'Onboarding already completed' then raise; end if;
  end;
  assert (select timezone from public.profiles) = 'Europe/London', 'profile changed by second call';
end $$;

-- Skipping everything except attestation works and creates no Space.
do $$ begin perform set_config('request.jwt.claim.sub', '44444444-4444-4444-4444-444444444444', false); end $$;
do $$ begin
  assert public.complete_onboarding('UTC') is null, 'no space expected';
  assert (select count(*) from public.spaces) = 1, 'only the General Space expected';
  assert (select onboarded_at is not null from public.profiles), 'onboarded';
end $$;

-- A failure part-way rolls back everything (invalid layer violates a check constraint).
reset role;
update public.profiles set onboarded_at = null, age_attested_at = null where user_id = '44444444-4444-4444-4444-444444444444';
set role authenticated;
do $$ begin
  begin
    perform public.complete_onboarding('UTC', null, 'Goal', 'Goal', null,
      '[{"layer":"nonsense","key":"k","statement":"s","confidence":1,"source":"onboarding"}]');
    raise exception 'invalid assertion accepted';
  exception when check_violation then null;
  end;
  assert (select count(*) from public.spaces) = 1, 'space insert was not rolled back';
  assert (select onboarded_at is null from public.profiles), 'profile update was not rolled back';
end $$;

-- Anonymous callers cannot run it.
reset role;
set role anon;
do $$ begin
  begin
    perform public.complete_onboarding('UTC');
    raise exception 'anon allowed';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

\echo 'Onboarding tests passed'
