# Device pass: two iPhones via TestFlight

Written 2026-12-20 against `origin/main`. Purpose: the exact steps for the owner to decide whether v1 can ship (`docs/LAUNCH_V1.md:94`, task
O10; `docs/LAUNCH_STATUS.md:118`). Every claim cites `file:line`; "not found in the repo" means a search found nothing. No password, key or
personal detail is written here.

**Read this first.**
- Updated 2027-01-01: builds 1.0 (1) to (3) have been on the owner's iPhone from TestFlight (owner-reported); **no flow below has a recorded PASS**.
- **TestFlight builds exist** (1.0 (4) is archived from `cc6a79cb`, not uploaded yet: `docs/ops/oliver-1.0-4.md`). Section 5 is the 2026-12-20
  prerequisite list; many of its "missing" rows are done since. Current state: `docs/OWNER_ACTIONS.md`.
- A flow marked "code-read" below has never been seen working on a device.

Companions, to be used as the recording sheets: `docs/ops/app-store-candidate/device-matrix.md` (29 PASS/FAIL rows),
`docs/ops/app-store-candidate/testflight-qa-checklist.md`, `docs/ops/app-store-candidate/production-test-accounts.md` (14-item moderation
check), `docs/ios-device-checklist.md` (audio, lifecycle, feel).

## LAUNCH GATE (owner ruling 2026-12-24)
**No launch until all 12 flows below pass on two iPhones, each with a screen recording.** The pass is pulled earlier than the original 2027-01-11 date as soon as a TestFlight build exists. It is a gate row in the launch gate table in `docs/LEAD_STATE.md`.
- **Evidence:** one screen recording per flow per phone (iOS Control Centre screen recording, with the touch indicator on if available). Name files `flow-<number>-<phone A|B>-<YYYY-MM-DD>.mov`.
- **Where they live:** outside the repo (the repo is public). Suggested: `~/Documents/Racehorse-Device-Pass/<build number>/`. Do not commit recordings, screenshots of real accounts, or account names.
- **Housekeeping checklist** (folders, naming, before-recording and per-flow ticks, trimming before sharing): `docs/ops/testflight-first-build.md` section 9. Run `npm --prefix client run check:ios-preupload` before every archive.
- **Result sheet:** fill the PASS/FAIL table in `docs/ops/app-store-candidate/device-matrix.md`; a flow passes only when both phones pass it. A failure becomes a P0 per the triage rule in `docs/LAUNCH_V1.md` (section 6) and needs a re-run of that flow on both phones after the fix.
- **Also validate on the device:** Fritz tier personality (Rookie to Master feel) and move times at Master; this feeds the Fritz tuning ruling (target bands Rookie 20-25, Standard 45-50, Elite 65-70, Master 78-85 percent).

---

## 1. What to install

| Item | Value | Source |
|---|---|---|
| App | Racehorse Dominoes; home-screen label `Racehorse` | `docs/ops/app-store-candidate/apple-handoff.md:33` |
| Bundle ID | `com.playracehorse.dominoes` | `client/capacitor.config.ts:4`; `client/ios/App/App.xcodeproj/project.pbxproj:320,343` |
| Version / build | `MARKETING_VERSION 1.0`, `CURRENT_PROJECT_VERSION 1`. Raise the build for every upload, never reuse one | `project.pbxproj:307,314`; `apple-handoff.md:64` |
| Minimum iOS | 16.4. iPhone only, landscape only | `project.pbxproj:309`; `docs/LAUNCH_V1.md:43` |
| How the build is made | `npm run build:ios` in `client/`, then Xcode Archive, Validate, Distribute, Upload | `docs/ops/ios-release-build.md:39-72`; `docs/ops/app-store-candidate/testflight-candidate.md:11-36` |
| Backend it talks to | production server `https://racehorse.onrender.com` (the build guard refuses anything else) | `docs/ops/ios-release-build.md:23,49-51` |
| Not in this build | tournaments, guest play, post-game review (unless `VITE_ENABLE_REVIEW=true`), Journey, spectator | `client/.env.ios.example:30,36,41`; `docs/LAUNCH_V1.md:61-71` |
| Actual TestFlight build number | **not found in the repo** (the upload log at `testflight-candidate.md:17-21` is blank) | |

### Add the two phones as testers (owner)

