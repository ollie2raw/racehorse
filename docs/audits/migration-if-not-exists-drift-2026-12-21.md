# Migration drift: `create table if not exists` hiding a later definition (2026-12-21)

**Why this audit.** #634 found that `mp_authority_events` carries a 14-name CHECK on every schema built from the repo's migrations, because
`2026-09-01_apply_room_command_receipts_and_mp_authority_events.sql` was meant to drop that CHECK but uses `create table if not exists`, which does
nothing when the 2026-08-20 file already created the table. This file lists every other table defined in more than one SQL file, and what differs.
Read-only: nothing here was run against any database, and nothing was fixed. Any migration fix is Tier C (draft PR, owner decides).

**Method.** A script read every `supabase/**/*.sql` and `server/test/fixtures/*.sql` on `origin/main` (2026-12-21, e418e294), found every
`create table [if not exists] <name> (`, and compared the column definitions and constraints of the second and later definitions with the first.
It compares text, not a live database. "First" is by file path, not by the order a real database applied them, which is not recorded in the repo
for production (the CI and test builders use their own order; see `server/scripts/setupTerminalCompletionTestDb.sh` and
`server/scripts/verifyRuntimeMigrationChain.py`).

**Result.** 26 repeat definitions across 20 tables: 11 between real schema files, 15 involving a test fixture.

## A. Between real schema files (11)

| Table | Files | What differs | Risk |
|---|---|---|---|
| `mp_authority_events` | `2026-08-20_mp_authority_events.sql` then `2026-09-01_apply_room_command_receipts_and_mp_authority_events.sql` | the `event` CHECK: 14 names in the first, none in the second | **Real, known:** #634 (draft). Production was created by the 09-01 file alone, so it should have no event CHECK |
| `daily_fritz_attempt_operations` | `supabase/daily_fritz.sql` then `2026-08-01_daily_fritz_command_primitives.sql` | the migration adds, inline in its `create table`, `attempt_operation_key unique (attempt_id, operation_id)`, `user_challenge_operation_key unique (user_id, challenge_id, operation_id)` and a `terminal_shape` CHECK; the consolidated file has none of the three. The `command_type` CHECK value sets are identical (5 values each) | **Possible.** If a database got the consolidated file first, the migration's `create table if not exists` is a no-op and the three constraints are missing. The transactional Daily Fritz path (on in production) relies on operation uniqueness, so a missing constraint would show as errors, which have not been reported; the live check below settles it |
| `daily_fritz_verified_games` | same two files | the migration adds `daily_fritz_verified_games_operation_key unique (attempt_id, operation_id)` inline | same as above |
| `daily_fritz_verified_hands` | same | `daily_fritz_verified_hands_operation_key unique (attempt_id, operation_id)` inline | same as above |
| `daily_fritz_events` | `supabase/daily_fritz.sql` then `2026-07-31_daily_fritz_events.sql` | none in substance (the `event_type` CHECK has the same 9 values; only formatting differs) | none |
| `daily_fritz_outbox`, `daily_fritz_published_challenges` | consolidated file then their migrations | none | none |
| `room_command_receipts` (2 repeats), `room_live_sessions`, `room_match_logs` | migration then the standalone `supabase/<table>.sql` | none | none |

## B. Involving a test fixture (15)

Tables defined by `server/test/fixtures/remediationPostgres.sql` or `rankedRatingContextPostgres.sql` **and** by a real file: `ghost_games`,
`ghost_profiles`, `profiles`, `puzzle_pool`, `ranked_games`, `rating_cutover_gate`, `rating_periods`, `rush_run_puzzles`, `rush_runs`,
`verified_single_player_matches`. Column definitions differ for most (for example `rating_cutover_gate` has three columns in the real migration
that the fixture lacks; the `ghost_*` and `rush_*` tables differ in several columns). **Consequence:** in any test that applies the fixture first and
a real file after, the real `create table if not exists` is a silent no-op, so that test exercises the fixture's shape, not production's. Whether a
given test does this was **not verified** here; it is a test-fidelity question, not a production one.

