-- DRAFT. NOT APPLIED. Owner applies (SQL editor) after the server flag MATCHES_TRUST_MODE has been observed. Slice 3 of
-- docs/design/matches-trust-tier-2026-12-23.md.
--
-- Closes the direct client write path to public.matches. Both server writers (stats/recordPublicMatch.ts and stats/recordUserMatch.ts)
-- use the service role, which bypasses row security, so they are unaffected; no client code inserts into this table (the only browser
-- access is a select). After this, an authenticated client can read its own rows (matches_select_participant, unchanged) but cannot
-- write, so every row passes server validation, the metadata allowlist and the rate limit.
--
-- Same change set, after applying: remove the matches_insert_participant block from supabase/schema.sql and the entry from
-- supabase/policy-manifest.json, then confirm the policy-manifest CI job is green.

begin;
set local lock_timeout = '3s';

drop policy if exists "matches_insert_participant" on public.matches;

commit;
