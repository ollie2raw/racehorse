-- Guest origin: a Daily Fritz set or Puzzle Rush run started by a guest stays out of every ranking and streak for good, also after the guest makes an account.
--
-- Needs 2026-11-02_guest_play_g2b.sql first. The server works with or without this applied (server/src/guests/guestOrigin.ts) and notices it within a minute.
-- It changes no sign-in setting and no flag. Older rows: see docs/ops/guest-origin.md, which has a read-only count to run BEFORE this.
-- All changes commit together. Undo: supabase/rollbacks/2027-01-01_daily_guest_origin.sql.
begin;
set local lock_timeout = '3s';

alter table public.daily_fritz_attempts add column if not exists guest_origin boolean;
alter table public.rush_runs add column if not exists guest_origin boolean;

-- Never infer that a historical result was earned as an account simply because
-- its owner is permanent today. Supabase confirmed_at is the first email/phone
-- confirmation. The minimal clean-apply auth fixture omits it. Missing evidence
-- defaults to private history. Reapplication never changes an existing stamp.
update public.daily_fritz_attempts a
   set guest_origin = u.is_anonymous is not false
       or coalesce((to_jsonb(u)->>'confirmed_at')::timestamptz >= a.started_at, true)
  from auth.users u
 where u.id = a.user_id and a.guest_origin is null;

update public.rush_runs r
   set guest_origin = u.is_anonymous is not false
       or coalesce((to_jsonb(u)->>'confirmed_at')::timestamptz >= r.started_at, true)
  from auth.users u
 where u.id = r.user_id and r.guest_origin is null;

-- A current guest's run must not hold the day's one official slot, which belongs to the first run they start with an account.
update public.rush_runs r set is_official = false
  from auth.users u
 where u.id = r.user_id and u.is_anonymous and r.guest_origin and r.is_official;

alter table public.daily_fritz_attempts alter column guest_origin set not null;
alter table public.rush_runs alter column guest_origin set not null;

-- Both the transactional and direct writers pass through the same insert.
-- On subsequent writes (including upsert after conversion), keep the original
-- stamp. No status change or retry should be able to move a run between users.
create or replace function public.stamp_daily_guest_origin()
returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if tg_op = 'INSERT' then
    select u.is_anonymous is not false into strict new.guest_origin
      from auth.users u where u.id = new.user_id;
  else
    if new.user_id is distinct from old.user_id then
      raise exception 'daily play owner is immutable' using errcode = '23514';
    end if;
    new.guest_origin := old.guest_origin;
  end if;

  if tg_table_name = 'rush_runs' and new.guest_origin then
    new.is_official := false;
  end if;
  return new;
end;
$$;
revoke execute on function public.stamp_daily_guest_origin() from public, anon, authenticated;

drop trigger if exists daily_fritz_guest_origin on public.daily_fritz_attempts;
create trigger daily_fritz_guest_origin before insert or update on public.daily_fritz_attempts
  for each row execute function public.stamp_daily_guest_origin();

drop trigger if exists rush_runs_guest_origin on public.rush_runs;
create trigger rush_runs_guest_origin before insert or update on public.rush_runs
  for each row execute function public.stamp_daily_guest_origin();

-- Keep the all-time best-run ordering, page and self contract. Filter before
-- picking each user's best so an earlier guest high score cannot displace a
-- later eligible score. The marker lets the server detect an older RPC body.
create or replace function public.rush_leaderboard_ranked_v1(
  p_limit integer default 50,
  p_offset integer default 0,
  p_user_id uuid default null
) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  with best as (
    select distinct on (r.user_id)
      r.id, r.user_id, r.username, r.total_score, r.puzzles_solved, r.ended_at
    from public.rush_runs r
    left join public.profiles p on p.id = r.user_id
    where r.status = 'completed' and r.guest_origin is false and coalesce(p.is_guest, false) = false
    order by r.user_id, r.total_score desc, r.puzzles_solved desc, r.ended_at asc nulls last, r.id asc
  ),
  ranked as (
    select
      row_number() over (order by total_score desc, puzzles_solved desc, ended_at asc nulls last, id asc) as rank,
      id, user_id, username, total_score, puzzles_solved, ended_at
    from best
  ),
  page as (
    select * from ranked
    order by rank
    limit least(greatest(coalesce(p_limit, 50), 1), 100)
    offset greatest(coalesce(p_offset, 0), 0)
  )
  select jsonb_build_object(
    'originFiltered', true,
    'rows', coalesce(
      (select jsonb_agg(jsonb_build_object(
        'rank', rank,
        'userId', user_id,
        'username', username,
        'totalScore', total_score,
        'puzzlesSolved', puzzles_solved,
        'runId', id,
        'achievedAt', ended_at
      ) order by rank) from page),
      '[]'::jsonb
    ),
    'totalPlayers', (select count(*) from ranked),
    'self', (
      select jsonb_build_object(
        'rank', rank,
        'userId', user_id,
        'username', username,
        'totalScore', total_score,
        'puzzlesSolved', puzzles_solved,
        'runId', id,
        'achievedAt', ended_at
      )
      from ranked
      where p_user_id is not null and user_id = p_user_id
    )
  );
$$;

revoke execute on function public.rush_leaderboard_ranked_v1(integer, integer, uuid) from public, anon, authenticated;
grant execute on function public.rush_leaderboard_ranked_v1(integer, integer, uuid) to service_role;

commit;
