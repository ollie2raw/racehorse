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
