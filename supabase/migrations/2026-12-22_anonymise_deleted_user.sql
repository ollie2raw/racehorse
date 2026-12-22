-- anonymise_deleted_user(uuid): scrub a deleted account's id and username out of old multiplayer match logs.
--
-- Why. room_match_logs (the archive of finished multiplayer games) keeps the players' user ids and usernames in
-- participant_user_ids, participants, and in events (actorUserId, and the username in player_joined style events). None of that
-- is a foreign key, so deleting the account never touched it: the deleted player's id AND username stayed in the log (and in
-- the opponent's replay) indefinitely. mp_authority_events can also carry the id (payload.userId on a move-log verification
-- failure). A foreign key cannot cascade into an array or a JSON column, so this function does it.
--
-- What it does, for the one user id it is given:
--   * room_match_logs (found through the participant_user_ids index): in each row the id becomes a placeholder id everywhere it
--     appears (participant_user_ids, participants[].userId, events[].actorUserId and any other place the id occurs inside events,
--     summary, state_snapshot), and the username becomes 'Deleted player' (participants[].username, and payload.username of
--     events whose actor was this user).
--   * mp_authority_events of event private_move_log_verification_failed: payload.userId becomes a placeholder id.
-- The placeholder is drawn at random for every row and every deleted player, and is recorded nowhere. It is NOT derived from
-- the real id, so nothing can be reversed or confirmed from it (a hash of the id would let anyone who knows a candidate id
-- check it; a random value cannot). Two players of one match who both delete their accounts therefore keep two different
-- ids, so seat and participant lookups stay unambiguous; the same deleted player in two different games gets two unrelated
-- ids (no linking across games). Every placeholder is a valid version-4 uuid that starts with the reserved prefix de1e7ed0,
-- which is how the function and the trigger below recognise "already anonymised" (idempotency).
-- What it keeps: the row, match_id, room_code, status, scores, move order, seat ids, timestamps, every other player's id and
-- name. The log's own checks (sequence numbers, event counts, match id) are unchanged.
-- What it does NOT touch: ranked_games.opponent_id (a database trigger makes rated rows immutable, and rating recomputation
-- reads that id), verified_single_player_matches.opponent_user_id, activity_feed metadata. See docs/audits/user-data-after-deletion-2026-12-22.md.
--
-- Later saves. A live room keeps the original ids in memory and its later save rewrites the whole row (server
-- roomMatchLogPersistence: insert, then a full PATCH). A BEFORE INSERT OR UPDATE trigger on room_match_logs therefore
-- replaces, on every write, any participant id that no longer exists in auth.users (and that is not already a placeholder) the
-- same way. Cost: one primary-key lookup per participant per write; results, ordering and every other column are untouched.
-- auth.users is used (not profiles) so signed-in guests, which have no profile, are never scrubbed. Kill switch: alter table
-- public.room_match_logs disable trigger room_match_logs_scrub_deleted_users (enable ... to turn it back on), or run the rollback.
-- Fail safe: the trigger body has an exception handler, so if the scrub ever raises, the save still succeeds (the row is stored as given, a warning
-- 'room_match_logs scrub skipped' is logged) and the owner backfill cleans it later. A trigger problem can never block saving a match log.
-- One gap remains by design: a save that lands between this function running and the auth user being deleted is not caught by the
-- trigger; the owner backfill (docs/ops/anonymise-deleted-player-owner-steps.md, step 4) is idempotent and closes it.
--
-- Limits. "Deleted" means: no row in auth.users (see the owner steps). The id is matched case-insensitively in participants,
-- actor ids and the mp_authority_events payload, and by exact lowercase text in the free-form JSON (events, summary,
-- state_snapshot): auth ids are stored lowercase. A username is rewritten only in participants[] and in the payload of events whose
-- actor was this user; a name that appears in free text elsewhere (another actor's event, summary) is not rewritten.
-- Locks. anonymise_deleted_user sets its own lock_timeout (3s) so it never queues behind a long row lock: if a live room is writing the
-- same log it fails with a lock error, changes nothing, and can be called again.
--
-- Safe to re-run: after the first run the id no longer occurs, so a second run changes nothing and reports zero.
-- Called by the server (DELETE /api/account) BEFORE the auth user is deleted; if it is missing or fails, deletion still proceeds.
-- One call is one transaction: it either scrubs every log of that user or none (a timeout leaves the logs as they were, and the
-- backfill picks the account up later). Security definer, service role only (the closing check below asserts it).
-- Rollback: supabase/rollbacks/2026-12-22_anonymise_deleted_user.sql (drops the trigger and functions; rows already anonymised stay anonymised).

begin;
set local lock_timeout = '3s';

-- Internal: returns the given row with each listed user id replaced by its own fresh random placeholder.
create or replace function public.room_match_log_scrub_users(r public.room_match_logs, p_ids uuid[])
returns public.room_match_logs
language plpgsql
set search_path = public, pg_temp
as $fn$
declare
  v public.room_match_logs := r;
  v_name constant text := 'Deleted player';
  v_id uuid;
  v_ph uuid;
begin
  foreach v_id in array coalesce(p_ids, '{}'::uuid[]) loop
    continue when v_id is null or left(v_id::text, 8) = 'de1e7ed0';
    v_ph := ('de1e7ed0' || substr(gen_random_uuid()::text, 9))::uuid;

    v.participant_user_ids := array_replace(v.participant_user_ids, v_id, v_ph);
    if jsonb_typeof(v.participants) = 'array' then
      v.participants := coalesce((
        select jsonb_agg(
                 case when lower(p.e ->> 'userId') = v_id::text
                      then p.e || jsonb_build_object('userId', v_ph::text, 'username', v_name)
                      else p.e end
                 order by p.ord)
          from jsonb_array_elements(v.participants) with ordinality as p(e, ord)
      ), '[]'::jsonb);
    end if;
    if jsonb_typeof(v.events) = 'array' then
      v.events := replace((
        select coalesce(jsonb_agg(
                 case when lower(ev.e ->> 'actorUserId') = v_id::text
                      then jsonb_set(ev.e, '{actorUserId}', to_jsonb(v_ph::text))
                           || case when jsonb_typeof(ev.e -> 'payload') = 'object' and (ev.e -> 'payload') ? 'username'
                                   then jsonb_build_object('payload', (ev.e -> 'payload') || jsonb_build_object('username', v_name))
                                   else '{}'::jsonb end
                      else ev.e end
                 order by ev.ord), '[]'::jsonb)
          from jsonb_array_elements(v.events) with ordinality as ev(e, ord)
      )::text, v_id::text, v_ph::text)::jsonb;
    end if;
    if v.summary is not null then
      v.summary := replace(v.summary::text, v_id::text, v_ph::text)::jsonb;
    end if;
    if v.state_snapshot is not null then
      v.state_snapshot := replace(v.state_snapshot::text, v_id::text, v_ph::text)::jsonb;
    end if;
  end loop;
  return v;
end
$fn$;

create or replace function public.anonymise_deleted_user(p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
set lock_timeout = '3s'
as $fn$
declare
  r public.room_match_logs;
  v public.room_match_logs;
  v_logs integer := 0;
  v_events integer := 0;
begin
  if p_user_id is null or left(p_user_id::text, 8) = 'de1e7ed0' then
    return jsonb_build_object('room_match_logs', 0, 'mp_authority_events', 0);
  end if;

  for r in
    select * from public.room_match_logs l where l.participant_user_ids @> array[p_user_id] for update
  loop
    v := public.room_match_log_scrub_users(r, array[p_user_id]);
    update public.room_match_logs l
       set participant_user_ids = v.participant_user_ids,
           participants = v.participants,
           events = v.events,
           summary = v.summary,
           state_snapshot = v.state_snapshot
     where l.match_id = r.match_id;
    v_logs := v_logs + 1;
  end loop;

  update public.mp_authority_events e
     set payload = jsonb_set(e.payload, '{userId}', to_jsonb('de1e7ed0' || substr(gen_random_uuid()::text, 9)))
   where e.event = 'private_move_log_verification_failed'
     and lower(e.payload ->> 'userId') = p_user_id::text;
  get diagnostics v_events = row_count;

  return jsonb_build_object('room_match_logs', v_logs, 'mp_authority_events', v_events);
end
$fn$;

-- Guard for later saves: any participant id with no account left is replaced on insert and update.
create or replace function public.room_match_logs_scrub_deleted_users()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_dead uuid[];
begin
  if new.participant_user_ids is null or cardinality(new.participant_user_ids) = 0 then
    return new;
  end if;
  -- Fail safe: if anything in the scrub raises, the save still succeeds with the row as given (the owner backfill covers it later).
  begin
    select array_agg(distinct u) into v_dead
      from unnest(new.participant_user_ids) as u
     where u is not null
       and left(u::text, 8) <> 'de1e7ed0'
       and not exists (select 1 from auth.users a where a.id = u);
    if v_dead is null then
      return new;
    end if;
    return public.room_match_log_scrub_users(new, v_dead);
  exception when others then
    raise warning 'room_match_logs scrub skipped: %', sqlstate;
    return new;
  end;
end
$fn$;

drop trigger if exists room_match_logs_scrub_deleted_users on public.room_match_logs;
create trigger room_match_logs_scrub_deleted_users
  before insert or update on public.room_match_logs
  for each row execute function public.room_match_logs_scrub_deleted_users();

revoke all on function public.room_match_log_scrub_users(public.room_match_logs, uuid[]) from public, anon, authenticated;
revoke all on function public.room_match_logs_scrub_deleted_users() from public, anon, authenticated;
revoke all on function public.anonymise_deleted_user(uuid) from public, anon, authenticated;
grant execute on function public.anonymise_deleted_user(uuid) to service_role;

do $$
declare
  fn constant regprocedure := 'public.anonymise_deleted_user(uuid)'::regprocedure;
  helper constant regprocedure := 'public.room_match_log_scrub_users(public.room_match_logs, uuid[])'::regprocedure;
  trg constant regprocedure := 'public.room_match_logs_scrub_deleted_users()'::regprocedure;
begin
  if exists (
    select 1 from pg_proc p
      cross join lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) acl
     where p.oid in (fn::oid, helper::oid, trg::oid) and acl.grantee = 0 and acl.privilege_type = 'EXECUTE'
  ) then
    raise exception 'anonymise_deleted_user (or a helper) remains executable by PUBLIC';
  end if;
  if has_function_privilege('anon', fn, 'EXECUTE') or has_function_privilege('authenticated', fn, 'EXECUTE')
     or has_function_privilege('anon', helper, 'EXECUTE') or has_function_privilege('authenticated', helper, 'EXECUTE')
     or has_function_privilege('anon', trg, 'EXECUTE') or has_function_privilege('authenticated', trg, 'EXECUTE') then
    raise exception 'anonymise_deleted_user (or a helper) remains executable by a client role';
  end if;
  if not has_function_privilege('service_role', fn, 'EXECUTE') then
    raise exception 'service_role lost EXECUTE on anonymise_deleted_user';
  end if;
end $$;

commit;
