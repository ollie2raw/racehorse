# Flag inventory

Written 2026-12-24 (polish lane C) against `origin/main` fd1682c5. **Removal dates are proposals, not decisions**: the owner confirms or changes them. Production values of the server flags on Render and of the client flags on Vercel were NOT read (no access); "default" below is what the code does when the variable is unset. Server variables are registered in `server/src/envSchema.ts` (a test fails if one is unregistered), the table below was generated from that file; client variables are read through `client/src/config/*`.

Rule of thumb for dates: a default-off feature gate that has not shipped by 2027-02-28 is promoted or its code is deleted; a default-on kill switch is deleted 60 days after v1 once nobody used it (target 2027-03-31); dev and test variables never expire but must never be set in production. Owner column: `owner` = the repo owner decides; `lead` = the engineering lead may remove it under the merge tiers.

## Client build-time (VITE_*, baked into the bundle)

| Name | Default (unset) | iOS 1.0 build | Purpose | Owner | Proposed removal |
|---|---|---|---|---|---|
| `VITE_ENABLE_TOURNAMENTS` | off (exactly `true` turns on) | false (`.env.ios.example`) | Tournament tab, hub and code. Also folds the tournament screens out of the bundle (`TOURNAMENT_CODE_BUILT`). | owner | keep until the tournament launch decision; revisit 2027-03-31 |
| `VITE_ENABLE_GUEST_PLAY` | off | false | Guest play for Daily Fritz and Quick Match (OUT of v1). | owner | 2027-02-28 or delete the guest-play code |
| `VITE_GUEST_PLAY_FUNNEL` | off (exactly `true`) | false | Practice-game entry and sign-up invitation on the Daily Fritz hub. | owner | 2027-02-28 |
| `VITE_ONBOARDING_FUNNEL` | off (exactly `true`) | false | Coarse onboarding analytics events; waits for the privacy wording. | owner | 2027-02-28 |
| `VITE_ENABLE_REVIEW` | website: always on; iOS: hidden unless `true` | false | Post-game review and My games on iOS (also `REVIEW_CODE_BUILT`). | owner | decision D3; 2027-02-28 |
| `VITE_ENABLE_QUICKMATCH_FRITZ_OFFER` | off | false | Offer to play Fritz while waiting in Quick Match. | lead | 2027-02-28 |
| `VITE_ENABLE_SPECTATOR_MODE` | off | unset | Spectator / Live (OUT of v1); server twin `ENABLE_SPECTATOR_MODE`. | owner | 2027-02-28 or delete |
| `VITE_ENABLE_HAND_READY_RETRY` | off | unset | Retry of the hand-ready signal. | lead | 2027-02-28 |
| `VITE_NATIVE_SHARE_SHEET` | off (`true` or `1`) | unset | Native share sheet instead of the web share path. | lead | 2027-02-28 |
| `VITE_DAILY_FRITZ_COSTLIEST_MOVE` | off | unset | Costliest-move card on the Daily Fritz result. | lead | 2027-02-28 |
| `VITE_DAILY_FRITZ_SHARE_CARD` | off (`a`, `b` or `c` picks wording) | unset | Daily Fritz share card wording experiment. | owner | 2027-01-31 (pick one wording, delete the rest) |
| `VITE_FRITZ_NODE_BUDGET` | ON (owner-approved 2026-12-23; `0` is the rollback) | unset | Node-budgeted Fritz search for slow devices. | lead | 2027-03-31 (delete the switch) |
| `VITE_BOARD_CAMERA_POLICY` | `full` (`comfort` overrides) | unset | Board camera policy; also overridable per device without a redeploy. | lead | 2027-02-28 |
| `VITE_RUM_SAMPLE_RATE` | built-in rate; `0` turns speed measurements off | unset | Share of page loads that report speed (`docs/ops/rum-beacon.md`). | lead | none (tuning knob) |
| `VITE_FAIRNESS_LOG` | off (`1`) | unset | Fairness logging of bot deals. | lead | dev only; none |
| `VITE_DEBUG_BOT_MATCH`, `VITE_DEBUG_DAILY_FRITZ`, `VITE_DEBUG_HAND_LIFECYCLE` | off (also on in `vite dev`) | unset | Debug overlays and logs. Must stay unset in production builds. | lead | none (dev only) |
| `VITE_E2E_ANALYTICS_CAPTURE`, `VITE_E2E_ADMIN_BYPASS` | off | unset | Test hooks for Playwright; must never be set in a deployed build. | lead | none (test only) |
| `VITE_ADMIN_EMAIL` | unset | unset | Admin identification on the website (not a secret, but not for the iOS build). | owner | review with the admin allowlist work (L5) |
| `VITE_SERVER_URL`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_SENTRY_DSN`, `VITE_POSTHOG_KEY`, `VITE_POSTHOG_HOST`, `VITE_LEGAL_*`, `VITE_APP_VERSION` | configuration, not flags | production values (guarded by `iosReleaseGuard.mjs`) | Public configuration values. | owner | none |

### Build-time constants (not environment variables)

`client/src/config/buildSurface.ts`: `IOS_BUILD`, `TOURNAMENT_CODE_BUILT`, `AUTHORING_TOOLS_BUILT`, `REVIEW_CODE_BUILT`, `JOURNEY_SCREEN_BUILT` (added with this inventory). They are literals injected by `vite.config.ts` `define`, so a compiled-out surface leaves no chunk. They follow their flag and have no separate removal date.

## Server runtime (Render environment, from `server/src/envSchema.ts`)

Convention column: `exact true` on only for `true`; `unless false` on unless exactly `false`; `exact 1`; `1/true` any case; `truthy` true/1/yes.

| Name | Convention | Default (unset) | Purpose | Owner | Proposed removal |
|---|---|---|---|---|---|
| `TOURNAMENT_SCHEDULER_ENABLED` | 1/true | on (per its doc line) | Runs the tournament scheduler tick on this process. | owner | 2027-02-28 (promote to default or delete the code) |
| `TOURNAMENTS_ENABLED` | exact true | off | Turns tournaments on. | owner | 2027-02-28 (promote to default or delete the code) |
| `FRITZ_CUP_ENABLED` | exact true | off | Turns the Fritz Cup on. | owner | 2027-02-28 (promote to default or delete the code) |
| `ENABLE_SPECTATOR_MODE` | exact true | off | Turns spectating on. | owner | 2027-02-28 (promote to default or delete the code) |
| `DAILY_FRITZ_TRANSACTIONAL_COMMANDS` | exact true | off | Daily Fritz authority: transactional commands. | owner | 2027-02-28 (promote to default or delete the code) |
| `DAILY_FRITZ_TODAY_TOTALS_ENABLED` | unless false | ON | Daily Fritz hub "Today" totals (GET /api/daily-fritz/today-totals; default on, off only when exactly false). | lead | 2027-03-31 (delete the switch once 60 days stable after v1) |
| `DAILY_FRITZ_NEWCOMER_RAMP` | unless false | ON | Daily Fritz newcomer ramp (default on; exactly false turns it off). | lead | 2027-03-31 (delete the switch once 60 days stable after v1) |
| `COMMAND_MATCH_ID_REQUIRED` | exact true | off | Requires a match id on game commands. | owner | 2027-02-28 (promote to default or delete the code) |
| `RATE_WIN_VS_DELETED_PLAYER` | unless false | ON | Rates a forfeit win when the opponent deleted their account mid-match (default on; exactly false turns it off). | lead | 2027-03-31 (delete the switch once 60 days stable after v1) |
| `REVIEW_SWEEP_ENABLED` | exact true | off | The review sweep job. | owner | 2027-02-28 (promote to default or delete the code) |
| `REVIEW_BOUNDED_EXACT_ENABLED` | exact true | off | The bounded exact review path (default off). | owner | 2027-02-28 (promote to default or delete the code) |
| `REVIEW_CUT_HONESTY_ENABLED` | exact true | off | Honest labelling of a review verdict cut short by the wall-clock ceiling or a node budget (default off). | owner | 2027-02-28 (promote to default or delete the code) |
| `REVIEW_YIELD_TO_LIVE_PLAY_ENABLED` | unless false | ON | The review sweep yields to live play (default on; exactly false turns it off). | lead | 2027-03-31 (delete the switch once 60 days stable after v1) |
| `REVIEW_YIELD_FIXES_ENABLED` | exact true | off | Audit C1/C2 fixes for the review live-play yield (default off; on only when exactly true). | owner | 2027-02-28 (promote to default or delete the code) |
| `REVIEW_CPU_BENCHMARK_ENABLED` | exact true | off | The boot CPU benchmark of the review worker (default off). | owner | 2027-02-28 (promote to default or delete the code) |
| `MP_HAND_BOUNDARY_FAST` | exact true | off | Faster hand boundary in private multiplayer rooms (default off; never for scheduled-tournament rooms). | owner | 2027-02-28 (promote to default or delete the code) |
| `RANKING_PROFILE_RANK_CACHE` | unless false | ON | Shares one read of the ranked ordering between /api/ranking/profile requests for 30 seconds (default on; exactly false reads on every request). | lead | 2027-03-31 (delete the switch once 60 days stable after v1) |
| `DISPLAY_NAME_FROM_PROFILE` | unless false | ON | Live-match display names come from the verified profile, not the socket payload (default on; exactly false turns it off). | lead | 2027-03-31 (delete the switch once 60 days stable after v1) |
| `HEALTH_PROBE_CACHE` | unless false | ON | Shares one database check between the public health endpoints for a few seconds (default on; exactly false checks on every call). | lead | 2027-03-31 (delete the switch once 60 days stable after v1) |
| `FRIEND_DECLINE_REQUIRES_INVITE` | unless false | ON | A friend invite decline is relayed only when this process delivered that invite to the decliner (default on; exactly false relays any decline from ... | lead | 2027-03-31 (delete the switch once 60 days stable after v1) |
| `ROOM_EMOTE_PARTICIPANTS_ONLY` | unless false | ON | Match reactions are relayed only for players seated in the room (default on; exactly false lets any socket in the room send). | lead | 2027-03-31 (delete the switch once 60 days stable after v1) |
| `MODERATION_NEUTRAL_UNKNOWN_TARGET` | unless false | ON | Reporting or blocking an id that is not an account answers like a normal success and stores nothing (default on; exactly false answers 404 Player n... | lead | 2027-03-31 (delete the switch once 60 days stable after v1) |
| `RUM_INGEST_ENABLED` | unless false | ON | First-party speed measurements (POST /api/rum). | lead | 2027-03-31 (delete the switch once 60 days stable after v1) |
| `RUM_SUPABASE_APPEND_ENABLED` | exact true | off | Appends each published hourly total to public.rum_hourly (default off; needs the 2026-11-16_rum_hourly.sql migration) and runs the daily delete of ... | owner | 2027-02-28 (promote to default or delete the code) |
| `RUM_RETENTION_ENABLED` | exact true | off | Keeps the daily delete of public.rum_hourly rows older than 12 months running when RUM_SUPABASE_APPEND_ENABLED is off (default off). | owner | 2027-02-28 (promote to default or delete the code) |
| `LIVE_SESSION_LOG_ENTRIES` | exact true | off | Incremental live-session log writes. | owner | 2027-02-28 (promote to default or delete the code) |
| `ENABLE_REQUEST_PUZZLE_GENERATION` | 1/true | off | Allows puzzle generation on request. | owner | 2027-02-28 (promote to default or delete the code) |
| `ENABLE_STARTUP_FRITZ_WARMUP` | truthy | off | Warms the Daily Fritz engine on boot. | owner | 2027-02-28 (promote to default or delete the code) |
| `IDLE_FORFEIT_ENABLED` | unless false | ON | Idle forfeit for rated Quick Match (a connected player who makes no move is warned at 2:00 and forfeits at 3:00). | lead | 2027-03-31 (delete the switch once 60 days stable after v1) |
| `GHOST_DEFERRED_DRAIN_ENABLED` | unless false | ON | The deferred ghost-completion drain. | lead | 2027-03-31 (delete the switch once 60 days stable after v1) |
| `ANONYMISE_ON_ACCOUNT_DELETE` | unless false | ON | Account deletion first calls anonymise_deleted_user(uuid) to scrub the player's id and username from old match logs. | lead | 2027-03-31 (delete the switch once 60 days stable after v1) |
| `ROOM_RETENTION_REAPER_ENABLED` | unless false | ON | The room retention reaper. | lead | 2027-03-31 (delete the switch once 60 days stable after v1) |
| `TERMINAL_COMPLETION_RECOVERY_ENABLED` | unless false | ON | Boot recovery of terminal rows. | lead | 2027-03-31 (delete the switch once 60 days stable after v1) |
| `REVIEW_COMPLETION_REQUIRE_DURABLE` | exact 1 | off | Requires the durable review store outside production too. | owner | 2027-02-28 (promote to default or delete the code) |
| `MP_RECORDS_ENABLED` | exact true | off | Saves each finished private or matchmaking multiplayer game to both players' Games archive (roadmap 3.9). | owner | 2027-02-28 (promote to default or delete the code) |
| `DF_HAND_RECORDS_ENABLED` | exact true | off | Keeps each verified Daily Fritz hand's transcript so a finished game can be reviewed later (roadmap 3.14, DF-2). | owner | 2027-02-28 (promote to default or delete the code) |
| `GHOST_UNLOCK_DAILY_FRITZ` | exact true | off | Counts completed, verified Daily Fritz days toward the 5-game own-ghost unlock (GET /api/ghost/unlock-progress). | owner | 2027-02-28 (promote to default or delete the code) |
| `PROGRESS_SYNC_ENABLED` | exact true | off | Lets a signed-in player's Journey progress follow their account across devices (docs/progress-sync.md). | owner | 2027-02-28 (promote to default or delete the code) |
| `DEBUG_MP` | 1/true | off | Verbose multiplayer logging. | lead | none (never meaningful in production) |
| `MP_DEBUG` | 1/true | off | Verbose multiplayer logging. | lead | none (never meaningful in production) |
| `MP_DRAW_AUDIT` | 1/true | off | Audits draw decisions. | lead | none (never meaningful in production) |
| `MATCHMAKING_DEBUG` | 1/true | off | Verbose matchmaking logging. | lead | none (never meaningful in production) |
| `MP_PRIVATE_CERT_MODE` | exact 1 | off | Certification mode for private rooms. | lead | none (never meaningful in production) |
| `SOFT_GAME_INVARIANTS` | exact true | off | Downgrades game-invariant failures from errors. | lead | none (never meaningful in production) |
| `DAILY_FRITZ_MEMORY_STORE` | exact 1 | off | Keeps Daily Fritz state in memory (never honoured in production). | lead | none (never meaningful in production) |
| `DAILY_FRITZ_TEST_FIXTURES_ENABLED` | exact true | off | Allows Daily Fritz test fixture dates (never honoured in production). | lead | none (never meaningful in production) |
| `DEBUG_SETUP_STRIKE` | exact 1 | off | Forces a puzzle-generation retry for tests. | lead | none (never meaningful in production) |
| `E2E_AUTH_SHIM` | 1/true | off | Explicit opt-in for the e2e identity shim; refused on hosted runtimes and when any production Supabase project is configured. | lead | none (never meaningful in production) |
| `RACEHORSE_ALLOW_PRODUCTION_SUPABASE` | 1/true | off | Lets throwaway-user tooling touch the production project. | lead | none (never meaningful in production) |
| `E2E_INSPECT` | exact 1 | off | Exposes the end-to-end inspection route (never in production). | lead | none (never meaningful in production) |

The `TOURNAMENT_SCHEDULER_ENABLED` default is stated in its own doc line in `envSchema.ts`. Numeric limits (`LIMIT_*`, `AUTH_UPSTREAM_*`) are tuning values, not flags, and are not listed.

## Keeping this list true

A new flag is added to `envSchema.ts` (server) or described here (client) in the PR that introduces it, with an owner and a removal date. The server half is enforced by a test; the client half is a review rule. Nothing here was checked against the live Render or Vercel settings.

