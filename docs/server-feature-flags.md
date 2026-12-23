# Server feature flags — manifest & convention

**Scope:** server-side runtime toggles read from `process.env` at boot (or per
call). This is **documentation + a light convention**, not a flag-management
system — there is no registry object, no admin UI, no dynamic reload. A flag is
just an env var read through `getEnvBool` / a small `is…Enabled()` helper.

**Why this doc exists:** `docs/guardrail-5-staging-canary-scoping.md` (§1.4, §4)
found that the *pattern* for gating risky server logic behind a default-OFF
runtime toggle already works well here — `RANKED_GAMES_*_COLUMN_ENABLED` is the
proof — but it's applied ad hoc, with no shared list and no removal discipline,
so rollout flags tend to outlive their purpose. This manifest is the shared
list; the convention below is the discipline.

---

## Convention

### When to add a flag

Add a default-OFF runtime flag when shipping either of:

1. **Server logic that depends on a migration not yet applied everywhere** — so a
   server running *ahead of* the migration doesn't 500 on every request that
   hits the new column/table/RPC. (Render is single-instance today, but this
   still matters across the deploy→migration ordering window, and will matter
   more if we ever go multi-instance.)
2. **A materially new code path in a high-stakes handler** — `record-game`,
   `/start`, ranked-rating writes, forfeit resolution, anything that writes
   `ranked_games` / tournament state / verified-match rows. The old path stays;
   the flag lets you flip the new one off in seconds without a redeploy if it
   misbehaves in prod.

Do **not** add a flag for: cosmetic changes, pure refactors with no behaviour
delta, debug logging (those are their own category — see below), or anything you
would not actually want the ability to toggle live.

### Retired example — `RANKED_GAMES_OUTCOME_COLUMN_ENABLED`

The disconnect-forfeit recovery R1 remediation retires this flag. New ranked
writers always persist `outcome` together with immutable `rating_context`.
Inline and deferred rating now consume those durable fields. Deploying this
writer requires `2026-10-15_ranked_rating_context.sql` first; an old-schema
server may boot but cannot accept/process new rating-context work. The old
flag no longer changes server behavior. No production environment value was
changed as part of the remediation.

### When to enable in prod

After the deploy is confirmed healthy (`/healthz`, `/ready`, smoke test green),
and for a migration-gate flag after the migration is confirmed applied
(`/ready` reports schema availability for the Daily Fritz authority flag; for
others, a recent-row sample or a direct catalog check). Enabling is a **separate
step from the deploy**, done deliberately.

### When to remove

**A rollout / migration-gate flag is temporary. It gets deleted** once its
condition is permanently true everywhere:

