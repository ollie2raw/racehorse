/**
 * Every environment variable the server reads, how it is read, and a boot-time check that a value will mean what its author intended
 * (roadmap 3.10).
 *
 * The problem this solves is silent misreading. The server reads settings in half a dozen conventions: a flag that is on only for the exact
 * text `true`, one that is off only for the exact text `false`, one that is on only for `1`, one that accepts `1` or `true` in any case, and
 * numbers that fall back to a default when they do not parse. So `TOURNAMENTS_ENABLED=1` is quietly OFF, `ROOM_RETENTION_REAPER_ENABLED=0`
 * is quietly still ON, and `LIMIT_GAME_ACTION_MAX=24O` becomes the default without a word. Each entry below records its own convention so
 * the checker can say so before it matters.
 *
 * This file is also the list: a test fails if the source reads a variable that is not registered here (a new setting must be documented) or if
 * an entry is no longer read anywhere (a dead entry). It never prints a value, only the name and what is wrong.
 */

export type EnvKind =
  /** On only when the value is exactly "true". */
  | { kind: 'flagTrue' }
  /** Off only when the value is exactly "false"; anything else, including 0, off and no, leaves it ON. */
  | { kind: 'flagUnlessFalse' }
  /** On only when the value is exactly "1". */
  | { kind: 'flagOne' }
  /** On for "1" or "true" in any case (config.ts getEnvBool); everything else is off. */
  | { kind: 'flagBool' }
  /** On for "true", "1" or "yes" in any case (scheduled/dailyWarmup isTruthyEnvFlag). */
  | { kind: 'flagTruthy' }
  /** A whole number. `clamp` is where the code itself clamps it, so a value outside is quietly changed. */
  | { kind: 'int'; min?: number; max?: number; clamp?: [number, number] }
  | { kind: 'url' }
  | { kind: 'enum'; values: readonly string[] }
  | { kind: 'string' }
  | { kind: 'secret' };

export type EnvSpec = EnvKind & {
  name: string;
  doc: string;
  /** Where it matters: `runtime` is operational, `dev` and `test` are for development and CI and are suspicious in production. */
  scope: 'runtime' | 'dev' | 'test' | 'platform';
};

const runtime = (name: string, doc: string, kind: EnvKind): EnvSpec => ({ name, doc, scope: 'runtime', ...kind });
const dev = (name: string, doc: string, kind: EnvKind): EnvSpec => ({ name, doc, scope: 'dev', ...kind });
const test = (name: string, doc: string, kind: EnvKind): EnvSpec => ({ name, doc, scope: 'test', ...kind });
const platform = (name: string, doc: string, kind: EnvKind): EnvSpec => ({ name, doc, scope: 'platform', ...kind });

const limit = (name: string, doc: string): EnvSpec => runtime(name, doc, { kind: 'int', min: 1 });

