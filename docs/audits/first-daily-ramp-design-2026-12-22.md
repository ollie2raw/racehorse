# Gentler first three Daily Fritz sets: findings and design (2026-12-22)

> Update 2026-12-22 (later): the owner chose the migration route and it is now implemented on this PR (marker column, newcomer challenge variant, SQL finalize guard, server pin, leaderboard filter, client copy). Differences from the design below: the marker is read from the pinned variant challenge id (the attempt's `challenge_id`), the column mirrors it for the SQL guard; the uniqueness is a unique index on (run_date, contract_version, variant) instead of adding `challenge_id`. See `docs/ops/daily-fritz-newcomer-ramp-owner-steps.md`. The text below is the original design.

Status: design plus the safe part only. Tier C. Nothing here changes the verifier, ratings or any database.

## Problem
A brand-new account's first Daily Fritz set was against the day's Elite Fritz, was lost 16 to 63, and ended after one game because of a skunk. New players need a gentler start.

## What was built
- `server/src/dailyFritzNewcomerRamp.ts`: `isNewcomerAccount(completedSetCount)` (fewer than 3 completed sets) and the kill switch `DAILY_FRITZ_NEWCOMER_RAMP` (on when unset, exactly `false` turns it off). Registered in `server/src/envSchema.ts`, documented in `docs/server-feature-flags.md`. Tests in `server/src/dailyFritzNewcomerRamp.test.ts`.
- The flag is inert: nothing calls it yet. Behaviour today is unchanged.

## What was NOT built, and why
### (a) Standard tier for newcomers: needs a migration
How the tier is pinned today:
- One `daily_fritz_runs` row per date holds `fritz_tier`. Every account that day reads it (`/today` returns `fritz_tier`; `/start` passes `run.fritzTier` to `startVerifiedSinglePlayerMatch` and `getFritzIdentityForTier`).
- The published challenge is built from the run (`buildDailyFritzPublishedChallenge`, `fritzTier: run.fritzTier`). Its id is `buildDailyFritzChallengeId(run.runDate)`, a function of the date only. The attempt pins that challenge id in its authority contract with the run fingerprint.
- `assertDailyFritzRunMatchesPublishedChallenge` requires `run.fritzTier === challenge.fritzTier`.
- The verifier replays Fritz moves with the tier it is given (`dailyFritzVerifier.ts`, `input.fritzTier`), which comes from the run and the pinned challenge.
- `daily_fritz_published_challenges` has `unique (run_date, contract_version)` and `unique (content_digest)`. A second (Standard) challenge for the same date and contract version is rejected by the database. The challenge id would also have to stop being date-only.

So a per-account tier cannot be done by choosing a different pre-published challenge in the start route: there is no second row allowed, and no verifier change is needed only if the run and challenge for the Standard variant are separate, identity-distinct rows.

### (b) Skunk does not end a newcomer's first set
The instant-skunk rule is in set resolution (`server/src/dailyFritzSkunk.ts`, `resolveDailyFritzSetWins`, mirrored in `client/src/dailyFritz/skunk.ts` and `dailyFritzScreenHelpers.ts`) and in the SQL `finalize_verified_attempt` (migration `2026-08-02_daily_fritz_finalize_instant_skunk.sql`), which accepts a one-game set only when `instantSkunk` and `skunkGameNumber = 1`. The set result is part of what the verifier and finalize compare, so the rule must be pinned per attempt just as the tier is, or a flagged newcomer set would disagree with the verifier's expectation. That is a verifier-adjacent change, which was out of bounds here.

## Minimal design
1. Pin a ramp marker per attempt at start: add `newcomer_ramp boolean not null default false` to `daily_fritz_attempts` (draft SQL below), set once in `startDailyFritzAttemptCommand` from `isNewcomerAccount(count)` where count is `status = 'completed'` attempts for the user. Never recomputed.
2. Tier: publish a second challenge per date with its own challenge id suffix and `fritzTier: 'standard'` (drop or widen the `(run_date, contract_version)` unique to include `fritz_tier`), plus a Standard run row. `/start` picks the challenge by the attempt's marker. The verifier then reads the tier from the pinned challenge with no code change, provided it already takes the tier from the pinned challenge (to be confirmed by a verifier-owner review).
3. Skunk: for a marked attempt, game 1 skunk is recorded as metadata only (as game 3 already is); the set continues. Needs the same change in server, client and the SQL finalize guard, behind the flag.
4. Deals: both challenge variants use the same seed and hands, so all players get the same deals; only the Fritz tier differs.
5. Ranking (recommended, fewest changes): newcomer sets are completed (streaks count) but unranked on the board: the leaderboard query filters out `newcomer_ramp = true` attempts, and the client shows a "new player set" note. Rationale: a Standard-tier score is not comparable with Elite scores, and filtering in one query is smaller than adding a second board. Ratings are untouched.

### Draft SQL (do not apply)
```sql
alter table public.daily_fritz_attempts
  add column if not exists newcomer_ramp boolean not null default false;
-- published challenges: allow one live challenge per (run_date, contract_version, fritz tier)
-- alter table public.daily_fritz_published_challenges
--   drop constraint daily_fritz_published_challenges_date_version_key;
-- alter table public.daily_fritz_published_challenges
--   add constraint daily_fritz_published_challenges_date_version_tier_key
--   unique (run_date, contract_version, challenge_id);
```
The second constraint needs a design review with the migration owner.

## Risks
- Verifier and finalize disagreement if the marker is not pinned before the first move.
- Streak and leaderboard queries must treat marked attempts consistently.
- A client that cached `/today` Elite copy must read the tier from the attempt.

## Test plan
Failing-first tests for: eligibility (done); `/start` for a newcomer pins the Standard challenge and `/today` reports it; a marked first-game skunk continues to game 2 on server, client and finalize; an unmarked account is unchanged; flag `false` is byte-identical to today; the verifier accepts a Standard-tier transcript; leaderboard excludes marked attempts; same deals across variants.

## Not verified
No database, production data or hosted service was touched. The claim that the verifier reads the tier only from pinned inputs is from reading the code, not from running a Standard-tier transcript.