- migration applied to prod (and any future environments are built from
  migrations, so they'll have it too) → delete the flag, make the code path
  unconditional, drop the env var from `.env.example` and the platform config.

Give every rollout flag a **`remove-when:`** line in its docstring / this
manifest at creation. A flag with no removal condition is either mis-categorised
(it's actually a permanent operational toggle — say so) or it's going to rot.

**Permanent** toggles (debug logging, the scheduler singleton gate, the
`SOFT_GAME_INVARIANTS` safety valve, unfinished-feature gates) are fine to keep
indefinitely — they're marked **permanent** in the table, not **remove-when**.

### Observability

Where a flag's state matters operationally, expose it. Precedent:
`isDailyFritzTransactionalAuthorityEnabled()` is surfaced in the health-route
authority probe (`registerHealthRoutes.ts`) alongside `schemaAvailable`, so
`/ready`-style checks can see both the flag and whether the migration it gates
is actually present.

---

## Manifest

`default` is the value with the env var unset. `prod` = believed state in the
live Render env — **not verifiable from the repo**; a human confirms against the
Render dashboard. `?` = unknown from the repo.

### Rollout / migration-gate (temporary — should carry a remove-when)

| Flag | Reads at | Gates | default | prod | remove-when |
|---|---|---|---|---|---|
| `DAILY_FRITZ_TRANSACTIONAL_COMMANDS` | `dailyFritzAuthorityFeature.ts` → ~10 Daily Fritz route/store files | transactional authority commands for Daily Fritz record-game / next-hand / completion / stranded-recovery; select-column shape; canonical telemetry writes | `false` | ? | docstring says "enable after all four `2026-08-01_daily_fritz_*` migrations applied" — but that's an *enable*-when, not a *remove*-when. Migrations are checked in and ~5 weeks old. **remove-when:** confirm applied in prod → make unconditional, delete the helper + `.env.example` line. |
| ~~`RANKED_GAMES_SOURCE_COLUMNS_ENABLED`~~ | — | ~~writes `source_type` / `source_match_id`; gated the `on_conflict` dedup guard~~ | — | — | **✅ REMOVED 2026-09-06 (RK-8 clean fix).** The write + `on_conflict` are now unconditional in `rankedGamePayload.ts` / `insertRankedGameIdempotent.ts`; the flag, the `index.ts` boot check, and all six consumer call sites are deleted. Live re-confirm before removal: 476 prod `ranked_games` rows, every row since ~2026-08-10 carries a non-NULL `source_match_id`, 0 duplicate `(player_id, source_match_id)` keys; the 358 NULL rows are all pre-migration history (newest `2026-08-01`). No `.env.example` line existed to remove. |

### Permanent operational toggles (keep — not rollout flags)

| Flag | Reads at | Gates | default | why permanent |
|---|---|---|---|---|
| `TOURNAMENT_SCHEDULER_ENABLED` | `config.ts` | scheduled-tournament scheduler tick + no-show reconciler **on this process** | `true` | multi-instance singleton control (D-7 / HARDENING §1.4.6). Stays `true` until a dedicated scheduler worker is split out, then `false` on web dynos. Structurally moot at 1 instance but correct to keep. |
| `SOFT_GAME_INVARIANTS` | `game/invariants.ts`, `platform/gameCoreConsistency.ts` | log-don't-block on game-state corruption (GC-9) | `false` | emergency safety valve. `smoke-test.yml` actively asserts it is **not** `true` in prod. Keep as an operator escape hatch. |
| `RATE_WIN_VS_DELETED_PLAYER` | `multiplayer/ratedForfeitCompletion.ts` | rating the remaining player's forfeit result when the opponent deleted their account mid-match, against the deleted player's last known rating and RD | `true` (off only when exactly `false`) | kill switch for a rating-write path; off restores the old behaviour (that match stays unrated). Keep until the path has run in production. |
| `DAILY_FRITZ_TODAY_TOTALS_ENABLED` | `dailyFritzTodayTotals.ts`, `http/routes/dailyFritzTodayTotalsRoute.ts` | `GET /api/daily-fritz/today-totals`: public, anonymous totals for today's Pacific run date (sets finished, beat-Fritz percent once 10 scored sets exist, skunks). Read-only; reads completed verified attempts for one date (capped at 2,000 rows), cached 60 s. | `true` (off only when exactly `false`) | kill switch: `false` answers 404; no data is written either way. The endpoint is dormant: the Daily Fritz hub no longer renders or fetches it (removed from the client, crowded layout). |
| `DAILY_FRITZ_NEWCOMER_RAMP` | `dailyFritzNewcomerRamp.ts`, `dailyFritzStartRoute.ts` | Daily Fritz newcomer ramp: at start, an account with fewer than 3 completed sets is pinned to the newcomer challenge variant (same deals, Standard Fritz), a game 1 skunk does not end its set, and the warm-up set is excluded from the ranked board (it still counts for streaks). Needs `supabase/migrations/2026-12-22_daily_fritz_newcomer_ramp.sql`; without it the server logs one warning and starts today's challenge. | `true` (off only when exactly `false`) | kill switch: `false` means nobody is a newcomer, identical to today (attempts already started on the variant can still be finished). Owner steps: `docs/ops/daily-fritz-newcomer-ramp-owner-steps.md`. |
| `ENABLE_STARTUP_FRITZ_WARMUP` | `scheduled/dailyWarmup.ts` | run the Daily Fritz warmup on server boot (vs. on the scheduled tick only) | `false` | operational choice, clearly documented "off by default in production". Permanent. |
| `TOURNAMENT_SCHEDULER_ENABLED` sibling: `ROOM_CLEANUP_GRACE_MS` (int, not bool) | `config.ts` | grace period before an empty room is cleaned up | `0` | tuning knob, not a feature gate. |
| `ANONYMISE_ON_ACCOUNT_DELETE` | `account/routes.ts` | `DELETE /api/account` calls the `anonymise_deleted_user(uuid)` RPC (id and username in `room_match_logs`, `userId` in `mp_authority_events` verification failures) before deleting the auth user | on (off only for exactly `false`) | kill switch for a persistence-touching deletion step. With it off, deletion is exactly as before. A missing function or any failure is logged (no id, no name) and deletion still proceeds. Needs `supabase/migrations/2026-12-22_anonymise_deleted_user.sql` applied by the owner (`docs/ops/anonymise-deleted-player-owner-steps.md`). |
| `DISPLAY_NAME_FROM_PROFILE` | `multiplayer/profileDisplayName.ts` (used by `index.ts` `resolveSocketIdentity`, `matchmaking/index.ts` guest queue identity) | live-match display names (rosters, spectator views, friend invites, tournament attach, queue): on, a token-verified player is shown by `profiles.username` (60 s cache; a failed, timed-out or empty lookup shows the last name read for that user, else the neutral label `Unknown player`, never the client name) and a guest as `Guest NNNN` derived from the guest id (any client-sent guest name is ignored); off, the length-capped client name as before. Follow-up (not in this PR): retry the lookup once mid-match; until then a failed lookup shows `Unknown player` for the rest of the match (fail closed, accepted for launch) | on unless exactly `false` | kill switch for a name-resolution change; keep until the profile path has run in prod without surprises || `TOURNAMENT_SCHEDULER_ENABLED` sibling: `ROOM_CLEANUP_GRACE_MS` (int, not bool) | `config.ts` | grace period before an empty room is cleaned up | `0` | tuning knob, not a feature gate. |

### Debug / audit (keep — verbose-logging toggles, off in prod)

`MP_DRAW_AUDIT`, `MP_DEBUG` / `DEBUG_MP`, `MATCHMAKING_DEBUG`,
`DEBUG_SETUP_STRIKE`. All default `false`, all pure logging/diagnostics, all
permanent by nature. Not rollout flags; no remove-when.

### Feature-enable gates (feature is unfinished / not GA — flag-off is the correct state)

| Flag | Reads at | Gates | default | note |
|---|---|---|---|---|
| `ENABLE_SPECTATOR_MODE` (server) / `VITE_ENABLE_SPECTATOR_MODE` (client) | `spectator/spectatorFeature.ts` / `client/src/config/spectatorModeFeature.ts` | spectator mode | `false` | spectator UI is "preview only, not wired" (`docs/multiplayer-private-games-source-of-truth-audit.md`). Flag-off is correct. remove-when: feature is finished + GA'd → make unconditional or delete. Low priority while the feature is incomplete. |
| `ENABLE_REQUEST_PUZZLE_GENERATION` | `config.ts` | on-demand puzzle-generation endpoint (vs. cron-only) | `false` | operational; probably permanent (guards an expensive endpoint). Treat as permanent unless someone decides the endpoint should always be open. |

### Test / dev / CI only (not prod flags — do not appear in the Render env)

`DAILY_FRITZ_MEMORY_STORE` (hard-guarded `NODE_ENV !== 'production'`),
`DAILY_FRITZ_TEST_FIXTURES_ENABLED` (same guard), `MP_PRIVATE_CERT_MODE`,
`MATCHMAKING_DEV_MODE`, `E2E_DAILY_FRITZ_USER_ID`, `E2E_INSPECT`,
`E2E_AUTH_SHIM` (explicit opt-in for the `Bearer e2e-daily-fritz` impersonation shim; refused on Render/Vercel/`NODE_ENV=production` and whenever any production Supabase var is present, even with `RACEHORSE_ALLOW_PRODUCTION_SUPABASE`; set only by `client/playwright.config.ts`),
`ENABLE_QA_TOURNAMENT_SEED`, `QA_ALLOW_NONLOCAL_STAGING`, `QA_TOURNAMENT_USER_ID`.
Test scaffolding. Out of scope for the rollout-flag convention.

---

## Findings from this pass

Finding #1 was graded FIX NOW, its stopgap shipped (RK-8), and its **clean fix is
now also shipped** — the flag is gone. #2–#4 remain logged, not fixed.

1. **`RANKED_GAMES_SOURCE_COLUMNS_ENABLED` — ✅ FULLY RESOLVED, flag deleted
   2026-09-06.** The flag gated the `on_conflict` dedup guard + the
   `source_match_id` write in `insertRankedGameIdempotent()`, so a server booting
   with the env var *unset* silently lost ranked-insert idempotency while
   Guardrail #3 / INV-17 stayed green. Traced and graded as **RK-8** in
   `HARDENING_PLAN.md` §8.3 (the authoritative record). Stopgap 2026-09-05
   (default-flip + boot check). **Clean fix 2026-09-06:** the source-column write
   and the `on_conflict` path are now **unconditional** (`rankedGamePayload.ts`,
   `insertRankedGameIdempotent.ts`); the flag, the `index.ts` boot `log.error` /
   Sentry check, and all six consumer references (`gameOverPersistence.ts` log
   field, `fritzMatchLifecycle.ts`, `privateMatchResult.ts`, plus the two `ranking/`
   files and `index.ts`) are deleted. The one remaining conditional — insert
   without an `on_conflict` target — is the genuine no-`sourceMatchId` path
   (`completeGhostGame` with a null `matchId`), which the full unique index
   treats as non-conflicting by design. Live re-confirm 2026-09-06: 476 prod
   rows, every row since ~2026-08-10 carries `source_match_id`, 0 duplicate keys.
2. **Closed by the disconnect-forfeit R1:** outcome durability is unconditional
   with immutable rating context; see the migration-first rollout above.
3. **`DAILY_FRITZ_TRANSACTIONAL_COMMANDS` has an *enable*-when but no
   *remove*-when.** "Enable after the four `2026-08-01` migrations" is written
   down; "then delete the flag" is not. The migrations are checked in and weeks
   old — likely applied. Needs a prod-state confirmation and a removal decision.
4. **`ENABLE_SPECTATOR_MODE` has no remove-when**, but this is low-stakes: the
   spectator feature is genuinely unfinished, so the flag-off state is correct
   and the flag is doing its job. Revisit when spectator mode is actually built.

None of these are bugs today (Render is single-instance and the flags are set
correctly in that one env). They are rot risk: a flag whose removal nobody owns,
and (for #1 specifically) a default that is *unsafe* if the env var is ever
lost.

---

## Not built in this pass (deliberate non-goals)

- A `config.featureFlags.*` namespace / a flag registry object. The scoping doc
  sized Option B as "documentation + a light convention," not new machinery.
  `RANKED_GAMES_*` still read `process.env` directly rather than going through
  `config` — folding them in is a reasonable small follow-up but wasn't done
  here to keep the change purely additive.
- A `check:architecture` manifest-completeness / stale-flag invariant (fail the
  build when a flag is past its remove-when, or when a `process.env.*_ENABLED`
  read exists with no manifest row). That would be real logic and a real test —
  it's a legitimate Step-2 if the convention proves worth enforcing, but it's
  exactly the "flag-management system" this pass was told not to build.

## `GHOST_UNLOCK_DAILY_FRITZ`

Off unless exactly `true`. Read per request by `GET /api/ghost/unlock-progress` (`server/src/ghost/unlockProgress.ts`). On, the own-ghost
unlock count is `min(5, profiles.ranked_games_played + distinct days with a completed, verified Daily Fritz set)`; the response carries
`sources.daily` as a number and the client shows the "Daily Fritz sets count" copy. Off (default), `sources.daily` is `null`, the Daily
tables are not read and the count is the ranked count exactly as before. It writes no rating, ranked game or counter, and a
Daily set does not train the ghost. On, it also keeps the grandfather marker `profiles.ghost_unlocked_at` (migration
`supabase/migrations/2026-12-23_profiles_ghost_unlocked_at.sql`, owner-applied): set once, only while null, when the count reaches 5; a set
marker counts as unlocked whatever the recount says and is never cleared. If the column does not exist yet the marker steps do nothing and
the count behaves as before. Rollback: unset the flag or set anything but `true`; the marker is then neither read nor written (stored values
stay), and unlocks are back to the ranked count (see `docs/ops/ghost-unlock-grandfather-owner-steps.md`).
Do not turn it on before the owner has read the PR.

## `GHOST_DEFERRED_DRAIN_ENABLED`

On unless exactly `false`. Drains `ghost_deferred_completions` (second human account of a match completed while the
legacy global `ghost_games_match_id_unique` still existed; see `docs/ops/senior-audit-rating-rush-cutover.md`
Step 8). Boot sweep at +30 s, then every 15 min. While the legacy constraint exists a sweep is 2 requests and
changes nothing. Requires `2026-10-15_ghost_precontract_deferral.sql`; without it the sweep's first request 404s and
logs a warning.

## `RANKING_PROFILE_RANK_CACHE`

On unless exactly `false`. `/api/ranking/profile/:userId` reads the ranked ordering (ids only) once per 30 s across callers instead of once per request, and
reads at most the 500 most recent matches for the win streak. A rank can therefore lag a rating change by up to 30 s. `GET /api/ghost/profile/:userId`
no longer creates a `ghost_profiles` row (rows are created when a ghost game completes) and answers 400 for an id that is not a registered player id.
## Public health endpoints (`HEALTH_PROBE_CACHE`, `HEALTH_PROBE_CACHE_MS`, `HEALTH_RATE_LIMIT_MAX`)

`/healthz` and `/ready` share one database check, reused for 5 s (`HEALTH_PROBE_CACHE_MS`, default 5000). `HEALTH_PROBE_CACHE=false`
(exactly) checks on every call as before. `/health`, `/ping`, `/healthz` and `/ready` share a per-address limit of
`HEALTH_RATE_LIMIT_MAX` requests per minute (default 600; over it the answer is 429 with `Retry-After`). Public answers carry a status and a
short code only (`code: "db_unavailable"`), and `/ready` reports `requiredEnv` / `recommendedEnv` as `{ ok }` without naming settings.
`/health` fields (including `reviewYield.liveRooms` and `liveRoomsNow`) are unchanged.
## Socket event bounds (`FRIEND_DECLINE_REQUIRES_INVITE`, `ROOM_EMOTE_PARTICIPANTS_ONLY`)

Both on unless exactly `false`.

- `FRIEND_DECLINE_REQUIRES_INVITE`: `friend:invite:decline` is relayed only for a signed-in socket, and only when this process delivered that invite (inviter, room) to that player in the last 30 minutes; each invite can be declined once. A decline after a server restart is dropped (the inviter is simply not told).
- `ROOM_EMOTE_PARTICIPANTS_ONLY`: `room:emote:send` is relayed only for a socket that holds a seat in the room's roster. Spectating is off in shipped builds (`ENABLE_SPECTATOR_MODE`, `VITE_ENABLE_SPECTATOR_MODE`; see the runbook row "Feature unfinished") and the client has no spectator emote surface.
- `presence:online` has no switch: it now looks at the first 200 ids only, drops duplicates and anything that is not a user id. It still answers for any user id (no friends-only filter: that would need a database read per call).
## `MODERATION_NEUTRAL_UNKNOWN_TARGET`

On unless exactly `false`. `POST /api/moderation/reports` and `POST /api/moderation/blocks/:userId` answer `{ ok: true }` for an id that is not an account (nothing is stored), the same as for a real account, so the endpoints do not tell a caller which ids exist. `false` restores the 404 "Player not found." Self-report, self-block, malformed id and daily-cap answers are unchanged. The server also no longer sends the `X-Powered-By` header.