export const ENV_SPECS: readonly EnvSpec[] = [
  // ── Core ──
  runtime('NODE_ENV', 'production turns on the strict boot checks and the production-safe error messages.', { kind: 'enum', values: ['development', 'test', 'production'] }),
  platform('PORT', 'The port the HTTP and socket server listens on (Render sets it).', { kind: 'int', min: 1, max: 65_535 }),
  limit('AUTH_UPSTREAM_MAX_CONCURRENT', 'Most simultaneous access-token verifications sent to Supabase (default 8). The rest wait in a bounded queue.'),
  limit('AUTH_UPSTREAM_MAX_QUEUE', 'Most token verifications allowed to wait for a slot (default 200). Beyond it a caller gets a retryable auth_unavailable.'),
  limit('AUTH_UPSTREAM_QUEUE_WAIT_MS', 'Longest a token verification waits for a slot, in milliseconds (default 3000).'),
  limit('AUTH_UPSTREAM_DEADLINE_MS', 'Overall time budget for one token verification including retries, in milliseconds (default 6000).'),
  limit('AUTH_UPSTREAM_ATTEMPT_TIMEOUT_MS', 'Time limit for one Supabase token verification request, in milliseconds (default 4000).'),
  runtime('SUPABASE_URL', 'The Supabase project URL. Required in production.', { kind: 'url' }),
  runtime('SUPABASE_SERVICE_KEY', 'The Supabase service-role key. Required in production.', { kind: 'secret' }),
  runtime('SUPABASE_POOLER_URL', 'Optional pooled database connection URL.', { kind: 'url' }),
  runtime('SENTRY_DSN', 'Where errors are reported. Without it production errors are invisible.', { kind: 'url' }),
  platform('RENDER_GIT_COMMIT', 'The deployed commit (Render sets it).', { kind: 'string' }),
  platform('RENDER_INSTANCE_ID', 'This instance (Render sets it); part of the tournament lease owner id.', { kind: 'string' }),
  platform('HOSTNAME', 'The host name; part of the tournament lease owner id.', { kind: 'string' }),
  runtime('CORS_ALLOWED_ORIGINS', 'Comma-separated origins allowed to call the API from a browser.', { kind: 'string' }),
  runtime('CLIENT_URL', 'The deployed web app URL, so CORS matches it.', { kind: 'url' }),
  runtime('SERVER_URL', 'This server\'s own public URL.', { kind: 'url' }),

  // ── Secrets ──
  runtime('ADMIN_SECRET', 'Gates the admin endpoints. Without it they deny everyone.', { kind: 'secret' }),
  runtime('ADMIN_STEPUP_SECRET', 'Server-only secret (32+ characters, different from ADMIN_SECRET) that signs the short-lived confirmation token destructive admin actions ask for. Required before ADMIN_STEPUP_MODE=enforce; without it enforce refuses every destructive action.', { kind: 'secret' }),
  runtime('ADMIN_STEPUP_MODE', 'Step-up for destructive admin actions: off, observe (default: log would-refuse, proceed) or enforce (403 confirmation_required without a valid x-admin-confirm token). Rollback: set observe or off.', { kind: 'enum', values: ['off', 'observe', 'enforce'] }),
  runtime('PRIVATE_SEAT_RETURN_ENABLED', 'A guest (or a player who signed in partway) can return to their unranked private-room seat, including after a restart. On unless exactly false. The unranked mark is kept either way.', { kind: 'flagUnlessFalse' }),
  runtime('ADMIN_AUDIT_ENABLED', 'Admin routes write one structured audit log line per attempt. On unless exactly false.', { kind: 'flagUnlessFalse' }),
  runtime('DAILY_PUZZLE_CRON_SECRET', 'Gates the cron endpoints.', { kind: 'secret' }),
  runtime('POST_GAME_REVIEW_COHORT_USER_IDS', 'Comma-separated user ids in the staged post-game review cohort.', { kind: 'string' }),
  runtime('SUPABASE_ANON_KEY', 'Only inspected, to refuse a production Supabase project in tooling and tests.', { kind: 'secret' }),
  runtime('VITE_SUPABASE_URL', 'Only inspected, to refuse a production Supabase project in tooling and tests.', { kind: 'url' }),
  runtime('VITE_SUPABASE_ANON_KEY', 'Only inspected, to refuse a production Supabase project in tooling and tests.', { kind: 'secret' }),
  runtime('GUEST_RECONNECT_SIGNING_KEY', 'Signs guest reconnect capabilities; falls back to the service key.', { kind: 'secret' }),

  // ── Feature flags (each reads its value in its own way; see EnvKind) ──
  runtime('TOURNAMENT_SCHEDULER_ENABLED', 'Runs the tournament scheduler tick on this process. Default on.', { kind: 'flagBool' }),
  runtime('TOURNAMENTS_ENABLED', 'Turns tournaments on.', { kind: 'flagTrue' }),
  runtime('FRITZ_CUP_ENABLED', 'Turns the Fritz Cup on.', { kind: 'flagTrue' }),
  runtime('ENABLE_SPECTATOR_MODE', 'Turns spectating on.', { kind: 'flagTrue' }),
  runtime('DAILY_FRITZ_TRANSACTIONAL_COMMANDS', 'Daily Fritz authority: transactional commands.', { kind: 'flagTrue' }),
  runtime('DAILY_FRITZ_HMAC_SEED_FROM', 'Daily Fritz secret-seed cutover and kill switch: a YYYY-MM-DD date key. Unset or blank = every date uses the legacy public seed (today\'s behaviour). Set = dates from it use an HMAC seed derived from DAILY_FRITZ_SEED_SECRET (dates before it keep the legacy seed) and GET /api/daily-fritz/seed-commitments answers. Set it at least 3 days ahead. Rollback: unset it.', { kind: 'string' }),
  runtime('DAILY_FRITZ_SEED_SECRET', 'Server-only secret (32+ characters) for the Daily Fritz HMAC seed. Required in production once DAILY_FRITZ_HMAC_SEED_FROM is set; without it new days fail closed, never falling back to the legacy seed.', { kind: 'secret' }),
  runtime('DAILY_FRITZ_SEED_SECRET_PREVIOUS', 'Rotation: the earlier Daily Fritz seed secret, used for dates before DAILY_FRITZ_SEED_ROTATED_FROM. Set together with it.', { kind: 'secret' }),
  runtime('DAILY_FRITZ_SEED_ROTATED_FROM', 'Rotation: first date key (YYYY-MM-DD) that uses the current DAILY_FRITZ_SEED_SECRET; earlier HMAC dates use the previous one. Set at least 3 days ahead.', { kind: 'string' }),
  runtime('DAILY_FRITZ_TODAY_TOTALS_ENABLED', 'Daily Fritz hub "Today" totals (GET /api/daily-fritz/today-totals; default on, off only when exactly false). Read-only anonymous aggregate of today\'s completed verified sets; off answers 404 and the hub hides the block.', { kind: 'flagUnlessFalse' }),
  runtime('DAILY_FRITZ_NEWCOMER_RAMP', 'Daily Fritz newcomer ramp (default on; exactly false turns it off). On: accounts with fewer than 3 completed sets start on the newcomer challenge variant (Standard Fritz, same deals, game 1 skunk does not end the set, off the ranked board); needs the 2026-12-22 migration, otherwise the normal behaviour. Off: nobody is a newcomer, as today.', { kind: 'flagUnlessFalse' }),
  runtime('COMMAND_MATCH_ID_REQUIRED', 'Requires a match id on game commands.', { kind: 'flagTrue' }),
  runtime('RATE_WIN_VS_DELETED_PLAYER', 'Rates a forfeit win when the opponent deleted their account mid-match (default on; exactly false turns it off). On: the remaining player is rated against the deleted player\'s last known rating and RD, read from the surviving ranked_games rows that name them as opponent; off: such a match stays unrated, as before.', { kind: 'flagUnlessFalse' }),
  runtime('MATCHES_TRUST_MODE', 'Trust handling for public.matches rows (docs/design/matches-trust-tier-2026-12-23.md). observe (default when unset or unrecognised): self-reported metadata outside the allowlist is counted in the log and stored as before; enforce: that metadata is stripped on write and competitive boards, profile records, rivals and streaks count only server-written rows; off: no change from before. Rollback is setting off or observe.', { kind: 'enum', values: ['off', 'observe', 'enforce'] }),
  runtime('RUSH_PER_PUZZLE_CLOCK_ENABLED', 'Puzzle Rush per-puzzle LOWER clock bound at grading (default on; off only when exactly false): a report received before its moves could have been played invalidates the run (report_before_possible). Safe by construction, since delay only makes a receipt later. Off: whole-run checks only.', { kind: 'flagUnlessFalse' }),
  runtime('RUSH_PER_PUZZLE_CLOCK_UPPER', 'Puzzle Rush per-puzzle UPPER clock bound (a report received after the clock allowance). observe (default when unset or unrecognised): logs the ordinal and margin in seconds, no invalidation, no player-visible effect; enforce: invalidates with report_after_clock; off: not evaluated. Rollback is observe or off.', { kind: 'enum', values: ['off', 'observe', 'enforce'] }),
  runtime('PRESENCE_ONLINE_FRIENDS_ONLY', 'The presence:online socket event answers only a signed-in socket, only for that account\'s accepted friends (default on; off only when exactly false). Off restores the old answer for any id list from any socket; the rate limit stays.', { kind: 'flagUnlessFalse' }),
  limit('LIMIT_PRESENCE_ONLINE_MAX', 'Presence lookups (presence:online) allowed per minute per account (default 30).'),
  runtime('REVIEW_SWEEP_ENABLED', 'The review sweep job. The kill switch from the 2026-09 outages.', { kind: 'flagTrue' }),
  runtime('REVIEW_BOUNDED_EXACT_ENABLED', 'The bounded exact review path (default off). On: review decisions with 8,000 or fewer hidden hands visit each distinct hand once in a seeded random order, stop when the verdict is settled, and a capped answer carries partial=true and an interval; off: decisions are evaluated exactly as before. See docs/review-bounded-path-prereport-2026-11-07.md.', { kind: 'flagTrue' }),
  runtime('REVIEW_CUT_HONESTY_ENABLED', 'Honest labelling of a review verdict cut short by the wall-clock ceiling or a node budget (default off). On: such a sampled result carries partialSearch (partial = true and a 95% loss interval), shows a severity badge or Best only when the interval lies inside one grade band (otherwise confidence low and no badge), and a run cut before its halfway sample is no longer accepted as stability-converged.', { kind: 'flagTrue' }),
  runtime('REVIEW_YIELD_TO_LIVE_PLAY_ENABLED', 'The review sweep yields to live play (default on; exactly false turns it off). On: no review job is claimed, and a running job holds before its next decision, while a room has a connected player and a recent match event or the event loop lags; after 10 minutes of continuous live play it runs in 5 s slices per minute so reviews still finish.', { kind: 'flagUnlessFalse' }),
  runtime('REVIEW_YIELD_FIXES_ENABLED', 'Audit C1/C2 fixes for the review live-play yield (default off; on only when exactly true). On: a deferred review sweep arms one more sweep at the next starvation slice (a queued job is no longer starved by tick phase), and a held decision whose lease was lost does not start a search.', { kind: 'flagTrue' }),
  runtime('REVIEW_CPU_BENCHMARK_ENABLED', 'The boot CPU benchmark of the review worker (default off). On: about 30 s after boot a fixed review position is searched 20 times and the result is logged and shown on the review cost snapshot. Diagnostic only; off saves that CPU in the first minute after a deploy.', { kind: 'flagTrue' }),
  runtime('MP_HAND_BOUNDARY_FAST', 'Faster hand boundary in private multiplayer rooms (default off; never for scheduled-tournament rooms). On: hand:ready ready marks are acknowledged before their database write (they take the normal debounced persist) and the new-hand write, which stays durable-before-broadcast, carries them, so the second player waits for one write instead of three. The first player acknowledged mark can be lost if the process is killed within about 75 ms plus one write; they then send hand:ready again.', { kind: 'flagTrue' }),
  runtime('RANKING_PROFILE_RANK_CACHE', 'Shares one read of the ranked ordering between /api/ranking/profile requests for 30 seconds (default on; exactly false reads on every request).', { kind: 'flagUnlessFalse' }),
  runtime('DISPLAY_NAME_FROM_PROFILE', 'Live-match display names come from the verified profile, not the socket payload (default on; exactly false turns it off). On: a token-verified player is shown by profiles.username (cached 60 s; if the lookup fails or finds no username, the last name read for that user or the neutral label Player is shown, never the client name) and a guest is shown as Guest NNNN derived from the guest id, never client text. Off: the length-capped client name, as before.', { kind: 'flagUnlessFalse' }),
  runtime('HEALTH_PROBE_CACHE', 'Shares one database check between the public health endpoints for a few seconds (default on; exactly false checks on every call).', { kind: 'flagUnlessFalse' }),
  runtime('HEALTH_PROBE_CACHE_MS', 'How long a database check is reused by the public health endpoints, in milliseconds (default 5000; 0 disables the reuse).', { kind: 'int', min: 0 }),
  limit('HEALTH_RATE_LIMIT_MAX', 'Most requests per minute, per address, across /health, /ping, /healthz and /ready (default 600, far above any monitor).'),
  runtime('FRIEND_DECLINE_REQUIRES_INVITE', 'A friend invite decline is relayed only when this process delivered that invite to the decliner (default on; exactly false relays any decline from a signed-in player).', { kind: 'flagUnlessFalse' }),
  runtime('ROOM_EMOTE_PARTICIPANTS_ONLY', 'Match reactions are relayed only for players seated in the room (default on; exactly false lets any socket in the room send).', { kind: 'flagUnlessFalse' }),
  runtime('MODERATION_NEUTRAL_UNKNOWN_TARGET', 'Reporting or blocking an id that is not an account answers like a normal success and stores nothing (default on; exactly false answers 404 Player not found).', { kind: 'flagUnlessFalse' }),
  runtime('RUM_INGEST_ENABLED', 'First-party speed measurements (POST /api/rum). On unless exactly false; false answers 204 and drops every summary. See docs/ops/rum-beacon.md.', { kind: 'flagUnlessFalse' }),
  runtime('RUM_SUMMARY_TOKEN', 'Bearer token for GET /api/rum/summary. Without it the endpoint answers 404.', { kind: 'secret' }),
  runtime('RUM_SUPABASE_APPEND_ENABLED', 'Appends each published hourly total to public.rum_hourly (default off; needs the 2026-11-16_rum_hourly.sql migration) and runs the daily delete of rows older than 12 months.', { kind: 'flagTrue' }),
  runtime('RUM_RETENTION_ENABLED', 'Keeps the daily delete of public.rum_hourly rows older than 12 months running when RUM_SUPABASE_APPEND_ENABLED is off (default off). Set it before turning the append off, so stored rows still expire as the privacy text says.', { kind: 'flagTrue' }),
  runtime('LIVE_SESSION_LOG_ENTRIES', 'Incremental live-session log writes. Needs the persist_room_live_session migration.', { kind: 'flagTrue' }),
  runtime('ENABLE_REQUEST_PUZZLE_GENERATION', 'Allows puzzle generation on request.', { kind: 'flagBool' }),
  runtime('ENABLE_STARTUP_FRITZ_WARMUP', 'Warms the Daily Fritz engine on boot.', { kind: 'flagTruthy' }),
  runtime('IDLE_FORFEIT_ENABLED', 'Idle forfeit for rated Quick Match (a connected player who makes no move is warned at 2:00 and forfeits at 3:00). On unless exactly false; false stops warnings and forfeits at once, including turns already being timed.', { kind: 'flagUnlessFalse' }),
  runtime('RATED_BOT_POLICY_REPLAY', 'Rated Play vs Fritz: compare every bot move in a submitted game with the official Fritz policy for the session tier. off (default, also any other value) = no check; observe = log and count games that would be refused, rate as before; enforce = refuse such a game (409, nothing rated). Do not enforce while the rated client plays a different bot policy (docs/design/rated-bot-authority.md). Rollback: off.', { kind: 'enum', values: ['off', 'observe', 'enforce'] }),
  runtime('GHOST_DEFERRED_DRAIN_ENABLED', 'The deferred ghost-completion drain. On unless exactly false.', { kind: 'flagUnlessFalse' }),
  runtime('ANONYMISE_ON_ACCOUNT_DELETE', 'Account deletion first calls anonymise_deleted_user(uuid) to scrub the player\'s id and username from old match logs. On unless exactly false; false is exactly the behaviour before the function existed.', { kind: 'flagUnlessFalse' }),
  runtime('ROOM_RETENTION_REAPER_ENABLED', 'The room retention reaper. On unless exactly false.', { kind: 'flagUnlessFalse' }),
  runtime('TERMINAL_COMPLETION_RECOVERY_ENABLED', 'Boot recovery of terminal rows. On unless exactly false.', { kind: 'flagUnlessFalse' }),
  runtime('REVIEW_COMPLETION_REQUIRE_DURABLE', 'Requires the durable review store outside production too.', { kind: 'flagOne' }),
  runtime('REVIEW_COMPLETION_STORE', 'The review completion store; "memory" is for tests only.', { kind: 'enum', values: ['memory', 'durable'] }),
  runtime('REQUEST_VALIDATION_MODE', 'Request body validation: shadow (default), enforce or off (roadmap 3.3).', { kind: 'enum', values: ['shadow', 'enforce', 'off'] }),
  runtime('ACCOUNT_DELETE_REAUTH_MODE', 'Account deletion step-up: off (no sign-in age check, no throttle), observe (default: a stale session is logged as would-refuse and the deletion proceeds) or enforce (a sign-in older than ACCOUNT_DELETE_REAUTH_MAX_AGE_MIN answers 403 reauth_required, and 5 attempts per hour per account then 429). The in-flight guard, the repeat-after-deletion answer and the outcome-only audit line apply in every mode. Rollback: observe or off.', { kind: 'enum', values: ['off', 'observe', 'enforce'] }),
  runtime('ACCOUNT_DELETE_REAUTH_MAX_AGE_MIN', 'Minutes a sign-in counts as recent for account deletion when ACCOUNT_DELETE_REAUTH_MODE is enforce (default 10, at most 1440).', { kind: 'int', min: 1, max: 1440 }),
  runtime('SPECTATOR_RATED_DELAY_MS', 'How far behind the live game spectators of a rated (non-private) room are, in ms: default 60000, clamped to 0..600000. 0 shows spectators the live game again (the rollback).', { kind: 'int', min: 0, max: 600000 }),
  runtime('SPECTATE_ROOM_VERIFIED_MODE', 'room:spectate on a rated room needs a verified account id: enforce (default), observe (log would-refuse, allow) or off. Rollback: observe or off.', { kind: 'enum', values: ['off', 'observe', 'enforce'] }),
  runtime('SPECTATOR_FEED_VERIFIED_MODE', 'Verification mode for the spectator discovery feed: observe (default) logs, enforce requires an identified socket, off disables the check.', { kind: 'enum', values: ['off', 'observe', 'enforce'] }),
  runtime('PROTOCOL_VERSION_MODE', 'Wire-protocol version check at the socket handshake: report (default, counts and logs), enforce (refuse a client below the minimum) or off.', { kind: 'enum', values: ['report', 'enforce', 'off'] }),
  runtime('MP_RECORDS_ENABLED', 'Saves each finished private or matchmaking multiplayer game to both players\' Games archive (roadmap 3.9). Needs 2026-11-02_game_records_multiplayer.sql applied first.', { kind: 'flagTrue' }),
  runtime('DF_HAND_RECORDS_ENABLED', 'Keeps each verified Daily Fritz hand\'s transcript so a finished game can be reviewed later (roadmap 3.14, DF-2). Needs 2026-11-02_daily_fritz_hand_records.sql applied first.', { kind: 'flagTrue' }),
  runtime('GHOST_UNLOCK_DAILY_FRITZ', 'Counts completed, verified Daily Fritz days toward the 5-game own-ghost unlock (GET /api/ghost/unlock-progress). Off unless exactly true; off is exactly the ranked-only count. Reads only: it writes no rating or counter. With the flag on it also reads and writes profiles.ghost_unlocked_at (write-once grandfather marker; a set marker counts as unlocked and is never cleared; a missing column degrades silently). Turning it off stops the marker being read or written and re-locks a player unlocked only through Daily sets.', { kind: 'flagTrue' }),
  runtime('PROGRESS_SYNC_ENABLED', 'Lets a signed-in player\'s Journey progress follow their account across devices (docs/progress-sync.md). Answers "not enabled" until 2026-11-02_player_progress.sql is applied, so set it after.', { kind: 'flagTrue' }),
  runtime('GUEST_DAILY_PLAY_ENABLED', 'Lets a guest (anonymous session) start Daily Fritz and Puzzle Rush. Off unless exactly true, and refused until 2027-01-01_daily_guest_origin.sql is applied. Guest results are never ranked; turning this off stops new guest starts and keeps old guest results excluded.', { kind: 'flagTrue' }),
  runtime('GUEST_CLEANUP_MODE', 'Removal of guest accounts inactive for 30 days: delete (default), report (count only) or off. Anything else counts as report.', { kind: 'enum', values: ['delete', 'report', 'off'] }),
  runtime('ENV_VALIDATION_MODE', 'This check: warn (default), enforce (refuse to boot on a misread setting) or off.', { kind: 'enum', values: ['warn', 'enforce', 'off'] }),

  // ── Numbers ──
  runtime('ROOM_CLEANUP_GRACE_MS', 'How long an empty room is kept, in ms.', { kind: 'int', min: 0 }),
  runtime('GHOST_DEFERRED_DRAIN_BOOT_DELAY_MS', 'Boot delay of the ghost drain; the code clamps it to 1 s to 30 s.', { kind: 'int', clamp: [1_000, 30_000] }),
  runtime('TERMINAL_COMPLETION_RECOVERY_BOOT_DELAY_MS', 'Boot delay of terminal recovery; the code clamps it to 1 s to 15 s.', { kind: 'int', clamp: [1_000, 15_000] }),
  runtime('TOURNAMENT_ORCHESTRATOR_LEASE_TTL_MS', 'Tournament orchestrator lease; the code clamps it to 30 s to 600 s.', { kind: 'int', clamp: [30_000, 600_000] }),
  runtime('TOURNAMENT_TURN_TIMEOUT_MS', 'Tournament turn clock in ms; outside 5 s to 10 min the code ignores it and uses the default.', { kind: 'int', min: 5_000, max: 600_000 }),
  runtime('TOURNAMENT_MAX_MISSED_TURNS', 'Missed turns before a tournament forfeit; outside 1 to 20 the code ignores it.', { kind: 'int', min: 1, max: 20 }),
  runtime('TOURNAMENT_MATCH_CAP_MS', 'Tournament match time cap in ms; outside 1 min to 6 h the code ignores it.', { kind: 'int', min: 60_000, max: 21_600_000 }),
  runtime('EVENT_LOOP_LAG_WARN_MS', 'Event-loop lag that logs a warning, in ms. Default 500.', { kind: 'int', min: 1 }),
  runtime('EVENT_LOOP_LAG_ALERT_MS', 'Event-loop lag that raises an alert, in ms. Default 2000.', { kind: 'int', min: 1 }),
  runtime('EVENT_LOOP_STALL_MS', 'Event-loop stall that trips the watchdog, in ms. Default 5000.', { kind: 'int', min: 1 }),
  runtime('REVIEW_WORKER_MAX_OLD_GEN_MB', 'Memory ceiling of the review worker, in MB. Default 256.', { kind: 'int', min: 64 }),
  limit('LIMIT_ROOM_CREATE_MAX', 'Socket rate limit per minute: creating a room.'),
  limit('LIMIT_ROOM_JOIN_MAX', 'Socket rate limit per minute: joining a room.'),
  limit('LIMIT_ROOM_SPECTATE_MAX', 'Socket rate limit per minute: spectating a room.'),
  limit('LIMIT_QUEUE_JOIN_MAX', 'Socket rate limit per minute: joining the queue.'),
  limit('LIMIT_FRIEND_INVITE_MAX', 'Socket rate limit per minute: friend invites.'),
  limit('LIMIT_FRIEND_DECLINE_MAX', 'Socket rate limit per minute: declining invites.'),
  limit('LIMIT_ROOM_EMOTE_MAX', 'Socket rate limit per minute: emotes.'),
  limit('LIMIT_GAME_ACTION_MAX', 'Socket rate limit per minute: game actions.'),
  limit('LIMIT_HAND_READY_MAX', 'Socket rate limit per minute: hand ready.'),
  limit('LIMIT_PLAYER_READY_MAX', 'Socket rate limit per minute: player ready.'),
  limit('LIMIT_DEFAULT_MAX', 'Socket rate limit per minute for any other event.'),
  limit('LIMIT_FAILED_ROOM_LOOKUPS_MAX', 'Failed room lookups allowed per window before a block.'),
  runtime('LIMIT_FAILED_ROOM_LOOKUPS_WINDOW', 'Window for the failed-room-lookup limit, in ms.', { kind: 'int', min: 1_000 }),

  // ── Debug and development: suspicious in production ──
  dev('DEBUG_MP', 'Verbose multiplayer logging.', { kind: 'flagBool' }),
  dev('MP_DEBUG', 'Verbose multiplayer logging.', { kind: 'flagBool' }),
  dev('MP_DRAW_AUDIT', 'Audits draw decisions.', { kind: 'flagBool' }),
  dev('MATCHMAKING_DEBUG', 'Verbose matchmaking logging.', { kind: 'flagBool' }),
  dev('MATCHMAKING_DEV_MODE', 'Simulated opponents in matchmaking: 1 on, 0 off; unset means on outside production.', { kind: 'enum', values: ['0', '1'] }),
  dev('MP_PRIVATE_CERT_MODE', 'Certification mode for private rooms.', { kind: 'flagOne' }),
  dev('SOFT_GAME_INVARIANTS', 'Downgrades game-invariant failures from errors.', { kind: 'flagTrue' }),
  dev('DAILY_FRITZ_MEMORY_STORE', 'Keeps Daily Fritz state in memory (never honoured in production).', { kind: 'flagOne' }),
  dev('DAILY_FRITZ_TEST_FIXTURES_ENABLED', 'Allows Daily Fritz test fixture dates (never honoured in production).', { kind: 'flagTrue' }),
  dev('DEBUG_SETUP_STRIKE', 'Forces a puzzle-generation retry for tests.', { kind: 'flagOne' }),
  dev('E2E_AUTH_SHIM', 'Explicit opt-in for the e2e identity shim; refused on hosted runtimes and when any production Supabase project is configured.', { kind: 'flagBool' }),
  dev('RACEHORSE_ALLOW_PRODUCTION_SUPABASE', 'Lets throwaway-user tooling touch the production project. Never meaningful on the server itself.', { kind: 'flagBool' }),
  dev('E2E_INSPECT', 'Exposes the end-to-end inspection route (never in production).', { kind: 'flagOne' }),
  dev('E2E_DAILY_FRITZ_USER_ID', 'The user id the e2e shim signs in as.', { kind: 'string' }),

  // ── Test tooling ──
  test('PSQL_BIN', 'Path to psql for the real-Postgres tests.', { kind: 'string' }),
  test('TERMINAL_R1_POSTGREST_URL', 'PostgREST URL for the terminal-completion tests.', { kind: 'url' }),
  test('TERMINAL_R1_TEST_DATABASE_URL', 'Database URL for the terminal-completion tests.', { kind: 'url' }),
];

