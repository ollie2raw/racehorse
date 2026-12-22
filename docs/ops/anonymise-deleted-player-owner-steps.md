# Anonymise deleted players in old match logs (owner steps)

Status 2026-12-22: **DRAFT. Not applied anywhere.** Nothing has been run against a hosted database; the contract test ran on a scratch Postgres only.
Companion server change (separate PR #678): `DELETE /api/account` calls this function before it deletes the auth user, behind `ANONYMISE_ON_ACCOUNT_DELETE`.
**PR #678 stays open until you confirm that this migration is applied** (until then the server would only log a warning on each deletion and carry on).

## What it changes, in plain language
When a player deletes their account, the app deletes what belongs to them. The archive of finished multiplayer games (`room_match_logs`) is not
one of those things: it stores each player's user id and username inside an array and JSON columns, which a foreign key cannot cascade into. So today a
deleted player's id **and username** stay in every old match log, visible to the opponent's replay and to anyone with database access.

The migration adds, in one transaction:
1. `anonymise_deleted_user(uuid)`: rewrites that player's id to a placeholder id and their username to `Deleted player`, inside those logs (and in the
   `userId` of a move-log verification failure in `mp_authority_events`). Scores, move order, timestamps, the opponent's id and name, and every integrity field stay exactly as they were.
2. A guard (a trigger on `room_match_logs`) so a game that is still in progress when its player deletes the account cannot write the old id back when the room
   saves later: on every save, any player id whose account no longer exists is replaced the same way. It costs one lookup per player per save and never changes results.
3. One internal helper both of them use.

**The placeholder is random, not derived from the id.** Each deleted player in each log gets a fresh random id (a valid version-4 uuid starting `de1e7ed0`), kept
nowhere. So (a) if both players of one match delete their accounts, they keep two different ids and the replay code can still tell the seats apart, and (b) nobody
can work backwards from the placeholder, or test a guessed user id against it, which a hash of the id would allow. The cost: the same deleted player shows as
unrelated ids in different games (that is a privacy gain, not a loss).

**Who it affects:** nobody, until something calls the function or a game is saved. It is called (a) by the server once PR #678 ships, for players who delete their account from then on, and
(b) by you, once, in step 4, to clean up accounts deleted earlier (optional). The guard applies to every save once the migration is in, and does nothing while all players still have accounts.

**What it does not do:** it does not touch `ranked_games.opponent_id` (rated rows are immutable by trigger and rating recomputation reads that id),
`verified_single_player_matches.opponent_user_id`, or the username inside other players' activity-feed entries. See `docs/audits/user-data-after-deletion-2026-12-22.md`.
One narrow gap remains: a save landing in the moment between the function running and the account being deleted is not caught; step 4 (safe to repeat) closes it.

