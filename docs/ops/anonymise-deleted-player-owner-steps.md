# Anonymise deleted players in old match logs (owner steps)

Status 2026-12-22: **DRAFT. Not applied anywhere.** Nothing has been run against a hosted database; the contract test ran on a scratch Postgres only.
Companion server change (separate PR): `DELETE /api/account` calls this function before it deletes the auth user, behind `ANONYMISE_ON_ACCOUNT_DELETE`.

## What it changes, in plain language
When a player deletes their account, the app deletes what belongs to them. The archive of finished multiplayer games (`room_match_logs`) is not
one of those things: it stores each player's user id and username inside an array and JSON columns, which a foreign key cannot cascade into. So today a
deleted player's id **and username** stay in every old match log, visible to the opponent's replay and to anyone with database access. The migration adds
one function, `anonymise_deleted_user(uuid)`, that rewrites that player's id to a fixed placeholder id (`00000000-0000-4000-8000-00000000de1e`) and
their username to `Deleted player`, inside those logs (and in the `userId` of a move-log verification failure in `mp_authority_events`). Scores, move order,
timestamps, the opponent's id and name, and every integrity field stay exactly as they were.

**Who it affects:** nobody, until something calls the function. The migration only creates it. It is called (a) by the server once the companion PR ships, for
players who delete their account from then on, and (b) by you, once, in step 5, to clean up accounts deleted earlier (optional).

**What it does not do:** it does not touch `ranked_games.opponent_id` (rated rows are immutable by trigger and rating recomputation reads that id),
`verified_single_player_matches.opponent_user_id`, or the username inside other players' activity-feed entries. See `docs/audits/user-data-after-deletion-2026-12-22.md`.

## Safety, already checked
- Safe to run twice (`create or replace`). It sets a 3 second lock timeout; if it cannot get a lock it changes nothing, run it again a minute later.
- Callable only by the service role: revoked from public, anon and authenticated, and a closing check inside the transaction aborts unless that holds.
- Rollback: `supabase/rollbacks/2026-12-22_anonymise_deleted_user.sql` drops the function. Rows already anonymised are not restored (the original ids and names are not kept anywhere).
- Contract test: `server/src/anonymiseDeletedUser.postgres.integration.test.ts` (rows present before and anonymised after, results and opponent intact, a game without that player byte-identical, run twice, null and placeholder ignored, privileges, rollback drops it and re-applying restores it). Scratch Postgres only; it never runs against a real project.
- The SQL below is checked byte-for-byte against the migration and rollback files by `server/src/anonymiseOwnerSteps.test.ts`, so this page cannot drift from what CI tested.

## Steps (Supabase dashboard, production project, SQL editor)
Pick a quiet time. Keep a text file for the outputs.

**1. Before (read-only).** Expect `0` rows from the first query.
```sql
select count(*) from pg_proc where proname = 'anonymise_deleted_user';
```
If it is `1`, stop: it is already applied.

**2. Count logs that still name a deleted account (read-only).** Write the number down.
```sql
select count(*) as log_rows, count(distinct u) as deleted_accounts
from public.room_match_logs l, unnest(l.participant_user_ids) as u
where u <> '00000000-0000-4000-8000-00000000de1e'::uuid
  and not exists (select 1 from auth.users a where a.id = u);
```

**3. Apply.** Paste this whole block and run it (one transaction; success is "Success. No rows returned").
```sql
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
```
If you see `lock timeout`, nothing changed: wait a minute and run it again. If you see `remains executable` or `lost EXECUTE`, nothing changed: stop and send me the message.

**4. After (read-only).** Expect one row `anonymise_deleted_user | t` (security definer), and `f` for anon and authenticated.
```sql
select proname, prosecdef,
       has_function_privilege('anon', oid, 'EXECUTE') as anon_can,
       has_function_privilege('authenticated', oid, 'EXECUTE') as authenticated_can,
       has_function_privilege('service_role', oid, 'EXECUTE') as service_role_can
from pg_proc where proname = 'anonymise_deleted_user';
```
Expect `t | f | f | t` after the name.

**5. Your decision, separate and optional: clean up accounts deleted earlier.** Run only if step 2 showed rows. It runs the function once per deleted account that still appears in a log (it only reads accounts that no longer exist in `auth.users`). It is idempotent. Engineering has not run this.
```sql
select u as deleted_account, public.anonymise_deleted_user(u) as rows_changed
from (select distinct unnest(participant_user_ids) as u from public.room_match_logs) x
where u <> '00000000-0000-4000-8000-00000000de1e'::uuid
  and not exists (select 1 from auth.users a where a.id = x.u);
```
Then re-run the step 2 query: both numbers should be `0`.

**6. Later.** After the companion PR deploys, delete a throwaway test account that has played one multiplayer game and re-run step 2: it should stay at `0`.

## Undo
Paste and run this (drops the function; the server then logs a warning on each deletion and carries on).
```sql
-- Rollback for migrations/2026-12-22_anonymise_deleted_user.sql: drop the function.
-- Changes no table data. Rows already anonymised stay anonymised (the original ids and names are not recoverable).
-- The server calls the function best-effort, so with it gone account deletion still works (it logs one warning per deletion).
-- A lock timeout (3s) means nothing changed: run it again a little later.
-- Verify: select count(*) from pg_proc where proname = 'anonymise_deleted_user';   -- 0

begin;
set local lock_timeout = '3s';

drop function if exists public.anonymise_deleted_user(uuid);

commit;
```

Evidence for "Safety": scratch Postgres built from the repo's migrations on 2026-12-22; no hosted database touched. Audit behind this change: `docs/audits/user-data-after-deletion-2026-12-22.md`.