export const ENV_SPEC_BY_NAME: ReadonlyMap<string, EnvSpec> = new Map(ENV_SPECS.map((spec) => [spec.name, spec]));

/** Settings that exist only for development or tests; being set in production is almost always a mistake. */
const DEV_ONLY_IN_PRODUCTION = new Set(ENV_SPECS.filter((spec) => spec.scope === 'dev' || spec.scope === 'test').map((spec) => spec.name));

/** Prefixes of this app's own settings, so a name that starts with one but is not registered is flagged as a likely typo. */
const OWN_PREFIXES = ['LIMIT_', 'TOURNAMENT', 'TERMINAL_', 'REVIEW_', 'MP_', 'DAILY_FRITZ_', 'DAILY_PUZZLE_', 'GHOST_', 'ROOM_', 'ENABLE_', 'MATCHMAKING_', 'FRITZ_', 'REQUEST_VALIDATION', 'ENV_VALIDATION', 'GUEST_', 'LIVE_SESSION'];

export type EnvIssue = {
  /** `error`: the value will be misread or is unusable. `warn`: legal, but worth a look. */
  level: 'error' | 'warn';
  name: string;
  message: string;
};

type Env = Record<string, string | undefined>;

const present = (value: string | undefined): value is string => value !== undefined && value.trim() !== '';

