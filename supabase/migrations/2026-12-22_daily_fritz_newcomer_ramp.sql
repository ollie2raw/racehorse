-- Daily Fritz newcomer ramp: a gentler first three sets (Tier C; see docs/ops/daily-fritz-newcomer-ramp-owner-steps.md).
--
-- What it changes, for whom. A player with fewer than 3 completed Daily Fritz sets starts the day's set against Standard Fritz instead
-- of the day's tier, on the SAME deals as everyone else, and a game 1 skunk no longer ends their set after one game. Their warm-up set
-- counts as a completed set (streak, history) but is not on the ranked board. Everyone else is unchanged. This file is only the
-- database half; the server decides at start (flag DAILY_FRITZ_NEWCOMER_RAMP, default on) and falls back to today's behaviour with one
-- warning for as long as this migration is not applied.
--
-- What it does.
--   1. daily_fritz_attempts.newcomer_ramp boolean not null default false: the marker the finalize guard reads. Every existing row
--      reads false. (Postgres 11+ adds a constant default without rewriting the table.)
--   2. daily_fritz_published_challenges: the unique (run_date, contract_version) is replaced by a unique index on
--      (run_date, contract_version, variant), where variant is package->>'variant' ('' for every existing row). The same date may
--      now hold the day's challenge and ONE newcomer variant. Existing rows, the primary key and the content-digest uniqueness are untouched.
--   3. commit_daily_fritz_attempt_command: a marked attempt can never record a set winner after game 1, nor finalize a set of
--      fewer than 2 games. An unmarked attempt behaves exactly as before.
--   4. start_daily_fritz_attempt_command: sets the marker when the challenge being started is the newcomer variant.
--   5. invalidate_daily_fritz_challenge: invalidates the newcomer variant together with the day's challenge.
-- Functions 3 to 5 are the latest earlier bodies with only the blocks between "-- >>> newcomer ramp" and "-- <<< newcomer ramp"
-- added (server/src/dailyFritzNewcomerMigration.test.ts proves this by removing the blocks and comparing). Grants are unchanged
-- (service role only).
--
-- Safe to re-run. One short transaction with a 3 second lock timeout: if something holds a lock on these tables it gives up and
-- changes nothing, so run it again a little later. Rollback: supabase/rollbacks/2026-12-22_daily_fritz_newcomer_ramp.sql.
-- Verify:   select column_name, data_type, column_default from information_schema.columns
--           where table_schema = 'public' and table_name = 'daily_fritz_attempts' and column_name = 'newcomer_ramp';

begin;
set local lock_timeout = '3s';

alter table public.daily_fritz_attempts
  add column if not exists newcomer_ramp boolean not null default false;

alter table public.daily_fritz_published_challenges
  drop constraint if exists daily_fritz_published_challenges_date_version_key;
create unique index if not exists daily_fritz_published_challenges_date_version_variant_key
  on public.daily_fritz_published_challenges (run_date, contract_version, (coalesce(package->>'variant', '')));

create or replace function public.commit_daily_fritz_attempt_command(
  p_user_id uuid,
  p_attempt_id uuid,
  p_operation_id text,
  p_command_type text,
  p_request_digest text,
  p_expected_revision bigint,
  p_new_status text,
  p_new_current_game_number int,
  p_new_current_hand_index int,
  p_new_result jsonb,
  p_final_score int default null,
  p_opponent_score int default null,
  p_point_diff int default null,
  p_won boolean default null,
  p_moves_used int default null,
  p_hands_played int default null,
  p_completion_hash text default null,
  p_hand_receipt jsonb default null,
  p_game_receipt jsonb default null,
  p_outbox_event_type text default null,
  p_outbox_payload jsonb default '{}'::jsonb
)
returns table (
  outcome text,
  error_code text,
  replayed boolean,
  committed_revision bigint,
  response jsonb
)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  attempt public.daily_fritz_attempts%rowtype;
  existing_operation public.daily_fritz_attempt_operations%rowtype;
  command_response jsonb;
  receipt_game int;
  receipt_hand int;
  finalize_verification_status text;
