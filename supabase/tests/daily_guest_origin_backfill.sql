-- What 2027-01-01_daily_guest_origin.sql does to results from before it. Disposable database only (CI: server/scripts/verifyMigrationsApplyClean.sh):
-- it drops the column to rebuild the "before" state, so it refuses to run on a database that has any user.
\set ON_ERROR_STOP on
do $$ begin
  if exists (select 1 from auth.users) then raise exception 'not a disposable database: it has users'; end if;
end $$;

drop trigger if exists daily_fritz_guest_origin on public.daily_fritz_attempts;
drop trigger if exists rush_runs_guest_origin on public.rush_runs;
alter table public.daily_fritz_attempts drop column if exists guest_origin;
alter table public.rush_runs drop column if exists guest_origin;
alter table auth.users add column if not exists confirmed_at timestamptz;

insert into public.daily_fritz_runs (run_date, seed, fritz_tier, deal_size, winning_score, status, hand_deals)
values ('2098-02-01', 'fixture', 'standard', 7, 60, 'live', '[]');
insert into auth.users (id, is_anonymous, confirmed_at) values
  ('00000000-0000-4000-8000-000000000001', true, null),
  ('00000000-0000-4000-8000-000000000002', false, '2098-01-31'),
  ('00000000-0000-4000-8000-000000000003', false, '2098-02-02'),
  ('00000000-0000-4000-8000-000000000004', false, null);
insert into public.daily_fritz_attempts (run_date, user_id, status, started_at)
  select '2098-02-01', id, 'completed', '2098-02-01 12:00+00' from auth.users;
insert into public.rush_runs (run_date, user_id, status, started_at, ended_at, total_score, is_official)
  select '2098-02-01', id, 'completed', '2098-02-01 12:00+00', '2098-02-01 12:02+00', 100, true from auth.users;

\ir ../migrations/2027-01-01_daily_guest_origin.sql

do $$
declare
  daily text; rush text; official text;
begin
  select string_agg(guest_origin::text, ',' order by user_id) into daily from public.daily_fritz_attempts;
  select string_agg(guest_origin::text, ',' order by user_id), string_agg(is_official::text, ',' order by user_id) into rush, official from public.rush_runs;
  -- guest today, account confirmed before the play, account confirmed after it, account with no confirmation date
  if daily <> 'true,false,true,true' or rush <> daily then raise exception 'backfill marks: daily %, rush %', daily, rush; end if;
  if official <> 'false,true,true,true' then raise exception 'official slots: %', official; end if;
  if (public.rush_leaderboard_ranked_v1(100, 0, null)->>'totalPlayers')::int <> 1 then raise exception 'only the proven account result may rank'; end if;
  delete from auth.users;
  if exists (select 1 from public.daily_fritz_attempts) or exists (select 1 from public.rush_runs) then raise exception 'deleting an account left its plays'; end if;
  delete from public.daily_fritz_runs where run_date = '2098-02-01';
end $$;