1. Use **Internal Testing**. Internal testers are team members with App Store Connect access (`testflight-candidate.md:44-46`;
   `apple-handoff.md:124`). First add the Apple ID of each phone's owner under App Store Connect > Users and Access.
   Internal testing needs no Beta App Review (`testflight-candidate.md:47`). A plan for external testers is **not found in the repo**.
2. App Store Connect > the app > TestFlight > Internal Testing > create a group (for example "Owner") > add both testers > add the build.
3. On each phone: install the TestFlight app from the App Store, sign in with the invited Apple ID, accept the invite, tap Install.
   (Apple behaviour, not described in the repo; confirm in the TestFlight app.)
4. Choose the phones as the matrix wants: A is a modern Dynamic Island phone, B an older or smaller phone, both on iOS 16.4 or later
   (`device-matrix.md:6-9`). Write the model and iOS version of each in the report template (section 4).
5. Install from TestFlight, never from Xcode, so the Release build is what is tested (`device-matrix.md:3-4`). The sign-in session lives in
   the Keychain, which only works in a team-signed build (`testflight-qa-checklist.md:12`).

## 2. Accounts to use

Passwords are never in the repo: they live **in the owner's password manager** (`production-test-accounts.md:21`).

| Account | Handle (suggested; check it is free at sign-up) | Use | Source |
|---|---|---|---|
| A | `qa_mod_a` | phone 1, everything signed in | `production-test-accounts.md:12` |
| B | `qa_mod_b` | phone 2, every two-phone flow | `production-test-accounts.md:13` |
| C | throw-away, created during flow 10 or 11 | sign up, password reset, **Delete account**. Never delete A or B | `app-review-notes.md:27` |

Rules from the repo:
- The App Review demo accounts (`review_demo_a`, `review_demo_b`, `app-review-notes.md:25-26`) must **not** be the moderation-test
  accounts, because a blocked or reported demo account breaks the reviewer's flow (`app-review-notes.md:35-36`). Use the `_test_` pair for this
  device pass and create the `_review` pair separately.
- Emails must be inboxes the owner controls, never a stranger's (`production-test-accounts.md:18-20`). Accounts are created by signing up in the
  production app (`app-review-notes.md:31`).
- Whether any of these accounts exist today is **not found in the repo**. No production seed script was found.
- The helpers under `client/mp-playtest/` and `client/e2e/` run against a local fake backend and dev data. They do not apply to production and
  must not be pointed at it.

---

## 3. The 12 flows

Phone 1 = account A, phone 2 = account B. Run in this order: flow 1 creates the session the others use.
Before starting, check the server is awake: `curl -s -o /dev/null -w '%{http_code} %{time_total}s\n' https://racehorse.onrender.com/healthz` should print 200 in
under 2 s (`app-review-notes.md:45`). A first screen that takes up to a minute means the free server was asleep (a known open task, O4, `LAUNCH_V1.md:88`).
Classify every failure by the triage rule in `CLAUDE.md` ("Launch triage rule") and `docs/LAUNCH_V1.md:193-205`: a crash, data loss, privacy fault or broken
in-scope flow is P0.

### Flow 1. Install, first launch, sign up, relaunch (both phones)
1. Install from TestFlight. Look at the home-screen icon and label.
2. Launch with a stopwatch from icon tap to Home cards tappable. Force-quit and repeat: 3 runs, write the seconds down (`device-matrix.md:19`).
3. Sign up as A (phone 1) and B (phone 2). Check the keyboard never covers the focused field and Return submits (`device-matrix.md:26`).
4. Force-quit and reopen.

Expected: launch screen solid navy with no white flash and no Capacitor "X" (`device-matrix.md:44`); label reads `Racehorse` in full; no permission prompt
at any point (`apple-handoff.md:147`); after relaunch you are still signed in with Home showing your stats (`apple-handoff.md:138`); cold start under
about 5 s on phone B (`device-matrix.md:53`). The icon is **still the stock Capacitor art** (`apple-handoff.md:28`), so a stock icon is the known open task O2,
not a new bug.

### Flow 2. Play vs Fritz to the result screen (each phone, a different tier)
1. Single Player > Play vs Fritz. Phone 1: Rookie or Standard with 7 tiles. Phone 2: Elite or Master with 14 tiles (`native-surface-audit.md:50`).
2. Play to the end. Try dragging and tapping tiles; draw from the boneyard when you cannot play.
3. On phone 2 at Master, note how long a Fritz move takes. This decides whether node-budgeted Fritz is needed (D2, `LAUNCH_V1.md:109`).

