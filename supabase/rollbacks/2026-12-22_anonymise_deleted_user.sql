-- Rollback for migrations/2026-12-22_anonymise_deleted_user.sql: drop the function.
-- Changes no table data. Rows already anonymised stay anonymised (the original ids and names are not recoverable).
-- The server calls the function best-effort, so with it gone account deletion still works (it logs one warning per deletion).
-- A lock timeout (3s) means nothing changed: run it again a little later.
-- Verify: select count(*) from pg_proc where proname = 'anonymise_deleted_user';   -- 0

begin;
set local lock_timeout = '3s';

drop function if exists public.anonymise_deleted_user(uuid);

commit;
