# Daily Fritz seed integrity: secret seed, commitment, reveal

Status: implemented and LIVE. The cutover is armed in production for 2026-12-27 (Pacific); the kill switch
(`DAILY_FRITZ_HMAC_SEED_FROM`) defaults to OFF where unset. Tier C (Daily Fritz area). Owner steps are in
`docs/ops/daily-seed-owner-steps.md`. The verifier and the attempt-verification logic are unchanged. This document describes the shipped
scheme; the code is the reference (`server/src/dailyFritzSeedCommitment.ts`, `server/src/http/routes/dailyFritzSeedCommitmentRoute.ts`).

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
3. Publication. `GET /api/daily-fritz/seed-commitments` (public, read-only, cached 5 minutes, rate limited with the leaderboard budget) answers 404 while the switch is off and
   503 if it is on but misconfigured, never a legacy seed. Otherwise the body is
   `{ ok: true, scheme: "hmac-sha256-v1", commitment_format, first_date, commitments }`. `scheme` is the fixed name of this scheme
   (`hmac-sha256-v1`: HMAC-SHA-256 seed, SHA-256 commitment with the `rh-daily-fritz-commit-v1` label), `commitment_format` is the
   human-readable recipe above, and `first_date` is the cutover date C (2026-12-27 in production). `commitments`
   lists, for every date from C onward inside a bounded window (14 days back, 3 days ahead), `{date, commitment, seed}`. `seed` is `null`
   until the Pacific day has ended. The pre-day property holds because the commitment for tomorrow and the two days after it is served
   before they start; observers who record the list (or a mirror) hold evidence that it was published first.
4. Reveal. A date's seed appears in the list only once the day has closed: its Pacific end plus the grace window
   (`DAILY_SEED_GRACE_MS`, 2 hours, defined once in `dailyFritzSeedCommitment.ts`), evaluated in one function (`hasDailyDayClosed`) that
   takes `now` as a parameter. After the reveal anyone can check `sha256(...) == commitment` and recompute the day's deals from the revealed seed
   with the public algorithm and compare them with the published challenge.

   Reveal check, by hand. Take an entry whose `seed` is not null. The seed is the whole published string, including its
   `daily-fritz-v2-` prefix, and `date` is the entry's `date`. Then
   `printf '%s' 'rh-daily-fritz-commit-v1|<date>|<seed>' | shasum -a 256` must print the entry's `commitment` (lowercase hex, 64
   characters). Use `printf '%s'`, not `echo`, so no trailing newline is hashed. The commitment must also have been recorded (for example by
   the external mirror, section 4e) before that day began; a match with a commitment first seen after the day proves nothing about the
   order.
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

## 4b. Versioned scheme, key id, immutability of old days

- The scheme is versioned by the seed prefix (`daily-fritz-v2-`) and by the run row's `metadata` JSON, which records `seed_scheme`
  (`hmac-v2`) and `seed_key_id` for every secret-derived day. The key id is the first 8 hex characters of a hash of the secret that
  produced the day; it identifies the key and does not reveal it. No migration: the field lives in the existing JSON.
- Past days never change. Which secret a date uses is a function of the date alone (`DAILY_FRITZ_SEED_ROTATED_FROM`), so a rotation can
  only affect dates from the rotation date. A test derives days under key A, rotates to key B and checks the same seeds and key ids.
- Boot pre-flight (read-only): with the switch set, the server compares the seeds stored on the most recent 60 run rows with what the
  configuration derives. Any difference (cutover set too close, rotation date moved, previous secret dropped) stops the boot with the
  affected dates logged. If the database cannot be read at boot the check logs and continues; derivation itself still fails closed.
- Final choice on `seedVersion` and challenge ids: not bumped. The challenge id (`daily-fritz:<date>:r<rules>:s<seed version>`) keys
  leaderboards, attempts and published challenges; changing it for new days would split those keys for no gain, because the scheme and
  key are already identified by the seed prefix and the run metadata. Recommendation to the owner: keep it unchanged.
- The boot configuration check does not depend on `ENV_VALIDATION_MODE`: an unusable secret with the switch set stops the boot. The
  public test secret is allowed only when `NODE_ENV` is exactly `test` or `development` (or under the test runner, never with
  `NODE_ENV=production`); anything else, including `NODE_ENV` unset, fails closed. Dates must be real calendar days.

## 4c. What clients receive (delivery review)

- Start, today and next-hand answer for the current Pacific day only (a debug date is accepted only in a non-production fixture
  environment). Hands are delivered one at a time by the server; the client never derives deals and no seed is in those payloads.
- Recorded game results carried a per-game seed string, returned with the set result. For a secret-derived day that string would contain
  the day's seed, so such a day records a plain label instead (`getDailyFritzGameResultSeed`); legacy days are unchanged. Tested.
- The nightly warm-up creates tomorrow's row ahead of time. No app route serves a row for a date other than the current Pacific day. The
  database's signed-in read policy on the runs and published-challenge tables is replaced by server-only access in
  `supabase/migrations/2026-12-24_daily_fritz_runs_server_only_read.sql` (draft, owner applies; rollback under `supabase/rollbacks/`).
- Attempts and midnight (owner ruling): an attempt belongs to its start date. Next-hand and record-game resolve the attempt, its run and
  its published challenge by that date, and start only ever opens the current Pacific day, so a past day cannot be started once the day has
  rolled. An attempt started on day D may keep advancing and finish for D until the day closes (Pacific end of D plus the grace window,
  2 hours, owner approved). The seed for D is revealed at that same moment, never before, so an attempt in flight can never use a revealed
  seed. After the close, next-hand and record-game answer 409 `daily_window_closed` and do not advance the attempt: it stays unfinished,
  uncounted and unranked, exactly like any attempt that is never completed (games already recorded inside the window keep their results; a
  finished set can still complete). This gating applies only to secret-derived days; with the switch off, or before the cutover, behaviour is
  unchanged. Tested with fixed 2098 instants at the exact boundary.

## 4d. Policy version stamp and determinism of the verifier path

`FRITZ_POLICY_VERSION` (`packages/game-core/src/fritzPolicy.ts`) is already stamped, with its contract text, on every published Daily
challenge and pinned on each attempt at start; the verifier judges an attempt against the version pinned on it, and older supported
versions stay readable. Nothing in `packages/game-core` changed, so golden digests do not move. The official policy has no wall-clock or
random-number source (guarded by a test). Input for the L1/L8 slices: the client heuristic `chooseBotMove`
(`client/src/modules/fritz/botHeuristics.ts`) uses `performance.now()` and search time budgets, so its choice can vary with device speed;
that is outside the Daily verifier path and unchanged here.

## 4e. External mirror

External daily mirror of the commitments endpoint: yes, see `docs/ops/daily-seed-mirror.md` (lane L4).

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
