# Freeze triage, 2027-01-01: every feature that is off or dark

Written against `origin/main` `9e293be5`. The launch gate is `docs/LAUNCH_V1.md`; the full list of variables is `docs/ops/flag-inventory.md`.
This page decides what happens to each one before v1. It changes no flag.

**Rule from today (owner ruling 2026-12-24): no new flag-off features.** A new feature either ships on, inside the v1 scope, or waits until
after launch. Kill switches for work that ships on are still required (`CLAUDE.md`, definition of done 4).

**Verdicts.** LAND: turn on for v1. STAYS: code stays, off through launch. CUT: not in v1, and the code is deleted after launch unless the
owner revives it. Nothing is deleted before launch: removing code in January is risk with no player benefit.

**Lane cost** is the number of pull requests left, plus owner or device steps. It is an estimate.

**How the state was read.** "Live" means the public `/health` or `/api/tournaments/upcoming` answer on 2027-01-01. "iOS" means the build
settings of the pinned 1.0 (2). Everything else is the code default: the Render and Vercel dashboards were not read.

## The short answer

- **LAND (2):** share wording C, native share sheet. Both are already ruled; what is left is settings and a phone check.
- **HELD (1):** Daily Fritz counting toward the ghost unlock. It lands only if the phone check passes before the freeze (2027-01-18), otherwise it stays off.
- **STAYS or CUT:** everything else. None of it closes a launch gate.
- **Author lanes needed for dark features before launch: 0.**

## Features a player would see

| Feature | Switch | State now | Verdict | Launch-gate reason | Lane cost |
|---|---|---|---|---|---|
| Daily Fritz share wording C | `VITE_DAILY_FRITZ_SHARE_CARD=c` | Not set in iOS 1.0 (2). Website not read | **LAND** | Ruled 2026-12-23. Sharing is the free way new players arrive (`docs/LAUNCH_PLAN.md`) | 0 PRs. Owner: set in Vercel and redeploy. The same line goes in `client/.env.ios` for the build after 1.0 (2). Phone check of one share |
| Native iPhone share sheet | `VITE_NATIVE_SHARE_SHEET` | On in iOS 1.0 (2) | **LAND** | Supports guideline 4.2 (feels like an app) | 0 PRs. Phone check: share, cancel, share again. Rollback is a rebuild without it |
| Daily Fritz counts toward the ghost unlock | `GHOST_UNLOCK_DAILY_FRITZ` | Off by default. Migration applied | **HELD** | Not a gate. It changes account progress, so it needs the Daily-only phone check first | 0 PRs. One phone check, then the owner sets it on Render. No check by 2027-01-18 means STAYS |
| Tournaments, Fritz Cup | `TOURNAMENTS_ENABLED`, `FRITZ_CUP_ENABLED`, `VITE_ENABLE_TOURNAMENTS` | Live: both off. iOS: off | **STAYS** | On the OUT list. Needs a crowd at set times and a server that does not sleep | 0 now. After launch: a rehearsed event and the capacity decision |
| Guest play (anonymous accounts) | `VITE_ENABLE_GUEST_PLAY` | iOS: off | **STAYS** | On the OUT list (D4). Missing bot protection, a phone test and an owner migration | The guest safeguards lane is in progress (Codex). Merging it does not turn guest play on |
| Practice-game entry on the Daily Fritz hub | `VITE_GUEST_PLAY_FUNNEL` | Off by default | **STAYS** | Not a gate. Home already offers the guided match signed out. First candidate after launch: the Daily hubs are a dead end for a signed-out visitor | 0 now. After launch: 1 flag PR with screenshots |
| Onboarding funnel events | `VITE_ONBOARDING_FUNNEL` | Off by default | **STAYS** | Ruled: privacy wording comes first. The events already shipped (`session_start`, `game_opened`, `game_completed`) are enough to count first games | 1 wording PR plus the App Privacy check, after launch |
| Review and My games on iPhone | `VITE_ENABLE_REVIEW` | Website: on. iOS: off | **STAYS** | D3. A reviewer must not meet a "Review unavailable" screen (2.1) | Phone check against production, a new build, and store text |
| "Play Fritz instead" while waiting in Quick Match | `VITE_ENABLE_QUICKMATCH_FRITZ_OFFER` | iOS: off | **STAYS** | Not a gate. Most useful dark feature once strangers arrive, because an empty queue is the likely first experience | 0 PRs. One phone pass, then the flag |
| "Your costliest move" card | `VITE_DAILY_FRITZ_COSTLIEST_MOVE`, `DF_HAND_RECORDS_ENABLED` | Off by default | **CUT** | Not a gate. Needs a migration and the review job | 1 to 2 PRs plus an owner migration if revived |
| Spectating / Live | `VITE_ENABLE_SPECTATOR_MODE`, `ENABLE_SPECTATOR_MODE` | Off by default | **CUT** | Ruled post-launch as a new friends-only design. The current code is to be redesigned, not switched on | A new project: `docs/design/spectating-post-launch.md` |
| Journey and its account sync | admin-only screen, `PROGRESS_SYNC_ENABLED` | Hidden; not in the iOS bundle | **CUT** | One chapter exists. On the OUT list | Content work plus a migration |
| Multiplayer games in the Games list | `MP_RECORDS_ENABLED` | Off by default | **STAYS** | Not a gate; the list is hidden on iPhone anyway. Needs a migration | Owner migration plus the flag |
| Comfort board camera | `VITE_BOARD_CAMERA_POLICY` | Off (`full`) | **CUT** | An experiment with no ruling. Board changes need the owner's eye | 1 deletion PR after launch |

