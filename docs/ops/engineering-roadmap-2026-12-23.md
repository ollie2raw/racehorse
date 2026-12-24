# Engineering roadmap (principal audit at `d49e00a`, program started 2026-12-23)

Source: the principal audit at commit `d49e00a`, turned into lanes by the lead. This file is the working copy of the program; the status of each lane lives in `docs/LEAD_STATE.md` (coordinator-owned), not here.

## Standing rules (unchanged)
- 4 concurrent author lanes (reviewers read-only via `gh api`, not counted). Tier A (docs/tests/CI), Tier B (client UI/copy), Tier C (ratings, persistence, game rules and scoring, matchmaking, auth, migrations, the Daily Fritz verifier): open the PR and wait for the owner, never merge.
- Merges are serial and green. Server merges only when `/health` shows `reviewYield.liveRooms` 0 immediately before. No production database access, no secrets handled by agents (the owner applies migrations and sets secrets; agents draft the steps). Heavy work takes the heavy lock; broad vitest uses `--maxWorkers=3`.
- Public repo: PR text, commits and docs never describe how to exploit a gap (design docs say what the property is and how it is tested, not the attack steps).
- Every lane delivers: evidence, a failing test first (shown failing on old code), independent review, an honest "Not verified" list, and at most 3 owner decisions. A rating-rule change needs a lead note first. No rewrite, no Redis, no new framework. Wave 3 builds do not start before the v1 freeze without a lead ruling.

## Wave 1 (start now)
| Lane | Tier | Scope |
|---|---|---|
| L1 INTEGRITY-A | C | Rated Fritz/Ghost server-authoritative. The seed is never sent to the client; interim policy-exact replay that rejects deviations. Failing-first forge test (a weak but legal bot line must be rejected). No rating-rule change without a lead note. |
| L2 INTEGRITY-B | C | Daily: secret HMAC seed, hash commitment published before the day, reveal after the day; verifier unchanged. Migration and secret steps drafted for the owner, never applied or set by an agent. Back-compat plan for in-flight attempts. |
| L3 INTEGRITY-C | B/C | Close self-reported `matches` writes; metadata allowlist; trust-tier exclusion from competitive surfaces. Audit every consumer of `matches` first. |
| L4 WORKFLOW | A/B | Red-main and uptime alert wiring (docs/config), generated LEAD_STATE/OWNER_ACTIONS tables from `gh` and health, archive stale status docs, a diff-coverage PR check (>= 80% of changed lines, report-only first). |

## Wave 2 (as slots free)
| Lane | Scope |
|---|---|
| L5 | Admin identity allowlist, step-up and audit log (secret cron-only); rated spectator delay and verified identity; account deletion step-up. |
| L6 | Puzzle Rush server clock per puzzle; CSPRNG codes and deals; allowlist state masking; guest identity kind; presence oracle and multiplayer-stats gate. Small bundle, each fix failing-first. |
| L7 | Perf lock: fix perf-budget doc contradictions, promote or kill Tier 2, asset diet (webp/avif, lazy puzzle JSON), RUM dashboard spec. Measured before/after. |
| L8 | Contracts: real socket types for the match protocol on both sides or delete it; ban server-to-client imports; a home for the bot heuristics package (design; build only if clean). |

## Wave 3 (post-freeze unless a slot is idle and the lead rules otherwise)
| Lane | Scope |
|---|---|
| L9 | Multiplayer session store extraction: design plus first slice (App/Shell shrink, behaviour identical, geometry and reconnect specs). |
| L10 | CSS cascade layers pilot on one screen; `!important` burn-down metric and a tighter ratchet. |
| L11 | Dark surface: build-time exclusion of Journey, authoring and welcome code; flag inventory with expiry dates. |
| L12 | Scale blockers doc; convert the top 3 in-process locks to database primitives; nightly load/chaos gate design. |

## Owner-only items running in parallel (lanes never wait on these)
Exact steps are in `docs/OWNER_ACTIONS.md` (rows 3, 4, 5, 6, 13, 16). Summary: branch protection on `main` (require CI Gate and the Perf check, block force-push), Render Standard plan and the S1 flag, Supabase Pro, a paid Sentry plan, and the four secrets for #676.

## Open design questions the lanes must answer in their PRs
- L1: where the rated game seed lives and how a resumed game recovers; what "policy-exact" means for the official Fritz policy versus the tier-specific bots.
- L2: how an attempt that started before the cutover is verified; where the commitment is published.
- L3: which surfaces read `matches` today and which trust tiers they may show.
