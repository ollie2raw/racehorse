-- Rollback for 2026-12-24_daily_fritz_runs_server_only_read.sql: restores the previous signed-in select policies and privileges.
begin;
set local lock_timeout = '3s';

grant select on public.daily_fritz_runs to authenticated;
grant select on public.daily_fritz_published_challenges to authenticated;

drop policy if exists "daily_fritz_runs_read_all" on public.daily_fritz_runs;
create policy "daily_fritz_runs_read_all"
  on public.daily_fritz_runs for select to authenticated using (true);

drop policy if exists "daily_fritz_published_challenges_read" on public.daily_fritz_published_challenges;
create policy "daily_fritz_published_challenges_read"
  on public.daily_fritz_published_challenges for select to authenticated using (true);

commit;
