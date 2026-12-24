-- DRAFT rollback for 2026-12-23_matches_close_client_insert.sql. Restores the 2026-09-05 guest-only participant insert policy.

begin;
set local lock_timeout = '3s';

drop policy if exists "matches_insert_participant" on public.matches;
create policy "matches_insert_participant"
  on public.matches
  for insert
  to authenticated
  with check (
    (auth.uid() = winner_user_id or auth.uid() = loser_user_id)
    and (winner_user_id is null or loser_user_id is null)
  );

commit;
