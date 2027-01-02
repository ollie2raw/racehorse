# Launch v1: the single gate

Written 2026-12-17 against `origin/main` 2196a28d; **status updated 2026-12-18 after the merge queue** (section 0); stale lines in sections 0 and 2 corrected 2027-01-01 (`cc6a79cb`). This is the only launch list. It supersedes `LAUNCH_READINESS_CHECKLIST.md`
(2026-09-08), `docs/launch-audit-2026-11-01.md` and its follow-up as the place to look; those stay as evidence. A thing is a
launch blocker only if it is in section 2. Anything else is queued after launch (see the triage rule, section 6).

Sources read for this document: `docs/chesscom-parity-roadmap.md`, `LAUNCH_READINESS_CHECKLIST.md`,
`docs/launch-audit-2026-11-01.md`, `docs/launch-audit-2026-11-02-followup.md`, `docs/ops/ios-release-build.md`,
`docs/multiplayer-status.md`, `docs/ops/app-store-candidate/*` (including `native-surface-audit.md`), `docs/ops/hosting-cost-plan.md`
and the code where a claim needed checking. **Verified** means read in code or measured here; **Unverified** means from a document,
from memory of Apple's rules, or an estimate, and needs a person or a device to confirm.

## 0. Status 2026-12-18: what has merged

Everything below is merged to `main` (squash). "Live" means the server or site was checked after the deploy: `/healthz` db ok, `/ready`,
`/health`, `/api/daily-fritz/today` 401, `/api/puzzle-rush/today` 200, `playracehorse.com` 200, Vercel and the post-deploy smoke test
green. The migration in #589 was applied later by the owner (verified 2026-12-24, E2 in section 2b). Nothing runs migrations automatically.

| Item | PR | Commit | State |
|---|---|---|---|
| [x] Launch gate document, triage rule | #584 | `5d522210` | merged |
| [x] E3 native surface re-audit, store listing draft | #586 | `c1df2eee` | merged (code-read audit, no signed-in screen seen) |
| [x] CLAUDE.md: shell rule, at most 3 open PRs | #594 | `b3fea603` | merged |
| [x] E1 Home layout in native landscape | #585 | `f51b0d91` | merged; fixed in the simulator, not on a real device |
| [x] Minimum iOS 15.0 to 16.4 | #593 | `59486b38` | merged |
| [x] e2e: lift `room:create` limit for the Playwright server | #582 | `94486f4d` | merged (the lobby spec is still occasionally flaky) |
| [x] Writer epoch retry at boot, `/ready` reports it | #583 | `ad2de601` | **live**; `/ready` shows `writerEpoch: allocated` |
| [x] New player report: one Sentry message | #591 | `af3ffc6d` | **live**; the Sentry email rule is an owner step |
| [x] E2 `review_completion_jobs.user_id` cascade | #589 | `10fc381c` | merged; migration applied by the owner, verified 2026-12-24 |
| [x] D1 idle forfeit for rated Quick Match, kill switch, banner | #587 | `b45dbbaf` | **live** (`IDLE_FORFEIT_ENABLED`, on unless `false`) |
| [x] D3 iOS hides review unless `VITE_ENABLE_REVIEW=true` | #588 | `f2e095a5` | merged (client; takes effect in the next iOS build) |
| [x] E4 Terms and Support wording for moderation | #592 | this PR | merged with this PR; the effective date comes from `VITE_LEGAL_POLICY_EFFECTIVE_DATE` (O9) |

Closed without merging: #590 (the wording draft; superseded by #592), #352 (Journey Chapter One) and #353 (a merge into a stale
release branch; every file it touched is on `main` already or has since changed). **Parked, open as a draft: #595** (Journey chapters
2 to 6 loaded on demand: index chunk -34 kB, but total JS +1.8 kB, so it gives the per-chunk ratchet room and the total ratchet none).

## 1. v1 scope

### IN (what the iOS build exposes)