Never built, so nothing to switch: streak freeze and reminders, purchases, practice hints in Play vs Fritz, push notifications, chat. All
**CUT** from v1 by earlier rulings.

## Server switches a player would not see

| Switch | State now | Verdict | Reason | Lane cost |
|---|---|---|---|---|
| `LIVE_SESSION_LOG_ENTRIES` (smaller match saves) | Live: off | **STAYS** | Uses more memory, so it waits for the paid server | 0 PRs; part of spend day |
| `MP_HAND_BOUNDARY_FAST`, `VITE_ENABLE_HAND_READY_RETRY` | Off by default | **STAYS** | Touch the live match hand-over. No two-phone run yet | One two-phone test each |
| `COMMAND_MATCH_ID_REQUIRED` | Off by default | **STAYS** | Could refuse moves from an older client | Read the logs first |
| `REVIEW_CUT_HONESTY_ENABLED` | Live: off | **STAYS** | Changes review labels; not a gate | 0 PRs; watch labels for a day |
| `REVIEW_YIELD_FIXES_ENABLED` | Off by default | **STAYS** | Turn on during a quiet evening after launch | 0 PRs |
| `REVIEW_CPU_BENCHMARK_ENABLED` | Off by default | **CUT** | Diagnostic only | 1 deletion PR after launch |
| `RUM_SUPABASE_APPEND_ENABLED`, `RUM_RETENTION_ENABLED` | Off by default | **STAYS** | Long-term speed history is post-launch. Needs a migration | Owner migration plus the flag |
| `ENABLE_REQUEST_PUZZLE_GENERATION` | Off by default | **CUT** | Expensive on the free server | 1 deletion PR after launch |
| `ENABLE_STARTUP_FRITZ_WARMUP` | Off by default | **CUT** | Costs boot time on the free server | Same deletion PR |
| Today totals on the Daily hub (`DAILY_FRITZ_TODAY_TOTALS_ENABLED`) | On, but the screen no longer uses it | **CUT** | Dormant since #760 | Same deletion PR |
| Checks running in watch-only mode: `REQUEST_VALIDATION_MODE`, `PROTOCOL_VERSION_MODE`, `ENV_VALIDATION_MODE`, `MATCHES_TRUST_MODE`, `ACCOUNT_DELETE_REAUTH_MODE`, `ADMIN_STEPUP_MODE`, `SPECTATOR_FEED_VERIFIED_MODE` | Watch-only by default | **STAYS** | Enforcing can refuse real players. Move one at a time, after a week of clean logs | Log read per switch. Tier C: owner decides |

Debug, test and development switches are not features and stay off in production. Switches that are on by default are kill switches, not
dark features; their removal dates are in the inventory.

## What this frees

No author lane is spent on a dark feature before submission. The lanes go to the phone screens the owner is reviewing, the faults
TestFlight finds, and the launch gates.

## Not verified

- Values on Render and Vercel, apart from what the public endpoints show.
- No phone has run wording C, the share sheet, the ghost check or the Quick Match offer.
- Lane costs are estimates.