Expected: board readable in landscape, every rack tile inside the safe area, rapid taps on neighbouring tiles never pick the wrong one
(`testflight-qa-checklist.md:22`); the result screen appears with the right score. This flow also works signed out (`LAUNCH_V1.md:48`).

### Flow 3. Daily Fritz (both phones, signed in)
1. Home > Daily Fritz card. Start the best-of-3 set and play game 1.
2. Force-quit mid-game, reopen, resume (`apple-handoff.md:145`).
3. Finish the game. Open the leaderboard. Use the share button (`device-matrix.md:41`).

Expected: you resume at most about one move behind (`ios-device-checklist.md:28`); games 2 and 3 are "Locked" until the earlier game is done, which is set
progression and not a bug (`native-surface-audit.md:52`); share sheet or copy works with no dead end; signed out, the screen says "Sign in to play"
(`LAUNCH_V1.md:49`). Post-game review is not offered for Daily Fritz (`native-surface-audit.md:52`).

### Flow 4. Puzzle Rush (Home "Daily Puzzles" card)
1. Tap Daily Puzzles (`native-surface-audit.md:54`). Play one run through the stages (Warm-Up, Building, Master; `screenshot-plan.md:28`).
2. Finish, retry, and use share if offered.

Expected: puzzles play by touch, the clock runs, results show. Whether Puzzle Rush needs an account is **Unverified** (`LAUNCH_V1.md:50`): run it once
signed in and once signed out and write down which works.

### Flow 5. Quick Match, ranked (two phones)
1. Both phones signed in (A, B), both on Multiplayer > Quick Match at about the same time.
2. Accept the offer on both. Play a full game to the end.
3. Compare the rating change on both phones.

Expected: both players are offered and seated, the game plays out, ratings change once, equally and oppositely (`docs/multiplayer-status.md:68`). If one
player declines, the other returns to searching (`multiplayer-status.md:69`); if the 30 s seat deadline passes the other sees "Match cancelled" and nothing
is recorded (`multiplayer-status.md:70`). Quick Match needs an account and a second human; there is no bot fill (`app-review-notes.md:19-20`). Make sure A and B are
not blocking each other from an earlier moderation run (`production-test-accounts.md:42`).

### Flow 6. Private room by code, rematch, leave (two phones)
1. Phone 1: Multiplayer > Private > create a room and read out the code. Phone 2: enter the code. Check the code field is uppercase and not autocorrected
   (`testflight-qa-checklist.md:21`).
2. Play to the end. Both press Rematch and play the second game. Then both leave to Home.

Expected: join by code works; rematch starts the next game of the series (`native-surface-audit.md:28`; `multiplayer-status.md:72`); back navigation behaves;
results are right. Do **not** test an invite link: there is no deep-link handler, so a link opens the website, not the app (`native-surface-audit.md:26`).
Private rooms also work for guests (`LAUNCH_V1.md:51`).

### Flow 7. Airplane mode and network change mid-match (two phones)
1. Start a match as in flow 6 or 5. On phone 2 switch airplane mode on for 10 s, then off.
2. Repeat with 60 s. Repeat with Wi-Fi to cellular. Start one match on cellular only (`testflight-qa-checklist.md:19`).

Expected: a message, never a blank screen; phone 2 reconnects with the same state, no duplicate move, no stuck spinner (`multiplayer-status.md:73`;
`testflight-qa-checklist.md:19`). Server rule to expect: an absent seat is auto-passed or drawn after 30 s if it is on turn, and forfeits after a further
120 s if the opponent is present (nominal 150 s total) (`server/src/multiplayer/disconnectGrace.ts:31,36`). So 10 s and 60 s should not forfeit; a
3-minute outage can.

### Flow 8. Disconnect, forfeit, and the idle warning (two phones)
1. Mid-match, force-quit phone 2 and leave it closed for about 3 minutes while phone 1 stays open.
2. In another match, force-quit and reopen phone 2 within 30 s; it should reclaim the seat (`device-matrix.md:38`).
3. Ranked Quick Match only: let the connected player on turn make no move for 3 minutes.

