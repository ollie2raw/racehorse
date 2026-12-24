# Launch gate audit, 2026-12-24

Tier A (docs only). Written against `origin/main` `63c3b896` (#828). Read-only audit: nothing was run against production, no device
was touched, no SQL was run. Sources: `docs/LAUNCH_V1.md` (sections 2, 2c), `docs/OWNER_ACTIONS.md`, `docs/LEAD_STATE.md` (read only),
`docs/DEVICE_PASS.md`, `docs/perf-budget.md`, `docs/ops/*`, `git log` and `gh pr list` / `gh run list` (conclusions only).

Status words: **done**, **in progress**, **not started**, **blocked on owner**. Anything not checked here is marked **not verified**.
Dates: schedule per the owner: code freeze the week of 2027-01-18, submit target Friday 2027-01-22. `LEAD_STATE.md` still says device
pass 2027-01-11 and freeze 2027-01-15; the device pass was pulled earlier by the 2026-12-24 ruling (`DEVICE_PASS.md`, LAUNCH GATE). Read
"freeze" below as the week of 2027-01-18 and treat the LEAD_STATE dates as stale.

## 1. Summary

| # | Gate item | Status | Earliest close |
|---|---|---|---|
| G1 | Main green x3 | in progress (CI for `63c3b896` reported green by the coordinator; three consecutive greens not yet counted) | 2026-12-26 |
| G2 | Prod smoke, full loop | in progress (#830 merged; synthetic probe #676 held) | 2026-12-28 |
| G3 | LCP locked | in progress (lab budget enforced; field LCP not built) | 2027-01-08 |
| G4 | Accessibility device pass | in progress (#787 code merged; device part not started) | 2027-01-14 |
| G5 | Moderation live check | blocked on owner (owner-run; migration applied; runbook #829 open) | 2027-01-05 |
| G6 | Legal / App Privacy match | in progress (blocked on owner for two settings and the final answers) | 2027-01-12 |
| G7 | TestFlight real-device loop | blocked on owner (no build yet) | 2027-01-08 for a first build |
| G8 | REAL-PHONE GATE (12 flows, two iPhones, recordings) | not started | 2027-01-15 |
| G9 | Rollback rehearsed | in progress (runbook merged, rehearsal not run) | 2027-01-07 |
| G10 | Owner list zero or deferred-dated | in progress | 2027-01-12 |

## 2. Per-item audit

### G1 Main green x3
- **Status:** in progress.
- **Evidence:** the last completed full `CI` runs on `main` that this audit read were success on `827b7d8f` (run ids 51524284829 and
  51577914666, 2026-12-24). The coordinator reports the main CI run for `63c3b896` has since completed green (this audit's last `gh` read
  still showed it queued; not re-verified). `Perf Budgets`, `Smoke Test - Production`, `Post-deploy check` and the nightly
  `Production smoke` were success on recent commits. The red-main alert workflow ran and was skipped each time. On 2026-12-22/23 main was
  red for over a day and went unread (`LEAD_STATE.md`); #786, #762, #799 fixed the causes. **Branch protection is in place and verified**
  (ruleset `main protection`, active, no bypass, force-push and deletion blocked, pull request required, required check `CI Gate`); the
  repo's "Allow auto-merge" setting is still off (optional, owner).
- **Remains:** proposed definition (owner to confirm): "main green x3" = three consecutive completed full `CI` runs on `main`, on different
  commits, no re-run. Count from the latest completed run and read each; every code merge restarts the count.
- **Who:** Claude reads runs.
- **Effort:** reading, 15 minutes per batch.
- **Earliest close:** 2026-12-26 if the queue drains and no spec flakes. The quarantine rule allows no retry-masking.
- **Risks:** intermittent suspects named in `LEAD_STATE.md` (touch-target menus, reconnect specs, web rack breakpoint, a server persist rollback
  integration test); a long Actions queue (about 20 jobs per run) delays the signal; every code merge restarts the count, so the count
  can only finish after the last code merge of the freeze.

### G2 Production smoke, full loop
- **Status:** in progress.
- **Evidence:** `Smoke Test - Production` and the nightly `Production smoke` exist and were success on recent main commits; #810 (post-deploy
  check script and doc, merged); #830 "production smoke full loop" is open and its checks were pending when read; #676 (synthetic health
  check every 15 minutes) is held for four owner secrets (OWNER_ACTIONS row 6).
- **Remains:** #830 merged today; read its first scheduled run; confirm what "full loop" covers (sign-in, a match, a daily set, sign-out) against the merged script;
  owner adds the four secrets then #676 can merge.
- **Who:** Claude (review, merge by tier A rule when green); owner (secrets).
- **Effort:** half a day Claude; 10 minutes owner.
- **Earliest close:** 2026-12-28 for the loop; the 15-minute synthetic probe follows the owner's secrets.
- **Risks:** a smoke that uses a real account writes production data (not verified how #830 isolates it); a smoke tolerant of failure
  hides outages; synthetic account in the rating pool should be excluded (not verified).

### G3 LCP locked
- **Status:** in progress.
- **Evidence:** `docs/perf-budget.md` records throttled lab LCP 4.52 s down to about 4.05 to 4.10 s after the entry split (#784, merged); the
  enforced Tier 1 budgets are bytes and file counts (JS before first paint <= 380,000 B brotli, 4 to 8 files), checked by the `Perf Budgets`
  workflow on pushes to `main` and nightly, plus the bundle ratchet. Tier 2 timings stay report-only (#818 decision). The real-user
  performance dashboard is a specification only (`docs/ops/rum-dashboard-spec.md`, "NOT BUILT"). The bundle was also cut by #820 (Journey
  screen left out of the iOS bundle).
- **Remains:** the gate says "locked" but no LCP number is enforced anywhere; only bytes are. Decide the definition: (a) lab LCP on the
  throttled profile stays under a stated figure and the byte budget holds (achievable now), or (b) field LCP from the RUM beacon (needs new
  events and a privacy wording change, post-v1 by the owner's no-consent-banner constraint). Recommend (a) for v1, plus one measured iOS
  device LCP in the device pass.
- **Who:** Claude (re-measure, pin the figure in `perf-budget.md`); owner (the phone number in the device pass).
- **Effort:** half a day.
- **Earliest close:** 2027-01-08 for (a), after the last perf-affecting merge; any later client change reopens it.
- **Risks:** the lab LCP of about 4 s on a throttled profile is not a good number even if locked; a remaining 1.5 kB-per-PR bundle culture
  means regression is likely during the freeze; not verified: iOS WKWebView LCP.

### G4 Accessibility device pass
- **Status:** in progress (code), not started (device).
- **Evidence:** #787 merged (dialog focus, landmarks, contrast, primary Button fill, targets) with the audit
  `docs/audits/accessibility-pass-2026-12-23.md` (26 findings, P2 list, VoiceOver checklist). Its own PR text lists as not verified: VoiceOver
  and Dynamic Type on a real iPhone, and keyboard flows end to end.
- **Remains:** run the VoiceOver checklist and Dynamic Type on both phones as part of G8 flows; fix only P0s found; close the P2 list as
  deferred with dates.
- **Who:** owner holds the phones; Claude prepares the checklist per flow and triages findings.
- **Effort:** 2 hours of owner time inside the device pass; Claude half a day for fixes.
- **Earliest close:** 2027-01-14 (needs a TestFlight build, G7).
- **Risks:** Apple does not require a specific conformance level, but a game with canvas-like board interaction may fail screen-reader
  play; decide up front that "playable by VoiceOver" is not a v1 claim and word the store listing accordingly (not verified what the listing
  claims).

### G5 Moderation live check
- **Status:** blocked on owner.
- **Evidence:** the production migration for report handled status was applied by the owner and verified (#782, `LEAD_STATE.md`); the
  verification pack `docs/ops/moderation-verification-pack.md` (#773) and the runbook by guideline requirement #829 (open, checks complete
  at read time, not merged). Terms state no tolerance for objectionable content and a 24-hour aim (`client/src/legal/legalContent.mjs`).
  v1 moderation is manual by owner ruling (no admin view). Retention of reports decided: 12 months, after launch.
- **Remains:** merge #829; owner creates two test accounts, runs the 14 items on production, pastes pass or fail per item; owner confirms
  the support mailbox receives mail; owner commits to reading `user_reports` daily during launch week (the 24-hour aim is a promise).
- **Who:** owner (live check, daily reading); Claude (runbook, evidence write-up).
- **Effort:** 1.5 hours owner; Claude 1 hour to record results.
- **Earliest close:** 2027-01-05 if the owner runs it the week of 2026-12-28; it can also run on the device pass phones.
- **Risks:** a 24-hour response promise with one person; the live check mutates production (two test accounts, which must not be the
  App Review demo accounts); not verified: whether the reviewer-visible Report and Block controls work on iOS.

### G6 Legal and App Privacy match
- **Status:** in progress.
- **Evidence:** Coarse Location removed from the privacy manifest (#764) after the owner confirmed the PostHog IP discard, GeoIP off and Sentry
  IP prevention settings; `NSPrivacyTracking` is declared in `client/ios/App/App/PrivacyInfo.xcprivacy`; legal values pack and age-rating
  answers `docs/ops/ios-legal-values-pack.md` (#767); seller name and support mailbox confirmed by the owner (#817); PostHog IP discard, GeoIP paused and Sentry IP prevention confirmed by
  the owner. Open: OWNER_ACTIONS row 19, the only owner action left on this row, in Vercel only (set the legal entity variable and
  redeploy). The owner last saw the live privacy page still showing the old name; the coordinator's theory is a Vercel Build Command
  override (not verified);
  App Privacy answers entered in App Store Connect (nothing recorded); `client/.env.ios` `VITE_LEGAL_*` values set locally by the
  coordinator (not verified here). The privacy policy statement that Google receives the IP address when fonts load is a property to
  keep matching the answers (fonts self-hosting is `docs/ops/fonts-self-hosted.md`; not verified whether it shipped).
- **Remains:** owner row 19 in Vercel (check for a Build Command override if the page does not change); Claude verifies the live pages by GET afterwards; owner enters App Privacy answers from a
  reconciliation table (manifest vs policy vs answers) that Claude writes; the speed-measurement beacon decision (does it change the
  Performance Data purpose).
- **Who:** both.
- **Effort:** Claude 3 hours (reconciliation table); owner 1 hour.
- **Earliest close:** 2027-01-12 (answers can only be finalised against the build that goes to review).
- **Risks:** policy, manifest and answers drifting after another client change; the Terms effective date comes from a build-time
  variable (a redeploy is needed on every change).

### G7 TestFlight real-device loop
- **Status:** blocked on owner (enrolment verified 2026-12-23; no build uploaded).
- **Evidence:** runbook `docs/ops/testflight-first-build.md` (#765), dry run `docs/ops/ios-build-dry-run-2026-12-23.md` (#775: SPM platform
  pin, share plugin linked; real keys, signing and archive not proven), real app icon (#769), simulator screenshot pass doc and script
  (#822, #828), offline pre-upload check and recording checklist in #831 (merged), Journey screen out of the iOS bundle (#820).
  `OWNER_ACTIONS` rows 1 and 2 are the sequence. The simulator pass is not run (no signed-in iOS screen captured).
- **Remains:** owner row 2 (legal values) then row 1 (Xcode signing, App Store Connect record, archive, upload, add two internal testers);
  paste back any `ITMS-` text; confirm the native share sheet compiled (row 12).
- **Who:** owner (all of it; Claude cannot sign or upload); Claude on call for build errors.
- **Effort:** 3 to 6 hours owner for the first upload, one sitting; Apple processing minutes to an hour.
- **Earliest close:** first build 2027-01-08 at the latest to keep the schedule (earlier is better: 2026-12-28 to 2026-12-30 if the owner
  has time).
- **Risks:** the first real archive has never been done; first-upload surprises (missing compliance answers, icon or privacy manifest
  validation, signing) cost days; export compliance answer.

### G8 REAL-PHONE GATE
- **Status:** not started.
- **Evidence:** the 12-flow procedure, recording naming and result sheet are in `docs/DEVICE_PASS.md` and
  `docs/ops/app-store-candidate/device-matrix.md`; WebKit device-pass preflight runs nightly in CI (success 2026-12-24 12:43 UTC);
  recordings live outside the repo by rule.
- **Remains:** two phones (one with a Dynamic Island, one older or smaller, iOS 16.4 or later), test accounts A and B plus a throwaway C
  (distinct from the App Review demo accounts), the build (G7); then run all 12 flows with a recording per flow per phone, including
  Fritz tier feel, cold start timing and on-device moderation. A failure is a P0, fix, and re-run that flow on both phones.
- **Who:** owner (runs, records); Claude (fixes P0s, keeps the result sheet, reads recordings only if shared).
- **Effort:** 1 to 2 days of owner time plus one fix cycle of 2 to 3 days; budget two rounds.
- **Earliest close:** 2027-01-15 (build by 2027-01-08, first pass 2027-01-09 to 2027-01-11, fix and re-run 2027-01-12 to 2027-01-15).
  That is the last date that leaves the freeze week for only verification and one Apple round.
- **Risks:** this is the largest unknown: no code has ever run on a physical iPhone from this repo (`DEVICE_PASS.md` says so). Likely
  finds: layout in native landscape (Home was fixed in the simulator only), keyboard and sign-in, Keychain session, haptics and audio
  lifecycle, cold start on the older phone, two-phone multiplayer on cellular. Each P0 reopens G1 (a new code merge).

### G9 Rollback rehearsed
- **Status:** in progress.
- **Evidence:** `docs/ops/rollback-rehearsal.md` (#812, Tier A, merged) with layers: server flag, Vercel promote, Render rollback, forward
  fix, database rollback; `docs/beta-rc-rollback-runbook.md` exists; `docs/ops/flag-inventory.md` (#820) lists flags; additive migrations
  have rollback files under `supabase/rollbacks/`. The runbook says nothing in it has been run against production. The Daily Fritz
  transactional flag stays on by ruling, with a documented non-freezing rollback.
- **Remains:** owner runs a rehearsal of the Vercel promote and the Render rollback at `liveRooms` 0 and of one flag flip, following the
  runbook, and pastes timings; the hosted staging steps wait for the spend gate (owner ruling). Claude records results and fixes the
  runbook.
- **Who:** owner executes (dashboards); Claude prepares and records.
- **Effort:** 1 hour owner, 1 hour Claude.
- **Earliest close:** 2027-01-07 (rehearse before the first TestFlight build changes the server).
- **Risks:** a rehearsal on production causes a short reconnect burst, so do it at `liveRooms` 0; a rollback of code after a migration was
  applied must be safe with the old code (the runbook says migrations ship additive); iOS builds cannot be rolled back, only the server and
  web side can, so the flag layer is the iOS rollback.

### G10 Owner list zero or deferred-dated
- **Status:** in progress; see section 4 for each row with a deadline.
- **Evidence:** `docs/OWNER_ACTIONS.md` (rows 1, 2, 5, 6, 7, 8, 9, 10, 12, 14, 15, 17, 18, 19 (row 13 branch protection is done); rows 3, 4, 11, 16 and the paid part of 5 moved to the
  spend gate by ruling 2026-12-24).
- **Remains:** every row needs "done" or a dated deferral; the spend gate rows count as deferred but should carry a date or a trigger.
- **Who:** owner; Claude keeps the list current.
- **Earliest close:** 2027-01-12.

## 3. Critical path to submission

1. **Now to 2026-12-28 (owner, about 2 hours):** row 19 (Vercel variable and redeploy);
   row 17 (watch Issues for red-main); row 2 legal values confirmation; row 5 free path (`pg_dump` scheduled and one local restore).
2. **By 2026-12-30 (owner, one sitting):** first TestFlight upload (row 1). This is the single longest dependency; everything in G4, G7,
   G8 and parts of G3, G5, G6 hangs from it. Claude meanwhile: merge #829, read main CI (G1 count starts).
3. **2026-12-29 to 2027-01-05:** moderation live check (G5, row 7); rollback rehearsal (G9); Simulator screenshot pass replacing the
   Chromium placeholders (owner ruling; `docs/ops/simulator-screenshot-pass.md`); demo accounts and review notes drafted.
4. **2027-01-06 to 2027-01-08:** a second build if the first revealed issues; add the two phones as testers; LCP definition and re-measure
   (G3); App Privacy reconciliation table drafted (G6).
5. **2027-01-09 to 2027-01-15:** REAL-PHONE GATE (G8): pass one, P0 fixes (own PRs, bundle impact stated), re-run the failed flows on both
   phones, accessibility checks inside the same flows (G4). Fritz tier and cold-start findings decide the node-budget and tier calls.
6. **2027-01-16 to 2027-01-17:** last client merge; three consecutive green main runs on the final commit chain (G1); final build uploaded.
7. **Week of 2027-01-18 (freeze):** only P0 fixes. Enter App Privacy answers, demo accounts, review notes, screenshots, "Manually release";
   confirm all gate rows. **Submit Friday 2027-01-22.**
8. **Slack:** one week less than the original plan. Zero slack if the first upload slips beyond 2027-01-08 or a device-pass P0 needs a
   server change (Tier C waits for the owner's read).

## 4. Owner list with deadlines

| Row | Owner action | Deadline | If missed |
|---|---|---|---|
| 19 | Legal entity variable in Vercel and redeploy | 2026-12-28 | privacy/terms name differs from seller name (2.3, 5.1.1) |
| 17 | GitHub Watch Issues; paste Render health check path and uptime alert status | 2026-12-28 | outages unseen |
| 2 | Confirm iOS legal values are the production ones | 2026-12-29 | build guard refuses |
| 1 | First TestFlight upload, internal testers | 2026-12-30 (hard stop 2027-01-08) | device pass and a11y slip |
| 12 | Native share sheet compiled? | with row 1 | feature stays flagged off |
| 5 | Free backup path: `pg_dump` scheduled, one local restore | 2027-01-05 | no restorable data at launch |
| 7 | Moderation live check, 14 items, plus mailbox receives mail | 2027-01-05 | guideline 1.2 evidence missing |
| 15 | Reports handled migration: done and verified (#782); nothing left except confirming it | done | n/a |
| 6 | #676 secrets (four) | 2027-01-08 or dated deferral | no synthetic probe; G2 still passes |
| 8 | Set the share wording flag in Vercel (value `c`) | 2027-01-08, or deferral | share text stays legacy |
| 9 | Ghost unlock: answer the warm-up question; the code is merged with its flag off, so this is not a launch blocker | defer to 2027-02-01 | none for v1 |
| 10 | Backup tables drop | defer to 2027-02-01 after one deleted-account check | none |
| 14 | OG art regenerate, only if Puzzle Rush figures change | n/a | none |
| 18 | Daily seed mirror | done | none |
| 3, 4, 11, 16, 5 (paid) | Render plan, S1, staging measurement, paid plans | spend gate: re-decide on 2027-01-25 (post-submit) or when marketing-ready | free-instance sleep and capacity limits apply during review: see risk in section 7 |
| new | Demo accounts for App Review (two, distinct from test accounts) | 2027-01-17 | 2.1 rejection risk |
| new | Review notes, App Privacy answers, age-rating answers, screenshots in App Store Connect | 2027-01-20 | cannot submit |

## 5. App Review guideline checklist (section 2c)

Guideline text was not re-fetched; read the current App Store Review Guidelines before submission (not verified).

| Guideline | Status | Evidence | Open |
|---|---|---|---|
| 4.x design (4.0 login, 4.2 minimum functionality, 4.8 sign in) | likely OK, not verified on device | native Keychain session, haptics, landscape layout; no third-party sign-in exists in code (R7); Play vs Fritz, Learn, private rooms need no account (R6) | gameplay screen recording for review notes (G8 flows); decide how a lone reviewer reaches multiplayer (second demo device, or a Tier C fallback opponent, owner decision) |
| 5.1.1 privacy and account deletion (5.1.1(v)) | code done; not run on production | `client/src/auth/deleteAccount.ts`, Settings Delete account; typed-username confirmation; step-up for deletion added in #819 (Tier C, merged); old match logs anonymise on deletion (#678, #681 applied) | run Delete account once on production with the throwaway account C (G8 flow); confirm cascade of `review_completion_jobs` (applied 2026-12-21) |
| 1.2 user-generated content | partly verified | Report and Block on profiles and in match (`client/src/moderation/PlayerSafetyActions.tsx`, used in `PublicProfileScreen.tsx`); fixed report categories; Terms state no tolerance and a 24-hour aim; reports status migration live | live check (G5), daily reading commitment, on-device check |
| 3.1 payments absent | verified | no purchase, subscription or ad code paths; no StoreKit dependency in `client/package.json`; Terms say there are no purchases or prizes | review notes should state it; Paid Apps agreement not needed |
| 2.1 completeness | open | demo accounts not created; server awake: free Render instance sleeps (deferred to the spend gate); screenshots are placeholders until the simulator pass | G7, G8; wake the server before submission and on review days; free mitigations only: tell the reviewer in the notes to wait up to a minute on first open, an owner pre-review warm-up routine, the existing warm-up env flag, and a free scheduled keep-alive only if the runbook allows it; paid options are deferred by the spend-gate ruling |
| 5.1.2 data use | open | manifest has no tracking and no Coarse Location (#764); PostHog and Sentry IP settings confirmed by the owner; fonts: third-party request wording in the policy | reconcile manifest, policy and answers (G6); confirm the speed beacon purposes |
| 2.3 metadata and 5.1.1 age rating | open | listing must show only what the build offers (no tournaments, guest play, review) | screenshot pass; age-rating answers from the values pack |

## 6. Cut or defer (triage rule)

Under `docs/LAUNCH_V1.md` section 6, none of these is a P0 on current evidence; defer with the date shown.
- Field LCP via the RUM beacon and dashboard (spec only): defer past 1.0, 2027-02-01 (new events need privacy wording changes).
- Tier 2 timing budgets promotion: stay report-only (#818).
- Ghost unlock from Daily Fritz (merged, flag off), the costliest-move card (flag off, needs migration and flags), guest play funnel (flag
  off), onboarding funnel events (flag off), share card wording flag if the owner is busy: all stay off for 1.0.
- Hosted staging, hosted soak, staging measurement, S1, Render Standard, Supabase Pro, paid Sentry: spend gate, owner ruling.
- Synthetic probe #676: deferrable (its absence does not fail the gate if G2 smoke runs nightly).
- The remaining P2 list of the accessibility audit; hide-chrome on short web screens (queue item 16); Journey, tournaments and spectator: OUT.
- Wave 3 engineering lanes (L9 to L12): post-freeze.
- If the device pass finds a Tier C server issue that cannot be fixed with the owner's read in time, cut the feature from scope (OUT list)
  rather than ship it.

## 7. Risks (public statement of properties)

1. The device pass is the only evidence of the iOS app working; it starts after the first upload, which has never been attempted.
2. The free server instance sleeps and has bounded bandwidth, so a reviewer opening the app first may see a slow or failing first load
   (spend-gate decision interacts with guideline 2.1).
3. A single person must act on reports inside the stated 24 hours during launch week.
4. The main CI signal was unread for a day recently; the red-main alert wiring is not confirmed (owner row 17); branch protection is in place.
5. Every merge after the device pass changes the tested artefact; the freeze must be honoured and each P0 fix re-verified on both phones.

## 8. Not verified in this audit

Live production state, the owner's dashboards and settings, App Store Connect state, Apple's current guideline text, the content of
PR #829 beyond its title and check count, the CI conclusions of the merges after `827b7d8f` (coordinator reports green), the iOS bundle's
behaviour on any device, whether `client/.env.ios` values are correct.