begin
  if p_command_type not in (
    'accept_verified_hand', 'record_verified_game',
    'finalize_verified_attempt', 'abandon_attempt'
  ) then
    return query select 'rejected', 'unsupported_command', false, null::bigint, null::jsonb;
    return;
  end if;

  select * into attempt
    from public.daily_fritz_attempts
    where id = p_attempt_id and user_id = p_user_id
    for update;
  if not found then
    return query select 'rejected', 'attempt_not_found', false, null::bigint, null::jsonb;
    return;
  end if;
  select * into existing_operation
    from public.daily_fritz_attempt_operations
    where attempt_id = p_attempt_id and operation_id = p_operation_id;
  if found then
    if existing_operation.command_type <> p_command_type
      or existing_operation.request_digest <> p_request_digest then
      return query select 'conflict', 'command_slot_conflict', false,
        existing_operation.committed_revision, existing_operation.response;
      return;
    end if;
    return query select existing_operation.status, existing_operation.error_code, true,
      existing_operation.committed_revision, existing_operation.response;
    return;
  end if;
  if attempt.challenge_id is null then
    return query select 'rejected', 'legacy_attempt_read_only', false,
      attempt.revision, jsonb_build_object('attempt_id', attempt.id, 'revision', attempt.revision);
    return;
  end if;
  if attempt.revision <> p_expected_revision then
    command_response := jsonb_build_object(
      'attempt_id', attempt.id, 'status', attempt.status, 'revision', attempt.revision,
      'current_game_number', attempt.current_game_number,
      'current_hand_index', attempt.current_hand_index, 'result', attempt.result
    );
    insert into public.daily_fritz_attempt_operations (
      operation_id, attempt_id, user_id, challenge_id, command_type,
      request_digest, expected_revision, status, response, error_code
    ) values (
      p_operation_id, attempt.id, p_user_id, attempt.challenge_id, p_command_type,
      p_request_digest, p_expected_revision, 'rejected', command_response, 'stale_revision'
    );
    return query select 'rejected', 'stale_revision', false, attempt.revision, command_response;
    return;
  end if;
  if attempt.status <> 'started' then
    return query select 'rejected', 'attempt_not_active', false, attempt.revision,
      jsonb_build_object('attempt_id', attempt.id, 'status', attempt.status, 'revision', attempt.revision);
    return;
  end if;

  if p_command_type = 'accept_verified_hand' then
    if p_hand_receipt is null then raise exception 'daily_fritz_hand_receipt_required'; end if;
    receipt_game := (p_hand_receipt->>'gameNumber')::int;
    receipt_hand := (p_hand_receipt->>'handIndex')::int;
    if receipt_game <> attempt.current_game_number
      or receipt_hand <> attempt.current_hand_index
      or p_new_status <> 'started'
      or p_new_current_game_number <> attempt.current_game_number
      or p_new_current_hand_index <> attempt.current_hand_index + 1 then
      raise exception 'daily_fritz_invalid_hand_transition';
    end if;
    insert into public.daily_fritz_verified_hands (
      attempt_id, game_number, hand_index, operation_id, transcript_digest,
      action_count, player_score_after, fritz_score_after, winner,
      verifier_version, receipt
    ) values (
      attempt.id, receipt_game, receipt_hand, p_operation_id,
      p_hand_receipt->>'transcriptDigest', (p_hand_receipt->>'actionCount')::int,
      (p_hand_receipt->>'playerScoreAfter')::int, (p_hand_receipt->>'fritzScoreAfter')::int,
      p_hand_receipt->>'winner', (p_hand_receipt->>'verificationVersion')::int,
      p_hand_receipt
    );
  elsif p_command_type = 'record_verified_game' then
    if p_game_receipt is null then raise exception 'daily_fritz_game_receipt_required'; end if;
    if p_hand_receipt is null then raise exception 'daily_fritz_terminal_hand_receipt_required'; end if;
    receipt_game := (p_game_receipt->>'gameNumber')::int;
    receipt_hand := (p_hand_receipt->>'handIndex')::int;
    if receipt_game <> attempt.current_game_number
      or (p_hand_receipt->>'gameNumber')::int <> receipt_game
      or receipt_hand <> attempt.current_hand_index
      or p_new_status <> 'started'
      or jsonb_typeof(p_new_result->'games') <> 'array'
      or jsonb_array_length(p_new_result->'games') <> receipt_game
      or (
        p_new_result ? 'setWinner'
        and (
          p_new_current_game_number <> attempt.current_game_number
          or p_new_current_hand_index <> attempt.current_hand_index
        )
      )
      or (
        not (p_new_result ? 'setWinner')
        and (
          attempt.current_game_number = 3
          or p_new_current_game_number <> attempt.current_game_number + 1
          or p_new_current_hand_index <> 0
        )
      ) then
      raise exception 'daily_fritz_invalid_game_transition';
    end if;
    -- >>> newcomer ramp
    -- A newcomer-ramp attempt never ends its set after game 1 (no instant skunk): the set continues as best-of-3.
    if attempt.newcomer_ramp
      and receipt_game = 1
      and (
        p_new_result ? 'setWinner'
        or coalesce((p_new_result->>'instantSkunk')::boolean, false)
      ) then
      raise exception 'daily_fritz_newcomer_instant_end_forbidden';
    end if;
    -- <<< newcomer ramp
    insert into public.daily_fritz_verified_hands (
      attempt_id, game_number, hand_index, operation_id, transcript_digest,
      action_count, player_score_after, fritz_score_after, winner,
      verifier_version, receipt
    ) values (
      attempt.id, receipt_game, receipt_hand, p_operation_id,
      p_hand_receipt->>'transcriptDigest', (p_hand_receipt->>'actionCount')::int,
      (p_hand_receipt->>'playerScoreAfter')::int, (p_hand_receipt->>'fritzScoreAfter')::int,
      p_hand_receipt->>'winner', (p_hand_receipt->>'verificationVersion')::int,
      p_hand_receipt
    );
    insert into public.daily_fritz_verified_games (
      attempt_id, game_number, operation_id, player_score, fritz_score,
      point_diff, player_won, action_count, hands_played, result_digest, receipt
    ) values (
      attempt.id, receipt_game, p_operation_id,
      (p_game_receipt->>'playerScore')::int, (p_game_receipt->>'fritzScore')::int,
      (p_game_receipt->>'pointDiff')::int, (p_game_receipt->>'playerWon')::boolean,
      (p_game_receipt->>'actionCount')::int, (p_game_receipt->>'handsPlayed')::int,
      p_game_receipt->>'resultDigest', p_game_receipt
    );
  elsif p_command_type = 'finalize_verified_attempt' then
    finalize_verification_status := coalesce(p_new_result->>'verification_status', '');
    if p_new_status <> 'completed'
      or not (p_new_result ? 'setWinner')
      or jsonb_typeof(p_new_result->'games') <> 'array'
      or jsonb_array_length(p_new_result->'games') < 1 then
      raise exception 'daily_fritz_invalid_finalize_transition';
    end if;
    -- >>> newcomer ramp
    -- A newcomer-ramp attempt finalizes only a set that played at least two games.
    if attempt.newcomer_ramp
      and (
        jsonb_array_length(p_new_result->'games') < 2
        or coalesce((p_new_result->>'instantSkunk')::boolean, false)
      ) then
      raise exception 'daily_fritz_newcomer_instant_end_forbidden';
    end if;
    -- <<< newcomer ramp
    if finalize_verification_status = 'verified' then
      -- Ranked path: unchanged verified-game receipt requirements.
      if not (
        (
          jsonb_array_length(p_new_result->'games') in (2, 3)
          and (select count(*) from public.daily_fritz_verified_games where attempt_id = attempt.id) >= 2
        )
        or (
          coalesce((p_new_result->>'instantSkunk')::boolean, false)
          and coalesce((p_new_result->>'skunkGameNumber')::int, 0) = 1
          and jsonb_array_length(p_new_result->'games') = 1
          and (select count(*) from public.daily_fritz_verified_games where attempt_id = attempt.id) >= 1
        )
      ) then
        raise exception 'daily_fritz_invalid_finalize_transition';
      end if;
    elsif finalize_verification_status = 'legacy_unverified' then
      -- Unranked advance-first path: setWinner + persisted games is enough.
      null;
    else
      raise exception 'daily_fritz_invalid_finalize_transition';
    end if;
  elsif p_command_type = 'abandon_attempt' and p_new_status <> 'abandoned' then
    raise exception 'daily_fritz_invalid_abandon_transition';
  end if;

  update public.daily_fritz_attempts set
    status = p_new_status,
    current_game_number = p_new_current_game_number,
    current_hand_index = p_new_current_hand_index,
    result = p_new_result,
    final_score = p_final_score,
    opponent_score = p_opponent_score,
    point_diff = p_point_diff,
    won = p_won,
    moves_used = p_moves_used,
    hands_played = p_hands_played,
    completion_hash = p_completion_hash,
    completed_at = case when p_new_status in ('completed', 'abandoned') then now() else completed_at end,
    revision = revision + 1
  where id = attempt.id and revision = p_expected_revision
  returning * into attempt;

  if not found then raise exception 'daily_fritz_revision_changed_during_commit'; end if;

  if p_command_type in ('finalize_verified_attempt', 'abandon_attempt')
    and attempt.verified_match_id is not null then
    update public.verified_single_player_matches set
      status = attempt.status,
      completed_at = attempt.completed_at,
      completion_hash = attempt.completion_hash,
      completion_result = attempt.result
    where match_id = attempt.verified_match_id and user_id = p_user_id;
    if not found then raise exception 'daily_fritz_verified_match_missing'; end if;
  end if;

  command_response := jsonb_build_object(
    'attempt_id', attempt.id, 'verified_match_id', attempt.verified_match_id,
    'challenge_id', attempt.challenge_id, 'run_date', attempt.run_date,
    'status', attempt.status, 'revision', attempt.revision,
    'current_game_number', attempt.current_game_number,
    'current_hand_index', attempt.current_hand_index, 'result', attempt.result,
    'final_score', attempt.final_score, 'opponent_score', attempt.opponent_score,
    'point_diff', attempt.point_diff, 'won', attempt.won,
    'moves_used', attempt.moves_used, 'hands_played', attempt.hands_played,
    'completion_hash', attempt.completion_hash, 'completed_at', attempt.completed_at
  );

  insert into public.daily_fritz_attempt_operations (
    operation_id, attempt_id, user_id, challenge_id, command_type,
    request_digest, expected_revision, committed_revision, status,
    response, committed_at
  ) values (
    p_operation_id, attempt.id, p_user_id, attempt.challenge_id, p_command_type,
    p_request_digest, p_expected_revision, attempt.revision, 'committed',
    command_response, now()
  );

  if p_outbox_event_type is not null then
    insert into public.daily_fritz_outbox (
      attempt_id, challenge_id, operation_id, event_type, payload
    ) values (
      attempt.id, attempt.challenge_id, p_operation_id, p_outbox_event_type,
      p_outbox_payload || jsonb_build_object('revision', attempt.revision)
    ) on conflict (attempt_id, operation_id, event_type) do nothing;
  end if;

  return query select 'committed', null::text, false, attempt.revision, command_response;
