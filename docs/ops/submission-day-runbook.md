# Submission-day runbook: first App Store submission (target Friday 2027-01-22)

Written 2026-12-24 (Tier A, docs only). The one dated, owner-run sequence from the freeze to the day after release. It stitches together
documents that already exist and does not replace them; where this page and a source disagree, the source named in the row wins, and the
disagreement is a bug in this page. Nothing here was run: no Xcode, no App Store Connect, no build, no device, no production endpoint, no
dashboard was touched to write it.

Public repo rules: no password, Apple ID, email address (the support address that is already public on the site is the only exception),
team ID, account ID, certificate or `VITE_*` value belongs in this file, a commit, a PR or an issue. Every private value is a `<TOKEN>`
the owner fills in privately, in App Store Connect only.

## 0. How to read this page

**Owner column.** `OWNER` = only the owner can do it (Apple sign-in, App Store Connect, Xcode signing, dashboards, devices, decisions).
`CLAUDE` = the agent does it from the repo and public read-only GETs. `BOTH` = the agent prepares or verifies, the owner does the click.
Claude cannot sign, archive, upload or type into App Store Connect.

**Evidence labels.**
- **[repo]** read in the file named, at the commit this page was written against (`origin/main` `10a0a80d`, 2026-12-24).
- **[Apple, confirm in App Store Connect]** Apple wording, field lengths, size tables, menu names, review behaviour: from memory or from
  older repo docs, not re-fetched. Check each one against what the screen shows. Where the screen and this page disagree, the screen wins.
- **[unverified]** a claim nobody has checked here; it is listed again in section 14.

**Dates.** Schedule per the owner: first TestFlight upload target 2026-12-30 (hard stop 2027-01-08), code freeze the week of 2027-01-18,
submit Friday 2027-01-22. `docs/LEAD_STATE.md` still carries older dates (device pass 2027-01-11, freeze 2027-01-15); the 2026-12-24
ruling pulled the device pass earlier (`docs/ops/launch-gate-audit-2026-12-24.md` header). Read the dates below as current and the
owner re-dates them if the first upload slips. Zero slack remains if the first upload is later than 2027-01-08 (audit section 3 item 8).

**Sources (all `docs/`):** `ops/app-store-readiness.md`, `ops/testflight-first-build.md`, `ops/app-review-multiplayer-plan.md`,
`ops/app-privacy-crosscheck-2026-12-24.md`, `ops/ios-legal-values-pack.md`, `ops/launch-gate-audit-2026-12-24.md`,
`ops/real-phone-gate-kit.md`, `ops/rollback-rehearsal.md`, `ops/simulator-screenshot-pass.md`, `ops/LAUNCH_DAY_RUNBOOK.md`,
`ops/post-deploy-verification.md`, `ops/app-store-candidate/apple-owner-checklist.md`, `LAUNCH_V1.md`.

## 1. Timeline at a glance (D-day = Friday 2027-01-22)

| Day | Date | What happens | Section |
|---|---|---|---|
| now | 2026-12-24 to 2026-12-30 | First TestFlight upload (owner, one sitting); legal values and Vercel entity name settled | 3 |
| D-24 | 2026-12-29 to 2027-01-05 | Moderation live check, rollback rehearsal, simulator screenshot pass starts, demo accounts drafted | 3, 8, 12 |
| D-14 | Fri 2027-01-08 | **Hard stop for the first TestFlight build.** LCP definition and re-measure; App Privacy reconciliation drafted | 3 |
| D-13 to D-11 | 2027-01-09 to 2027-01-11 | Real-phone gate, pass one (two iPhones, 12 flows, a recording each) | 3 |
| D-10 to D-7 | 2027-01-12 to 2027-01-15 | P0 fixes (own PRs), re-run failed flows on both phones; gate closes 2027-01-15 | 3, 4 |
| D-6, D-5 | Sat 2027-01-16, Sun 2027-01-17 | **Last client merge.** Release commit chosen. Demo accounts A, B, C ready. Final build uploaded | 4, 5, 6 |
| D-4 | Mon 2027-01-18 | **Freeze begins.** P0 fixes only. Main CI green x3 counted on the release commit chain | 4, 5 |
| D-3, D-2 | Tue 2027-01-19, Wed 2027-01-20 | App Store Connect metadata, App Privacy, age rating, screenshots, review notes entered; checked field by field | 7 to 11 |
| D-1 | Thu 2027-01-21 | Fresh-install sign-in for A and B; warm-up rehearsal; final gate read; nothing new merges | 12 |
| **D-day** | **Fri 2027-01-22** | Final checks, **Submit for Review** | 13 |
| D+0 to D+2 | 2027-01-22 to 2027-01-24 | In Review window: owner tends device B, warm-up before each attended block | 12 |
| D+3 to D+7 | 2027-01-25 to 2027-01-29 | Decision handled; on approval the owner picks the release moment; first week of watching; spend gate re-decided 2027-01-25 | 15, 16 |

D-14 is 2027-01-08 and D+7 is 2027-01-29. The sequence is the same if the dates move: every row is relative to the previous gate.

## 2. Gates that must be true before the sections below mean anything

All from `docs/ops/launch-gate-audit-2026-12-24.md` section 1. A red row here stops the submission; it does not get "worked around" in
this runbook.

