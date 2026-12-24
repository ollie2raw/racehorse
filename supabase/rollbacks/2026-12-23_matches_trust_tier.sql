-- DRAFT rollback for 2026-12-23_matches_trust_tier.sql. Drops the tier column (and its check). Set MATCHES_TRUST_MODE=off and
-- remove any server code that writes or filters on trust_tier BEFORE running this. The tier is derivable again from the
-- metadata marker, so no information the server relies on is lost.

begin;
set local lock_timeout = '3s';

alter table public.matches
  drop constraint if exists matches_trust_tier_check;
alter table public.matches
  drop column if exists trust_tier;

commit;
