-- For a freshly migrated, disposable test database only (CI: server/scripts/verifyMigrationsApplyClean.sh). Never production.
-- Players write only their username and character; everything else on a profile, and the retired tables, belong to the server.
do $$
declare
  editable text;
  t text;
begin
  select string_agg(a.attname, ',' order by a.attname) into editable from pg_attribute a
   where a.attrelid = 'public.profiles'::regclass and a.attnum > 0 and not a.attisdropped
     and has_column_privilege('authenticated', a.attrelid, a.attnum, 'update');
  if editable is distinct from 'avatar_id,username' then raise exception 'players can edit: %', editable; end if;
  if has_any_column_privilege('anon', 'public.profiles', 'insert, update') or has_any_column_privilege('authenticated', 'public.profiles', 'insert')
     or has_table_privilege('authenticated', 'public.profiles', 'delete') then
    raise exception 'clients can create or delete profiles';
  end if;
  foreach t in array array['daily_puzzle_scores', 'gauntlet_attempts'] loop
    if to_regclass('public.' || t) is not null and has_any_column_privilege('authenticated', 'public.' || t, 'insert, update') then
      raise exception 'clients can write %', t;
    end if;
  end loop;
end
$$;
