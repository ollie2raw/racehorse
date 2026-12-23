-- Moderation: owner verification grids. READ-ONLY. Production SQL editor.
--
-- The Supabase SQL editor shows the grid of the LAST statement only, so this file is ONE STATEMENT PER BLOCK: paste one block, press Run,
-- read its grid, then clear the editor and paste the next. Every grid has the same columns: what_is_checked | expected | found | ok.
-- Every row's ok must be true. If any row says false, copy the whole grid back to engineering; do not fix anything by hand.
--
-- By design user_reports and user_blocks have ROW LEVEL SECURITY ON and NO POLICIES and NO CLIENT GRANTS: only the game server (service role)
-- can read or write them. So "policies exist" would be the WRONG thing to look for: the correct state is RLS on, 0 policies, and
-- no grants to the browser roles (anon, authenticated).

-- ===== BLOCK 1 of 6: the two tables exist, and row level security is switched on =====
select c.relname as what_is_checked, 'exists, rls = true' as expected,
       'exists, rls = ' || c.relrowsecurity as found, c.relrowsecurity as ok
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'public' and c.relname in ('user_reports', 'user_blocks') and c.relkind = 'r'
union all
select t.name, 'exists, rls = true', 'MISSING', false
  from (values ('user_reports'), ('user_blocks')) as t(name)
 where not exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
                    where n.nspname = 'public' and c.relname = t.name and c.relkind = 'r')
 order by 1;

-- ===== BLOCK 2 of 6: no browser-facing access: 0 policies, no grants to anon / authenticated / public, service role can read and write =====
select 'policies on ' || t.name as what_is_checked, '0 (server-only by design)' as expected,
       (select count(*) from pg_policies p where p.schemaname = 'public' and p.tablename = t.name)::text as found,
       (select count(*) from pg_policies p where p.schemaname = 'public' and p.tablename = t.name) = 0 as ok
  from (values ('user_reports'), ('user_blocks')) as t(name)
union all
select 'client grants on ' || t.name, '0 rows for anon, authenticated, public',
       (select count(*) from information_schema.role_table_grants g
         where g.table_schema = 'public' and g.table_name = t.name and g.grantee in ('anon', 'authenticated', 'public'))::text,
       (select count(*) from information_schema.role_table_grants g
         where g.table_schema = 'public' and g.table_name = t.name and g.grantee in ('anon', 'authenticated', 'public')) = 0
  from (values ('user_reports'), ('user_blocks')) as t(name)
union all
select 'service_role privileges on ' || t.name, 'SELECT, INSERT, UPDATE, DELETE',
       coalesce((select string_agg(g.privilege_type, ', ' order by g.privilege_type) from information_schema.role_table_grants g
                  where g.table_schema = 'public' and g.table_name = t.name and g.grantee = 'service_role'), 'none'),
       (select count(*) from information_schema.role_table_grants g
         where g.table_schema = 'public' and g.table_name = t.name and g.grantee = 'service_role'
           and g.privilege_type in ('SELECT', 'INSERT', 'UPDATE', 'DELETE')) = 4
  from (values ('user_reports'), ('user_blocks')) as t(name)
 order by 1;

-- ===== BLOCK 3 of 6: the functions exist and the browser roles cannot call the trigger function =====
select f.name as what_is_checked, 'function exists' as expected,
       case when to_regprocedure(f.sig) is not null then 'exists' else 'MISSING' end as found,
       to_regprocedure(f.sig) is not null as ok
  from (values ('username_policy_violation', 'public.username_policy_violation(text)'),
               ('profiles_enforce_username_policy', 'public.profiles_enforce_username_policy()'),
               ('friends_refuse_blocked_pair', 'public.friends_refuse_blocked_pair()'),
               ('handle_new_user', 'public.handle_new_user()')) as f(name, sig)
union all
select 'friends_refuse_blocked_pair: callable by anon', 'false',
       coalesce(has_function_privilege('anon', 'public.friends_refuse_blocked_pair()', 'execute')::text, 'function missing'),
       coalesce(not has_function_privilege('anon', 'public.friends_refuse_blocked_pair()', 'execute'), false)
union all
select 'friends_refuse_blocked_pair: callable by authenticated', 'false',
       coalesce(has_function_privilege('authenticated', 'public.friends_refuse_blocked_pair()', 'execute')::text, 'function missing'),
       coalesce(not has_function_privilege('authenticated', 'public.friends_refuse_blocked_pair()', 'execute'), false)
 order by 1;

-- ===== BLOCK 4 of 6: the three triggers exist and are ENABLED (tgenabled = O means "fires normally") =====
select t.name as what_is_checked, 'exists and enabled' as expected,
       coalesce((select case g.tgenabled when 'O' then 'enabled' when 'D' then 'DISABLED' else 'other: ' || g.tgenabled::text end
                   from pg_trigger g where g.tgname = t.name and g.tgrelid = t.rel::regclass and not g.tgisinternal), 'MISSING') as found,
       coalesce((select g.tgenabled = 'O' from pg_trigger g where g.tgname = t.name and g.tgrelid = t.rel::regclass and not g.tgisinternal), false) as ok
  from (values ('profiles_username_policy', 'public.profiles'),
               ('friends_refuse_blocked_pair', 'public.friends'),
               ('on_auth_user_created', 'auth.users')) as t(name, rel)
 order by 1;

-- ===== BLOCK 5 of 6: deleting an account removes its reports and blocks (every user column cascades from auth.users) =====
select c.conrelid::regclass::text || '.' || a.attname as what_is_checked, 'ON DELETE CASCADE' as expected,
       case c.confdeltype when 'c' then 'CASCADE' when 'n' then 'SET NULL' when 'a' then 'NO ACTION' when 'r' then 'RESTRICT' else c.confdeltype::text end as found,
       c.confdeltype = 'c' as ok
  from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any (c.conkey)
 where c.contype = 'f' and c.confrelid = 'auth.users'::regclass
   and c.conrelid in ('public.user_reports'::regclass, 'public.user_blocks'::regclass)
 order by 1;

-- ===== BLOCK 6 of 6: the data rules the server relies on exist (report categories, one report per reporter/target/category, no self-report, no self-block) =====
select t.name as what_is_checked, 'constraint exists' as expected,
       case when exists (select 1 from pg_constraint c where c.conname = t.name and c.conrelid = t.rel::regclass) then 'exists' else 'MISSING' end as found,
       exists (select 1 from pg_constraint c where c.conname = t.name and c.conrelid = t.rel::regclass) as ok
  from (values ('user_reports_not_self', 'public.user_reports'),
               ('user_reports_once_per_category', 'public.user_reports'),
               ('user_reports_category_check', 'public.user_reports'),
               -- After M1 (2026-12-23_user_reports_handled_status.sql) is applied, also expect user_reports_status_check,
               -- user_reports_handled_consistency and index user_reports_open_idx (13 constraints, 7 indexes in verify.sql V6). Not listed here: this kit runs before M1.
               ('user_blocks_not_self', 'public.user_blocks'),
               ('user_blocks_pkey', 'public.user_blocks')) as t(name, rel)
 order by 1;