| Gate | Needs | Owner of the evidence |
|---|---|---|
| G1 main green x3 | section 5 | CLAUDE reads runs |
| G5 moderation live check, 14 items | owner ran it on production, per-item pass or fail written down | OWNER |
| G6 legal, App Privacy and manifest match | section 9 | BOTH |
| G7 TestFlight real-device loop | a build exists and installs | OWNER |
| G8 real-phone gate, 12 flows, two iPhones | `docs/ops/real-phone-gate-kit.md` section 9 (go / no-go) | OWNER runs, CLAUDE keeps the sheet |
| G9 rollback rehearsed | `docs/ops/rollback-rehearsal.md` rehearsal checklist | OWNER executes |
| G10 owner list zero or deferred-dated | `docs/OWNER_ACTIONS.md` | OWNER, CLAUDE keeps it current |

If the real-phone gate has a P0 open on 2027-01-18, the answer is no-go and the submit date moves (go / no-go rule, gate kit section 9).
Do not enter metadata "to be ready" against a build that has not passed.

## 3. T-minus checklist (D-24 to D-14): getting a tested build

| # | Owner | Step | Done when | Source |
|---|---|---|---|---|
| 3.1 | OWNER | Vercel: set the legal entity variable, redeploy; check the live `/privacy` and `/terms` name matches the Apple seller name | live pages show the seller name (CLAUDE verifies by GET afterwards) | `ios-legal-values-pack.md` section 2; OWNER_ACTIONS row 19 |
| 3.2 | OWNER | Confirm `client/.env.ios` holds the production values (names only in the repo: `testflight-first-build.md` section 5a). `VITE_ENABLE_TOURNAMENTS`, `VITE_ENABLE_REVIEW`, `VITE_ENABLE_GUEST_PLAY`, `VITE_ENABLE_QUICKMATCH_FRITZ_OFFER` all `false`; `VITE_RUM_SAMPLE_RATE` unset | `check:ios-preupload` env rows PASS (section 6) | `testflight-first-build.md` 5a, 5b-2 |
| 3.3 | OWNER | First archive, Validate App, upload, two internal testers (`testflight-first-build.md` sections 3 to 6). Paste every `ITMS-` text into the upload log | build shows in TestFlight, installs on both phones | same |
| 3.4 | CLAUDE | Re-run the repo's offline checks against the first build's commit; keep the real-phone result sheet | sheet exists | `real-phone-gate-kit.md` |
| 3.5 | OWNER | Rollback rehearsal (read-only dry run first, then the flag step; optional steps may be "skipped") | evidence note outside the repo | `rollback-rehearsal.md` |
| 3.6 | OWNER | Moderation live check on production with two test accounts that are **not** the App Review demo accounts; confirm the support mailbox receives mail | 14 items each pass or fail | `moderation-live-check.md`, `LAUNCH_V1.md` O7 |
| 3.7 | OWNER | Real-phone gate, pass one: 2027-01-09 to 2027-01-11 | 24 clips, both build screenshots, checker exits 0 | `real-phone-gate-kit.md` |
| 3.8 | BOTH | Each P0 found: fix in its own PR (Tier per files; Tier C waits for the owner's read), bundle impact stated, re-run that flow and any flow touching the changed area on both phones | gate closes by 2027-01-15 | gate kit section 9 |

## 4. Freeze rules: what may still merge

**From Monday 2027-01-18 (and, by the schedule, no client merge after 2027-01-17).** The rule is `CLAUDE.md` "Launch triage rule" and
`LAUNCH_V1.md` section 6: only P0 fixes merge, each its own PR, with the bundle impact stated.

| Change | Merges during the freeze? |
|---|---|
| A P0 fix (crash, data loss, security or privacy fault, broken first run, broken IN flow, failure of an App Review guideline in `LAUNCH_V1.md` section 2c) | Yes: own PR, usual gates, bundle impact stated. It changes the tested artefact: re-run the affected flows on both phones and **restart the main-green count** (section 5) |
| Tier C (ratings, persistence, rules, matchmaking, auth, migrations, Daily Fritz verifier) | Only as a P0, and only after the owner has read it; never auto-merged |
| P1 and P2 | No. P1 is "fixed before submission only if under a day and inside IN scope", which the freeze ends; both go to the roadmap with a line and a date |
| New scope, "while I'm here", polish, refactors, new flags turned on | No |
| `VITE_*` flag flips or any Vercel / Render environment change that alters the shipped build | Treat as a code change: it changes what the build does. Ask first |
| Docs-only PRs that touch nothing under `client/`, `server/`, `packages/`, `supabase/` or `.github/` | **Recommendation, not a ruling:** allowed (they do not deploy and do not change the build), because this runbook, the owner checklist and `LAUNCH_V1.md` must keep moving. The strict reading of "only P0 fixes merge" says no; the coordinator confirms which reading applies. [unverified] |
| Tests-only changes inside `server/` or `client/` | Treat as a deploy: `LAUNCH_DAY_RUNBOOK.md` section 2 says the effect on deploy is unverified |

**Deploy rule that never goes away:** merge anything that deploys the server or client only when production shows
`reviewYield.liveRooms` and `liveRoomsNow` both `0` on `https://racehorse.onrender.com/health`, and never inside the 18:00 to 19:00 or
21:00 to 22:00 Eastern windows (`LAUNCH_DAY_RUNBOOK.md` section 2). A P0 fix during App Review is a server deploy while the owner is
tending device B: coordinate (section 12).

## 5. Final main CI: green x3 evidence (CLAUDE)

**Definition (proposed in the audit, owner to confirm):** three consecutive completed full `CI` runs on `main`, on different commits, none
re-run, none skipped or overridden. Every code merge restarts the count. [`launch-gate-audit` G1]

For this runbook the three runs must cover the **release commit R** (section 6): R itself and the two next commits, or three commits whose
code tree is identical to R. Check identity, do not assume it:

```sh
git -C <REPO> fetch origin main
git -C <REPO> diff --stat <R>..<X> -- client server packages supabase .github
```

An empty diff for each later commit X means a docs-only difference. Record the evidence in the PR or the owner checklist as three lines:

```sh
gh run list --repo ollie2raw/racehorse --branch main --workflow CI --limit 8 --json databaseId,headSha,conclusion,createdAt,event
```

| Line | Commit | Run id | Conclusion | Created | Re-run? |
|---|---|---|---|---|---|
| 1 | `<R>` | `<id>` | success | | no |
| 2 | `<R+1>` | `<id>` | success | | no |
| 3 | `<R+2>` | `<id>` | success | | no |

Also record, from the same read: that the `CI Gate` check is the required check on `main` (branch protection exists per the audit,
[unverified today]), and the latest `Perf Budgets`, `Smoke Test - Production`, `Post-deploy check` and `Production smoke` conclusions.
A failed job is re-run at most once; a second failure is read and explained, not re-run (`CLAUDE.md` definition of done 2). A
quarantined flaky spec does not count as green by being skipped: three quarantined specs at once block feature PRs.

## 6. The release build: clean archive of commit R (OWNER, with CLAUDE on call)

### 6.1 Pick and pin the release commit

1. CLAUDE writes down R as a full 40-character SHA: the last code commit on `main` that is in the build the gate tested (or the P0-fixed
   successor, re-tested). Record it in the upload log (`app-store-candidate/testflight-candidate.md`).
2. **Recommendation:** submit the exact build that passed the real-phone gate. Do not rebuild just because docs merged later. If any code
   changed after the tested build, the tested artefact is not the shipped one: re-run the flows that touch the change (gate kit section 9).
3. R must not be a commit whose CI is red, queued or unread.

### 6.2 Clean checkout, Node 24, `npm ci`

Use a fresh folder, not a worktree that shares `node_modules` (a shared install is exactly what hid the missing share plugin in the dry run).

```sh
git clone https://github.com/ollie2raw/racehorse.git <RELEASE_DIR>
git -C <RELEASE_DIR> checkout --detach <R>
git -C <RELEASE_DIR> status --short          # must print nothing
node --version                               # must start with v24
npm --prefix <RELEASE_DIR> ci
```

**Node version: three sources disagree.** CI uses Node `24` (`.github/workflows/ci.yml`), the owner's runbook for this task says Node 24,
the repo's `.nvmrc` says `20`, and the 2026-12-24 dry run used Node 25.4.0 (`testflight-first-build.md` dry-run table). Use **24** for the
release archive (the version CI runs). The `.nvmrc` value is a docs/tooling inconsistency to correct in a separate Tier A PR, not in the
freeze. [repo]. `npm ci` from a clean clone has **never been run** for this project's iOS path (dry-run "not verified" list).

Copy the git-ignored `client/.env.ios` into `<RELEASE_DIR>/client/` from the owner's private storage. Never commit it, never paste it.

### 6.3 Version and build number rules

| Rule | Detail | Source |
|---|---|---|
| Version | `1.0` (`MARKETING_VERSION`, `CFBundleShortVersionString`). Stays `1.0` for every upload of this first release | `testflight-first-build.md` section 2 |
| Build | integer in `CURRENT_PROJECT_VERSION` / `CFBundleVersion`. **Strictly higher than any earlier upload of 1.0, including failed, expired or deleted ones.** A reused number is rejected [Apple, confirm in App Store Connect] | same |
| Where it is set | Xcode: target App > General > Identity (edits both configurations), or both `CURRENT_PROJECT_VERSION` lines in `client/ios/App/App.xcodeproj/project.pbxproj`. No bump script exists | same |
| Which build is submitted | the one in the upload log marked as having passed the gate; it is selected on the version page in App Store Connect | `apple-owner-checklist.md` F |
| Bump after R | **Recommendation:** reserve the final build number in R itself (a one-line `pbxproj` change in the last client PR, before 2027-01-17). If a later upload needs a higher number, change it in Xcode and commit only those lines. A bump commit under `client/` is a code merge for the count in section 5 unless the owner rules otherwise | [unverified] |
| `DEVELOPMENT_TEAM` | Xcode writes the team into `project.pbxproj` when signing. Do not commit it without the owner's explicit say-so (public repo) | `testflight-first-build.md` section 4 |

### 6.4 Pre-upload checks, in this order

1. **OWNER:** `npm --prefix <RELEASE_DIR>/client run check:ios-preupload`. Read-only, no network. Every line PASS or an explained WARN; any
   FAIL stops. It checks version, build well-formedness, bundle id, `Info.plist`, privacy manifest, no dev configuration, env names set,
   `legalReleaseGuard` and `iosReleaseGuard` would pass. It **cannot** check that the build number is higher than the last upload, signing,
   the Privacy Report, Validate App or the built `dist/` (`testflight-first-build.md` 5b-2). A green run is necessary, not sufficient.
2. **OWNER:** `npm --prefix <RELEASE_DIR>/client run build:ios`. It must exit 0 and end with the sync step.
3. **Cap sync four-plugin check (OWNER, CLAUDE reads the paste).** The `cap sync` output must list **four** plugins: haptics, preferences,
   share, and the Keychain plugin. Then:
   ```sh
   git -C <RELEASE_DIR> diff --stat client/ios/App/CapApp-SPM/Package.swift
   ```
   must print **nothing**. If it shows `CapacitorShare` removed, the install is stale: delete the folder and start again from 6.2. An
   archive made from that file ships without the share plugin, and the build neither fails nor warns (found in the dry run).
4. **OWNER:** `git -C <RELEASE_DIR> status --short` shows only the expected Xcode project edits (build number, and the team entry, which is
   not committed). Anything else: stop and ask.
5. **OWNER:** Xcode, scheme App, destination Any iOS Device (arm64), Release. Product > Archive. Organizer: **Generate Privacy Report** and
   compare with `client/ios/App/App/PrivacyInfo.xcprivacy` (section 9 expects the list in the cross-check). **Validate App** first; copy
   every `ITMS-` text into the upload log; fix errors, never bypass validation. Then Distribute App > upload. [Apple, confirm in App Store Connect]
6. **OWNER:** wait for processing; open TestFlight; install on both phones; confirm the version and build the phones show equal the upload
   log. Record in `~/Documents/Racehorse-Device-Pass/1.0-<build>/` (outside the repo).

## 7. Screenshots (OWNER captures, CLAUDE checks the list)

**Owner decision, recorded:** capture **both** the 6.9in set and the 6.3in pass, and keep capturing the 6.3in set until App Store Connect
proves it will scale the 6.9in set down. The decision stands until the upload screen shows the medium class satisfied by scaling.

| Set | Simulator | Landscape pixels | Role | Status |
|---|---|---|---|---|
| `6.9in` | iPhone 18 Pro Max | 2868 x 1320 | Dynamic Island, large: the primary set (measured 2026-12-20) | needs-owner |
| `6.3in` | iPhone 18 Pro | 2622 x 1206 | Dynamic Island, medium: Apple's page lists "at least one required" for this class [Apple, confirm in App Store Connect]; pixel size not measured | needs-owner |
| `6.5in` / Face ID class | not planned | 2796 x 1290 / 2778 x 1284 | only if App Store Connect asks for it | decide at upload |

The size table is from Apple's published screenshot page as fetched 2026-12-23, only partly verbatim: **confirm in App Store Connect at
upload** (`app-store-readiness.md` section 6). Rules: 1 to 10 screenshots per size; PNG or JPEG; no alpha channel (`sips -g hasAlpha`);
sRGB; no device frame; no rounded corners.

Sequence:
1. Use `docs/ops/simulator-screenshot-pass.md` (shot list section 2, commands section 4, checklist section 6). Capture after the final
   production build installs, signed in as account A, with real history on A (play a Fritz game, Daily Fritz game 1, one Puzzle Rush run first).
2. Output goes to `~/Documents/Racehorse-Store-Shots/<date>/6.9in/` and `.../6.3in/`, **outside the repo**.
3. Run the section 6 checklist of that doc on every image at full size: status bar 9:41, no real name or email, no tournament, Journey,
   review, "coming soon", locked or admin UI, no Delete account, no error toast, no keyboard.
4. **The committed placeholders must not be uploaded.** `docs/ops/app-store-screenshots/6.9in-*.png` are Chromium renders with fixture data;
   Guideline 2.3.3 wants the app in use (`simulator-screenshot-pass.md` section 7). Their removal is a separate Tier A PR, after the real set exists.
5. The listing may claim only what a non-admin reviewer can reach (Guideline 2.3). No screenshot may show a feature that is off in this build.

## 8. App Store Connect: metadata fields (OWNER types, CLAUDE has pre-checked the text)

All limits are **[Apple, confirm in App Store Connect]**. Draft values are from `app-store-readiness.md` section 1; the description block is
in `app-store-candidate/store-listing-final.md` section 2 (each sentence mapped to code in its section 3). Re-read that file on the day: it
is the source, this table is a pointer. Character counts below were taken from the readiness doc and **not re-measured**; paste into
App Store Connect and let it count.

| Field | Value or source | Limit [confirm] | Notes |
|---|---|---|---|
| Name | `Racehorse Dominoes` | 30 | Availability is known only at "New App". If taken, pick another before the build is tied to it |
| Subtitle | `Daily dominoes strategy` | 30 | |
| Promotional text | `A new Daily Fritz set and a new puzzle every day, ranked online matches, and a coached first game. Race to the target score.` | 170 | Editable after approval without a new build [Apple, confirm] |
| Description | `store-listing-final.md` section 2 | 4000 | Claims only what the build offers: no tournaments, guest play, spectating, Journey, game review (unless the build has `VITE_ENABLE_REVIEW=true`, which it does not) |
| Keywords | `puzzle,daily,multiplayer,board game,fritz,ranked,brain,tiles,online,friends,dominos,rush,ghost,learn` | 100 | Comma-separated, no spaces after commas; confirm the count on screen |
| What's New | `First release of Racehorse Dominoes.` | 4000 | |
| Support URL | `https://playracehorse.com/support` | | Mailbox receives mail: owner-confirmed 2026-12-24 (`ios-legal-values-pack.md`) |
| Marketing URL | `https://playracehorse.com` | | |
| Privacy Policy URL | `https://playracehorse.com/privacy` | | In-app copy: `client/src/legal/legalContent.mjs`. Terms URL `https://playracehorse.com/terms` if a field exists |
| Copyright | `<year> <seller name>` | | Must equal the seller name on the Apple account (individual: the personal name; confirmed by the owner 2026-12-24, value not repeated here). Year: the draft says 2026, the release year is 2027: owner picks |
| Primary category | Games > Board | | needs-owner (confirm) |
| Secondary category | Games > Strategy | | needs-owner (confirm) |
| Price | Free, no in-app purchases; price tier = the free tier | | Paid Apps Agreement not needed (no purchases, `LAUNCH_V1.md` R8) |
| Availability (countries) | owner decision | | Default is all; narrowing is an owner choice. [unverified] |
| Age rating | section 10 | | |
| App Privacy | section 9 | | |
| Export compliance | section 11 | | |
| Content rights | section 11 | | |
| Sign-in required, demo account, notes, contact | section 12 | | |
| Version release | section 14 | | |

**Pre-flight (CLAUDE, 2027-01-20, public GETs only):** `https://playracehorse.com`, `/privacy`, `/terms`, `/support` answer 200 and show
the seller name and `support@playracehorse.com`; the `postDeployCheck.mjs` public-pages row passes
(`node client/scripts/postDeployCheck.mjs --expect-sha <R>` when R has deployed).

## 9. App Privacy answers (paste from the cross-check; owner confirms on screen)

Source of truth: `docs/ops/app-privacy-crosscheck-2026-12-24.md` section 3 and `client/ios/App/App/PrivacyInfo.xcprivacy`. Entry question
"Do you or your third-party partners collect data from this app?": **Yes**. For every row: **Linked to the user: Yes; Used for tracking: No.**
Category and purpose names are from memory of Apple's form: **confirm on screen**.

| Apple category > type | Collect | Purposes | Manifest key |
|---|---|---|---|
| Contact Info > Email Address | Yes | App Functionality | `EmailAddress` |
| Identifiers > User ID | Yes | App Functionality, Analytics | `UserID` |
| User Content > Gameplay Content | Yes | App Functionality | `GameplayContent` |
| User Content > Other User Content | Yes | App Functionality | `OtherUserContent` |
| Usage Data > Product Interaction | Yes | Analytics | `ProductInteraction` |
| Diagnostics > Crash Data | Yes | App Functionality | `CrashData` |
| Diagnostics > Performance Data | Yes | App Functionality | `PerformanceData` |
| Diagnostics > Other Diagnostic Data | Yes | App Functionality | `OtherDiagnosticData` |
| Location > Coarse Location | **No** | | not declared |
| Identifiers > Device ID | No | | |
| Everything else | No | | |

Expected "Data Linked to You" preview: Contact Info, Identifiers, User Content, Usage Data, Diagnostics.

**Conditions that make the answers true (re-check on 2027-01-19, not once):**
1. **OWNER:** PostHog "Discard client IP data" is on, GeoIP is paused, Sentry "Prevent Storing of IP Addresses" is on (reported by the owner
   2026-12-23; the repo cannot read these settings). If any is off, the iOS build must use `VITE_LEGAL_POSTHOG_LOCATION=derived` and Coarse
   Location must be declared again in the manifest and here. Never submit with manifest, policy and answers disagreeing.
2. `client/.env.ios` has `VITE_LEGAL_POSTHOG_LOCATION=discarded` (checked by `check:ios-preupload` only as a valid word, not as a true statement).
3. `VITE_ONBOARDING_FUNNEL` is **off** in the store build: the policy sentence for those events does not exist yet (cross-check section 6).
4. Guest play stays off (`VITE_ENABLE_GUEST_PLAY=false`).
5. The Privacy Report from the signed archive (section 6.4 step 5) shows the same list as the table. **Needs-owner, never done yet.**
6. Open copy gaps from the cross-check (G3 IP "in memory" wording, G4 web cookie wording, G6 backups clause) are Tier B policy copy changes.
   If the owner approves them, they must land **before R**, with one new effective date on web and iOS together
   (`VITE_LEGAL_POLICY_EFFECTIVE_DATE`); during the freeze they are not P0 and wait. [unverified whether any is approved]

## 10. Age rating answers

Expected result **4+**; Apple's questionnaire changes yearly and nobody here has seen today's form: read every question on screen
(`ios-legal-values-pack.md` section 3, which has the full table).

| Topic | Answer |
|---|---|
| Violence (cartoon, realistic, graphic), horror, sexual content, nudity, profanity, alcohol, tobacco, drugs, medical | None |
| Simulated gambling, real-money gambling, contests, loot boxes | None (no wagering, stakes, currency, prizes or purchases; ratings and streaks are points; tournaments off) |
| Unrestricted web access | No |
| Messaging or chat between users | No (preset emotes only) |
| **User-generated content** | **No (owner ruling).** The only player-authored text another player sees is a username; Report and Block exist. **Wording risk is the highest of all rows:** if the on-screen question says usernames count, the ruling and the screen disagree. Stop and ask the owner; do not tick Yes or No silently |
| Parental controls, age assurance | None; account minimum is 13 (`VITE_LEGAL_MINIMUM_AGE=13`); confirm 13 matches any age-assurance question |
| Made for Kids | Do not tick |
| Any question added since this was written | read it, answer from the code, ask if unsure |

A 4+ rating with a 13+ account policy is allowed [Apple, confirm in App Store Connect].

## 11. Export compliance and content rights

**Export compliance (encryption).** `ITSAppUsesNonExemptEncryption` is `false` in `client/ios/App/App/Info.plist`, checked by
`check:ios-preupload`. The app uses only the encryption built into iOS (HTTPS/TLS); a SHA-256 hash is used and no custom cryptography
(`testflight-first-build.md` 5c). With the key present App Store Connect should not ask per build. If it asks "Does your app use
encryption?": answer per the standard rule that HTTPS-only is exempt, and confirm the question text on screen. Not a legal opinion.
[Apple, confirm in App Store Connect]

**Content rights.** The question is whether the app contains, shows or accesses third-party content. The listing, screenshots and code
show no third-party content feed. Not verified: the licences for the audio samples, the icon and brand artwork, and the self-hosted fonts
(`docs/ops/fonts-self-hosted.md`). **OWNER confirms** that each is owned or licensed for this use before answering. [unverified]

**Advertising identifier (IDFA).** No ad or attribution SDK, no ATT prompt, `NSPrivacyTracking` false and no tracking domains: answer No
(`app-store-readiness.md` section 2). [Apple, confirm in App Store Connect]

## 12. Review information, demo accounts, notes, contact (OWNER types; placeholders only)

**Rule:** real emails and passwords live in the owner's password manager and are typed into App Store Connect only. Never in this repo, an
issue, a PR, a chat or a screenshot. Full text and the reasoning: `docs/ops/app-review-multiplayer-plan.md` section 3.

| Field | Value |
|---|---|
| Sign-in required | Yes |
| User name | `<DEMO_ACCOUNT_A_EMAIL>` |
| Password | `<DEMO_ACCOUNT_A_PASSWORD>` |
| Contact first / last name | `<OWNER_FIRST_NAME>` `<OWNER_LAST_NAME>` |
| Contact phone | `<OWNER_PHONE>` (answered during the review window) |
| Contact email | `<SUPPORT_CONTACT_EMAIL>` (the support mailbox the public support page names) |
| Attachment | optional: a screen recording of a two-device private-lobby match from the gate, trimmed of any email, notification or real name; confirm allowed types and size in App Store Connect |
| Notes | paste the block in `app-review-multiplayer-plan.md` section 3.2 after replacing the tokens; limit 4,000 [Apple, confirm in App Store Connect]; **re-measure after replacing tokens** |

Account B is **never** entered in App Store Connect and its credentials are never given to Apple.

### 12.1 Accounts and device B

| # | Owner | Step | Due |
|---|---|---|---|
| 12.1.1 | OWNER | Create A (given to review), B (second device, never given out), C (throw-away for the Delete account test) in the production app, 13+, inboxes the owner controls; none is a personal address; none is a moderation test account | 2027-01-17 |
| 12.1.2 | OWNER | Play history on A and B so Home, Social and ratings are not empty; A and B are friends; no report or block exists between them | 2027-01-17 |
| 12.1.3 | OWNER | Prepare device B (`app-review-multiplayer-plan.md` section 2.2): exact build installed, signed in as B, charger, Auto-Lock Never, Low Power Mode off, Do Not Disturb on, stable Wi-Fi, app on the Multiplayer screen | 2027-01-21 |
| 12.1.4 | OWNER | Play one unrated private-lobby game between a real iPhone as A and device B: invite from the lobby, and the room-code fallback | before submit (the gate window) |
| 12.1.5 | OWNER | Fresh-install sign-in for A and B, the day before and on D-day. Do not change A while the app is In Review | 2027-01-21, 2027-01-22 |
| 12.1.6 | OWNER | Test Delete account on C once on production (App Review guideline 5.1.1(v) evidence) | before submit |

### 12.2 Pre-release warm-up of the free-tier server

The game server is a free Render instance that sleeps when idle; a cold wake is claimed to take 30 to 60 seconds (not measured by this
author). A reviewer who meets a sleeping server may read it as a hang (Guideline 2.1). Free mitigations only; no paid option is on the
table (owner ruling 2026-12-24, spend gate; re-decided 2027-01-25 or when marketing-ready).

1. **OWNER:** the UptimeRobot `/ping` monitor stays on, plus the `/healthz` monitor (`LAUNCH_DAY_RUNBOOK.md` section 5). The server's own
   10-minute self-ping cannot wake an instance that is already asleep.
2. **OWNER, 30 minutes before submission and before each attended review block, and again each morning of the window:**
   ```sh
   curl -s -o /dev/null -w '%{http_code} %{time_total}s\n' https://racehorse.onrender.com/healthz
   ```
   Repeat until it answers **200 in under 2 seconds**. These are read-only GETs. Then open the app on device B and load Home, Daily Fritz
   and Multiplayer once. Do not sign in as A for this: keep A's history and any Daily Fritz state as the reviewer will find them.
3. **CLAUDE** can run the same GETs and `node client/scripts/postDeployCheck.mjs`, and read the `Post-deploy check` and `Production
   smoke` results; a green scheduled run does not mean the instance is warm now.
4. `ENABLE_STARTUP_FRITZ_WARMUP` warms the Daily Fritz engine on boot; it does not keep the instance awake and setting it restarts the
   service. Ask first; recommended only if the first Daily Fritz load is slow after a wake.
5. Check Supabase is not paused and `/ready` answers 200.

### 12.3 During the review window

The owner tends device B (decided 2026-12-24): foregrounded on Multiplayer, charger, awake, signed in as B, reachable at the contact
fields, Resolution Center watched. The reviewer path is the **unrated private lobby**; Quick Match is not a reviewer path. No hours are
promised beyond "during the review window". Never block, report or delete A from B. No server deploy (and no Render env save) while the
owner is attending a block unless it is a P0 and `liveRooms` is 0.

## 13. D-day sequence (Friday 2027-01-22), in order

| Step | Owner | Action | Stop if |
|---|---|---|---|
| 13.1 | CLAUDE | Read main CI, `Perf Budgets`, nightly `Production smoke`, `Post-deploy check` for the last 24 hours; confirm no merge since R except those allowed in section 4; write the answer in one line | any red, or an unexplained merge |
| 13.2 | CLAUDE | Public GETs: `/healthz`, `/ready`, `/health` (record `release` and `liveRooms`), `/privacy`, `/terms`, `/support`, the site root | non-200, db not ok |
| 13.3 | OWNER | Warm-up (12.2). `/healthz` 200 in under 2 s | still slow after three tries: wait and retry once more, then ask |
| 13.4 | OWNER | Fresh-install sign-in as A on a clean phone; device B signed in, friends, foregrounded | sign-in fails |
| 13.5 | OWNER | App Store Connect, version page: pick the build from the upload log (version and build match); sections 7 to 12 entered; compare each against this page, field by field | any field you cannot fill truthfully |
| 13.6 | OWNER | Re-read the current App Review Guidelines headings against `LAUNCH_V1.md` section 2c (R1 to R11); text not re-fetched by this author | a guideline now reads differently |
| 13.7 | OWNER | Release option set (section 14); price free; **Add for Review / Submit for Review** | |
| 13.8 | OWNER | Status shows "Waiting for Review"; screenshot it to private storage; tell CLAUDE the time (private; not a public log) | |
| 13.9 | CLAUDE | Record in `docs/LEAD_STATE.md` through the coordinator: submitted, build, date. No credential, no screenshot | |

Do not edit A, the notes, the build or the metadata while the app is In Review unless Apple asks (changing them can restart or void the review) [Apple, confirm].

## 14. Release option

**Recommendation, not a ruling (owner decides):** choose **"Manually release this version"** for 1.0. Reason: approval then does not publish
by itself, so the owner controls the moment, can run the warm-up and the section 16 checks first, and can pause if a P0 appears between
approval and release. This matches the existing candidate checklist (`apple-owner-checklist.md` F) and `LAUNCH_V1.md` O11.

| Option | Effect [Apple, confirm in App Store Connect] | Fit for 1.0 |
|---|---|---|
| Manually release this version | approved build waits until the owner presses release | recommended |
| Automatically release after approval | goes live as soon as approved, possibly at night with no one watching | not recommended for the first release |
| Release on or after a date | scheduled | acceptable only if the owner is awake and the warm-up is scheduled the hour before |
| Phased release over 7 days | applies to **automatic updates after 1.0**, not new downloads, and can be paused; the first release has no phasing | choose it for every update after 1.0; not available as a safety net for 1.0 (`rollback-rehearsal.md` Layer 5) |

Because a shipped iOS binary cannot be rolled back, the **server flags are the safety net** for 1.0 (section 17).

## 15. If Apple rejects or asks for information

**Step 1: read, do not react.** OWNER reads the whole message in the Resolution Center (and the email) before replying. Copy the guideline
numbers and the quoted text into a private note. Tell CLAUDE the guideline number and the reviewer's words, not any credential.

**Step 2: classify (CLAUDE proposes, owner agrees).**

| Message type | Class | Action |
|---|---|---|
| "More information needed" or a question about how to reach a feature (for example multiplayer) | not a defect | Reply in Resolution Center; use the fallback in `app-review-multiplayer-plan.md` section 3.3; join a private room with the reviewer if asked. No code |
| Metadata (screenshots, description claims, keywords, privacy label wording, age rating) | not a code change | Edit in App Store Connect, resubmit. If the description claims something the build lacks, fix the description, never the build |
| Cannot sign in, server did not respond, crash on launch | **P0** (2.1 completeness; `LAUNCH_V1.md` R5, R11) | First check `/healthz` and the demo account; if the server was asleep, warm it and reply with a retry request |
| A guideline in `LAUNCH_V1.md` section 2c fails (1.2 report/block/response, 5.1.1(v) deletion, 5.1.2 privacy mismatch, 4.2 minimum functionality, 3.1/5.3 payments or gambling, 2.3 metadata) | **P0** | Fix with the smallest change, own PR, bundle impact stated, no added scope; new build number; re-verify on both phones |
| A request that adds scope (guest play, Sign in with Apple, a Quick Match fallback opponent) | **not P0 by default** | Ask the owner. A fallback opponent for review builds is a Tier C change (ratings and matchmaking) and changes the tested artefact: separate PR, its own two-device pass, owner reads it (`app-review-multiplayer-plan.md` section 5, item 6) |
| Privacy manifest or `ITMS-` warning on upload | P0 for the build | Compare the Privacy Report; do not remove a declaration to silence a warning (`testflight-first-build.md` common errors) |

If a fix needs more than two days and is not P0, cut the feature: move it to the OUT list (`LAUNCH_V1.md` section 6 item 3).

**Step 3: reply.** One reply per rejection, polite, specific, no promise that is not true. Template (placeholders only):

```
Hello, and thank you for the review.

Regarding <GUIDELINE NUMBER AND TITLE FROM THE MESSAGE>:
<One or two sentences stating what is true, citing the screen or setting, for example: "Account deletion is in Settings > Delete account;
type the username to confirm.">

<If a build changed:> We have uploaded build <BUILD NUMBER> for version 1.0, which <one sentence on what changed>.
<If metadata changed:> We have updated <FIELD> in App Store Connect.
<If information is needed:> To reach multiplayer, <steps from the review notes>. We are available at <SUPPORT_CONTACT_EMAIL> and will join a
private room with you right away.

Thank you,
<OWNER_FIRST_NAME>
```

The public repo, a PR or a commit never describes a gap in terms that help someone exploit it: describe the guideline and the fix, not the
mechanism. Keep the real reviewer text in private notes.

**Step 4: the fix path during or after freeze.** P0 only; each its own PR; the main-green count restarts (section 5); the changed area is
re-run on both phones; upload a higher build number than every earlier one; re-enter nothing that did not change; resubmit. Budget one
rejection round (`LAUNCH_V1.md` section 4); first response is typically 1 to 2 days [Apple, unverified]. After a decision, rotate A's password
if it is shared anywhere (`app-review-multiplayer-plan.md` section 4.2).

## 16. Release day: what to watch (after approval, when the owner presses release)

Do the **health checks once per batch** rule: once, on the last step of the batch, then the watch list.

| When | Owner | Check |
|---|---|---|
| Before pressing release | OWNER | Warm-up (12.2); `/healthz` 200 fast; `/health` shows `liveRooms`; the server is not in a 18:00 to 19:00 or 21:00 to 22:00 Eastern window |
| Press release | OWNER | "Release this version" [Apple, confirm]. Note the time privately |
| Within minutes | CLAUDE | `node client/scripts/postDeployCheck.mjs --expect-sha <R>` (or `--expect-server-sha`); read `/healthz`, `/ready`, `/health`, the public daily endpoints; report PASS or FAIL rows in one table |
| Within minutes | OWNER | Trigger **`Post-deploy check`** on demand: GitHub > Actions > `Post-deploy check` > Run workflow (the workflow also runs every 6 hours; it needs no secret and cannot block a merge) |
| Hourly, day 1 | OWNER | Sentry Issues: anything new at error level (free plan: 5,000 errors a month, about 160 a day, events past the quota are dropped; `docs/ops/sentry-alerting-setup.md`). UptimeRobot `/healthz` and `/ping` green |
| Hourly, day 1 | OWNER | Render: memory (the Free plan is 512 MiB: act above 80%, `LAUNCH_DAY_RUNBOOK.md` section 4), CPU, Events, Logs. Lag was seen at about 4 live human matches on the Free plan: if lag reports arrive, that is the first suspect |
| Hourly, day 1 | OWNER | Supabase notifications and usage; project not paused |
| Twice daily, week 1 | OWNER | **Support mailbox** read; reply inside the stated aim (`support@playracehorse.com`) |
| **Daily, week 1** | OWNER | **Read `user_reports`** (the 24-hour aim is a promise; owner-run SQL or dashboard, `moderation-live-check.md`; Claude never reads production). Act on each report inside 24 hours. Also confirm the Sentry "New player report" rule exists (still open per `LAUNCH_DAY_RUNBOOK.md` section 5) |
| Daily, week 1 | CLAUDE | Read main CI, nightly `Production smoke`, `Post-deploy check`; report only changes |
| Daily, week 1 | OWNER | App Store Connect: crashes and feedback in TestFlight / App Analytics [Apple, confirm]; ratings and reviews |
| 2027-01-25 | OWNER | Spend gate re-decision (Render plan, paid Sentry, Supabase plan) with the first real numbers |

Do not run SQL, change plans or pay for anything in the middle of the night. Anything not in the rollback table goes to the coordinator in
the morning (`LAUNCH_DAY_RUNBOOK.md` section 5).

## 17. Rollback and kill switches (pointer)

Do not improvise a rollback from this page: use `docs/ops/rollback-rehearsal.md` (layers, rehearsal script, evidence) and
`docs/ops/LAUNCH_DAY_RUNBOOK.md` sections 1 and 3 (every switch, every undo). In order of preference:

1. **A server flag** on Render (one restart; works for web and iOS alike). Examples for this launch: `REVIEW_SWEEP_ENABLED=false`,
   `DAILY_FRITZ_NEWCOMER_RAMP=false` before any migration rollback, `GHOST_UNLOCK_DAILY_FRITZ` unset. Read the table in
   `rollback-rehearsal.md` Layer 3 for the rest.
2. Promote the previous Vercel deployment / roll back the Render deploy: **at `liveRooms` 0** unless the server is already down.
3. Forward fix through a PR.
4. Database rollback only with the owner; all SQL is owner-run.
5. **iOS (Layer 5):** a shipped binary cannot be rolled back and a web rollback does not change the app (it bundles `dist/`). Choices are
   server flags, a new build with the surface disabled (new review), a request for expedited review for a critical fix (not guaranteed),
   or "Remove from Sale" (installed copies stay) [Apple, confirm in App Store Connect]. For 1.0 there is no phased release.

After any rollback: `node client/scripts/postDeployCheck.mjs --expect-sha <commit you rolled back TO>`.

## 18. Not verified in this document

- Anything in App Store Connect, Xcode, TestFlight, Apple's questionnaire wording, field limits, screenshot size tables, review time,
  Resolution Center behaviour, release and phased-release behaviour, and the guideline texts (all **[Apple, confirm in App Store Connect]**).
- That `npm ci` from a clean clone, `check:ios-preupload` against the owner's real `client/.env.ios`, `build:ios` with real keys, a signed
  archive, Validate App and an upload work. None has ever run (dry run used dummy keys and an unsigned archive).
- The Node version for the archive: `.nvmrc` says 20, CI says 24, the dry run used 25.4.0.
- That `CI Gate` is the required check on `main` today, and the `CI` workflow name used in section 5's `gh` command.
- That the bundle ratchet passes on the release commit, and the iOS-mode build difference (growth reported in the dry run) has a known cause.
- The values in `client/.env.ios`, the PostHog and Sentry dashboard settings, the Supabase and Render state, the free-instance wake time.
- That the review-notes block, the listing text and the screenshots are final: every file named is a draft until the owner approves it.
- That docs-only merges are allowed during the freeze (section 4) and that a build-number bump commit does not restart the main-green count.
- That a two-device private-lobby match works between an iPhone and device B, that the invite card appears on B, and cross-client pairing.
- Content rights for audio, icon and fonts.

## Owner decisions this page needs (at most three)

1. **Freeze reading for docs-only and build-number commits (section 4, 6.3):** allow docs-only PRs and a one-line build-number change during
   the freeze without restarting the green count, or apply "only P0 fixes merge" strictly.
2. **Release option (section 14):** manual release (recommended) or another choice.
3. **Content rights and the user-generated-content answer (sections 10, 11):** confirm audio, icon and font rights, and confirm "No" for
   user-generated content stands if the screen's wording counts usernames.
