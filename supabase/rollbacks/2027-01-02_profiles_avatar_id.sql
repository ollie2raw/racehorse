-- Rollback for 2027-01-02_profiles_avatar_id.sql. Drops the column (its grant and shape check go with it), the guard trigger and its
-- function. Every player's pick is deleted: take the backup block in docs/ops/avatar-column-owner-steps.md FIRST if any were saved.
-- The app keeps working: without the column it draws initials.

begin;
set local lock_timeout = '3s';

drop trigger if exists profiles_avatar_guard on public.profiles;
drop function if exists public.profiles_avatar_guard();
alter table public.profiles
  drop column if exists avatar_id;

commit;