end;
$$;

create or replace function public.start_daily_fritz_attempt_command(
  p_user_id uuid,
  p_challenge_id text,
  p_operation_id text,
  p_request_digest text,
  p_authority_result jsonb
)
returns table (
  outcome text,
  error_code text,
  replayed boolean,
  committed_revision bigint,
  response jsonb
)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  challenge public.daily_fritz_published_challenges%rowtype;
  attempt public.daily_fritz_attempts%rowtype;
  existing_operation public.daily_fritz_attempt_operations%rowtype;
  v_verified_match_id uuid;
  created_attempt boolean := false;
  command_response jsonb;
begin
  -- There is no attempt row to lock before the first start. Serialize the
  -- user/challenge identity across every server instance and transaction.
  perform pg_advisory_xact_lock(
    hashtextextended(p_user_id::text || ':' || p_challenge_id, 0)
  );
  select * into existing_operation
    from public.daily_fritz_attempt_operations
    where user_id = p_user_id
      and challenge_id = p_challenge_id
      and operation_id = p_operation_id;
  if found then
    if existing_operation.command_type <> 'start_attempt'
      or existing_operation.request_digest <> p_request_digest then
      return query select 'conflict', 'operation_id_reused', false,
        existing_operation.committed_revision, existing_operation.response;
      return;
    end if;
    return query select existing_operation.status, existing_operation.error_code, true,
      existing_operation.committed_revision, existing_operation.response;
    return;
  end if;

  select * into challenge
    from public.daily_fritz_published_challenges
    where challenge_id = p_challenge_id
    for share;
  if not found or challenge.status <> 'live' then
    return query select 'rejected', 'challenge_unavailable', false, null::bigint, null::jsonb;
    return;
  end if;

  select * into attempt
    from public.daily_fritz_attempts
    where run_date = challenge.run_date and user_id = p_user_id
    for update;

  if not found then
    insert into public.daily_fritz_attempts (
      run_date, user_id, status, current_game_number, current_hand_index,
      revision, challenge_id, challenge_contract_version, generation_version,
      game_rules_version, transcript_protocol_version, fritz_policy_version,
      ranking_version, authority_schema_version, result
    ) values (
      challenge.run_date, p_user_id, 'started', 1, 0,
      1, challenge.challenge_id, challenge.contract_version, challenge.generation_version,
      challenge.game_rules_version, challenge.transcript_protocol_version,
      challenge.fritz_policy_version, challenge.ranking_version, 1, p_authority_result
    ) returning * into attempt;
    created_attempt := true;
    -- >>> newcomer ramp
    -- Marker for the newcomer ramp, derived from the pinned challenge variant (the server never passes it in).
    if challenge.package->>'variant' = 'newcomer' then
      update public.daily_fritz_attempts
        set newcomer_ramp = true
        where id = attempt.id
        returning * into attempt;
    end if;
    -- <<< newcomer ramp
  elsif attempt.challenge_id is distinct from p_challenge_id
    or attempt.status <> 'started' then
    return query select 'rejected', 'attempt_not_startable', false,
      attempt.revision, jsonb_build_object(
        'attempt_id', attempt.id, 'status', attempt.status, 'revision', attempt.revision
      );
    return;
  end if;

  if attempt.verified_match_id is null then
    v_verified_match_id := gen_random_uuid();
    insert into public.verified_single_player_matches (
      match_id, user_id, local_match_id, mode, opponent_user_id,
      fritz_tier, status, started_at
    ) values (
      v_verified_match_id, p_user_id,
      'daily-fritz:' || challenge.run_date::text || ':' || attempt.id::text,
      'fritz', null, challenge.package->>'fritzTier', 'started', now()
    ) on conflict (user_id, local_match_id) do nothing;

    select match_id into v_verified_match_id
      from public.verified_single_player_matches
      where user_id = p_user_id
        and local_match_id = 'daily-fritz:' || challenge.run_date::text || ':' || attempt.id::text;
    update public.daily_fritz_attempts
      set verified_match_id = v_verified_match_id
      where id = attempt.id
      returning * into attempt;
  end if;

  command_response := jsonb_build_object(
    'attempt_id', attempt.id,
    'verified_match_id', attempt.verified_match_id,
    'challenge_id', attempt.challenge_id,
    'run_date', attempt.run_date,
    'status', attempt.status,
    'revision', attempt.revision,
    'current_game_number', attempt.current_game_number,
    'current_hand_index', attempt.current_hand_index,
    'result', attempt.result,
    'created', created_attempt
  );

  insert into public.daily_fritz_attempt_operations (
    operation_id, attempt_id, user_id, challenge_id, command_type,
    request_digest, expected_revision, committed_revision, status,
    response, committed_at
  ) values (
    p_operation_id, attempt.id, p_user_id, p_challenge_id, 'start_attempt',
    p_request_digest, 0, attempt.revision, 'committed', command_response, now()
  );

  insert into public.daily_fritz_outbox (
    attempt_id, challenge_id, operation_id, event_type, payload
  ) values (
    attempt.id, p_challenge_id, p_operation_id,
    case when created_attempt then 'attempt_started' else 'attempt_resumed' end,
    jsonb_build_object('revision', attempt.revision)
  ) on conflict (attempt_id, operation_id, event_type) do nothing;

  return query select 'committed', null::text, false,
    attempt.revision, command_response;
