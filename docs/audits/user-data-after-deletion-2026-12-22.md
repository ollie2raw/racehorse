# What personal data stays after an account is deleted (audit, 2026-12-22)

Method: read-only, from code and schema in this repository (`supabase/*.sql`, `supabase/migrations/*`, `server/src/account/routes.ts`,
`supabase/cascade-delete-allowlist.json`, `server/scripts/checkCascadeDeleteCompleteness.ts`, the writers in `server/src`). **Nothing was run against a
hosted database**, so the live schema may differ from the repo (see "Not verified").

How deletion works: `DELETE /api/account` deletes the Supabase auth user. Every foreign key to `auth.users(id)` / `profiles(id)` then acts as
declared. A foreign key can only reach a real `uuid` column with a constraint. It can not reach an id held in an array (`uuid[]`), a JSON column, a
`text` column, or a bare `uuid` with no constraint. Those survive unless code rewrites them.

## Table of tables

"Cascade" = the row is deleted with the account. "Set null" = the row stays, the id is nulled. "Nothing" = no foreign key, the value stays.

| Table | Column(s) holding a person | Behaviour | What personal data stays |
|---|---|---|---|
| `profiles` | `id`, `username` | cascade | none |
| `friends` | `user_id`, `friend_user_id` | cascade (both directions) | none |
| `rivals` | `user_id`, `rival_id` | cascade (both) | none |
| `user_blocks` | `blocker_user_id`, `blocked_user_id` | cascade (both) | none |
| `user_reports` | `reporter_user_id`, `reported_user_id` | cascade (both) | none (reports about the player are erased too) |
| `player_presence`, `player_progress` | `user_id` | cascade | none |
| `ranked_games` | `player_id` | cascade | none for the player's own rows |
| `ranked_games` | `opponent_id` (bare uuid, no FK) | **nothing** | In the **opponent's** rows the deleted player's id stays. It no longer resolves to any account. A trigger makes rated rows immutable and rating recomputation reads this id, so it is deliberately kept (see `server/src/account/routes.ts`) |
| `rating_periods` | `player_id` (cascade), `user_id` (bare uuid, legacy, no FK) | cascade / nothing | the legacy `user_id` column is the player's own row; stays only if `player_id` is null |
| `matches` | `winner_user_id`, `loser_user_id` | set null (allowlisted) | none (id nulled, scores stay) |
| `matchmaking_matches` | `player_a_id`, `player_b_id` (cascade), `winner_id` (set null) | cascade | the **opponent's** copy of the match (rating change) is deleted too, because both ids cascade. Privacy-safe, but the opponent loses that row |
| `scheduled_tournaments` | `winner_id` | set null | none |
| `scheduled_tournament_matches` | `player1_id`, `player2_id`, `winner_id` | set null | none (scores stay) |
| `scheduled_tournament_registrations` | `user_id` | cascade | none |
| `fritz_challenges` | `creator_user_id` (cascade), `opponent_user_id` (set null) | as stated | none |
| `fritz_challenge_attempts`, `*_operations` | `user_id` | cascade | none |
| `fritz_challenge_events` | `user_id` | set null (allowlisted) | event rows with no attempt link stay, id nulled. `payload` content not audited (see below) |
| `daily_fritz_attempts`, `*_operations`, `daily_fritz_hand_records` | `user_id` | cascade | none |
| `daily_fritz_events` | `user_id` | set null (allowlisted) | as `fritz_challenge_events` |
| `daily_puzzle_attempts`, `daily_puzzle_slot_results` | `user_id`, `username` (text) | cascade | none |
| `rush_runs` | `user_id`, `username` (text) | cascade | none |
| `ghost_profiles`, `ghost_games`, `ghost_deferred_completions` | `user_id` | cascade | none |
| `game_records`, `game_reviews` | `user_id` | cascade | none |
| `review_completion_jobs` | `user_id` | cascade (since 2026-12-17) | rows orphaned before that migration (`user_id` null) still hold a job payload |
| `bot_match_pending` | `user_id` | cascade (FK to profiles, cascade) | none |
| `activity_feed` | `user_id` (cascade); `metadata.opponent_username` (JSON) | cascade / nothing | the **opponent's** feed row about a game against the deleted player keeps that player's username. Disclosed in the privacy text |
| `verified_single_player_matches` | `user_id` (cascade); `opponent_user_id` (text) | cascade / nothing | the id of a ghost's owner stays in other players' rows. Not rewritten here: the row carries a completion hash |
| `ghost_cutover_resolutions` | `user_id` (bare uuid, no FK) | nothing | operator-written audit rows from the ghost cutover; the id stays (resolved_by/note are operator text) |
| **`room_match_logs`** | `participant_user_ids uuid[]`, `participants` (JSON: `userId`, `username`), `events` (JSON: `actorUserId`, `payload.username`), also inside `summary` / `state_snapshot` | **nothing (no FK, arrays and JSON)** | **The deleted player's id AND username, indefinitely.** Only guest-only abandoned logs are ever reaped (30 days). This is the real gap |
| `room_live_sessions`, `room_live_session_entries` | `participant_user_ids`, `roster` (JSON), `events`, `room_shell` | nothing | same data as the log, but transient: reaped 7 days after the last update (except rows with an owed terminal completion). Not scrubbed by this change |
| `mp_authority_events` | `payload.userId` (JSON) on `private_move_log_verification_failed`; `seat_id` is a random seat id | nothing | the id of a player whose move log failed verification. Rare, ops telemetry |
| `room_command_receipts` | `player_seat_id` (random seat id), `ack` | nothing | no user id or name found in the schema; seat ids are not personal |
| `tournament_orchestrator_leases`, `rum_hourly`, `daily_fritz_runs`, `daily_fritz_published_challenges`, `daily_puzzles`, `puzzle_pool`, outboxes, `*_verified_*` | none, or keyed by an attempt that cascades | cascade / n/a | none |

