-- Rollback for 2027-01-01_daily_guest_origin.sql: nothing is stamped or excluded as guest play any more.
-- ONLY if GUEST_DAILY_PLAY_ENABLED was never true. Once guests have played, this would put their results on the boards: switch the flag off instead, which
-- stops new guest starts and keeps the old results excluded.
-- Keep the flag off afterwards: the server still sees the column and would accept guest starts that nothing stamps. Applying the migration again later does
-- not bring back the marks this clears.
-- The columns stay (a running server may still be asking for them) and the ranking function stays (with nothing stamped it ranks every account's runs).
begin;
set local lock_timeout = '3s';

drop trigger if exists daily_fritz_guest_origin on public.daily_fritz_attempts;
drop trigger if exists rush_runs_guest_origin on public.rush_runs;
drop function if exists public.stamp_daily_guest_origin();

alter table public.daily_fritz_attempts alter column guest_origin set default false;
alter table public.rush_runs alter column guest_origin set default false;
update public.daily_fritz_attempts set guest_origin = false where guest_origin;
update public.rush_runs set guest_origin = false where guest_origin;

commit;