/** Words that mean "off". For a flag the code reads as OFF for anything it does not recognise, one of these is harmless: the author wanted OFF and gets OFF. */
const MEANS_OFF = new Set(['off', 'no', 'false', '0', 'disabled', 'disable']);

function checkValue(spec: EnvSpec, raw: string): string | null {
  const value = raw.trim();
  const readsAsOff = spec.kind === 'flagTrue' || spec.kind === 'flagOne' || spec.kind === 'flagBool' || spec.kind === 'flagTruthy';
  if (readsAsOff && MEANS_OFF.has(value.toLowerCase())) return null;
  switch (spec.kind) {
    case 'flagTrue':
      return value === 'true' || value === 'false' ? null : 'only the exact text "true" turns this on, so this value leaves it OFF. Use true or false.';
    case 'flagUnlessFalse':
      return value === 'true' || value === 'false' ? null : 'only the exact text "false" turns this off, so this value leaves it ON. Use true or false.';
    case 'flagOne':
      return value === '1' || value === '0' ? null : 'only the exact text "1" turns this on, so this value leaves it OFF. Use 1 or 0.';
    case 'flagBool':
      return ['1', 'true', '0', 'false'].includes(value.toLowerCase()) ? null : 'only 1 or true turn this on, so this value leaves it OFF. Use true or false.';
    case 'flagTruthy':
      return ['true', '1', 'yes', 'false', '0', 'no'].includes(value.toLowerCase()) ? null : 'only true, 1 or yes turn this on, so this value leaves it OFF. Use true or false.';
    case 'int': {
      if (!/^-?\d+$/.test(value)) return 'is not a whole number, so the default is used instead.';
      const n = Number(value);
      if (spec.min !== undefined && n < spec.min) return `is below the minimum of ${spec.min}.`;
      if (spec.max !== undefined && n > spec.max) return `is above the maximum of ${spec.max}.`;
      return null;
    }
    case 'url':
      try {
        new URL(value);
        return null;
      } catch {
        return 'is not a valid absolute URL.';
      }
    case 'enum':
      return spec.values.includes(value) ? null : `is not one of ${spec.values.join(', ')}.`;
    default:
      return null;
  }
}