Expected: reopening inside the window returns you to the match; absent beyond about 150 s credits the opponent with the win, once
(`disconnectGrace.ts:36`; `multiplayer-status.md:74`). Idle forfeit: a warning banner with a countdown at 2:00 and a forfeit at 3:00 as a normal rated loss
(`docs/multiplayer-status.md:119-121`; `server/src/multiplayer/idleForfeitClock.ts:27-28`). It applies only to Quick Match with two human account seats, never to private,
guest, bot, ghost or tournament rooms (`multiplayer-status.md:121-122`). Known limitation, not a new defect: a player who reconnects between 2:00 and 3:00
may see no banner (`multiplayer-status.md:134-136`).

### Flow 9. Background and lock mid-match (two phones)
1. On phone 2 mid-match press Home, wait 30 s, return. Repeat with 2+ minutes (`testflight-qa-checklist.md:18`).
2. Lock the screen mid-turn for 40 s, unlock. At a hand end, lock, unlock, press Continue (`ios-device-checklist.md:36`).

Expected: the board resyncs on its own (a 1 s heartbeat detects native suspension, `docs/ops/ios-testflight-readiness.md:12`); turn timer sane; no duplicate
move or duplicate hand; sound plays on the first tap after unlock (`ios-device-checklist.md:21`). Staying away past about 150 s can forfeit (flow 7 rule).

### Flow 10. Sign out, account switch, password reset
1. Phone 1: Settings > sign out; Home becomes the signed-out view. Sign in as B on the same phone: nothing of A remains (friends, name, rating, history).
   Sign out again (`apple-handoff.md:139`).
2. Phone 2: create account C with an inbox you control. Sign out, "Forgot password", enter C's email. Open the email, finish the reset on the website,
   then sign in to the app with the new password (`device-matrix.md:24`; `ios-release-build.md:126-133`).

Expected: no trace of the previous account; the reset email arrives and its link opens the **website**, not the app. Whether the email can be sent at all
depends on Supabase custom SMTP, Site URL and redirect URLs, an open owner task (O6, `LAUNCH_V1.md:90`).

### Flow 11. Safety (report, block) and account deletion
1. With A and B, run the 14-item check in `production-test-accounts.md:33-48`: report with four fixed reasons and no text field; block; friend request
   refused; Quick Match never pairs; private room answers "Room not found."; unblock restores. Profiles have Block and Report; a live match has Report only
   (`app-review-notes.md:91`).
2. Then Settings > Delete account on account C: type the username, confirm (`client/src/screens/SettingsScreen.tsx:257,307`).
3. Try to sign in as C again.

Expected: C is signed out at once and cannot sign in again (`device-matrix.md:25`; `production-test-accounts.md:59-61`). The guest Settings screen must not
show Delete account (`LAUNCH_V1.md:132`). This is the first production run of account deletion (`LAUNCH_V1.md:132`). The moderation migrations must be applied
first (O7, `LAUNCH_V1.md:91`) or step 1 fails for a known reason. There is no push, no Sign in with Apple and no permission prompt to test
(`apple-handoff.md:67-68,72`); Sign in with Apple is not required because no third-party sign-in exists (`LAUNCH_V1.md:137`).

### Flow 12. Landscape, safe areas, keyboard, links, endurance
1. On both phones use Landscape Left and then Landscape Right across Home, Single Player, a match, Settings, Social.
2. Focus a text field in landscape: sign-in, room code, friend search.
3. Settings > Privacy, Terms, Support.
4. Play 20 minutes continuously; note heat and slowdown (`ios-device-checklist.md:45`). Run audio checks B1 to B7 once (`ios-device-checklist.md:17-23`).

Expected: nothing under the notch, Dynamic Island or home indicator; Home PLAY buttons reachable one-handed; the focused field stays visible (there is no
`@capacitor/keyboard` plugin, so the keyboard overlays the web view, `native-shell-status.md:39`); layout stays landscape on rotation; Privacy, Terms and
Support open. On a fresh install Home shows the "New here?" card above two readable daily cards (defect E1, fixed only in a simulator, `LAUNCH_STATUS.md:35`).

### Checks added 2026-12-21 (run during flows 2, 6 and 12; each answers a question automated tests could not)
These three exist because CI cannot judge them: its runner is slow and silent, and the browser tests deliberately avoid sound and real network stalls.
Record the answer for each phone in the report template.

