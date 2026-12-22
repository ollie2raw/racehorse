# E2: make `review_completion_jobs.user_id` cascade (owner steps)

Status 2026-12-21: **APPLIED AND VERIFIED in production by the owner** (before `SET NULL`, after `CASCADE`, 0 orphaned rows). The steps below are kept as the record and the undo.

## What it changes, in plain language
When a player deletes their account, the app already deletes everything that belongs to them. One table was missed: `review_completion_jobs` (the queue that
builds post-game reviews). Today a deleted player's job rows stay behind, with the game that was being reviewed inside them and no owner. The weekly "Security
posture" check flags exactly this. The migration changes the rule on that one foreign key from "leave the row, blank the owner" to "delete the row with the
account". Nothing else moves: same column, same table, same constraint name.

**Who it affects:** only players who delete their account, from the moment you run it. A review that is still pending or running for such a player is
deleted with the account (the review worker then finds no row to update, as if the job had been cleaned up); finished reviews live in `game_reviews` under their own rule and are unaffected. Players who do not delete their account see no difference. No app change, no flag, no deploy.

**What it does not do:** rows already orphaned by earlier deletions (`user_id` is null) are left alone. Deleting them is a separate decision (step 5).

## Safety, already checked
- Safe to run twice (drop-if-exists then add). One small table. It sets a 3 second lock timeout, so if something holds a lock on `auth.users` it gives up and changes nothing (run it again a minute later).
- A closing check inside the same transaction aborts everything unless exactly one foreign key on `user_id` exists and it cascades.
- Rollback file exists: `supabase/rollbacks/2026-12-17_review_completion_jobs_user_cascade.sql`. It is not a data change; rows already deleted by a cascade are not restored.
- Contract test: `server/src/reviewJobsUserCascade.postgres.integration.test.ts` (6 tests: the migrated schema cascades; deleting an account removes only its jobs; run twice; rollback restores SET NULL and re-applying cascades again; refuses when a hand-made second foreign key exists; the CI cascade-completeness check). Re-run on a scratch Postgres on 2026-12-21: 6 of 6 pass. It only runs against a loopback scratch database, never a real project.
- The SQL below is checked byte-for-byte against the migration file by `server/src/e2OwnerSteps.test.ts`, so this page cannot drift from what CI tested.

## Steps (Supabase dashboard, production project, SQL editor)
Pick a quiet time (no tournament running). Keep a text file for the outputs.

**1. Before (read-only).** Expect one row `review_completion_jobs_user_id_fkey | n`.
```sql
select conname, confdeltype from pg_constraint
where conrelid = 'public.review_completion_jobs'::regclass and contype = 'f';
```
If it already says `c`, stop: it is applied.

**2. Count already-orphaned rows (read-only).** Write the number down.
```sql
select count(*), min(created_at), max(created_at) from public.review_completion_jobs where user_id is null;
```

