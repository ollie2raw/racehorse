# Launch status: where every gate stands (2026-12-18; reconciled 2026-12-21)

Companion to `docs/LAUNCH_V1.md`, which stays the single list of what blocks launch. This file answers three questions on one page: what
is done, what is still open and who has to do it, and what is the earliest honest date. It changes nothing in LAUNCH_V1; if the two
disagree, LAUNCH_V1 wins until this file's claims are moved into it.

**How to read the evidence column.** *Verified* = read in code or measured in this repository or a simulator. *Merged* = on `main`, not
seen on a phone. *Owner* = only the owner can do or confirm it; I have no access to App Store Connect, Supabase, Render or the mailbox
and no record in the repository says it is done, so it is listed as **open**, not as unknown-but-probably-done. *Unverified* = an estimate or
a memory of Apple's rules.

## 0. Reconciled on 2026-12-21 (read this first; the rest of the file is the 2026-12-18 text, corrected where noted)

What changed since 2026-12-18, each with its evidence. Anything I could not check is marked **unverified**.

| Topic | 2026-12-18 text said | 2026-12-21 reality | Evidence |
|---|---|---|---|
| #604 (hidden surfaces out of the iOS build) | open draft | **merged 2026-12-20** | `gh pr view 604` |
| #607 (sleep removals) | open | **merged 2026-12-20** | `gh pr view 607` |
| Open-PR rule | "at most three" | **removed.** Merge tiers A/B/C are defined in `CLAUDE.md` (copy: `docs/LANE_COMMON.md`); Tier C waits for the owner | `CLAUDE.md` "Merge tiers" |
| Branch protection | not mentioned | **on (corrected 2026-12-28)**: the ruleset "main protection" is active and requires `CI Gate`; `allow_auto_merge` is on (owner-authorized 2026-12-28, Tier A and non-risky Tier B only, coordinator arms). The 2026-12-21 reading ("not protected") is stale | `gh api repos/ollie2raw/racehorse/rulesets`, `CLAUDE.md` |
| E5 bundle headroom ("about 20 B") | tight | web-build ratchet baseline is now **3486.1 kB** (#623) and **3492.4 kB** with the Quick Match offer (#632). The tolerance is 1.0 kB per PR, so headroom is still effectively zero: every client change needs a labelled `BASELINE` commit. The #604 saving (-185 kB) is in the iOS build, which the web ratchet does not measure | `client/bundle-ratchet-baseline.json`; #604 |
| Quick Match "Play Fritz instead (unrated)" (#632) | not listed | **merged, flag OFF** (`VITE_ENABLE_QUICKMATCH_FRITZ_OFFER`). **Owner accepted its bundle cost: +6.5 kB raw, +2.4 kB gzip** (2026-12-21). Not seen on a phone; keep the flag off until the device pass | #632; `docs/quick-match-fritz-backfill-implementation.md` |
| Self-hosted fonts (#620) | not listed | **merged and live**: production loads three woff2 files from its own origin and makes zero Google Fonts requests (checked in headless Chromium, 2026-12-21). Privacy item M3 is resolved | `docs/ops/app-store-candidate/app-privacy-answers.md` |
| Privacy manifest M2 (#621) | open | **merged**: `OtherUserContent` declared; M1 (Coarse Location vs the policy's "IPs discarded") and M4 to M6 remain open | #621 |
| O12 server flags | "your call", open | `REVIEW_SWEEP_ENABLED` and `REVIEW_BOUNDED_EXACT_ENABLED` are **already ON in production** (public `/health`: `reviewSweep:true`, `reviewBoundedExact:true`, 2026-12-21). `MP_RECORDS_ENABLED` is **unverified** (not shown on `/health`). So O12 is no longer a decision for those two; it is a fact to confirm in Render | `curl https://racehorse.onrender.com/health` |
| Daily Fritz ranking v2 (#618) | not listed | merged; the production flag `DAILY_FRITZ_TRANSACTIONAL_COMMANDS` is ON (owner confirmed; `/ready`). The first v2-ranked day is **Tue 2026-12-22 (Pacific)**: each day's challenge is published at 00:02 Pacific the night before and keeps the version it was stamped with. Dec 21 stays v1. Not seen on a leaderboard yet | `server/src/scheduled/dailyWarmup.ts`, `dailyFritzPublishedChallenge.ts:36,271` |
| CI | one Playwright job, about 22 min | Playwright runs as **4 shards** (5.5 to 9.5 min measured on main) plus a changed-spec 10x job and a join job; CI Gate fails if any shard fails. Critical path is now Server Validation (11 to 17 min) and Client Unit Tests (7 to 12 min) | main run 50716176891 |
| Quarantined specs | lobby short-landscape (12-25), tile-flight (12-26) | those two: see `CODE_HEALTH_2026-12.md` 12b (not re-checked here). **New:** the web cases of `compact-landscape-layout.spec.ts`, expiry **2026-12-28** | #633, #636 |
| Vercel | not mentioned | **Updated 2026-12-22:** the duplicate project is deleted (2026-12-21) and **#639 (only `main` deploys) is merged (owner-approved, 2026-12-22)**. Verified: a throwaway branch pushed from main's new `vercel.json` got no Vercel status and no deployment; main kept deploying to production afterwards (commits `e2782099`, `3d12eb23`, `a7789461`, `d47f624c` all "Deployment has completed", site last-modified 08:07 UTC). Two main commits right after the merge (`78ea8ef2`, `9a3a39e4`) were "Deployment rate limited, retry in 24 hours": the daily quota had already been used by that day's preview deployments, not by the change. **Caveat:** Vercel reads `vercel.json` from the commit it builds, so a branch made before #639 still gets previews until it merges main. GitHub-visible deployments per UTC day: 56 on 12-20, 100 on 12-21 (63 previews), 27 so far on 12-22 (18 previews, all from branches that predate #639) | `https://vercel.com/docs/limits`; #639 |
| Moderation | "new-player report message (#591) live" and "moderation tables not applied" | **Updated 2026-12-21 (owner's production query):** the tables `user_reports` and `user_blocks` **exist** in production, so the moderation migration was applied at least in part. **Not proven:** their policies and functions, the 14-item live check with two test accounts, or E2. O7 stays **open** until that live check passes. | owner's read-only query, 2026-12-21; this file, O7 **Still open (2026-12-21): the 14-item live check with two test accounts has not been done.** |
| Capacity | not listed | measured on one laptop with a local stand-in database: healthy to 800 simulated players, degraded at 1,600; the database write path (whole-room snapshots) is the first limit. `docs/CAPACITY_2026-12.md`, `docs/CAPACITY_PHASE1_WRITE_VOLUME_DESIGN.md`. Nothing about real Supabase or Render is measured | those docs |
| mp_authority_events | not listed | 7 of 21 emitted event names were rejected on any schema built from the repo's migrations. **Closed 2026-12-21:** production has only the `source_type` check (owner's query), so production was never affected; the fix (#634, merged as `418c8866`) makes fresh and CI schemas match production and applied nothing to any hosted database | owner's read-only query; #634; `docs/audits/migration-if-not-exists-drift-2026-12-21.md` section D |
| S1 prerequisites in production | not listed | **Updated 2026-12-21 (owner's row-9a query on production): the S1 function is current.** `persist_room_live_session` has exactly 1 version, it has `p_restore` and the fence marker, and `room_live_session_generations` and the fence guard function exist. **S1 needs no migration: enabled-ready** (flag still off; enabling is the owner's step, `docs/S1_ENABLE_AND_ROLLBACK.md`: staged, watch memory, do not enable on an instance near its limit). Local evidence only: `docs/CAPACITY_2026-12.md` section 11 | owner's query; `docs/S1_ENABLE_AND_ROLLBACK.md` |
| Production release | | `/ready` reports `7554af4e` (the #632 merge); `/healthz`, `/ready`, `/health` 200 on 2026-12-21 | public GETs |
| 2026-12-22 merges | not listed | **Merged on 2026-12-22:** #671 (device wipe after account deletion), #664 (lockfile-only dependency update clearing the engine.io/ws advisories; `/health` liveRooms was 0), #663 (rate the opponent's win when a player deletes mid-match; kill switch `RATE_WIN_VS_DELETED_PLAYER`, on unless `false`; `/health` liveRooms was 0), #669/#673 (WebKit device-pass preflight, informational, not in CI Gate), #670, #665. The full server, client and game-core suites were run once on a clean install of main after #664: three client tests and one server test failed only because the review-engine package was not built in that clone; they pass once built. | `gh pr list --state merged` |
| Open for the owner 2026-12-22 | not listed | Tier C PRs waiting for a read: #675 (display names from the verified profile; supersedes #661), #674 (public health endpoints), #677 (profile endpoints), #679 (socket events), #680 (small hardening), #678 and #681 (anonymise a deleted player's old match logs: #681 is a DRAFT migration with owner steps), #682 (native share sheet, flag off, Tier B). Tier A open: #676 (synthetic health check, needs four secrets), #684 (rollback doc). | PR list |
| Daily Fritz rollback | "`DAILY_FRITZ_TRANSACTIONAL_COMMANDS=false` fails closed" | A local rehearsal (#684) found in-flight players are NOT refused with the flag off; they continue on the old write path, and the board ranks with version 1 until the flag is back on. Nothing was changed. | `docs/ops/daily-fritz-transactional-rollback.md` |

**(Superseded: enrolment was verified 2026-12-23.) Still the long pole: Apple Developer enrolment.** This file said the earliest honest submission is **Friday 2027-01-22 if enrolment starts by Monday 2026-12-21 as an individual**. That date is today. There is still no record in the repository that enrolment has started; if it has not, every date after it moves right (see `docs/OWNER_CHECKLIST_2026-12-21.md`).

## 1. The honest summary

- **Updated 2027-01-01: builds are on a real iPhone, but the device pass has not been run.** 1.0 (1), (2) and (3) have been on TestFlight (owner-reported);
  1.0 (4) is archived from `cc6a79cb` and not uploaded yet (`docs/ops/oliver-1.0-4.md`). The 12-flow, two-iPhone pass (`docs/DEVICE_PASS.md`) has no recorded run.
- **Apple steps done:** enrolment (verified 2026-12-23), signing, App Store Connect record, TestFlight upload, app icon. **Not done:** the listing, App Privacy
  answers, age rating, demo accounts and submission.
- **Dates** (`docs/LAUNCH_V1.md` section 4): code freeze the week of 2027-01-18, submit target Friday 2027-01-22.

## 2. Every gate in `docs/LAUNCH_V1.md`

### 2a. Merged work (section 0 of LAUNCH_V1, all on `main`)

| Gate | State | Evidence |
|---|---|---|
| Launch gate document and triage rule (#584) | done | merged |
| E3 native-surface re-audit and store listing draft (#586) | done | Merged; a code-read audit, no signed-in screen was seen |
| CLAUDE.md shell rule, at most 3 open PRs (#594) | done | merged |
| e2e: lift the `room:create` limit for the Playwright server (#582) | done | merged; not a launch gate |
| Closed without merging: #590 (wording draft, superseded by #592), #352 (Journey Chapter One), #353 (merge into a stale release branch) | closed | per LAUNCH_V1 section 0 |
| Parked draft #595 (Journey chapters 2 to 6 loaded on demand) | parked | frees about 34 kB of the index chunk only; relevant to E5 headroom |
| E1 Home layout in native landscape (#585) | done in the simulator | Merged; Home was seen rendering correctly in the iOS-mode simulator build on 2026-12-18 (first-game card above two readable daily cards). **Not seen on a real device** |
| Minimum iOS 16.4 (#593) | done | merged |
| Server: writer-epoch retry at boot (#583), `/ready` reports it | done, live | `/healthz`, `/ready`, `/health` returned 200 on 2026-12-18 after the last merge |
| D1 idle forfeit for rated Quick Match (#587) | done, live | kill switch `IDLE_FORFEIT_ENABLED` (on unless `false`) |
| D3 review hidden on iOS unless `VITE_ENABLE_REVIEW=true` (#588) | done | takes effect in the next iOS build |
| E4 Terms and Support wording for moderation (#592) | done | effective date comes from `VITE_LEGAL_POLICY_EFFECTIVE_DATE` (O9) |
| New-player report: one Sentry message (#591) | done, live | the Sentry email rule is an owner step |
| E2 `review_completion_jobs.user_id` cascade (#589) | **APPLIED AND VERIFIED in production 2026-12-21 (owner):** before `SET NULL`, after `CASCADE`, orphaned rows (`user_id is null`) = 0. Account deletion now removes a player's review jobs. Still to confirm: the next weekly Security posture run shows 0 findings in `cascade-delete-completeness` | `docs/ops/e2-owner-steps.md`; owner's before/after result |

### 2b. Engineering items still open or waiting on you

| Gate | State | What is needed |
|---|---|---|
| **#604 hidden surfaces compiled out of the iOS build** | **merged 2026-12-20** (this row is the 2026-12-18 text) | The surface check passes (964 iOS modules, none of the 10 hidden-surface modules; the web build keeps all 7 required, including the review analyzer, game reviewer and the guided-match authoring tools). Its Perf Budgets (Tier 1) job failed only on the stale floor and passes after main's fix (section 4). Not merged, so the iOS build today still carries about 500 kB raw of code a v1 player cannot reach |
| E5 bundle headroom | tight | About 20 B of total-JS room before #604 (LAUNCH_V1 E5). Every client change must be smaller or carry a labelled baseline commit |
| E6 multiplayer residual risks | accepted for 1.0 | monitor with `docs/ops/multiplayer-health-queries.sql`; re-open only on the triggers in `multiplayer-status.md` section 2 |
| D2 node-budgeted Fritz | decided: off | turn on only if the oldest iPhone in the device matrix shows slow Fritz moves (O10) |
| D4 guest play | decided: out | |
| Full `npm run build:ios` | **not run** | refuses to run without the real `.env.ios` public values (O9) by design, so the store-configuration build has never been produced |

### 2c. Owner tasks (2026-12-18 table). Since done: O1, O2, O9, signing and the record in O3 (1.0 (1) to (3) on TestFlight, owner-reported). Current state: LAUNCH_V1 section 2a

Lead times are LAUNCH_V1's estimates (Unverified) unless a source is named. "Starts after" is the real dependency.

| # | Task | Lead time | Starts after | Why it matters |
|---|---|---|---|---|
| O1 | Apple Developer Program enrolment, Team ID | individual 1 to 3 days; **organisation 1 to 4 weeks** (needs a D-U-N-S number) | nothing | **Long pole.** O3, TestFlight and submission all wait on it. Start it first |
| O2 | App icon (1024x1024) and splash; the icon is now the R mark (code done; Xcode Validate and a device look pending), the splash is unchanged (launch screen is a plain navy view) | 3 to 10 days design plus a day to generate | nothing | A stock icon is a visible reason for rejection and a poor first impression |
| O3 | Signing in Xcode, bundle ID `com.playracehorse.dominoes`, App Store Connect record, category, age rating, copyright | 1 day | O1 | |
| O4 | Render plan: choose an always-on paid plan | a decision plus 30 minutes | nothing | The free instance sleeps after about 15 minutes; a reviewer opening a sleeping server sees a broken app. `docs/ops/hosting-cost-plan.md` assumes the free plan plus a `/ping` keep-awake monitor; if that monitor is kept and proven to hold the instance awake, O4 may be unnecessary (LAUNCH_V1 does not say so), but the 5 GB bandwidth cap and the lag at about 4 live matches remain **Superseded 2026-12-26:** owner ruling is to stay on free Render with the `/ping` keep-awake until the SPEND GATE; see `docs/OWNER_ACTIONS.md`. |
| O5 | Supabase backups: verify automated backups exist or schedule `pg_dump` | 1 day | nothing | never verified |
| O6 | Support mailbox, Supabase custom SMTP, Site URL `https://playracehorse.com` and redirect URLs | 1 to 2 days (DNS, mailbox) | nothing | password reset from the app, and the 24-hour report response Apple expects (R3) |
| O7 | Username policy migration applied in production, owner-verified by read-only SELECT 2026-12-26 (policy function, profiles trigger, signup function uses the policy). Apply the remaining production moderation migrations, then the 14-item live check with two test accounts; the E2 migration is already applied (2026-12-21) | 1 day | nothing | Guideline 1.2 evidence |
| O8 | Privacy: PostHog Coarse Location decision, speed-beacon purpose; manifest, App Privacy answers and policy must agree | 1 day | nothing | R4 |
| O9 | Real `VITE_LEGAL_*` values and the real `client/.env.ios` | 1 day | the support address chosen (my inference; LAUNCH_V1 puts O6 and O9 both in week 2) | the release guard refuses anything else |
| O10 | Real-device TestFlight pass on two iPhones (device matrix, cold start, moderation on device) | 3 to 5 days including fixes | O1, O3, O9, and O7 (the on-device moderation check) and O4 (an awake server); the icon (O2) and privacy manifest (O8) belong in the first build | closes R11 and tests D2 |
| O11 | Demo accounts for App Review, review notes, 6.9" landscape screenshots (2868x1320), App Privacy answers, "Manually release this version" | 2 to 3 days | O3, O10 | R5, R9 |
| O12 | Decisions D1 to D4 and the three server flags `REVIEW_SWEEP_ENABLED`, `REVIEW_BOUNDED_EXACT_ENABLED`, `MP_RECORDS_ENABLED` | one sitting | nothing | D1, D2 (off) and D4 (out) are decided in LAUNCH_V1; the three flags are your call |
| O13 | Confirm the password pasted into chat on 2026-11-01 was changed | minutes | nothing | Unverified |

**Critical path:** O1, then O3, then the first signed build, then O10, then O11, then submit. A second serial chain runs beside it and must also finish before O10: O6 (mailbox, SMTP) then O9 (real `.env.ios`) then the build, and O7 (migrations and live check) with O4 (awake server). Apart from those, everything runs in parallel with O1.

### 2d. App Review risks (LAUNCH_V1 section 2c)

| # | Guideline | State |
|---|---|---|
| R1 | 4.2 minimum functionality | Unverified, medium-low. Say it is a game with native Keychain, haptics and a landscape layout; attach a gameplay recording (needs a real device or a simulator with taps) |
| R2 | 5.1.1(v) account deletion | Verified in code; **not run on production** (O7 cleanup does it). 2026-12-22: #656 merged (Settings says what stays; every failure has a plain message and Try again, never claiming "nothing was deleted" when that is not certain); E2 applied; device-data wipe is open PR #671; rating the opponent's win when a player deletes mid-match is open PR #663 (needs owner decision) |
| R3 | 1.2 user-generated content | Partly verified. Username policy applied in production (owner-verified by read-only SELECT 2026-12-26). Open: O7 live check, O6 mailbox, a named person reading `user_reports` within 24 hours. Owner answer 2026-12-26: usernames only, with report, block and filter |
| R4 | 5.1 privacy labels | Open (O8) |
| R5 | 2.1 completeness: demo account, working backend | Open (O11, O4) |
| R6 | 5.1.1(ii) no forced login | Verified, low risk |
| R7 | 4.8 Sign in with Apple | Verified not required (no third-party sign-in exists) |
| R8 | 3.1.1 and 5.3 purchases and gambling | Verified |
| R9 | 2.3 accurate metadata | Open: the listing must show only what is in the build (no tournaments, no guest play, review only if D3 turns it on) |
| R10 | Age rating | Unverified |
| R11 | 2.1 crashes and stability on device | Open (O10) |

## 3. What is verified on a real iPhone

**Updated 2027-01-01 (all owner-reported):** 1.0 (1) was installed on the owner's iPhone 15 Pro Max, installed again from TestFlight, and stayed signed in after a
force-quit (2026-12-28, `docs/LEAD_STATE.md`). 1.0 (3) has been on the phone. **No flow of the two-iPhone pass has a recorded PASS.** The table below is the older
simulator evidence (iPhone 18 Pro simulator, iOS 27.0, unsigned build, loopback backend):

| Seen in the simulator | Date | Not seen |
|---|---|---|
| Home (fixed layout), Single Player hub, Quick Match screen, Daily Fritz as a guest ("Sign in to play"), Settings as a guest, the tournament route saying "unavailable" | 2026-12-17 | any signed-in screen, Delete account |
| Home, Quick Match loading, Single Player hub, Play vs Fritz up to "Tap a tile to draw" (the #604 build; screenshots were kept outside the repository, none are committed) | 2026-12-18 | a finished Play vs Fritz game and its result screen, Daily Fritz (needs a sign-in), Quick Match with two players |

A simulator cannot show: real touch accuracy and hit targets, cold-start time, memory pressure, thermal behaviour, Keychain, haptics,
the safe-area behaviour of the physical notch/Dynamic Island, or Fritz speed on the oldest supported iPhone. Those are exactly what O10
is for.

## 4. CI and release trust today

- **Production** `/healthz`, `/ready` and `/health` returned 200 after the last merge on 2026-12-18.
- **Perf Budgets (Tier 1)** failed on #604 and #606 while their CI Gate passed (#606 was merged with that job red because it is not part
  of the gate). The cause was a stale Daily Fritz checkpoint-bytes floor, corrected by #601. After #601 merged, #604's Perf Budgets job
  passed on its updated branch.
- **Quarantined specs** (non-blocking, with expiry): the private-lobby short-landscape spec (2026-12-25) and the tile-flight clack test
  (2026-12-26). Both are tracked in `docs/CODE_HEALTH_2026-12.md` section 12b. They are not launch blockers.
- **Open PRs at the time of writing:** #604 (iOS hidden surfaces, for you) and #607 (reintroduces two e2e sleep removals). #601 (e2e
  typecheck, sleep removals) and #605 (camera spec fix; lobby spec stays quarantined) are merged. (The three-PR rule was removed on 2026-12-20; see section 0.)

## 5. TestFlight readiness checklist

Tick an item only when the evidence exists. Order is the order to do them.

**Accounts and identity**
- [ ] O1: Apple Developer Program active, Team ID known
- [ ] O3: bundle ID `com.playracehorse.dominoes` registered, App Store Connect app record created
- [ ] O2: final 1024x1024 icon in the asset catalog: R mark committed and test-pinned; owner still to eyeball it on a device and run Validate App. The splash needs no art for 1.0 (plain navy launch screen)
- [ ] O9: real `VITE_LEGAL_*` values and a real `client/.env.ios` (the release guard passes)

**Backend the build will talk to**
- [ ] O4: always-on Render plan chosen and live; `/ready` stays 200 after 20 minutes idle **Superseded 2026-12-26** by the SPEND GATE: stay on free Render with the `/ping` keep-awake (`docs/multiplayer-status.md` section 8; `docs/OWNER_ACTIONS.md`).
- [ ] O5: Supabase backups verified or a scheduled dump in place
- [ ] O6: support mailbox receives mail; Supabase SMTP, Site URL and redirect URLs set; a password reset from the app arrives
- [ ] O7: moderation migrations applied (username policy done, owner-verified 2026-12-26; the rest not proven); the 14-item live check passed with two accounts (**still open**); ~~the E2 migration applied~~ done 2026-12-21, and the weekly security check shows 0 findings (to confirm on its next run)
- [ ] O8: privacy manifest, App Privacy answers and policy text agree

**The build**
- [ ] `npm run build:ios` succeeds with real values (never run yet)
- [ ] `#604` decided (merge, or leave the hidden surfaces in the binary and say so)
- [ ] bundle ratchet green with the iOS build's real sizes
- [ ] signed archive builds; Xcode Privacy Report shows what the manifest says
- [ ] build uploaded; internal TestFlight group created; two real iPhones invited

**On two real iPhones** (`docs/ops/app-store-candidate/device-matrix.md`, `testflight-qa-checklist.md`)
- [ ] cold start to Home timed on the oldest supported model; Fritz move time at the hardest tier (decides D2)
- [ ] sign-up, sign-in, sign-out, password reset, Delete account on a throwaway account
- [ ] a full Play vs Fritz game to the result screen; a Daily Fritz run; Puzzle Rush
- [ ] Quick Match with two phones to the end, a rematch, a disconnect and reconnect, the idle-forfeit warning
- [ ] private room by code and by link between the two phones
- [ ] Report and Block from a profile and from a live match; the report arrives (O6, R3)
- [ ] landscape on both models: safe areas, nothing cut off, every control reachable one-handed
- [ ] airplane-mode and weak-network behaviour shows a message, not a blank screen

**Store submission** (after the device pass)
- [ ] O11: demo account and a second demo account, review notes (state that it is a game, R1), 6.9" landscape screenshots, App Privacy answers, "Manually release this version"
- [ ] listing text checked line by line against the build (R9: no tournaments, no guest play)

## 6. Recommended code freeze: Friday 2027-01-15

LAUNCH_V1's schedule freezes in week 5 (from Monday 2027-01-18) and submits Friday 2027-01-22. I recommend moving the freeze to the end of
the device-pass week, **Friday 2027-01-15**, for these reasons:

1. The device pass (O10, week 4) is where the first real defects will appear. Fixes from it need to land before the freeze, and the
   freeze should not arrive before the pass has finished.
2. A freeze on 2027-01-15 leaves the week of 2027-01-18 for demo accounts, review notes and screenshots made from the **frozen** build, so the
   screenshots match what Apple reviews.
3. Under the freeze only P0 fixes merge (LAUNCH_V1 section 6), each its own PR with a stated bundle impact.

**This date holds only if** O1 is started by Monday 2026-12-21 as an individual enrolment. LAUNCH_V1 week 3 (from 2027-01-04) is when signing
and the first TestFlight archive start, so I assume the first signed build is on TestFlight by Friday 2027-01-08 (my assumption, not a
LAUNCH_V1 date). For each week O1 slips, move the freeze a week. For an organisation enrolment LAUNCH_V1 says Apple steps move right by
2 to 4 weeks, which puts the freeze between 2027-01-29 and 2027-02-12; plan for 2027-02-05 (the 3-week midpoint) and revise once a
D-U-N-S number is issued. Apple's holiday closure (around 24 to 27 December) is Unverified; budget one rejection round after submission.

## 7. What to do first (in order)

1. Start O1 today. It is the only item with a multi-week lead time; O3, the first signed build and everything after it wait on it.
2. In the same sitting, O4 (Render plan) is superseded 2026-12-26 by the SPEND GATE (`docs/multiplayer-status.md` section 8), so decide O5 (backups) and O12 (the three server flags), and commission O2 (icon). These are decisions, not work.
3. Review #604 and decide whether hidden surfaces leave the iOS binary for 1.0.
4. Set up O6 (mailbox, SMTP), then O9 (real `.env.ios` and legal values), and in parallel O7 (apply the moderation and E2 migrations, run the 14-item live check) and O8 (privacy decision).
5. When O1 clears: O3 (signing, bundle ID, App Store Connect record).
6. Run `npm run build:ios` with real values, archive, upload to TestFlight, and start O10 on two phones.
7. After the device pass: O11 (demo accounts, review notes, screenshots from the frozen build), then submit. O13 (confirm the pasted password was changed) takes minutes; do it now.