Source: `docs/ops/app-store-candidate/native-surface-audit.md` (audited 2026-10-12; see the staleness note below). iPhone only,
landscape only, **iOS 16.4+** (raised from 15.0 in #593), email and password sign-in only, internet required.

| Area | What a player can do | Needs an account |
|---|---|---|
| Home | Daily Fritz and Daily Puzzles cards, streak strip, first-game card for new players | no |
| Single Player | Play vs Fritz (four tiers, 7 or 14 tiles), Ghost Mode | no (a guest can play Play vs Fritz) |
| Daily Fritz | Best-of-3 daily set, leaderboard | yes ("Sign in to play") |
| Daily Puzzles | Puzzle Rush | Unverified which parts need one |
| Multiplayer | Quick Match (ranked, rating window), Private rooms by code or link, rematch | Quick Match yes; private rooms work for guests |
| Learn | How to Play, Guided Match, The Lab | no |
| Social | Activity feed, friends, leaderboards, public profiles with Block and Report, stats, rating history | yes |
| Games | Saved games and post-game review, if the owner turns the review service on (decision D3) | yes |
| Settings | Sound, Fast Fritz, Haptics, Privacy, Terms, Support, Delete account | partly |

**Staleness note (Verified).** The native-surface audit says post-game review is admin-only. In the current code
`isPostGameReviewAudience` (`client/src/training/pivotalReview/postGameReviewPolicy.ts`) is true for any signed-in account, and Daily
Fritz review and multiplayer review have shipped since the audit. The audit must be re-run (blocker E3).

### OUT (explicit; none of this ships in 1.0)

- **Tournaments.** `VITE_ENABLE_TOURNAMENTS=false` in `client/.env.ios.example`; there is no tab, no feed widget and no entry point in the iOS build (the native Home row and phone tab bar omit the Tournament tab). The
  website lists a plain Tournament tab (no badge, no "soon" wording) in its bottom bars (owner ruling 2026-12-27, #910), which opens a hub saying
  "Tournaments are not running right now"; the web top nav still omits it. A direct route in the app renders the same hub text (screenshot 6 shows the
  older copy and needs a retake). The store description must not mention tournaments.
- **Guest play for Daily Fritz and Quick Match** (`VITE_ENABLE_GUEST_PLAY=false`). Not done: captcha and CSP (G4), the native device test,
  the owner SQL `2026-11-02_guest_play_g2b.sql` and the Supabase anonymous sign-in settings (roadmap 2.7, 3.12, 3.13).
- **Journey** (Chapter One only; hidden for non-admins), **spectator / Live**, and every admin or authoring route.
- **A turn clock for casual and rated games** (roadmap 3.5), unless decision D1 says otherwise.
- **Node-budgeted Fritz** (roadmap 2.5, 4.1): stays off unless the device test says a slow phone needs it (D2).
- **Chat.** Only preset emotes exist. **Sign in with Apple and other third-party sign-in**: none exist.
- **Push notifications, in-app purchases, ads, iPad, Android, associated domains.**
- **Self-hosted fonts.** Done: fonts are self-hosted (`docs/ops/fonts-self-hosted.md`), nothing is requested from Google, and the policy no longer names Google.
- **The terminal-claim and abort-marker migrations** (`docs/design/terminal-claim-and-abort-marker.md`): designed and tested on a
  scratch database, not applied. Their triggers are in `docs/multiplayer-status.md` section 2.

## 2. Blockers

Only items that stop an honest submission or the first week of players. Lead times are estimates unless a source is named.

### 2a. Owner tasks

| # | Task | Realistic lead time | Source / note |
|---|---|---|---|
| O1 | **DONE (verified 2026-12-23).** Apple Developer Program enrolment, active membership, Team ID | Individual: 1 to 3 days. Organisation (needs a D-U-N-S number): 1 to 4 weeks. **The long pole.** Unverified estimate | `apple-owner-checklist.md` A |
| O2 | **Icon DONE (#769, 2026-12-23).** App icon (1024x1024) and splash artwork; a mark on the launch screen is optional | 3 to 10 days of design plus a day to generate and check | launch audit P1-1; `brand-assets.md` |
| O3 | **Signing DONE 2026-12-28. The App Store Connect record exists: 1.0 (1), (2) and (3) have been on TestFlight (owner-reported); 1.0 (4) is archived from `cc6a79cb`, not uploaded yet.** Still open: category, age rating and copyright on the version page (no record they are entered) | minutes | `apple-owner-checklist.md` B, C; `app-store-connect-final-drafts.md` |
| O4 | **Render plan.** The free instance sleeps after about 15 minutes, lags at about 4 live matches, and stops serving for the rest of the month after 5 GB of bandwidth if no card is on file (about 430 live matches). A reviewer who opens a sleeping server sees a broken app. Choose a paid always-on plan before submission | a decision plus 30 minutes | `hosting-cost-plan.md` C3 (price is Unverified); launch follow-up audit **Superseded 2026-12-26:** owner ruling 2026-12-24 is to stay on free Render with the `/ping` keep-awake; no paid plan before the SPEND GATE (`docs/LEAD_STATE.md`). |
| O5 | **Supabase backups.** Whether automated backups exist has never been verified (dashboard, Database, Backups). Decide paid plan or a scheduled `pg_dump` before real players | 1 day | `multiplayer-status.md` section 6 |
| O6 | Support mailbox receiving mail, Supabase custom SMTP, Site URL `https://playracehorse.com` and its Redirect URLs, so password reset works from the app | 1 to 2 days (DNS, mailbox) | `support-and-smtp-runbook.md` |
| O7 | **Migrations reported applied by the owner: handled-status migration 2026-12-23 and anonymise-on-deletion migration 2026-12-22 (owner-reported, not verified from the repo). The username policy migration (`2026-10-12_username_policy.sql`) is applied in production, owner-verified by read-only SELECT 2026-12-26 (policy function, profiles trigger, signup function uses the policy).** Apply the remaining production moderation migrations, then run the 14-item live check with two test accounts (Guideline 1.2 evidence) | 1 day | `production-test-accounts.md`, `moderation-live-check.md` (in `docs/ops/`); automated signed-out half and results table: `docs/moderation-live-check.md` |
| O8 | **RESOLVED 2026-12-23 (owner-reported):** PostHog IP discard on, GeoIP paused, Sentry IP prevention on; Coarse Location dropped in #764. Re-check before each release. Original: Privacy: decide Coarse Location (PostHog IP setting). As of 2026-10-16 the manifest, the policy text (`discarded`) and the unverifiable dashboard settings disagreed; also decide whether the speed-measurement beacon changes the Performance Data purposes. The manifest, the App Privacy answers and the policy must change together | 1 day | `posthog-location-decision.md`; `apple-owner-checklist.md` D |
| O9a | Daily Fritz seed commitment (secret HMAC seed): DONE. Cutover happened 2026-12-27; reveal check on 2026-12-28 matched the published commitment; rollback window closed, fix forward only (`docs/OWNER_ACTIONS.md` row 18b) | minutes | `docs/ops/daily-seed-owner-steps.md` |
| O9 | **DONE 2026-12-28:** real `VITE_LEGAL_*` values and `.env.ios` set, the iOS build passes the release guard; the live legal pages show the seller name (owner-reported, `docs/OWNER_ACTIONS.md` rows 2 and 19). Seller name `Oliver Javad Morid` and the support mailbox confirmed by the owner 2026-12-24. Standing rule: when the policy copy changes, bump the policy date on web and iOS together | done | `legal-release-configuration.md`; `ios-release-build.md` |
| O10 | Real-device TestFlight pass on two iPhones (device matrix, cold-start timing, moderation check on device, and the on-device LCP check: iPhone, 5 cold loads, median, `docs/lcp-device-measurement.md`; owner ruling 2026-12-26) | 3 to 5 days including fixes | `device-matrix.md`, `testflight-qa-checklist.md` |
| O11 | Demo account(s) for App Review (see R5), review notes, 6.9" landscape screenshots (2868x1320), App Privacy answers, "Manually release this version" | 2 to 3 days | `apple-owner-checklist.md` E, F |
| O12 | Decisions D1 to D4 (section 2b) and the three flags the owner controls: `REVIEW_SWEEP_ENABLED`, `REVIEW_BOUNDED_EXACT_ENABLED`, `MP_RECORDS_ENABLED` | one sitting | roadmap Phase 2; status log |
| O13 | The 2026-11-01 audit reminder to change a password that was pasted into chat: confirm it was done. Unverified | minutes | `launch-audit-2026-11-01.md` |

### 2b. Engineering blockers

**Pull requests.** All of the 2026-12-17 list is now merged or closed; see section 0.

**Decisions (roadmap Phase 2).** Phase 2 has two rows literally labelled Decision (2.4, 2.5); guest play (2.7) and the review flags are
the other open owner calls, so the four below are my reading of "the 4 open decisions". Unverified which four you meant.

| # | Decision | Recommendation |
|---|---|---|
| D1 | 2.4 Turn clock or idle forfeit | **Done (#587, live).** A connected but idle player can stall a rated match forever (disconnects are handled). Minimum for v1: an idle-forfeit for rated Quick Match only; the full clock (3.5) waits |
| D2 | 2.5 Node-budgeted Fritz | Leave off. Turn on only if the oldest iPhone in the device matrix shows slow Fritz moves |
| D3 | Review service: `REVIEW_SWEEP_ENABLED`, bounded path, `MP_RECORDS_ENABLED` (Games and review are in the build) | **Flag done (#588): review is hidden on iOS by default.** Turning it on later means `VITE_ENABLE_REVIEW=true` in `.env.ios` after review has been checked on a phone against production. The three server flags are still your call |
| D4 | 2.7 Guest play | Was: keep OUT for 1.0 (section 1). **Owner ruling 2027-01-02:** guest daily play goes in if its list in `ESTABLISHED_LAUNCH.md` is finished by 2027-01-15; otherwise it stays OUT. Until then section 1 describes the build |

**Defects and gaps.**

| # | Item | Evidence |
|---|---|---|
| E1 | **FIXED (#585).** Home layout in native landscape. On a fresh install the "New here?" card squeezes the two daily cards to slivers and the streak strip overlaps their titles. This is the first screen a reviewer sees | Verified in the iPhone 18 Pro simulator, section 5, screenshot 1 |
| E2 | **DONE: merged (#589), migration applied by the owner and verified 2026-12-24.** Original item: apply `supabase/migrations/2026-12-17_review_completion_jobs_user_cascade.sql` using the owner checklist (`docs/ops/owner-checklist-db-and-moderation.md`), then the weekly check should show 0 findings. `Security posture` workflow fails weekly on `main` (`review_completion_jobs.user_id` is `ON DELETE SET NULL`). A gate that is red every week trains people to ignore it. Fix: an allow-list entry with a reason, or an approved migration | `multiplayer-status.md` section 2.7 |
| E3 | **Done (#586).** Re-run the native surface audit against the current build (review, Games, Daily Fritz review, Learn are newer than the audit) and update the store description to match | section 1 |
| E4 | **Done (#592), with owner follow-ups:** the 24-hour report aim needs someone to read `user_reports` daily and the Sentry email rule (`docs/ops/moderation-rollout/README.md`). Moderation wording: the Terms have conduct rules and enforcement but no explicit statement that objectionable content and abusive users are not tolerated, and no stated response time for reports (R3) | `client/src/legal/legalContent.mjs` |
| E5 | Bundle headroom is small. The tolerance rules (raw +1,000 B, gzip +3,000 B) and what blocks a PR are in `docs/perf-budget.md` (Enforcement); the headroom figure at a date is a snapshot, so run the ratchet and read it rather than trusting a number here (it was about 20 B on 2026-12-18, then the entry split of #784 freed room in the initial load). Parked #595 would free 34 kB of the index chunk only. Every client fix must make code smaller or ship its own byte offset in a clearly labelled `BASELINE:` commit | PR #577, #579 and #784 measurements |
| E6 | Multiplayer residual risks stay accepted for 1.0 and monitored with the health queries: moves acknowledged before they are durable, an unreturned rated room after a restart, an aborted matchmaking room reappearing after a restart. Re-open only on the triggers in `multiplayer-status.md` section 2 | `docs/ops/multiplayer-health-queries.sql` |
| E7 | **FIXED in the PR that added this row (P0, Guideline 1.2).** Report and Block could not be fully used on a sideways iPhone. Profile: at 667x375 the report panel's Cancel was off screen and choices were cut off; other sizes had 32 to 36px targets. Live match: the reactions panel was clipped by the board, so the question and first choice could not be seen or tapped at 667x375 to 852x393, and its targets were about 32px | `client/e2e/moderation-phone-reach.spec.ts` (blocking suite) and `client/e2e/tournament-e2e-moderation-reach.spec.ts` (tournament journeys, nightly and dispatch). Not checked on a real device (O10) |
| E8 | **FIXED in the PR that added this row (P0).** Client write access in the database matches what earlier migrations intended: players change only their own username and character, and the retired puzzle and gauntlet tables are read-only for clients. `supabase/migrations/2027-01-02_profiles_write_access.sql` and `2027-01-02_retired_tables_read_only.sql`; `server/scripts/verifyMigrationsApplyClean.sh` checks it on every rebuild | Migration check fails with broad grants and passes after the two files |

### 2c. App Review risks

Apple's guidelines as I know them; each row says what is verified and what is not. None of this replaces reading the current App Store
Review Guidelines before submission.

| # | Guideline | Status | Evidence and action |
|---|---|---|---|
| R1 | 4.2 minimum functionality (a web view wrapped as an app) | **Unverified.** Medium-low risk | It is a game with native Keychain session storage, haptics and a landscape-only layout, not a content website. Say so in the review notes; capture a short screen recording of gameplay |
| R2 | 5.1.1(v) account deletion | **Verified in code**, not on production | Settings, Delete account (`client/src/auth/deleteAccount.ts`, `SettingsScreen.tsx`), type the username, deletes the auth user and cascades data. The guest Settings screen correctly hides it (screenshot 5). Run it once on production with a throwaway account (O7 cleanup does this) |
| R3 | 1.2 user-generated content: filtering, report, block, contact, timely action | **Partly verified.** Owner ruling 2026-12-26: the App Store UGC answer is "usernames only, with report, block and filter" (not a flat No); confirm Apple's wording at submission | Report and Block on profiles and in a live match (`PlayerSafetyActions.tsx`), fixed categories, username filter; Terms say there is no tolerance for objectionable content (`legalContent.mjs`). Username policy applied (owner-verified 2026-12-26); report and block tables exist (owner query 2026-12-21); handled-status columns applied (owner-reported 2026-12-23); the support mailbox receives mail (owner-reported 2026-12-24). **Open:** `verify.sql` and the live check (O7), no recorded run; a daily read within 24 hours ([runbook](ops/moderation-response-runbook.md)); nobody covers when the owner is away |
| R4 | 5.1.1 and 5.1.2 privacy: labels must match what the app does | **Open** | Manifest, App Privacy and policy must agree (O8). Declared types are in `ios-release-build.md`. No tracking, so no ATT prompt (Unverified that PostHog and Sentry are configured as the manifest says) |
| R5 | 2.1 app completeness: demo account, working backend | **Open** | Needs a dedicated demo account (O11) and an awake server (O4). Quick Match needs a second player, so give a second demo account and say so in the notes; private rooms are the easiest thing to test with two devices |
| R6 | 5.1.1(ii) and 4.0: do not force login for features that do not need an account | **Verified, low risk** | Play vs Fritz, Learn, private rooms work without an account. Daily Fritz and Quick Match need one because the result is server verified and ranked; the screen says "Sign in to play" (screenshot 4). If a reviewer objects, the answer is guest play, which is OUT for 1.0 |
| R7 | 4.8 Sign in with Apple | **Verified not required** | No third-party or social sign-in exists in the code (no OAuth calls) |
| R8 | 3.1.1 purchases, 5.3 gambling | **Verified** | No purchases or prizes; Terms say so |
| R9 | 2.3 accurate metadata | **Open** | Description and screenshots must show only what is in the build: no tournaments, no guest play, review only if D3 turns it on |
| R10 | Age rating and "made for kids" | **Unverified** (UGC answer ruled 2026-12-26: usernames only, with report, block and filter, not a flat No; confirm Apple's wording at submission) | Expected answers are in `apple-owner-checklist.md` C: no violence, no gambling, UGC limited to usernames with report and block, not for kids |
| R11 | Stability on device (2.1 crashes) | **Open** | Device matrix and cold-start timing (O10); fixed Home layout (E1) |

## 3. Not blockers (decided, so they do not come back)

Journey chapters 2 to 6, the lesson library, spectator, tournaments, the review-engine quality programme beyond the
flags above, the remaining God-file splits and consolidation work (roadmap Phase 4), `Math.random` removal in game-core (1.5), dev-only
dependency advisories (20 moderate, none shipped), the abort-marker migration, and every P2 polish item in the launch audits.

**Owner rulings 2026-12-26 (given in chat; recorded here and in the files named).**

- **Tournaments:** stay dark until after launch; the owner will set `TOURNAMENTS_ENABLED=false` on Render and redeploy (owner action, not yet done; value to be confirmed by the owner after the flip). `docs/multiplayer-status.md` section 8, `docs/OWNER_ACTIONS.md` row 20, `docs/OWNER_CHECKLIST_2026-12-21.md` row 8a.
- **App Store UGC answer:** usernames only, with report, block and filter (not a flat No); confirm Apple's wording at submission. R3 and R10 above and the App Store Connect drafts.
- **Profile visibility:** disclosed in wording only. A profile shows stats, recent opponents and presence to any signed-in viewer. No server change before launch. The disclosure sits in the privacy data matrix (`docs/ops/app-privacy-crosscheck-2026-12-24.md` section 2) and must be in the policy and review notes wording.
- **Home puzzle card:** removal of the fade mask and scrim accepted (no change). **Fritz blurb:** the 44% cap on short screens accepted. **Native portrait Puzzle crop:** stays as is.
- **On-device LCP check** is part of the device pass (O10, `docs/ops/a11y-device-pass.md` section 10, `docs/ops/real-phone-gate-kit.md`).
- **P2, post-launch, not started:** remove the unreferenced image sources (`daily-fritz-art.webp`, `daily-puzzle-art.webp`, two Home PNGs); one line in `docs/chesscom-parity-roadmap.md` status log.

## 4. Schedule to submission

Dates assume work starts Monday 2026-12-21 and that O1 is an individual enrolment. An organisation enrolment (D-U-N-S) moves every
Apple step right by 2 to 4 weeks; start O1 first and the engineering weeks still apply. Apple's holiday closure around 24 to 27
December is Unverified.

| Week | Owner | Engineering |
|---|---|---|
| 1 (21 Dec) | O1 enrolment started; O2 icon commissioned; O4 and O5 decided; D1 to D4 decided | Merge #583 and #582 after CI; close #352 and settle #353; fix E1 (Home layout) and E2 (allow-list); re-run the native surface audit (E3) |
| 2 (28 Dec) | O6 mailbox and SMTP; O8 privacy decision; O9 real legal values | E4 wording; implement D1 and D3 as decided; re-run the simulator screenshots (section 5) after E1 |
| 3 (4 Jan) | O3 signing and App Store Connect record; first signed archive, Privacy Report check, internal TestFlight (checklist: `docs/testflight-upload-runbook.md`; preflight: `scripts/testflightPreflight.sh`); O7 moderation migrations and live check | Fix what the archive and the moderation check find |
| 4 (11 Jan) | O10 device matrix on two real iPhones; O2 icon in; screenshots (O11) | Fixes from the device pass only; no new scope |
| 5 (18 Jan) | Demo accounts, review notes, App Privacy answers, final build, **submit** (target Friday 22 Jan, "Manually release") | Freeze: only P0 fixes (section 6) |

First Apple response is typically within 1 to 2 days (Unverified); budget one rejection round.

## 5. Simulator evidence (2026-12-17)

**What was run.** `npm run build:ios` refuses to run without the production public values (by design; none were used). Instead the same
web bundle was built in `--mode ios` with loopback values only (server `localhost:3391`, a fake Supabase on `127.0.0.1:3392`, no
analytics or Sentry keys, tournaments and guest play off), synced with `cap sync ios`, and built **unsigned** for the iPhone 18 Pro
simulator (iOS 27.0, Xcode 27.2) with `CODE_SIGNING_ALLOWED=NO`: **BUILD SUCCEEDED**. The app installed, launched in landscape and
rendered. The backend was the playtest supervisor with `capacitor://localhost` allowed. Nothing was signed, uploaded or pushed to a
device, and all temporary files, the simulator and the backend were removed afterwards.

**What could not be done here.** The simulator runs without a window server, so there is no way to send taps. The screenshots are of
screens reached by setting the route before the app boots (in the simulator copy only), not by tapping through. Therefore not
captured: a Play vs Fritz match in progress, Quick Match with two players, any signed-in screen (including Delete account), and
anything that needs a real session (the fake backend implements only what the playtests need). What is needed to finish: a
simulator with a window server for taps (or an XCUITest target, which means changing the Xcode project), the production public
values in `client/.env.ios` for a store-configuration build, and the signing team for an archive.

**Screenshots** (`docs/launch-v1-screenshots/`, 1311 px wide, native landscape):

1. `10-home.jpg`: Home on a fresh install. **Defect E1**: the daily cards are cut to slivers under the first-game card and the streak strip overlaps their titles. Stable across two launches.
2. `12-multiplayer.jpg`: Quick Match screen. Clean.
3. `14-solo.jpg`: Single Player hub. Clean.
4. `18-daily-fritz.jpg`: Daily Fritz as a guest: "Sign in to play", locked games 2 and 3 are set progression.
5. `20-settings.jpg`: Settings as a guest: Sign in, preferences, Privacy, Terms, Support. No Delete account while signed out.
6. `22-tournament.jpg`: the tournament route reached directly. It predates #910 and shows the old "unavailable right now" copy; it needs a retake
   (the hub now says "Tournaments are not running right now"); no in-app entry exists in the iOS build.

Also captured but not committed: Private room, Play vs Fritz setup, Learn, Social, Daily Puzzles, Games and Journey routes (all rendered
without errors).

## 6. Triage rule

The same rule is in `CLAUDE.md` so every session applies it.

1. Every finding is classed before any work starts. **P0** blocks v1: a crash or data loss, a security or privacy fault, a broken first
   run, a broken IN flow, or a failure of an App Review guideline in section 2c. **P1** is fixed before submission only if it is under
   a day and inside the IN scope. **P2** is queued after launch with one line in the roadmap.
2. A new blocker is added to section 2 of this file in the same PR that proves it, with a reproduction, a measurement or a guideline
   number. "Would be nice", "I noticed" and "while I'm here" are never blockers.
3. Fixing a P0 must not add scope. A fix that needs more than two days and is not P0 is cut: move the feature to OUT instead.
4. From the freeze (week 5) only P0 fixes merge, each its own PR, with the usual gates and a stated bundle impact.
5. If something is both in this file and in an older plan, this file wins.

## 7. Changing this file

Edit it in a PR with evidence. Update the date and the commit at the top, tick items by deleting them from section 2 with a link to
the merged PR or the dated evidence, and never mark anything verified that was not.
