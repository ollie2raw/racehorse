-- Ghost unlock grandfather marker: profiles.ghost_unlocked_at (Tier C; see docs/ops/ghost-unlock-grandfather-owner-steps.md).
--
-- What it does. Adds ONE nullable column, public.profiles.ghost_unlocked_at timestamptz, null for every existing row. It is the durable
-- fact "this player has unlocked their own ghost". The server code that writes it (set once, only while null, best-effort, only when the
-- unlock-progress read sees counted >= 5 with GHOST_UNLOCK_DAILY_FRITZ on) and reads it (only while the flag is on; a set marker then counts as
-- unlocked whatever the recount says) ships in a LATER pull request, after this migration is applied. Until that code ships and the flag is on, nothing reads or
-- writes the column, so applying this changes nothing for any player.
--
-- Safe to re-run (`if not exists`). One short transaction with a 3 second lock timeout: if something holds a lock on profiles it gives
-- up and changes nothing, so run it again a little later. Adding a nullable column without a default does not rewrite the table.
-- Rollback: supabase/rollbacks/2026-12-23_profiles_ghost_unlocked_at.sql. Verify:
--   select column_name, data_type, is_nullable from information_schema.columns
--   where table_schema = 'public' and table_name = 'profiles' and column_name = 'ghost_unlocked_at';

begin;
set local lock_timeout = '3s';

alter table public.profiles
  add column if not exists ghost_unlocked_at timestamptz;

do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'profiles' and column_name = 'ghost_unlocked_at' and data_type = 'timestamp with time zone'
  ) then
    raise exception 'profiles.ghost_unlocked_at was not created';
  end if;
end
$$;

commit;
