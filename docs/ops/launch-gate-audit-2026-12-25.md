# Launch gate audit, 2026-12-25

Tier A (docs only). Refresh of [launch-gate-audit-2026-12-24.md](launch-gate-audit-2026-12-24.md) (#832). Written against `origin/main`
`40f4bb5a` (#874). Read-only: nothing was run against production, no device was touched, no SQL was run, no dashboard was opened.
Sources: `docs/LAUNCH_V1.md`, `docs/LEAD_STATE.md` (read only), `docs/OWNER_ACTIONS.md`, `docs/ops/*` named per row, `gh pr list` and
`gh run list` (conclusions and ids only). Status words: **done**, **in progress**, **not started**, **blocked on owner**. Anything not
checked is marked **not verified**.

Dates: code freeze the week of 2027-01-18, submit Friday 2027-01-22, first TestFlight upload target 2026-12-30, hard stop 2027-01-08.
`LEAD_STATE.md` still carries a few older dates in prose; this page uses the dates above.

## 1. Summary: what moved since 2026-12-24

| # | Gate item | 12-24 | Now (12-25) | Moved because | Earliest close |
|---|---|---|---|---|---|
| G1 | Main green x3 | in progress | **provisionally met** (four consecutive completed greens); final count restarts at the last code merge | main repaired by #857 #858 #859, flake fixes #850 #853 #854 #856 | 2026-12-26 provisional; 2027-01-17 final |
| G2 | Prod smoke, full loop | in progress | in progress, **account-free loop done** (#830); guest-game loop not built; signed-in loop stays in held #676 | #830 merged | 2026-12-28 (decision on scope) |
| G3 | LCP locked | in progress | in progress; definition and device-measurement method written, nothing measured on a phone | `lcp-device-measurement.md` | 2027-01-08 |
| G4 | Accessibility device pass | in progress | in progress; owner checklist written; two code fixes merged (#851 motion gate, #852 score announcements); device part not started | `a11y-device-pass.md` | 2027-01-14 |
| G5 | Moderation live check | blocked on owner | blocked on owner; runbook keyed by guideline requirement merged (#829 earlier); the live-check script PR is not on `origin/main` | docs only | 2027-01-05 |
| G6 | Legal / App Privacy match | in progress | in progress; code-versus-policy-versus-manifest cross-check written, answers drafted (#875 open); #844 wording held; Vercel legal-name still open | cross-check, #875 | 2027-01-12 |
| G7 | TestFlight real-device loop | blocked on owner | blocked on owner; **two dry runs now prove an unsigned Release archive** with the real names and four plugins; signing, validate, upload never run | dry-run 2 evidence, preupload check | 2026-12-30 target, 2027-01-08 hard stop |
| G8 | REAL-PHONE GATE | not started | not started; kit written (run sheet, smoke, choreography) | `real-phone-gate-kit.md` | 2027-01-15 |
| G9 | Rollback rehearsed | in progress | in progress; runbook extended with the new flags; rehearsal still not run | `rollback-rehearsal.md` | 2027-01-07 |
| G10 | Owner list zero or deferred-dated | in progress | in progress; every row dated below (section 4) | this page | 2027-01-12 |

Net: no gate item closed in 24 hours, because every remaining close needs a signed build or an owner dashboard. Claude-side preparation is
essentially complete; the schedule is now a function of the first upload.

## 2. Per-item audit

### G1 Main green x3
- **Status:** provisionally met; final close only after the last code merge.
- **Evidence (computed from completed `CI` runs on `main`, attempt 1, no re-run):** push runs `51828943566` (`281fb2c3`, #865), `51829323471`
  (`9c3c7c6a`, #867), `51837436768` (`c88b7625`, #870), `51837494232` (`0661faab`, #862) all completed **success**, four different commits. The
  scheduled nightly `51779260792` (`e7acc943`) also succeeded. Before them: `51822704302` (`fd9bf94c`, the #868 revert) completed
  **failure** in `Server tests (shard 4/4)` (the log shows an injected-failure style persistence test; root cause **not read to the end**, not
  re-run, the next four runs are green on later commits, so a flake is the likely reading, **not verified**). Earlier red runs on 2026-12-24
  were the causes fixed by #857 #858 #859. Four newer runs (`40f4bb5a` and three siblings, 20:33 UTC) were still queued when read.
  `Perf Budgets`, `Smoke Test - Production` (success on every recent main commit) and the red-main alert (skipped, so no alert fired) are fine.
  Branch protection (ruleset, `CI Gate` required) is unchanged and verified earlier.
- **Rule:** the proposed definition (three consecutive completed full runs, different commits, no re-run) is met by the four runs above.
  #874 is a lockfile bump (Tier B); by the 2026-12-24 ruling only docs-only and build-number commits may merge without resetting the count, so
  the count formally restarts at the first code merge after `0661faab` and must be re-read after the last one (#866 home variant A, #844 privacy
  copy, any device-pass P0 fix).
- **Claude vs owner:** Claude reads runs; owner confirms the definition once.
- **Effort:** 15 minutes per batch.
- **Earliest close:** 2026-12-26 provisional (if the four queued runs are green); **final 2027-01-17** on the last code commit.
- **Risk:** a failure at `fd9bf94c` with no named cause is the kind of intermittent signal the quarantine rule says to explain, not re-run.

### G2 Prod smoke, full loop
- **Status:** in progress (partly done).
- **Evidence:** #830 merged: account-free smoke from a GitHub runner, every row PASS in the run recorded in `LEAD_STATE.md`; the nightly
  `Production smoke` and `Smoke Test - Production` succeeded on every main commit read. #676 (synthetic signed-in probe) is open and held for four
  owner secrets (OWNER_ACTIONS row 6).
- **Remains:** decide "full loop" for v1: account-free smoke plus the real-phone gate's signed-in flows (recommended; #676 stays deferrable and dated),
  or build a guest-game loop (documented gap, not recommended pre-freeze).
- **Who:** owner decides; Claude records. **Effort:** 30 minutes. **Earliest close:** 2026-12-28 for the decision; #676 by 2027-01-08 or a dated deferral.
- **Risk:** a smoke that tolerates failure hides outages; a synthetic account must be kept out of the rating pool (not verified).

### G3 LCP locked
- **Status:** in progress. **Evidence:** `docs/ops/lcp-device-measurement.md` proposes the definition: lab figure (about 4.05 to 4.10 s throttled, from
  `docs/perf-budget.md`) plus the enforced byte budget plus one device number as an observation. No LCP time is enforced anywhere; only bytes
  and file counts are. Dry-run 2 shows the iOS-mode build carries an extra PostHog chunk of about 270 kB when real keys are present (see G7), so the
  iOS bundle is larger than the web budget family; whether that moves on-device LCP is **not verified** (the app serves from its bundle, not over the network).
- **Remains:** owner confirms the definition; Claude re-measures once after the last perf-affecting merge; owner records one device number during the
  device pass (Safari Web Inspector method; whether a TestFlight build is inspectable is **not verified**).
- **Who:** both. **Effort:** half a day Claude, 20 minutes owner. **Earliest close:** 2027-01-08 for the definition and lab re-measure; device number with G8.

### G4 Accessibility device pass
- **Status:** in progress (code), not started (device). **Evidence:** #787 earlier; since 12-24 #851 (JS-driven tile motion respects Reduce Motion), #852
  (one polite live region for final score changes), #861 (multiplayer score toast and win confetti honour Reduce Motion); owner checklist
  `docs/ops/a11y-device-pass.md` (VoiceOver table, Dynamic Type, Switch Control, Reduce Motion; about 2 hours; "playable by VoiceOver" is explicitly **not** a v1 claim).
- **Remains:** run the checklist on both phones inside the G8 pass; Claude triages, fixes P0 only, lists the P2 rows dated.
- **Who:** owner (phones), Claude (triage). **Effort:** 2 hours owner, half a day Claude. **Earliest close:** 2027-01-14.
- **Risk:** every spoken string above is a code-read expectation; nothing was heard on a device.

### G5 Moderation live check
- **Status:** blocked on owner. **Evidence:** `docs/ops/moderation-live-check.md` (requirement-keyed index, filter test, contact consistency, evidence) and
  `docs/ops/moderation-verification-pack.md` (14 items); production migration for handled status applied and verified earlier. A helper script for the
  check was said to be in flight; **no such PR is open or merged on `origin/main` at this commit** (not verified elsewhere).
- **Remains:** owner runs the 14 items with two throwaway accounts (not the App Review accounts), confirms the support mailbox receives mail, and commits a
  named daily reading of `user_reports` through launch week (the 24-hour aim is a promise).
- **Who:** owner. **Effort:** 1.5 hours owner, 1 hour Claude to record. **Earliest close:** 2027-01-05 (can run on the device-pass phones).
- **Risk:** the live check writes production rows; a one-person 24-hour response.

### G6 Legal and App Privacy match
- **Status:** in progress. **Evidence:** `docs/ops/app-privacy-crosscheck-2026-12-24.md` found the manifest, policy and drafted answers agree on every collected
  data type, with five bookkeeping items (Coarse Location wording, funnel sentence, IP wording in server logs, cookie wording, PostHog person record on
  deletion); dry-run 2 reports the packaged manifest declares eight collected types, none for tracking, no location. #875 (paste-ready App Store
  Connect text pack) is open and ready. #844 (policy wording matches the code) is held by ruling until the Vercel legal-name fix, with the effective
  date equal to the ship date in Vercel and `client/.env.ios`.
- **Remains:** owner row 19 in Vercel (legal-entity value; check for a Build Command override if the live page does not change); merge #844 after that;
  set the same effective date in Vercel and `client/.env.ios`; Claude verifies live pages by GET and rebuilds the reconciliation table against the final build;
  owner types the App Privacy answers from #875.
- **Who:** both. **Effort:** Claude 3 hours, owner 1 hour. **Earliest close:** 2027-01-12 (answers are final only against the build that goes to review).
- **Risk:** the effective date and legal values are build-time; a redeploy and a rebuild are both needed on any change, and they must match.

### G7 TestFlight real-device loop
- **Status:** blocked on owner. **Evidence:** dry run 1 (`ios-build-dry-run-2026-12-23.md`) and dry-run 2 (`testflight-first-build.md`, 2026-12-25, clean clone of
  `0661faab`): `npm ci`, `check:ios-preupload` 24 of 24 PASS, `build:ios` exit 0, `cap sync` listed four plugins, **unsigned Release archive succeeded**,
  packaged `Info.plist` and privacy manifest as expected (landscape only, minimum iOS 16.4, no tracking, eight data types), no dev or LAN URLs by pattern search. Node 24 is now
  installed on the build Mac (a Node 24 build is **not verified** yet). `ios-bundle-growth-check-2026-12-24.md` is amended: a real-keys iOS build legitimately
  carries a roughly 270 kB PostHog chunk; the "stop if a `module` chunk appears" advice is retired. Simulator screenshot pass kit exists
  (`simulator-screenshot-pass.md`); nothing captured yet.
- **Remains (all owner):** Xcode signing and team, App Store Connect record, Validate App, upload, internal testers, first processing; paste back any `ITMS-` text;
  report whether the native share sheet compiled (row 12). Never proven: signing, Validate, Distribute, TestFlight processing, launch of the app on any device.
- **Who:** owner (Claude on call). **Effort:** 3 to 6 hours in one sitting. **Earliest close:** 2026-12-30 target; 2027-01-08 hard stop.
- **Risk:** this is still the single longest dependency; the first signed archive may surface one to three days of surprises.

### G8 REAL-PHONE GATE
- **Status:** not started. **Evidence:** `docs/ops/real-phone-gate-kit.md` (setup table, 10-minute smoke, two-phone choreography, defect template),
  `docs/DEVICE_PASS.md`, `docs/ops/app-store-candidate/device-matrix.md`; the WebKit preflight runs nightly in CI.
- **Remains:** two phones (one Dynamic Island, one older with iOS 16.4 or later), two test accounts plus a throwaway third, the build; twelve flows with a recording each per phone; fixes
  and re-runs of failed flows on both phones. **Who:** owner runs, Claude fixes P0 and keeps the sheet. **Effort:** 1 to 2 owner days plus one fix cycle of 2 to 3 days; budget two rounds.
- **Earliest close:** 2027-01-15 if the build exists by 2027-01-08 (zero slack beyond that). Every P0 fix is a code merge and reopens G1.

### G9 Rollback rehearsed
- **Status:** in progress. **Evidence:** `docs/ops/rollback-rehearsal.md`: four layers (flag, Vercel promote, Render rollback, forward fix, database), a flag table now covering the integrity,
  Puzzle Rush, presence, admin and deletion modes added since 12-24, post-deploy check commands. The doc states nothing in it has been run against production.
- **Remains:** owner rehearses a Vercel promote, a Render rollback (at `liveRooms` 0) and one flag flip, and pastes timings; Claude records and corrects the runbook.
  The hosted-staging steps stay behind the spend gate. **Who:** owner executes. **Effort:** 1 hour each. **Earliest close:** 2027-01-07.
- **Risk:** iOS binaries cannot be rolled back, so the flag layer is the iOS rollback; a rehearsal costs a short reconnect burst if not done at `liveRooms` 0.

### G10 Owner list zero or deferred-dated
- **Status:** in progress. See section 4: every row has an action date or a deferral date. **Earliest close:** 2027-01-12.

## 3. Owner-only critical path with dates

Claude cannot sign, upload, enter App Store Connect, touch Vercel, Render or Supabase settings, or run the phones. The order below is the
dependency order; dates are the latest that keep the 2027-01-22 submission.

| # | When (latest) | Owner action | Unblocks |
|---|---|---|---|
| 1 | 2026-12-26 | Confirm "main green x3" and "LCP locked" definitions (sections G1, G3) in one line each | G1, G3 close criteria |
| 2 | 2026-12-28 | Vercel: legal-entity variable to the seller name and redeploy (OWNER_ACTIONS row 19); check for a Build Command override if the page does not change | G6; #844; first build values |
| 3 | 2026-12-28 | Set the legal effective date to the intended ship date in Vercel and in `client/.env.ios` (same value, same release); then Claude merges #844 | G6 |
| 4 | 2026-12-30 (hard stop 2027-01-08) | **First TestFlight upload** (row 1): signing, App Store Connect record, Validate App, upload, two internal testers; paste back `ITMS-` text and the share-sheet result | G4, G7, G8, parts of G3, G5, G6 |
| 5 | 2026-12-30 | Create demo accounts A and B and make them **friends** (the server rejects non-friend invites); keep them separate from the test accounts; credentials stay in a password manager | App Review notes, 2.1 |
| 6 | by 2027-01-05 | Moderation live check, 14 items, plus mailbox test; commit to a daily reading of `user_reports` (G5) | G5, guideline 1.2 |
| 7 | by 2027-01-07 | Rollback rehearsal: Vercel promote, Render rollback at `liveRooms` 0, one flag flip (G9) | G9 |
| 8 | 2026-12-31 to 2027-01-05 | Simulator screenshot pass with the capture script; replace the Chromium placeholders | listing, 2.3 |
| 9 | 2027-01-09 to 2027-01-15 | Two-iPhone real-phone gate with accessibility and LCP device number (G8, G4, G3) | G8, G4, G3 |
| 10 | by 2027-01-08 | Set `ADMIN_STEPUP_SECRET` (32+ characters, server-only) in Render **only if** admin step-up is to move from observe to enforce; spectator mode is OUT of v1, so the two-device spectate check is **not** launch-blocking: defer to 2027-02-01 | none for v1 |
| 11 | from the first upload | Sentry: watch new issues daily after each build and after the first public day (alerts reach the owner mailbox; reachability is row 17) | launch week safety |
| 12 | by 2027-01-17 | Final build uploaded; App Store Connect fields entered from #875 (listing text, review notes, App Privacy answers, age rating, screenshots, "Manually release") | submission |
| 13 | Fri 2027-01-22 | Submit | |

Other open owner rows with dates in section 4.

## 4. Owner list with deadlines

| Row | Action | Deadline | If missed |
|---|---|---|---|
| 19 | Vercel legal-entity variable and redeploy | 2026-12-28 | policy name differs from seller name (2.3, 5.1.1); #844 stays held |
| 2 | Confirm iOS legal values are the production ones | 2026-12-29 | build guard refuses |
| 17 | GitHub Watch Issues; paste Render health check path and uptime alert status | 2026-12-28 | outages unseen |
| 1 | First TestFlight upload | 2026-12-30 (hard stop 2027-01-08) | device pass and a11y slip |
| 12 | Native share sheet compiled? | with row 1 | feature stays flagged off |
| 5 | Free backup path (`pg_dump` scheduled, one local restore) | 2027-01-05 | no restorable data at launch |
| 7 | Moderation live check and mailbox | 2027-01-05 | guideline 1.2 evidence missing |
| 6 | #676 secrets | 2027-01-08 or dated deferral | no synthetic probe; G2 still closes |
| 8 | Set `VITE_DAILY_FRITZ_SHARE_CARD=c` in Vercel | 2027-01-08 or deferral | share text stays legacy |
| new | Demo accounts A and B, friends | 2026-12-30 | 2.1 risk |
| new | App Store Connect fields from #875 | 2027-01-20 | cannot submit |
| 9, 10, 14 | Ghost unlock question; backup-table drops; OG art | defer to 2027-02-01 | none for v1 |
| 15, 18 | Reports status migration; daily seed mirror | done | n/a |
| 3, 4, 11, 16 and paid 5 | Spend gate | re-decide 2027-01-25 or when marketing-ready | free-instance limits apply during review |

## 5. App Review guideline checklist (section 2c)

Guideline text was not re-fetched (not verified); read the current guidelines before submitting.

| Guideline | Status now | What moved since 12-24 | Open |
|---|---|---|---|
| 4.x design (4.0, 4.2, 4.8) | likely OK, not verified on device | native Keychain session in the unsigned archive; no third-party sign-in | gameplay recording from G8 |
| 5.1.1 privacy and account deletion | code done; not run on production | cross-check found no collected type missing from the manifest | run Delete account once on the throwaway account in G8; PostHog person record is disclosed, App Review may ask |
| 1.2 user-generated content | partly verified | live-check index by requirement written | live check (G5), daily reading commitment, on-device check |
| 3.1 payments absent | verified | none | state it in the review notes |
| 2.1 completeness | open | reviewer plan: unrated private lobby only, second demo device kept awake by the owner, demo accounts friends | demo accounts, server awake on review days, screenshots by simulator pass |
| 5.1.2 data use | open, narrowing | manifest has eight types, none for tracking; answers drafted in #875 | reconcile against the final build; funnel flag stays off until the policy sentence ships |
| 2.3 metadata and 5.1.1 age rating | open | final text pack in #875; age-rating answers in the values pack | simulator screenshots; listing shows only what the build offers |

## 6. CUT or DEFER (triage rule)

Added to the queue since 12-24 that is **not** launch scope; none is a P0 on current evidence. Dated, not started before the freeze.

| Item | Class | Decision |
|---|---|---|
| Home B moves (guided line below the cards, wider Fritz card) | P2 | defer to after submission; variant A (#866) is the only Home change before the freeze |
| Home heading tokens adoption | P2 | defer to 2027-02-01 |
| Further tokenisation beyond #870 | P2 | defer |
| Flake follow-ups (root cause of the `fd9bf94c` server shard failure, naming the 10,000 ms advance, `chromium-mobile-visual`) | P2 | one line each in the roadmap; investigate only if the failure recurs |
| npm audit dev-only items (vite, cross-spawn, parse5, tar and the moderate list) | P2 | defer to 2027-02-01; the one runtime item (transitive `es-toolkit`) is fixed by #874 |
| Hide chrome on short web screens; six-pip layout (reverted by owner order) | OUT / P2 | not before freeze; show candidate crops to the owner first |
| Field LCP, RUM beacon v2, Tier 2 timing budgets | post-launch | 2027-02-01 |
| Wave 3 session-store build, bot-heuristics package, asset diet | post-first-review | design only |
| Ghost unlock, costliest-move card, guest funnel, onboarding funnel, share wording flag | flags OFF | stay off for 1.0 |
| Spectator two-device check and `ADMIN_STEPUP_SECRET` enforce | OUT of v1 | 2027-02-01 |
| Hosted staging, hosted soak, S1, Render Standard, Supabase Pro, paid Sentry | spend gate | re-decide 2027-01-25 |

If a device-pass finding is a Tier C server issue that cannot be fixed with the owner's read in time, cut the feature to the OUT list rather than ship it.

## 7. Risks (properties, no detail)

1. No code from this repo has run on a physical iPhone; the first signed archive, validation and TestFlight processing are untried, and the schedule has no slack after 2027-01-08.
2. Every merge after the real-phone gate changes the tested artefact; the freeze rule and a re-run of the failed flow on both phones are the only controls.
3. Review depends on one owner-tended second device and friend-linked demo accounts being available on review days.
4. The free server instance can be slow to wake and has bounded bandwidth, which interacts with guideline 2.1 on first open.
5. A single person must act on reports within the stated 24-hour aim during launch week.
6. Build-time legal values (entity name, effective date) must match across Vercel, the iOS build and the live pages, and a mismatch is an App Review issue.
7. An unexplained red main run (`fd9bf94c`) and queue backlogs mean the green count can only be trusted by reading completed runs after each batch.
8. The iOS-mode bundle is larger than the web budget family; on-device load time is unmeasured.

## 8. Not verified in this audit

Live production, Vercel, Render, Supabase, Sentry and App Store Connect state; the result of the four queued main runs at `40f4bb5a`; the root cause of
the red run at `fd9bf94c`; whether #875 is final or its CI result; Apple's current guideline and size text; any iOS behaviour on a device; a build under
Node 24; whether the owner's `client/.env.ios` values are the final production ones; the content of the moderation helper script (not on `main`).
