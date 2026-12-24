-- Daily Fritz: day content readable by the server only (Tier C; DRAFT, the owner applies; see docs/ops/daily-seed-owner-steps.md).
--
-- Property. The deals, seeds and published challenge content of a Daily day are not readable by signed-in clients, whatever the date. The app
-- server reads these tables with the service role, which bypasses row level security; no client code selects from them (searched client/ and e2e/).
--
-- What it does. Drops the two policies that let any signed-in role select every row of public.daily_fritz_runs and
-- public.daily_fritz_published_challenges, and revokes table privileges from anon and authenticated. With row level security on and no select policy
-- the default is deny. The "no client write" policies stay as they are.
--
-- Safe to re-run. One short transaction with a 3 second lock timeout. Rollback: supabase/rollbacks/2026-12-24_daily_fritz_runs_server_only_read.sql.
-- Verify (read-only), run before and after:
--   select tablename, policyname, cmd, roles from pg_policies
--    where schemaname = 'public' and tablename in ('daily_fritz_runs', 'daily_fritz_published_challenges') order by 1, 2;
--   select grantee, table_name, privilege_type from information_schema.role_table_grants
--    where table_schema = 'public' and table_name in ('daily_fritz_runs', 'daily_fritz_published_challenges')
--      and grantee in ('anon', 'authenticated') order by 2, 1, 3;

begin;
set local lock_timeout = '3s';

drop policy if exists "daily_fritz_runs_read_all" on public.daily_fritz_runs;
drop policy if exists "daily_fritz_published_challenges_read" on public.daily_fritz_published_challenges;

revoke all on public.daily_fritz_runs from anon, authenticated;
revoke all on public.daily_fritz_published_challenges from anon, authenticated;

commit;