**D1. Tile sound timing (flow 2, sound on, ringer on, volume up).** Play ten tiles against Fritz, five by tapping a tile then the end, five by dragging.
Watch and listen: the clack should come as the tile lands on the board, not when your finger touches it and not noticeably after it has stopped.
To judge it properly, screen-record once with sound and step through it: the landing frame and the clack should be within about two frames (about 0.03 s at 60 fps).
Expected: together, every time. Fail: the clack at take-off, a clack that is clearly late (more than about 0.15 s), a missing clack, or a double clack.
Why a device: the web test only checks that the sound is never early; how late the audio engine starts the sound on a real iPhone is unmeasured (a CI run once recorded 1.6 s late on a loaded runner, which is the runner, not proof about the phone). Also try once right after returning from the background, and once with a Bluetooth speaker or AirPods connected, because both change when the audio engine wakes.

**D2. Private lobby "Connecting…" in the app (flow 6, start of the flow).** Force-quit the app, then open it and go straight to Multi, Private, Create lobby within
a few seconds, while the connection is still starting. Repeat three times: once on Wi-Fi, once on cellular, once after the server has been idle for more than 15
minutes (the free server sleeps, so the first connection can take up to a minute; check `/healthz` first and note the time).
Expected: the top bar shows "Connecting…", then an online count of at least 1 within the time the server needs to wake, and Create lobby works. After about 5 s
without a connection the screen should say it is waking the server and retrying.
Fail: still "Connecting…" or "0 online" 90 s after the server answers `/healthz`; or the "Retry now" button does nothing. If you see it, do not force-quit yet: tap Retry now, then leave the screen and come back, and note which of these recovered it; then record whether the same thing happens in Safari on the same phone.
Why a device: in CI one run in forty stalled here and the cause was not found (`docs/CODE_HEALTH_2026-12.md` section 12c; investigation 2026-12-21: it did not reproduce locally in held-handshake runs; a code path that could produce it is described there). Nobody has yet tried it in the app.

**D3. Leave Room in landscape (flow 6, both phones, Landscape Left and Landscape Right).** Create a private room and stay alone in it ("Waiting for opponent").
Check Leave Room: fully visible, not under the home indicator or the notch side, big enough to hit one-handed with a thumb, and it leaves when tapped
(then the Home screen is shown and the room code no longer works from the other phone). Check the room code is not covered by the bottom bar.
Expected: reachable in both orientations on both phones. Fail: any part of Leave Room cut off, covered, or needing a second tap.
Why a device: the automated check runs in a phone-browser layout at four sizes and passes; the installed-app layout (safe areas, `rh-native`) could not be reproduced in the test harness (Leave Room measured 0 to 38 px high there, which may be the harness, not the app), so the app layout is unverified until this check is done.

---

## 4. When something looks wrong

Stop, capture, then continue.

### Report template (copy, paste, fill in)

```
Device model:            (Settings > General > About > Model Name)
iOS version:
TestFlight build:        1.0 ( )   (TestFlight app > Racehorse > version and build)
Time it happened:        YYYY-MM-DD HH:MM with timezone
Account (handle only):   A / B / C
Flow number and step:
Steps (numbered):
Expected:
Actual:
Screenshot or screen recording attached:   yes / no  (file name)
Airplane mode, background, lock, network switch or force-quit involved?  none / which, for how long
Other phone at that moment (model, what it showed):
Room code or match id if visible:
Crash? TestFlight crash feedback submitted:  yes / no
Sentry event seen (if you can check):        yes / no, link
Did it repeat?           N of N tries
Severity guess:          P0 (crash, data loss, privacy fault, broken in-scope flow) / P1 / P2
```

Never paste a password, token or email into a report.

### How to capture
- **TestFlight screenshot with feedback:** press the side button and volume-up together, tap the thumbnail, then Share Beta Feedback, add a comment,
  Submit. Or TestFlight app > Racehorse > Send Beta Feedback. (Apple behaviour, not documented in the repo.)
- **Crash:** accept the TestFlight prompt to send crash feedback on the next launch. The owner reads crashes in App Store Connect > TestFlight, or Xcode
  Organizer > Crashes (`testflight-qa-checklist.md:25`).
- **Screen recording:** Control Center > Record, then repeat the failing steps.
- **Sentry:** client and server share one project (`docs/ops/sentry-alerting-setup.md:18`). The client never sets a user (`apple-handoff.md:91`), so match events
  to your report by time, not by account.
