-- Applied to production by the owner on 2027-01-02 (Tier C).
-- Profiles: players may change only their own username and character. Everything else on the row is written by the server.
-- Restores what 2026-08-11_authoritative_ranking_and_bot_pending.sql set. Safe to re-run. Reads are unchanged.
begin;
set local lock_timeout = '3s';

revoke insert, update, delete, truncate, references, trigger on table public.profiles from public, anon, authenticated;
grant update (username, avatar_id) on table public.profiles to authenticated;

do $$
declare
  editable text;
begin
  select string_agg(a.attname, ',' order by a.attname) into editable
  from pg_catalog.pg_attribute a
  where a.attrelid = 'public.profiles'::regclass and a.attnum > 0 and not a.attisdropped
    and pg_catalog.has_column_privilege('authenticated', a.attrelid, a.attnum, 'update');
  if editable is distinct from 'avatar_id,username' then
    raise exception 'unexpected editable columns: %', editable;
  end if;
  if pg_catalog.has_table_privilege('authenticated', 'public.profiles', 'insert')
     or pg_catalog.has_table_privilege('authenticated', 'public.profiles', 'delete')
     or pg_catalog.has_any_column_privilege('anon', 'public.profiles', 'update')
     or pg_catalog.has_any_column_privilege('anon', 'public.profiles', 'insert')
     or pg_catalog.has_any_column_privilege('authenticated', 'public.profiles', 'insert')
     or not pg_catalog.has_table_privilege('authenticated', 'public.profiles', 'select')
     or not pg_catalog.has_table_privilege('service_role', 'public.profiles', 'update') then
    raise exception 'profiles access is not as expected';
  end if;
end
$$;

commit;
