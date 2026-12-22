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