- **Console, if tethered to a Mac:** Console.app filtered to the app. It must show no token, email, session JSON or room secret
  (`testflight-qa-checklist.md:25`). If it does, that is a P0 privacy fault: report it without pasting the value.
- **App seems hung:** run the `/healthz` curl from section 3. A slow answer means the server was asleep (open task O4).

---

## 5. Prerequisites still missing

Key: **missing** = a document says it is not done or no record exists; **done** = a document records it done; **unknown** = cannot be determined from
the repo. Who: **Owner** = only the account holder can act; **Eng** = a repo change; **Both**.

### A. Before any TestFlight build exists

| # | Prerequisite | State | Who | Where |
|---|---|---|---|---|
| 1 | Apple Developer Program enrolment, active membership, Team ID; accept the latest agreement | missing | Owner | `LAUNCH_STATUS.md:17-18,61`; `apple-owner-checklist.md:10-17`; `LAUNCH_V1.md:85` (lead times are estimates) |
| 2 | Apple ID added to Xcode Settings > Accounts | missing (none, as of 2026-10-18) | Owner | `apple-handoff.md:13,27,114` |
| 3 | Explicit App ID `com.playracehorse.dominoes` | missing | Owner (Xcode can do it) | `apple-owner-checklist.md:21-24`; `apple-handoff.md:115` |
| 4 | Signing certificates, provisioning profiles, `DEVELOPMENT_TEAM` | missing (0 identities, no profiles, no team, as of 2026-10-18; two months old, recheck) | Owner | `apple-handoff.md:11-16,26-29`; `apple-owner-checklist.md:25-31` |
| 5 | App Store Connect app record (name, SKU, language, bundle ID) | missing | Owner | `apple-owner-checklist.md:35-41`; `LAUNCH_STATUS.md:124` |
| 6 | Final 1024x1024 icon (opaque, sRGB, no alpha) and `generateBrandAssets.mjs` run | missing, stock Capacitor art. Artwork is the Owner's, running the script and committing is Eng | Both | `apple-handoff.md:28,40-53`; `LAUNCH_V1.md:86` |
| 7 | Launch splash mark | not required: the launch storyboard is plain navy; owner decides whether to add one | Owner | `apple-handoff.md:54-55` |
| 8 | Real `client/.env.ios` and the five `VITE_LEGAL_*` values; `npm run build:ios` | missing: `build:ios` has **never been run** with real values | Owner (values), Eng (build) | `LAUNCH_STATUS.md:53,136`; `apple-handoff.md:22,116-118`; `LAUNCH_V1.md:93` |
| 9 | Signed archive, Privacy Report, Validate, Distribute, upload, processing | missing | Owner | `testflight-candidate.md:11-36`; `apple-handoff.md:119-124` |
| 10 | Internal Testing group with both testers and the build | missing | Owner | `testflight-candidate.md:44-46`; `LAUNCH_STATUS.md:140` |
| 11 | Beta App Review | not needed for internal testing; no plan for external testers found | Owner | `testflight-candidate.md:47` |
| 12 | Export compliance | done in code (`ITSAppUsesNonExemptEncryption = NO`); confirm App Store Connect asks nothing | none | `apple-owner-checklist.md:105-106`; `ios-release-build.md:82` |
| 13 | Entitlements and capabilities (push, Sign in with Apple, associated domains, background modes) | none by decision; `App.entitlements` holds only the Keychain access group, and there is no `UIBackgroundModes` or `NS*UsageDescription` in `client/ios/App/App/Info.plist` (checked) | none | `apple-handoff.md:20,67-68,72`; `apple-owner-checklist.md:23-24`; `LAUNCH_V1.md:70-71` |
| 14 | Sign in with Apple | not required | none | `LAUNCH_V1.md:137`; `apple-handoff.md:67` |

### B. Backend and accounts the device pass depends on