## Read this before you apply (what "deleted" means, and what cannot be undone)
- **A deleted player is defined as: no row in `auth.users`.** The trigger and the function treat any id with no `auth.users` row as deleted. If an id is missing from `auth.users` for another reason (a purged anonymous user, a restored or partial database), that player's seat id in the logs is rewritten too.
- **The rewrite is irreversible.** The original ids and names are not kept anywhere, and the trigger rewrites silently on any later save. **Take a backup first**: in the Supabase dashboard, check that backups or point-in-time recovery are on for your plan (verify the plan limits: which plans include daily backups and point-in-time recovery, and how long they are kept, is not something engineering has checked) and write down the time you start.
- **Readers that look a game up by a deleted player's id will no longer find it** (the account is gone, so that is expected): the replay of that player's own games, and any lookup that matches a stored seat against a tournament or ranked player id. The opponent's replay still works, with the deleted seat shown as `Deleted player`. See the PR for the check of tournament result recovery.
- **`room_live_sessions` is not scrubbed.** It also holds participant ids (and events and the room shell), but it is transient: a row is removed about 7 days after its last update, so an id there goes away by itself. If you need it gone sooner, say so; it is a separate change.
- **Username limit:** the name is rewritten in the player list and in the join-style events of that player. A name mentioned in free text elsewhere (another actor's event, the summary) is not found. The id match is exact lowercase text in free-form JSON (auth ids are lowercase) and case-insensitive in the player list and actor ids.

## Safety, already checked
- Safe to run twice (`create or replace`). The migration sets a 3 second lock timeout, and `anonymise_deleted_user` sets its own 3 second lock timeout, so it never queues behind a long row lock: if it cannot get a lock it changes nothing, run it again a minute later.
- Callable only by the service role: revoked from public, anon and authenticated (function and helpers), and a closing check inside the transaction aborts unless that holds.
- Pause without rolling back: `alter table public.room_match_logs disable trigger room_match_logs_scrub_deleted_users;` (the guard only; enable it again the same way).
- Rollback below drops the trigger and the functions. Rows already anonymised are not restored (the original ids and names are not kept anywhere).
- One call is one transaction. A player with a very large number of logs makes one call longer (each log is a row rewrite; on a scratch database 3,000 logs of 200 moves each took about 3.3 seconds, roughly a millisecond per log). If the server's 10 second limit in #678 is hit, the call is abandoned and nothing is partly done; the account is still deleted, and step 4 picks it up later.
- Contract test: `server/src/anonymiseDeletedUser.postgres.integration.test.ts` (rows present before and anonymised after, results and opponent intact, a game without that player byte-identical, two deleted players in one match keep different ids, a later save cannot write the original ids back, run twice, null and placeholder ignored, privileges, rollback drops everything and re-applying restores it). Scratch Postgres only; it never runs against a real project.
- The SQL below is checked byte-for-byte against the migration and rollback files by `server/src/anonymiseOwnerSteps.test.ts`, so this page cannot drift from what CI tested.

## Steps (Supabase dashboard, production project, SQL editor)
Pick a quiet time. Keep a text file for the outputs.

**1. Before (read-only, one statement, one row).** Write down the three numbers. `already_applied` must be `0`; if it is `1`, stop: it is already applied.
`log_rows` is how many match logs still name a player whose account no longer exists, `deleted_accounts` how many such accounts.
```sql
select
  (select count(*) from pg_proc where proname = 'anonymise_deleted_user') as already_applied,
  (select count(*) from public.room_match_logs l, unnest(l.participant_user_ids) as u
    where left(u::text, 8) <> 'de1e7ed0' and not exists (select 1 from auth.users a where a.id = u)) as log_rows,
  (select count(distinct u) from public.room_match_logs l, unnest(l.participant_user_ids) as u
    where left(u::text, 8) <> 'de1e7ed0' and not exists (select 1 from auth.users a where a.id = u)) as deleted_accounts;
```
(The check is against `auth.users`, the real list of accounts, not `profiles`: a signed-in guest has no profile and must never count as deleted.)

**2. Apply.** Paste this whole block and run it (one transaction; success is "Success. No rows returned").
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
```
If you see `lock timeout`, nothing changed: wait a minute and run it again. If you see `remains executable` or `lost EXECUTE`, nothing changed: stop and send me the message.

**3. After (read-only, one statement, one row).** Expect `function_count 3`, `security_definer t`, `anon_can f`, `authenticated_can f`, `service_role_can t`, `guard_installed 1`.
```sql
select
  (select count(*) from pg_proc where proname in ('anonymise_deleted_user','room_match_log_scrub_users','room_match_logs_scrub_deleted_users')) as function_count,
  p.prosecdef as security_definer,
  has_function_privilege('anon', p.oid, 'EXECUTE') as anon_can,
  has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated_can,
  has_function_privilege('service_role', p.oid, 'EXECUTE') as service_role_can,
  (select count(*) from pg_trigger where tgname = 'room_match_logs_scrub_deleted_users' and not tgisinternal and tgenabled <> 'D') as guard_installed
from pg_proc p where p.proname = 'anonymise_deleted_user';
```

**4. Your decision, separate and optional: clean up accounts deleted earlier, in batches of 50.** Run only if step 1 showed `deleted_accounts` above 0. Each run cleans up to 50 deleted accounts and returns how many it handled (`accounts_done`). It is idempotent and safe to repeat. Engineering has not run this.
**Run it again and again until `accounts_done` is `0`**, then re-run the step 1 query: `log_rows` and `deleted_accounts` should be `0` (`already_applied` will be `1`). If a run says `lock timeout`, nothing in that run changed: wait a minute and run it again.
```sql
select count(*) as accounts_done from (
  select public.anonymise_deleted_user(x.u)
  from (select distinct unnest(participant_user_ids) as u from public.room_match_logs) x
  where left(x.u::text, 8) <> 'de1e7ed0'
    and not exists (select 1 from auth.users a where a.id = x.u)
  limit 50
) s;
```

**5. Tell me it is applied.** PR #678 (the server call) waits for that. After it deploys, delete a throwaway test account that has played one multiplayer game and re-run step 1: both counts should stay `0`.

## Undo
Paste and run this (drops the guard and the functions; the server then logs a warning on each deletion and carries on).
```sql
-- Rollback for migrations/2026-12-22_anonymise_deleted_user.sql: drop the trigger and the functions.
-- Changes no table data. Rows already anonymised stay anonymised (the original ids and names are not recoverable).
-- The server calls the function best-effort, so with it gone account deletion still works (it logs one warning per deletion).
-- A lock timeout (3s) means nothing changed: run it again a little later.
-- To pause only the guard against later saves, without a rollback: alter table public.room_match_logs disable trigger room_match_logs_scrub_deleted_users;
-- Verify: select count(*) from pg_proc where proname in ('anonymise_deleted_user','room_match_log_scrub_users','room_match_logs_scrub_deleted_users');   -- 0

begin;
set local lock_timeout = '3s';

drop trigger if exists room_match_logs_scrub_deleted_users on public.room_match_logs;
drop function if exists public.room_match_logs_scrub_deleted_users();
drop function if exists public.anonymise_deleted_user(uuid);
drop function if exists public.room_match_log_scrub_users(public.room_match_logs, uuid[]);

commit;
```

Evidence for "Safety": scratch Postgres built from the repo's migrations on 2026-12-22; no hosted database touched. Audit behind this change: `docs/audits/user-data-after-deletion-2026-12-22.md`.
