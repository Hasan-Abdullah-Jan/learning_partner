-- Fails if any public table with a user_id column does not have RLS enabled (PRD §20.3).
\set ON_ERROR_STOP on
do $$
declare
  missing text;
begin
  select string_agg(c.relname, ', ') into missing
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public'
    and c.relkind = 'r'
    and not c.relrowsecurity
    and exists (
      select 1 from information_schema.columns col
      where col.table_schema = 'public' and col.table_name = c.relname and col.column_name = 'user_id'
    );
  if missing is not null then
    raise exception 'RLS is not enabled on: %', missing;
  end if;
end $$;
\echo 'RLS check passed: every public table with user_id has RLS enabled'
