-- Rollback for migrations/2026-12-17_review_completion_jobs_user_cascade.sql: restore ON DELETE SET NULL.
-- Changes only the foreign key's action. No rows are modified, and rows already deleted by a cascade are not restored.
-- Note: with SET NULL the weekly Security posture check fails again (it reports this table); that is the known state before the
-- migration, not a new fault.
-- Verify: select conname, confdeltype from pg_constraint
--         where conrelid = 'public.review_completion_jobs'::regclass and contype = 'f';   -- confdeltype 'n'

begin;

alter table public.review_completion_jobs
  drop constraint if exists review_completion_jobs_user_id_fkey,
  add constraint review_completion_jobs_user_id_fkey
    foreign key (user_id) references auth.users (id) on delete set null;

commit;
