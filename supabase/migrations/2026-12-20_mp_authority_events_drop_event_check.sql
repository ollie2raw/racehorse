-- mp_authority_events: make sure the `event` column has no CHECK constraint, on every database this repo can build.
--
-- Why. 2026-08-20_mp_authority_events.sql created the table with a CHECK that lists 14 event names. It was never applied to
-- production; 2026-09-01_apply_room_command_receipts_and_mp_authority_events.sql created the table WITHOUT that CHECK (the server
-- already emitted more names than the 14) using `create table if not exists`. On a database built by applying every file in
-- this repo in byte order (CI, local, any new project) the 08-20 file runs first, so the 09-01 file is a no-op for the table and the
-- 14-name CHECK stays. The server now emits seven names outside it (see server/src/multiplayer/mpAuthorityTelemetry.ts), and each
-- such insert is rejected. The write is best-effort and logged, so gameplay is not affected, but the funnel rows are lost.
--
-- What it changes. Drops any CHECK constraint on public.mp_authority_events whose only column is `event` (the original is named
-- mp_authority_events_event_check; the loop also catches a renamed one). It adds no constraint, matching the 09-01 intent and the
-- table as it exists in production. The `source_type` CHECK is untouched. No rows are modified.
--
-- Safe to re-run: on a database that has no such CHECK (production, as built by the 09-01 file) it changes nothing. One short
-- ACCESS EXCLUSIVE lock for the ALTER; lock_timeout = 3s, so if a long transaction holds the table it gives up and changed nothing:
-- run it again a little later. A closing check aborts the transaction if any CHECK on `event` is left.
-- Verify:   select conname, pg_get_constraintdef(oid) from pg_constraint
--           where conrelid = 'public.mp_authority_events'::regclass and contype = 'c';   -- only the source_type check remains
-- Rollback: supabase/rollbacks/2026-12-20_mp_authority_events_drop_event_check.sql

begin;
set local lock_timeout = '3s';

do $$
declare
  c record;
begin
  for c in
    select con.conname
      from pg_constraint con
     where con.conrelid = 'public.mp_authority_events'::regclass
       and con.contype = 'c'
       and array_length(con.conkey, 1) = 1
       and con.conkey[1] = (select a.attnum from pg_attribute a
                             where a.attrelid = con.conrelid and a.attname = 'event' and not a.attisdropped)
  loop
    execute format('alter table public.mp_authority_events drop constraint %I', c.conname);
  end loop;

  if exists (select 1 from pg_constraint con
              where con.conrelid = 'public.mp_authority_events'::regclass
                and con.contype = 'c'
                and array_length(con.conkey, 1) = 1
                and con.conkey[1] = (select a.attnum from pg_attribute a
                                      where a.attrelid = con.conrelid and a.attname = 'event' and not a.attisdropped)) then
    raise exception 'mp_authority_events must have no CHECK constraint on the event column';
  end if;
end $$;

commit;