## What the privacy text promises, and whether it holds

Source: `client/src/legal/legalContent.mjs`, "Deleting your account".

| Promise | Met today? |
|---|---|
| Removes sign-in, profile and username (username freed) | Yes (`profiles` cascades) |
| Removes friends, game history and ratings, Daily Fritz and Puzzle Rush runs, ghost profiles | Yes for the player's own rows |
| Removes reports filed, reports about you, blocks in either direction | Yes (both columns cascade) |
| "Your account id is removed from shared match results, or no longer points to any account; you appear as an unknown player" | **Partly.** `matches` and tournament rows null the id. `ranked_games.opponent_id` keeps an id that no longer resolves (consistent with "no longer points to any account"). **`room_match_logs` keeps the id and the username**, so the deleted player does not appear as unknown there: their name is still in the log |
| Activity-feed entries in others' feeds may still show the username | Yes (disclosed) |
| PostHog, Sentry, provider logs are not removed | Disclosed |

So exactly one promise is not met: the username (and id) in archived multiplayer logs.

## Fix in this change set

* Migration (draft): `anonymise_deleted_user(uuid)` rewrites the id to a fixed placeholder and the username to `Deleted player` in `room_match_logs` and in the
  `userId` of `mp_authority_events` verification failures. See `docs/ops/anonymise-deleted-player-owner-steps.md`.
* Server (separate PR): `DELETE /api/account` calls it before deleting the auth user, behind `ANONYMISE_ON_ACCOUNT_DELETE`.
* After both ship, the privacy text is already accurate for logs, so no client wording changes. The residuals are `ranked_games.opponent_id`
  (an id with no account behind it), `verified_single_player_matches.opponent_user_id`, activity-feed usernames (disclosed) and transient `room_live_sessions`.

## Not verified

* The live production schema (constraints, extra columns, tables not in the repo); everything above is repo-derived. The weekly cascade-completeness check
  is the live evidence for foreign keys; it does not see arrays or JSON.
* `payload` content of `daily_fritz_events`, `fritz_challenge_events`, outboxes and `review_completion_jobs.job_payload` was not exhaustively audited for user ids or names.
* Whether any row in production actually holds a deleted account's id (the owner-steps "before" query answers that).
* Backups and point-in-time recovery copies of the database keep the old values until they age out.
