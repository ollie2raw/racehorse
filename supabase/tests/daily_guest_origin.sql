-- For a freshly migrated, disposable test database only (CI: server/scripts/verifyMigrationsApplyClean.sh). Never production.
-- Uses synthetic users. No guest provider, session, client grants or flags needed.
begin;

do $$
declare
  day_one constant date := date '2098-01-01';
  player uuid;
  member uuid := gen_random_uuid();
  baseline jsonb;
  board jsonb;
  run_id uuid;
  daily_id uuid;
  attempt_origin boolean;
  official boolean;
  original_count int;
begin
  insert into public.daily_fritz_runs
    (run_date, seed, fritz_tier, deal_size, winning_score, status, hand_deals)
  values (day_one, 'fixture', 'standard', 7, 60, 'live', '[]'),
         (day_one + 1, 'fixture-2', 'standard', 7, 60, 'live', '[]');

  insert into auth.users (id, is_anonymous) values (member, false);
  insert into public.rush_runs
    (user_id, run_date, status, ended_at, total_score, is_official)
  values (member, day_one, 'completed', now(), 10, true);

  baseline := public.rush_leaderboard_ranked_v1(100, 0, member);
  if (baseline->>'originFiltered')::boolean is not true
     or baseline->'self'->>'userId' is distinct from member::text then
    raise exception 'registered player missing from Rush board';
  end if;

  -- Several identities, several completed plays per identity. Neither a
  -- requested official slot nor the submitted stamp can override guest status.
  for i in 1..4 loop
    player := gen_random_uuid();
    insert into auth.users (id, is_anonymous) values (player, true);
    insert into public.daily_fritz_attempts
      (run_date, user_id, status, guest_origin)
    values (day_one, player, 'started', false)
    returning id, guest_origin into daily_id, attempt_origin;
    if attempt_origin is not true then raise exception 'guest Daily not stamped'; end if;

    insert into public.rush_runs
      (user_id, run_date, status, ended_at, total_score, is_official, guest_origin)
    select player, day_one, 'completed', now(), 1000 + n, true, false
      from generate_series(1, 3) n;
    select count(*) into original_count from public.rush_runs
     where user_id = player and guest_origin and not is_official;
    if original_count <> 3 then raise exception 'guest Rush eligibility'; end if;
    board := public.rush_leaderboard_ranked_v1(100, 0, player);
    if board->'self' is distinct from 'null'::jsonb
       or (board - 'self') is distinct from (baseline - 'self') then
      raise exception 'guest identity affected Rush standings';
    end if;

    -- An attempt begun before signup stays private even if completed later.
    update auth.users set is_anonymous = false where id = player;
    update public.daily_fritz_attempts
       set status = 'completed', completed_at = now(), guest_origin = false
     where id = daily_id;
    update public.rush_runs set guest_origin = false, is_official = true where user_id = player;
    if not exists (select 1 from public.daily_fritz_attempts
                    where id = daily_id and user_id = player and status = 'completed' and guest_origin)
       or (select count(*) from public.rush_runs
            where user_id = player and guest_origin and not is_official) <> original_count then
      raise exception 'private history changed on conversion';
    end if;
    board := public.rush_leaderboard_ranked_v1(100, 0, player);
    if board->'self' is distinct from 'null'::jsonb
       or (board - 'self') is distinct from (baseline - 'self') then
      raise exception 'converted identity affected Rush standings';
    end if;
  end loop;

  -- A new account play is eligible. The old, higher scores stay private.
  insert into public.rush_runs
    (user_id, run_date, status, ended_at, total_score, is_official)
  values (player, day_one + 1, 'completed', now(), 5, true)
  returning id, is_official into run_id, official;
  board := public.rush_leaderboard_ranked_v1(100, 0, player);
  if official is not true or board->'self'->>'runId' is distinct from run_id::text
     or (board->>'totalPlayers')::int <> (baseline->>'totalPlayers')::int + 1 then
    raise exception 'expected only the new registered run to count';
  end if;
  insert into public.daily_fritz_attempts (user_id, run_date, status)
  values (player, day_one + 1, 'started')
  returning guest_origin into attempt_origin;
  if attempt_origin is not false then raise exception 'new registered Daily excluded'; end if;

  begin
    update public.daily_fritz_attempts set user_id = member where id = daily_id;
    raise exception 'Daily reassignment succeeded';
  exception when check_violation then null;
  end;
end;
$$;

rollback;
