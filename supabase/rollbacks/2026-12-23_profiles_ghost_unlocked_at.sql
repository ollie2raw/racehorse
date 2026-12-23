-- Rollback for 2026-12-23_profiles_ghost_unlocked_at.sql. Drops the marker column. Take the backup block in
-- docs/ops/ghost-unlock-grandfather-owner-steps.md FIRST if any marker values have been written: dropping the column deletes them.
-- Remove the server code that reads and writes the column BEFORE running this, or the unlock-progress read will log a failure
-- (it is best-effort and falls back to the counted value, so nothing breaks for players).

begin;
set local lock_timeout = '3s';

alter table public.profiles
  drop column if exists ghost_unlocked_at;

commit;