end;
$$;

create or replace function public.invalidate_daily_fritz_challenge(
  p_run_date date,
  p_reason text
)
returns setof public.daily_fritz_published_challenges
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  published public.daily_fritz_published_challenges%rowtype;
  v_invalidated_at timestamptz := now();
begin
  -- >>> newcomer ramp
  -- A date can now hold the day's challenge and its newcomer variant: lock both before reading either.
  perform 1 from public.daily_fritz_published_challenges where run_date = p_run_date for update;
  -- <<< newcomer ramp
  select * into published
    from public.daily_fritz_published_challenges
    where run_date = p_run_date
    for update;
  if not found then raise exception 'daily_fritz_published_challenge_missing'; end if;
  if published.status = 'invalidated' then return next published; return; end if;

  update public.daily_fritz_runs
    set status = 'invalidated',
        invalidated_at = v_invalidated_at,
        metadata = coalesce(metadata, '{}'::jsonb)
          || jsonb_build_object('invalidation_reason', nullif(trim(p_reason), ''))
    where run_date = p_run_date;
  if not found then raise exception 'daily_fritz_legacy_run_missing'; end if;

  -- >>> newcomer ramp
  -- The newcomer variant of the same date is invalidated with the day's challenge, in the same transaction.
  update public.daily_fritz_published_challenges
    set status = 'invalidated',
        invalidated_at = v_invalidated_at,
        invalidation_reason = nullif(trim(p_reason), '')
    where run_date = p_run_date
      and challenge_id <> published.challenge_id
      and status <> 'invalidated';
  -- <<< newcomer ramp
  update public.daily_fritz_published_challenges
    set status = 'invalidated',
        invalidated_at = v_invalidated_at,
        invalidation_reason = nullif(trim(p_reason), '')
    where challenge_id = published.challenge_id
    returning * into published;
  return next published;
