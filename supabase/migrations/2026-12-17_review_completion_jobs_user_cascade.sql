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