**3. Apply.** Paste this whole block and run it (it is one transaction; success is "Success. No rows returned", well under a second).
```sql
-- review_completion_jobs.user_id: ON DELETE SET NULL -> ON DELETE CASCADE.
--
-- Why. Every other foreign key to auth.users that holds a player's data cascades, so deleting an account removes the data
-- (supabase/cascade-delete-allowlist.json lists the few deliberate exceptions, and this table is not one of them: a job row
-- exists only to produce a review for that user). With SET NULL, deleting an account left the job row behind with its
-- job_payload (the game being reviewed) and no owner. The weekly "Security posture" workflow flags it for that reason.
--
-- What it changes. Only the action of the existing foreign key, review_completion_jobs_user_id_fkey. Same column, same
-- referenced table, same name. Rows already orphaned by an earlier deletion (user_id is null) are NOT touched here: a null can
-- never match a deleted user, so they stay until someone deletes them on purpose (see the owner checklist).
--
-- Effect on a running worker. If the account of a pending or running job is deleted, the job row is now deleted with it. A
-- worker that later updates or completes that row finds nothing to update, which is the same outcome as the job having been
-- cleaned up; completed reviews live in game_reviews and are governed by their own foreign key.
--
-- Safe to re-run (drop-if-exists then add). One ALTER TABLE on a small table. The FK also locks auth.users briefly (the
-- referenced table), so the transaction sets lock_timeout = 3s: if a long transaction holds a lock there it gives up instead of
-- queueing in front of every sign-in, and nothing has changed, so just run it again a little later. A closing check aborts the
-- whole transaction unless exactly one foreign key on user_id exists and it cascades (this catches a hand-made FK that kept a
-- different name). Needs no application change and no flag.
-- Verify:   select conname, confdeltype from pg_constraint
--           where conrelid = 'public.review_completion_jobs'::regclass and contype = 'f';   -- confdeltype 'c'
-- Rollback: supabase/rollbacks/2026-12-17_review_completion_jobs_user_cascade.sql (restores SET NULL; not a data change).

begin;
set local lock_timeout = '3s';

alter table public.review_completion_jobs
  drop constraint if exists review_completion_jobs_user_id_fkey,
  add constraint review_completion_jobs_user_id_fkey
    foreign key (user_id) references auth.users (id) on delete cascade;

do $$
begin
  if (select count(*) from pg_constraint c
        join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any (c.conkey)
       where c.conrelid = 'public.review_completion_jobs'::regclass and c.contype = 'f' and a.attname = 'user_id') <> 1
     or not exists (select 1 from pg_constraint
                     where conrelid = 'public.review_completion_jobs'::regclass
                       and conname = 'review_completion_jobs_user_id_fkey' and confdeltype = 'c') then
    raise exception 'review_completion_jobs.user_id must have exactly one foreign key and it must be ON DELETE CASCADE';
  end if;
end $$;

commit;
```
If you see `lock timeout`, nothing changed: wait a minute and run it again. If you see `must have exactly one foreign key`, nothing changed: stop and send me the message.

**4. After (read-only).** Expect one row `review_completion_jobs_user_id_fkey | c`.
```sql
select conname, confdeltype from pg_constraint
where conrelid = 'public.review_completion_jobs'::regclass and contype = 'f';
```
Also re-run the row-9a query from `docs/OWNER_CHECKLIST_2026-12-21.md`: the first column should now read `review_completion_jobs_user_id_fkey => CASCADE`.

**5. Your decision, separate and optional.** The step-2 rows hold game data from accounts deleted earlier. Deleting them: `delete from public.review_completion_jobs where user_id is null;`. Only do it if step 2 showed rows and you agree. Engineering has not run this.

**6. Later.** The next weekly "Security posture" run (or run it by hand from the GitHub Actions tab) should show 0 findings in `cascade-delete-completeness`; its last run reported exactly `review_completion_jobs(user_id)`.

## Undo
Paste and run this (restores `SET NULL`; the "after" query then shows `n`). The weekly check will flag the table again, which is the state before the migration.
```sql
-- Rollback for migrations/2026-12-17_review_completion_jobs_user_cascade.sql: restore ON DELETE SET NULL.
-- Changes only the foreign key's action. No rows are modified, and rows already deleted by a cascade are not restored.
-- Note: with SET NULL the weekly Security posture check fails again (it reports this table); that is the known state before the
-- migration, not a new fault.
-- A lock timeout (3s, see the migration) means nothing changed: run it again a little later.
-- Verify: select conname, confdeltype from pg_constraint
--         where conrelid = 'public.review_completion_jobs'::regclass and contype = 'f';   -- confdeltype 'n'

begin;
set local lock_timeout = '3s';

alter table public.review_completion_jobs
  drop constraint if exists review_completion_jobs_user_id_fkey,
  add constraint review_completion_jobs_user_id_fkey
    foreign key (user_id) references auth.users (id) on delete set null;

do $$
begin
  if (select count(*) from pg_constraint c
        join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any (c.conkey)
       where c.conrelid = 'public.review_completion_jobs'::regclass and c.contype = 'f' and a.attname = 'user_id') <> 1
     or not exists (select 1 from pg_constraint
                     where conrelid = 'public.review_completion_jobs'::regclass
                       and conname = 'review_completion_jobs_user_id_fkey' and confdeltype = 'n') then
    raise exception 'review_completion_jobs.user_id must have exactly one foreign key and it must be ON DELETE SET NULL';
  end if;
end $$;

commit;
```

Evidence for the numbers in "Safety": scratch Postgres 16 built from the repo's migrations on 2026-12-21; no hosted database touched. Longer context: `docs/ops/owner-checklist-db-and-moderation.md` Part 2.