end;
$$;

do $$
begin
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'daily_fritz_attempts'
                    and column_name = 'newcomer_ramp' and data_type = 'boolean' and is_nullable = 'NO') then
    raise exception 'daily_fritz_attempts.newcomer_ramp must exist as a not null boolean';
  end if;
  if exists (select 1 from pg_constraint where conname = 'daily_fritz_published_challenges_date_version_key'
              and conrelid = 'public.daily_fritz_published_challenges'::regclass)
     or not exists (select 1 from pg_indexes where schemaname = 'public'
                     and indexname = 'daily_fritz_published_challenges_date_version_variant_key') then
    raise exception 'the per-variant uniqueness on daily_fritz_published_challenges is not in place';
  end if;
  if has_function_privilege('anon', 'public.commit_daily_fritz_attempt_command(uuid,uuid,text,text,text,bigint,text,int,int,jsonb,int,int,int,boolean,int,int,text,jsonb,jsonb,text,jsonb)', 'execute')
     or has_function_privilege('anon', 'public.start_daily_fritz_attempt_command(uuid,text,text,text,jsonb)', 'execute')
     or has_function_privilege('anon', 'public.invalidate_daily_fritz_challenge(date,text)', 'execute') then
    raise exception 'daily fritz command functions must stay service-role only';
  end if;
end $$;

commit;
