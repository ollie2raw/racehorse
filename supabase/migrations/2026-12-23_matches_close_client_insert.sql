-- DRAFT. NOT APPLIED. Owner applies (SQL editor) per the runbook in docs/design/matches-trust-tier-2026-12-23.md section 8: FIRST
-- among the two migrations, after the pre-check in 2026-12-23_matches_trust_tier.sql returns zeros. Slice 3 of that design.
--
-- Closes the direct client write path to public.matches. Both server writers (stats/recordPublicMatch.ts and stats/recordUserMatch.ts)
-- use the service role, which bypasses row security, so they are unaffected; no client code inserts into this table (the only browser
-- access is a select). After this, an authenticated client can read its own rows (matches_select_participant, unchanged) but cannot
-- write, so every row passes server validation, the metadata allowlist and the rate limit.
--
-- Immediately after applying, merge the prepared follow-up change that removes the matches_insert_participant block from
-- supabase/schema.sql and its entry from supabase/policy-manifest.json (runbook step 3), so that re-running schema.sql never recreates
-- the policy, and confirm the policy-manifest CI job is green.

begin;
set local lock_timeout = '3s';

drop policy if exists "matches_insert_participant" on public.matches;

commit;
