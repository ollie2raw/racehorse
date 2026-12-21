-- Rollback for migrations/2026-12-20_mp_authority_events_drop_event_check.sql: restore the original 14-name CHECK on `event`.
-- NOT VALID, so rows already written with newer event names do not block it; new inserts of any other name are rejected again
-- (the server logs and drops those rows). Do not run this on production: its table was built without the CHECK.
-- Verify: select conname, pg_get_constraintdef(oid) from pg_constraint
--         where conrelid = 'public.mp_authority_events'::regclass and contype = 'c';

begin;
set local lock_timeout = '3s';

alter table public.mp_authority_events drop constraint if exists mp_authority_events_event_check;
alter table public.mp_authority_events
  add constraint mp_authority_events_event_check check (
    event in (
      'private_lobby_created', 'private_match_started', 'private_action_committed', 'private_action_uncertain',
      'private_action_duplicate', 'private_reconnect_hydrated', 'private_receipts_hydrated', 'private_rematch_started',
      'private_match_abandoned', 'private_match_archived', 'private_durability_degraded', 'private_durability_failed',
      'private_move_log_verification_failed', 'private_terminal_recovery'
    )
  ) not valid;

commit;
