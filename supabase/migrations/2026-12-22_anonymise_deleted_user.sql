-- anonymise_deleted_user(uuid): scrub a deleted account's id and username out of old multiplayer match logs.
--
-- Why. room_match_logs (the archive of finished multiplayer games) keeps the players' user ids and usernames in
-- participant_user_ids, participants, and in events (actorUserId, and the username in player_joined style events). None of that
-- is a foreign key, so deleting the account never touched it: the deleted player's id AND username stayed in the log (and in
-- the opponent's replay) indefinitely. mp_authority_events can also carry the id (payload.userId on a move-log verification
-- failure). A foreign key cannot cascade into an array or a JSON column, so this function does it.
--
-- What it does, for the one user id it is given:
--   * room_match_logs (found through the participant_user_ids index): the id becomes the fixed placeholder id
--     00000000-0000-4000-8000-00000000de1e everywhere it appears (participant_user_ids, participants[].userId, events[].actorUserId
--     and any other place the id occurs inside events, summary, state_snapshot), and the username becomes 'Deleted player'
--     (participants[].username, and payload.username of events whose actor was this user).
--   * mp_authority_events of event private_move_log_verification_failed: payload.userId becomes the placeholder id.
-- What it keeps: the row, match_id, room_code, status, scores, move order, seat ids, timestamps, every other player's id and
-- name. The placeholder is a valid version-4 uuid, never null, so the archive still reads as "a signed-in player took part"
-- and the log's own checks (sequence numbers, event counts, match id) are unchanged.
-- What it does NOT touch: ranked_games.opponent_id (a database trigger makes rated rows immutable, and rating recomputation
-- reads that id), verified_single_player_matches.opponent_user_id, activity_feed metadata. See docs/audits/user-data-after-deletion-2026-12-22.md.
--
-- Safe to re-run: after the first run the id no longer occurs, so a second run changes nothing and reports zero.
-- Called by the server (DELETE /api/account) BEFORE the auth user is deleted; if it is missing or fails, deletion still proceeds.
-- Security definer, service role only (revoked from public, anon, authenticated; the closing check below asserts it).
-- Rollback: supabase/rollbacks/2026-12-22_anonymise_deleted_user.sql (drops the function; rows already anonymised stay anonymised).

begin;
set local lock_timeout = '3s';

create or replace function public.anonymise_deleted_user(p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_placeholder constant uuid := '00000000-0000-4000-8000-00000000de1e';
  v_name constant text := 'Deleted player';
  v_logs integer := 0;
  v_events integer := 0;
begin
  if p_user_id is null or p_user_id = v_placeholder then
    return jsonb_build_object('room_match_logs', 0, 'mp_authority_events', 0);
  end if;

  update public.room_match_logs l
     set participant_user_ids = array_replace(l.participant_user_ids, p_user_id, v_placeholder),
         participants = case when jsonb_typeof(l.participants) = 'array' then
           coalesce((
             select jsonb_agg(
                      case when p.e ->> 'userId' = p_user_id::text
                           then p.e || jsonb_build_object('userId', v_placeholder::text, 'username', v_name)
                           else p.e end
                      order by p.ord)
               from jsonb_array_elements(l.participants) with ordinality as p(e, ord)
           ), '[]'::jsonb)
           else l.participants end,
         events = case when jsonb_typeof(l.events) = 'array' then
           replace((
             select coalesce(jsonb_agg(
                      case when ev.e ->> 'actorUserId' = p_user_id::text
                           then jsonb_set(ev.e, '{actorUserId}', to_jsonb(v_placeholder::text))
                                || case when jsonb_typeof(ev.e -> 'payload') = 'object' and (ev.e -> 'payload') ? 'username'
                                        then jsonb_build_object('payload', (ev.e -> 'payload') || jsonb_build_object('username', v_name))
                                        else '{}'::jsonb end
                           else ev.e end
                      order by ev.ord), '[]'::jsonb)
               from jsonb_array_elements(l.events) with ordinality as ev(e, ord)
           )::text, p_user_id::text, v_placeholder::text)::jsonb
           else l.events end,
         summary = case when l.summary is null then null
                        else replace(l.summary::text, p_user_id::text, v_placeholder::text)::jsonb end,
         state_snapshot = case when l.state_snapshot is null then null
                               else replace(l.state_snapshot::text, p_user_id::text, v_placeholder::text)::jsonb end
   where l.participant_user_ids @> array[p_user_id];
  get diagnostics v_logs = row_count;

  update public.mp_authority_events e
     set payload = jsonb_set(e.payload, '{userId}', to_jsonb(v_placeholder::text))
   where e.event = 'private_move_log_verification_failed'
     and e.payload ->> 'userId' = p_user_id::text;
  get diagnostics v_events = row_count;

  return jsonb_build_object('room_match_logs', v_logs, 'mp_authority_events', v_events);
end
$fn$;

revoke all on function public.anonymise_deleted_user(uuid) from public, anon, authenticated;
grant execute on function public.anonymise_deleted_user(uuid) to service_role;

do $$
declare
  fn constant regprocedure := 'public.anonymise_deleted_user(uuid)'::regprocedure;
begin
  if exists (
    select 1 from pg_proc p
      cross join lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) acl
     where p.oid = fn::oid and acl.grantee = 0 and acl.privilege_type = 'EXECUTE'
  ) then
    raise exception 'anonymise_deleted_user remains executable by PUBLIC';
  end if;
  if has_function_privilege('anon', fn, 'EXECUTE') or has_function_privilege('authenticated', fn, 'EXECUTE') then
    raise exception 'anonymise_deleted_user remains executable by a client role';
  end if;
  if not has_function_privilege('service_role', fn, 'EXECUTE') then
    raise exception 'service_role lost EXECUTE on anonymise_deleted_user';
  end if;
end $$;

commit;