## D. Production results, run by the owner on 2026-12-21 (read-only queries in the Supabase SQL editor)

| Question | Result | What it settles | What it does NOT settle |
|---|---|---|---|
| Event CHECK on `mp_authority_events` | **Only `mp_authority_events_source_type_check`.** No event-name check | The production table does not carry the 14-name CHECK, so production was not losing the 7 rejected telemetry names. The drift existed only on schemas built from the repo's migrations in file order (CI, fresh projects, the load-test schema). #634 (merged 2026-12-21 as `418c8866`) makes those schemas match production. **Closed.** Merging it applied nothing to any hosted database (no workflow applies migrations); it is a no-op on production by design (idempotent) | Nothing further |
| Daily Fritz constraints | **Present by name:** `daily_fritz_attempt_operations_attempt_operation_key`, `..._user_challenge_operation_key`, `..._terminal_shape` on `daily_fritz_attempt_operations`; `daily_fritz_verified_games_operation_key` and `daily_fritz_verified_hands_operation_key` | The "constraints missing because the consolidated file ran first" worry is closed for **existence** | **Definitions were not compared.** A constraint of the right name could in principle differ from the repo's text. Optional low-priority check below |
| Tables for S1 and moderation, and the S1 function (second query) | `room_live_session_entries`, `user_reports`, `user_blocks`, `room_command_receipts`, `mp_authority_events` exist; `persist_room_live_session` has 1 version | The tables the S1 and moderation migrations create are there | Which version of `persist_room_live_session` (the 2026-10-05 one, or the 2026-10-16 fence version with `p_restore`), whether the moderation policies and functions are complete, whether E2 is applied. The single-statement query in `docs/OWNER_CHECKLIST_2026-12-21.md` answers the first and third |

**Optional definitions check (read-only, one grid).** Compare each `definition` with the repo text in `supabase/migrations/2026-08-01_daily_fritz_command_primitives.sql`
(unique `(attempt_id, operation_id)` for the two `..._operation_key` constraints on verified games and hands; unique `(attempt_id, operation_id)` for
`..._attempt_operation_key`; unique `(user_id, challenge_id, operation_id)` for `..._user_challenge_operation_key`; `terminal_shape` is
`check ((status = 'committed' and committed_revision is not null and response is not null and error_code is null) or (status = 'rejected' and error_code is not null))`):
`select conrelid::regclass as tbl, conname, pg_get_constraintdef(oid) as definition from pg_constraint where conrelid in ('public.daily_fritz_attempt_operations'::regclass, 'public.daily_fritz_verified_games'::regclass, 'public.daily_fritz_verified_hands'::regclass) and contype in ('u','c') order by 1, 2;`

## C. What to do

1. **DONE 2026-12-21 (results in section D).** *Owner, read-only, in the Supabase SQL editor* (changes nothing). First, the mp_authority_events question:
   `select conname, pg_get_constraintdef(oid) from pg_constraint where conrelid='public.mp_authority_events'::regclass and contype='c';`
   Production should list only `mp_authority_events_source_type_check`. Then the Daily Fritz constraints:
   `select conrelid::regclass as tbl, conname from pg_constraint where conrelid in ('public.daily_fritz_attempt_operations'::regclass,'public.daily_fritz_verified_games'::regclass,'public.daily_fritz_verified_hands'::regclass) and contype in ('u','c') order by 1,2;`
   Expect, among others: `daily_fritz_attempt_operations_attempt_operation_key`, `..._user_challenge_operation_key`, `..._terminal_shape`,
   `daily_fritz_verified_games_operation_key`, `daily_fritz_verified_hands_operation_key`. A missing name is a real drift: report it and a Tier C
   migration (idempotent `alter table ... add constraint`, guarded by a duplicate check) is the fix.
2. **Engineering, later (not started):** make `Migrations Apply Clean` fail when a later `create table if not exists` defines columns or
   constraints the existing table lacks, so this cannot recur silently; and stop applying fixtures before real migrations in tests that claim to
   cover the real schema.

Not verified: any live schema; the order production applied files in; which tests apply fixtures first.