| # | Prerequisite | State | Who | Where |
|---|---|---|---|---|
| 15 | Always-on server (a sleeping free instance looks like a hang) | missing or undecided; a `/ping` keep-awake is the documented alternative, unproven | Owner | `LAUNCH_V1.md:88`; `LAUNCH_STATUS.md:64` |
| 16 | Support mailbox receiving mail; Supabase custom SMTP; Site URL and redirect URLs (flow 10) | missing / unverified; the 2026-12-20 DNS check found **two DMARC records**, which invalidates DMARC (fix at Namecheap) | Owner | `LAUNCH_V1.md:90`; `zoho-mailbox-guide.md:15-26`; `support-and-smtp-runbook.md:30-33,96` |
| 17 | Production moderation migrations, then the 14-item live check (flow 11) | partly done: username policy applied (owner-verified 2026-12-26); report and block tables exist (owner query 2026-12-21); handled status applied (owner-reported 2026-12-23). `moderation-rollout/verify.sql` and the live check: **no recorded run** | Owner | `LAUNCH_V1.md` O7, R3; `docs/ops/moderation-verification-pack.md` |
| 18 | E2 migration `review_completion_jobs.user_id` cascade | **applied by the owner** (before and after checked 2026-12-21, owner-reported) | none | `LAUNCH_V1.md` E2; `LAUNCH_STATUS.md` section 2a |
| 19 | Test accounts A, B, C exist, each with a reachable inbox | unknown | Owner | `production-test-accounts.md:12-13`; `app-review-notes.md:31` |
| 20 | Supabase backups verified | missing (never verified); not needed for the pass, needed before real players | Owner | `LAUNCH_V1.md:89` |
| 21 | #604 (hidden surfaces compiled out of the iOS build) | **merged 2026-12-20**, so the next `npm run build:ios` includes it | none | `LAUNCH_STATUS.md:48` |

### C. For App Store submission (after the device pass)

| # | Prerequisite | State | Who | Where |
|---|---|---|---|---|
| 22 | Privacy, Support and Marketing URLs on the record | URLs chosen; `/privacy`, `/terms`, `/support` returned 200 on 2026-12-20; mailbox receiving unproven | Owner | `apple-owner-checklist.md:53-57`; `app-review-notes.md:47` |
| 23 | App Privacy answers (privacy nutrition label) | drafted, **not entered**; open mismatches M1, M4, M5, M6 (mainly Coarse Location declared while the live policy says IPs are discarded); M2 (`OtherUserContent` in the manifest, #621) and M3 (Google Fonts, #620) are resolved as of 2026-12-21, but the manifest change needs a new build | Both | `app-privacy-answers.md:3,10-19,83-87`; `posthog-location-decision.md:5-17`; `LAUNCH_V1.md:92` |
| 24 | Manifest, App Privacy answers and policy agree; Xcode Privacy Report matches | missing | Both | `apple-owner-checklist.md:85-86`; `app-privacy-answers.md:83` |
| 25 | Age rating questionnaire | drafted (no violence, no gambling, UGC limited to usernames with filter, report and block (owner ruling 2026-12-26), not for kids), not entered | Owner | `apple-owner-checklist.md:42-52`; `LAUNCH_V1.md:140` |
| 26 | Category, copyright, price, countries | drafted; countries not decided; copyright must match the seller name | Owner | `apple-owner-checklist.md:43,52,58`; `store-listing-final.md:19-22` |
| 27 | Store listing text | drafted and length-checked, not entered | Owner | `store-listing-final.md:3-5` |
| 28 | App Review demo account, a second account kept signed in during review, review contact | missing; typed in App Store Connect only | Owner | `app-review-notes.md:3,8-15,23-27`; `apple-owner-checklist.md:90-95` |
| 29 | App Review notes | drafted, not entered; they promise flows not yet seen on a device | Owner | `app-review-notes.md:52,97-99` |
| 30 | 6.9" landscape screenshots, 2868x1320 | missing: none captured; plan and script exist | Owner, needs the signed build | `screenshot-plan.md:3-5,11,23-31` |
| 31 | "Manually release this version" | not set; choose at submission | Owner | `apple-owner-checklist.md:107-108` |
| 32 | Real legal values and effective date | wording merged (#592), real values missing | Owner | `LAUNCH_V1.md:93`; `LAUNCH_STATUS.md:40` |
| 33 | Someone reading `user_reports` within 24 hours and the Sentry email rule | missing | Owner | `LAUNCH_V1.md:133`; `LAUNCH_STATUS.md:83` |

Not found in the repo: a TestFlight build number, any record that an Apple account, certificate or App Store Connect record exists, a Beta App Review plan, a
production seed script for demo accounts, and any physical-device result.