/**
 * Looks at an environment and reports problems. Pure: it never reads `process.env` itself and never includes a value in a message.
 * `production` switches on the strict checks (required settings, development settings left on).
 */
export function checkEnvironment(env: Env, production: boolean): EnvIssue[] {
  const issues: EnvIssue[] = [];

  for (const spec of ENV_SPECS) {
    const raw = env[spec.name];
    if (!present(raw)) continue;
    const problem = checkValue(spec, raw);
    if (problem) issues.push({ level: 'error', name: spec.name, message: problem });
    else if (spec.kind === 'int' && spec.clamp) {
      const n = Number(raw.trim());
      if (n < spec.clamp[0] || n > spec.clamp[1]) {
        issues.push({ level: 'warn', name: spec.name, message: `is outside ${spec.clamp[0]} to ${spec.clamp[1]}, where the code quietly changes it.` });
      }
    }
  }

  // A name that looks like one of ours but is not registered: almost always a typo, so the setting silently does nothing.
  for (const name of Object.keys(env)) {
    if (ENV_SPEC_BY_NAME.has(name) || !present(env[name])) continue;
    if (OWN_PREFIXES.some((prefix) => name.startsWith(prefix))) {
      issues.push({ level: 'warn', name, message: 'is not a setting this server reads (a typo?), so it has no effect.' });
    }
  }

  if (production) {
    for (const name of ['SUPABASE_URL', 'SUPABASE_SERVICE_KEY']) {
      if (!present(env[name])) issues.push({ level: 'error', name, message: 'is required in production and is not set.' });
    }
    if (present(env.DAILY_FRITZ_HMAC_SEED_FROM) && (env.DAILY_FRITZ_SEED_SECRET ?? '').trim().length < 32 && !(env.NODE_ENV === 'test' || env.NODE_ENV === 'development')) {
      issues.push({ level: 'error', name: 'DAILY_FRITZ_SEED_SECRET', message: 'is missing or shorter than 32 characters while DAILY_FRITZ_HMAC_SEED_FROM is set, so new Daily Fritz days cannot be generated.' });
    }
    if (!present(env.SENTRY_DSN)) issues.push({ level: 'warn', name: 'SENTRY_DSN', message: 'is not set, so production errors are not reported anywhere.' });
    if (!present(env.ADMIN_SECRET)) issues.push({ level: 'warn', name: 'ADMIN_SECRET', message: 'is not set, so the admin endpoints deny everyone.' });
    if (!present(env.CORS_ALLOWED_ORIGINS) && !present(env.CLIENT_URL)) {
      issues.push({ level: 'warn', name: 'CORS_ALLOWED_ORIGINS', message: 'and CLIENT_URL are both unset, so no deployed web app origin is allowed.' });
    }
    for (const name of DEV_ONLY_IN_PRODUCTION) {
      const value = env[name];
      // A flag deliberately set to false is not the problem; one that is switched on, or a path or id that is set, is.
      if (present(value) && !['false', '0', 'no', 'off'].includes(value.trim().toLowerCase())) {
        issues.push({ level: 'warn', name, message: 'is a development or test setting and is set in production.' });
      }
    }
  }

  return issues;
}

export type EnvValidationMode = 'off' | 'warn' | 'enforce';

export function envValidationMode(env: Env = process.env): EnvValidationMode {
  const value = env.ENV_VALIDATION_MODE;
  return value === 'off' || value === 'enforce' ? value : 'warn';
}
