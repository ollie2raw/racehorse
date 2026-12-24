# Daily Fritz seed integrity: secret seed, commitment, reveal

Status: design plus implementation behind a kill switch (default OFF). Tier C (Daily Fritz area). Owner steps are in
`docs/ops/daily-seed-owner-steps.md`. The verifier and the attempt-verification logic are unchanged.

## 1. Required properties

- The day's seed is derived from a secret held only by the server, so a day's deals cannot be computed before that day.
- A commitment published before the day binds the seed; the seed is revealed only after the Pacific day ends, and anyone can then check
  it against the commitment and recompute the day's deals.
- The verifier and attempt verification are unchanged: the same seed string yields the same deals.

Where the seed is consumed (so one change of source covers every use): `server/src/dailyFritz.ts` `getDailyFritzSeed` and
`getDailyFritzGameSeed` feed `generateDailyFritzRun`, `buildDailyFritzPublishedChallenge` and its validation
(`dailyFritzPublishedChallenge.ts`), `buildHandVerificationInput` (`http/routes/dailyFritzVerificationGlue.ts`),
`dailyFritzRecordGameRoute.ts` and the draw resolvers. The warm-up job (`scheduled/dailyWarmup.ts`) creates today's and tomorrow's rows
ahead of time; published challenges are immutable. The Daily day boundary is the Pacific calendar day
(`server/src/shared/pacificDate.ts` `getPacificDateKey`). The client receives deals from the server and never derives a seed.

## 2. Target design

1. Seed. For a date key D at or after the cutover date C the seed is
   `daily-fritz-v2-<hex>` where `hex = HMAC-SHA256(secret, "rh-daily-fritz-seed-v2|" + D)`. The secret exists only in the server
   environment. Everything downstream (game seeds, deals, draws) is computed from that string exactly as before.
2. Commitment. `commitment(D) = SHA-256("rh-daily-fritz-commit-v1|" + D + "|" + seed)` as lowercase hex. No table is needed: the HMAC is
   deterministic, so the commitment is a pure function of the secret and the date. No migration, no stored secret, nothing to leak from a
   database.
3. Publication. `GET /api/daily-fritz/seed-commitments` (public, read-only, cached 5 minutes, rate limited with the leaderboard budget)
   lists, for every date from C onward inside a bounded window (14 days back, 3 days ahead), `{date, commitment, seed}`. `seed` is `null`
   until the Pacific day has ended. The pre-day property holds because the commitment for tomorrow and the two days after it is served
   before they start; observers who record the list (or a mirror) hold evidence that it was published first.
4. Reveal. A date's seed appears in the list only when `date < getPacificDateKey(now)`, evaluated once, in one function that takes `now`
   as a parameter. After the reveal anyone can check `sha256(...) == commitment` and recompute the day's deals from the revealed seed
   with the public algorithm and compare them with the published challenge.
5. Boundary in one place. The only clock rule is `getPacificDateKey`; nothing else in the feature compares instants. Tests inject `now`,
   use years like 2098 and never read the wall clock or the machine timezone (lesson of the clock fixes in #789 and #790).

## 3. Cutover plan

- `DAILY_FRITZ_HMAC_SEED_FROM` is both the kill switch and the cutover: empty means legacy for every date (today's behaviour, byte for byte).
  Set to a date key C it means: dates before C keep the legacy derivation, dates from C use the HMAC derivation.
- C must be at least 3 days after the day the variable is set. Reason: the nightly warm-up creates today's and tomorrow's rows ahead of
  time, so a date that already has a row would hold a legacy seed that the new code would reject. With C three days out, no row for a date
  at or after C exists when the switch flips, so nothing already published is rewritten and no attempt in flight changes seed. Attempts
  started before C are for dates before C and verify against the legacy seed for as long as the switch stays on.
- Idempotency: the seed is a pure function of (secret, date). Running the warm-up or the start path twice yields the same seed. The existing
  insert-if-absent and published-challenge reuse paths are untouched.
- Missing, blank or short (under 32 characters) secret with the switch set: reading the config throws, so a new post-cutover day cannot
  be generated or verified. It never falls back to the legacy derivation for a date at or after C. In production boot validation also
  reports it (`checkEnvironment`). Development and tests (NODE_ENV test or development, no hosted runtime marker) use one fixed,
  documented, non-secret test secret so seed scripts and CI are deterministic.
- Rotation: set the new secret in `DAILY_FRITZ_SEED_SECRET`, move the old value to `DAILY_FRITZ_SEED_SECRET_PREVIOUS` and set
  `DAILY_FRITZ_SEED_ROTATED_FROM` to a date at least 3 days ahead. Dates before it keep verifying against the previous secret; dates from
  it use the new one. The previous secret is kept for as long as any attempt or review might still re-derive those dates.

## 4. Rollout and rollback

Rollout: owner creates the secret (steps doc), deploys, confirms the endpoint answers, then sets the switch to a date three or more days
ahead. Rollback: unset `DAILY_FRITZ_HMAC_SEED_FROM`. Days whose rows were generated under the new scheme before the rollback would then
fail the seed check (`challenge_mismatch`) and finish through the existing never-strand path (unverified, unranked), so roll back
before the cutover date where possible; after it, prefer fixing forward. No data migration is needed in either direction.

## 5. Limits and risks

- The pre-day property is evidenced by whoever records the commitments list; there is no independent timestamp authority (an external
  mirror would add one).
- The secret is a single point of trust and lives only in the server environment.
- Deals are served to players during the day; this feature concerns knowledge before the day only.
- The seed version in the challenge identity is unchanged; the scheme is identified by the seed prefix, keeping challenge ids stable.
- `packages/game-core` is untouched, so the golden digests do not change.

## 6. Tests

`server/src/dailyFritzSeedCommitment.test.ts` (derivation, determinism, per-date difference, commitment verifies after reveal, no early
reveal at the exact Pacific boundary, cutover boundary, missing secret, rotation) and `server/src/dailyFritzSeedCutover.test.ts` (the
real `getDailyFritzSeed` path: legacy byte for byte when off, unchanged pre-cutover deals, fail closed). Both were written first and
failed on the old code.
