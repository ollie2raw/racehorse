# Real-phone gate kit (launch gate G8: 12 flows, two iPhones, a recording each)

Written 2026-12-24 (Tier A, docs and tooling only). This is the run sheet for the owner. It does not replace the sources; it packages them:

- Flow steps and expected results: [../DEVICE_PASS.md](../DEVICE_PASS.md) section 3 (the 12 flows and checks D1 to D3). Cards below
  summarise each flow and add the pass/fail class and what to watch; if a card and DEVICE_PASS disagree, DEVICE_PASS wins.
- Recording folders, file names, before-recording ticks, trimming before sharing: [testflight-first-build.md](testflight-first-build.md) section 9.
- Result sheet: [app-store-candidate/device-matrix.md](app-store-candidate/device-matrix.md). Triage: `docs/LAUNCH_V1.md` section 6.
- Gate row: G8 in [launch-gate-audit-2026-12-24.md](launch-gate-audit-2026-12-24.md).

Nothing here was run on a phone. Not verified: every iOS menu name, Control Centre behaviour and Low Power Mode behaviour below (Apple behaviour
from memory), and that any flow passes. There is no TestFlight build yet (G7), so no build number exists to write down.

The repo is public. Recordings, screenshots, account names, emails, room codes and match ids never go in the repo, a PR, an issue or a public link.

## 1. Setup, once per build

| Item | Value |
|---|---|
| Build | `<version>-<build>` as the TestFlight app shows it, for example `1.0-1`. Install from TestFlight, never Xcode |
| Phone A | the Dynamic Island phone (newer). Model and iOS version written in the defect template |
| Phone B | the older or smaller phone, iOS 16.4 or later (the minimum) |
| Accounts | two named test accounts (call them account 1 and account 2; handles in the owner's password manager, never in the repo) plus a throwaway third account created during flow 10 and deleted in flow 11. Not the App Review demo accounts |
| Which account on which phone | account 1 on phone A, account 2 on phone B, for every two-phone flow |
| Network at start | Wi-Fi on both, cellular available on both, airplane mode off, Low Power Mode off, Do Not Disturb on, 30% battery or more |
| Server awake | `/healthz` answers 200 in under 2 s before every flow (DEVICE_PASS section 3). A slow first screen is the sleeping free server (open task O4), not a new defect: note the time |
| LCP number | On-device LCP check (owner ruling 2026-12-26): one phone, iPhone Safari, signed-out Home, 5 cold loads, median and LCP element, method in [../lcp-device-measurement.md](../lcp-device-measurement.md) (also section 10 of [a11y-device-pass.md](a11y-device-pass.md)). Not run yet |
| Build screenshot | one screenshot per phone of the TestFlight app page showing the version and build, taken before flow 1. Save as `build-screen-A.png` and `build-screen-B.png` in the build folder. There is no in-app version screen found in the repo |

Folder layout (exactly testflight-first-build.md section 9; the checker in section 6 enforces it):

```
~/Documents/Racehorse-Device-Pass/<version>-<build>/
  build-screen-A.png  build-screen-B.png
  phone-A/flow-NN-A-<YYYY-MM-DD>.mov        NN = 01..12
  phone-B/flow-NN-B-<YYYY-MM-DD>.mov
  re-run after a fix:   flow-05-A-2027-01-02-rerun1.mov
  check clips (D1..D3): flow-02-A-2027-01-02-D1-tile-sound.mov
```

## 2. Smoke before the full pass (10 minutes, both phones)

Run this first. It exists to catch a build that is broken everywhere, before a day of owner time goes into it. Any failure here is a P0
for the build: stop, log it, do not start the full pass until a new build replaces it.

1. (1 min) `/healthz` returns 200. TestFlight build screenshots taken.
2. (2 min) Flow 1 reduced: launch from the icon, stopwatch to tappable Home, no white flash, label reads `Racehorse`. Sign up or sign in. Force-quit and reopen: still signed in.
3. (2 min) Flow 2 reduced: Play vs Fritz, play five tiles, rotate Landscape Left then Right, nothing under the notch or Dynamic Island.
4. (3 min) Flow 6 reduced: phone A creates a private room, phone B joins by code, play three tiles each.
5. (2 min) Flow 9 reduced: on phone B press Home for 30 s and return; the board resyncs with no duplicate move.

Smoke clips are not the gate evidence; the full pass records every flow again from the start.

## 3. Two-phone choreography (flows 5 to 9, and the private-room parts of 6 and 8)

Before each two-phone flow: both recordings started, then say the time aloud or show a clock so the clips line up. Keep each phone
recording until the final expected screen.

| Step | Phone A (account 1) | Phone B (account 2) |
|---|---|---|
| Quick Match (flow 5) | Multiplayer > Quick Match, accept the offer | Same, within a few seconds; accept |
| Private room (flows 6 to 9) | **Creates** the room and reads the code aloud | **Joins** by typing the code |
| Rematch | Press Rematch | Press Rematch, then both leave to Home |
| Reconnect (flow 7) | Stays open, on turn or waiting | Airplane mode on 10 s, off; again 60 s, off; then Wi-Fi to cellular. Do not exceed about 2 minutes: the server can forfeit an absent seat after about 150 s |
| Force-quit (flow 8) | Stays open | Force-quit, reopen inside 30 s (must reclaim the seat); in a second match stay closed about 3 minutes (opponent credited the win, once) |
| Background and lock (flow 9) | Stays open | Home for 30 s, return; lock 40 s mid-turn, unlock; at a hand end lock, unlock, Continue |

Swap roles on a second run so each phone has been creator and joiner at least once across the pass. Both phones' end states must be
visible at the end of each clip. A flow passes only when both phones pass it.

## 4. Always watch for (every flow, on iPhone landscape)

Tick against the per-flow cards; each hit is a defect to log, not something to remember.

- **Safe areas, notch, Dynamic Island, home indicator:** no control or text under or clipped by them in Landscape Left and Landscape Right. Reachable with one thumb.
- **Keyboard:** the focused field stays visible (the keyboard overlays the web view; there is no keyboard plugin), Return submits, the room-code field is uppercase and not autocorrected.
- **Rotation lock:** the app is landscape only. With the iOS rotation lock on and off the layout must stay landscape.
- **Haptics:** present where the app issues them, never stuck on, never a burst (not verified which actions are meant to buzz; note what you feel).
- **Audio:** ringer on and off, volume up, silent switch behaviour, a Bluetooth speaker or AirPods once (D1). Tile clack lands with the tile; sound plays on the first tap after unlock.
- **Share sheet:** opens, can be dismissed, no dead end, the app is usable afterwards.
- **App Switcher resume:** open the App Switcher, return after 10 s and after 2 minutes: same screen, state resynced, no duplicate action.
- **Low Power Mode:** flow 12 once with it on (not verified how it changes animation or timers); log slowdowns.
- **Airplane or network toggle:** a message is shown, never a blank screen or an endless spinner.
- **Interruption by a call or notification:** one banner notification and, if a second device can ring the phone, one incoming call during a match (flow 9 style). The match resumes cleanly. Trim notifications from other apps before sharing a clip.

## 5. Flow cards

Each card: P0 means the triage in `docs/LAUNCH_V1.md` section 6 (crash, data loss, privacy fault, broken first run, broken in-scope flow, or an App Review guideline failure). Full
steps and expected results are in DEVICE_PASS section 3 under the same flow number. Clip names: `flow-NN-<A|B>-<date>.mov` in `phone-A/` and `phone-B/`.
Every card also needs the end state visible in the clip.

### Flow 01. Install, first launch, sign up, relaunch (both phones)
- **Preconditions:** build installed from TestFlight; fresh install; network Wi-Fi; no accounts signed in. Build screenshot taken.
- **Steps:** icon and label; cold launch stopwatch, three runs (force-quit between); sign up (account 1 on A, account 2 on B); force-quit, reopen.
- **Pass:** solid navy launch, no white flash, no Capacitor "X"; label `Racehorse`; no permission prompt; still signed in after relaunch; cold start under about 5 s on phone B.
- **Fail class:** crash on launch, cannot sign up, session lost after relaunch, or a permission prompt = P0. Cold start over 5 s on B = P1 if a fix is under a day, else decide with the owner (P2 queue). Stock icon = known task O2, not a new defect.
- **Watch:** keyboard over the sign-up fields, Dynamic Island, rotation at first launch, interruption during launch.
- **Evidence:** `flow-01-<A|B>-<date>.mov`; write the three launch times in the results table.

### Flow 02. Play vs Fritz to the result (each phone, a different tier) with D1
- **Preconditions:** signed in or signed out (both work); sound on, ringer on, volume up.
- **Steps:** A: Rookie or Standard, 7 tiles. B: Elite or Master, 14 tiles. Tap and drag tiles, draw from the boneyard, play to the result. At Master note the time of a Fritz move. D1: ten tiles, five tapped and five dragged, one clip with sound.
- **Pass:** board readable, every rack tile in the safe area, neighbouring rapid taps never pick the wrong tile, correct result and score; D1 clack together with the landing.
- **Fail class:** crash, stuck game, wrong score, unplayable board = P0. Clack at take-off, missing or double = P1 if under a day. Slow Master move: log seconds, feeds the Fritz tier ruling (D2 in LAUNCH_V1), not a defect by itself.
- **Watch:** safe areas, haptics on place, audio after Bluetooth connect and after return from background, App Switcher resume mid-game.
- **Evidence:** the flow clip, plus `flow-02-<A|B>-<date>-D1-tile-sound.mov`.

### Flow 03. Daily Fritz (both phones, signed in)
- **Preconditions:** signed in; today's set not yet played on that account.
- **Steps:** Home > Daily Fritz; play game 1 of the best-of-3; force-quit mid-game, reopen, resume; finish; leaderboard; share.
- **Pass:** resume at most about one move behind; games 2 and 3 locked until the earlier is done (set rule, not a bug); share sheet or copy works with no dead end; signed out says "Sign in to play".
- **Fail class:** lost progress, a run that cannot finish, wrong score or a duplicate submission = P0 (Daily Fritz verifier is Tier C: tell the owner). Share dead end = P1.
- **Watch:** share sheet, App Switcher resume, interruption by a notification, offline toggle at the finish (result must not be lost).
- **Evidence:** the flow clip per phone.

### Flow 04. Puzzle Rush (Home "Daily Puzzles" card)
- **Preconditions:** run once signed in and once signed out; note which works (open question in LAUNCH_V1: not verified).
- **Steps:** one run through Warm-Up, Building, Master; finish, retry, share if offered.
- **Pass:** puzzles play by touch, the clock runs, results show.
- **Fail class:** crash or unplayable = P0. Signed-out behaviour differing from the doc = write it down, class by whether it breaks an in-scope flow.
- **Watch:** safe areas around the puzzle board, haptics, audio, rotation, timer behaviour when backgrounded.
- **Evidence:** the flow clip per phone.

### Flow 05. Quick Match, ranked (two phones)
- **Preconditions:** accounts 1 and 2 signed in, not blocking each other; both on Wi-Fi; choreography section 3.
- **Steps:** both enter Quick Match, both accept, play a full game, compare the rating change. Once: one side declines. Once: let the 30 s seat deadline pass.
- **Pass:** both seated; ratings change once, equally and oppositely; a decline returns the other to searching; the deadline shows "Match cancelled" and records nothing.
- **Fail class:** a rating that changes twice or unequally, a lost or duplicated game = P0 and Tier C (rated path): stop and tell the owner, never fix without the owner's read. Anything else broken in the flow = P0.
- **Watch:** banner notification mid-offer, airplane toggle during the offer, App Switcher resume at the offer.
- **Evidence:** both clips, lined up by the spoken time.

### Flow 06. Private room by code, rematch, leave (two phones) with D2 and D3
- **Preconditions:** choreography section 3; D2 needs a force-quit start and, once, a server idle for more than 15 minutes (check `/healthz` and note the time).
- **Steps:** A creates and reads the code; B enters it; play to the end; both Rematch, play game two; both leave. D2: connect-time Create lobby three times (Wi-Fi, cellular, after idle). D3: alone in a room, Leave Room in both landscape orientations on both phones.
- **Pass:** join by code, rematch starts the next game of the series, back navigation behaves; "Connecting..." resolves to an online count of at least 1; Leave Room fully visible and one tap in both orientations; the code no longer works from the other phone after leaving. Do not test an invite link (no deep-link handler).
- **Fail class:** cannot create, join or finish a room = P0. Still "Connecting..." 90 s after `/healthz` answers = P0 (broken in-scope flow), record whether Safari on the same phone behaves the same. Leave Room clipped or needing a second tap = P0 if unreachable, else P1.
- **Watch:** keyboard on the code field, safe areas for Leave Room, App Switcher resume in the lobby, share sheet if a share control exists.
- **Evidence:** both clips; D3 and D2 inside them or as extra `D2-` and `D3-` clips.

### Flow 07. Airplane mode and network change mid-match (two phones)
- **Preconditions:** a running match (flow 5 or 6); phone B is the one that goes offline.
- **Steps:** airplane on 10 s then off; 60 s then off; Wi-Fi to cellular; once, an entire match on cellular only.
- **Pass:** a message is shown, never a blank screen; reconnects with the same state, no duplicate move, no stuck spinner; 10 s and 60 s do not forfeit.
- **Fail class:** blank screen, stuck spinner after the network returns, duplicate move, or an unexpected forfeit inside 60 s = P0. A forfeit after a 3-minute outage is expected, not a defect.
- **Watch:** airplane toggle from Control Centre while recording, cellular only, call interruption.
- **Evidence:** both clips; phone B's clip must show the airplane toggle.

### Flow 08. Disconnect, forfeit and the idle warning (two phones)
- **Preconditions:** choreography section 3; the idle part needs a ranked Quick Match with two human account seats.
- **Steps:** B force-quit for about 3 minutes while A stays open; second match: B force-quit and reopened inside 30 s; ranked match: the connected player on turn makes no move for 3 minutes.
- **Pass:** reopening inside the window returns to the match; absent beyond about 150 s credits the opponent with the win once; idle warning banner with a countdown at 2:00 and forfeit at 3:00 as a normal rated loss.
- **Fail class:** double credit, no credit, a lost seat inside 30 s = P0 (Tier C: rated path, wait for the owner). Known limitation, not a defect: a reconnect between 2:00 and 3:00 may show no banner.
- **Watch:** force-quit from the App Switcher, notification banner during the countdown.
- **Evidence:** both clips, with the spoken times.

### Flow 09. Background and lock mid-match (two phones)
- **Preconditions:** a running match; phone B backgrounds.
- **Steps:** Home 30 s and 2+ minutes; lock 40 s mid-turn, unlock; lock at a hand end, unlock, Continue. One banner notification and one incoming call during a turn if possible.
- **Pass:** board resyncs on its own; sane turn timer; no duplicate move or hand; sound on the first tap after unlock.
- **Fail class:** stuck board, duplicate move or hand, lost session = P0. Staying away past about 150 s can forfeit (expected).
- **Watch:** App Switcher resume, lock screen, call interruption, audio after unlock, Low Power Mode once.
- **Evidence:** both clips.

### Flow 10. Sign out, account switch, password reset
- **Preconditions:** the throwaway third account with an inbox the owner controls; support mail and SMTP set up is an open owner task (O6), so a missing email may be a known setup gap: say so in the log.
- **Steps:** A: sign out, sign in as account 2 on the same phone, sign out again. B: create the third account, sign out, Forgot password, finish the reset on the website, sign in with the new password.
- **Pass:** no trace of the previous account (friends, name, rating, history); the reset email arrives and its link opens the website, not the app.
- **Fail class:** another account's data visible = P0 (privacy). No reset email = P0 only if the owner has confirmed SMTP is configured, otherwise record against O6.
- **Watch:** keyboard, autofill prompts, share sheet absent, Keychain session after relaunch.
- **Evidence:** both clips; trim the email address out before sharing any clip.

### Flow 11. Safety (report, block) and account deletion
- **Preconditions:** moderation migrations applied (owner task O7), else step 1 fails for a known reason; the third account exists; never delete account 1 or 2.
- **Steps:** the 14-item check in `app-store-candidate/production-test-accounts.md`; then Settings > Delete account on the third account (type the username, confirm); try to sign in again.
- **Pass:** report with four fixed reasons and no text field; block, unblock; blocked users never pair or join; deleted account signed out at once and cannot sign in; the guest Settings screen shows no Delete account.
- **Fail class:** report, block or delete not working = P0 (App Review guideline 1.2 and 5.1.1(v) per section 2c of LAUNCH_V1; not re-verified here). Deleting an account touches persistence (Tier C for any fix).
- **Watch:** confirm dialogs and keyboard in landscape, App Switcher resume mid-delete.
- **Evidence:** both clips; account names visible, so trim before sharing.

### Flow 12. Landscape, safe areas, keyboard, links, endurance
- **Preconditions:** fresh install state for the "New here?" check on one phone; audio checks B1 to B7 from `docs/ios-device-checklist.md`.
- **Steps:** Landscape Left and Right across Home, Single Player, a match, Settings, Social; focus a text field in landscape; Privacy, Terms, Support links; 20 minutes of continuous play noting heat and slowdown; Low Power Mode once.
- **Pass:** nothing under the notch, Dynamic Island or home indicator; Home PLAY buttons reachable one-handed; Home shows the "New here?" card above two readable daily cards; the focused field stays visible; links open.
- **Fail class:** unreachable control, content cut off, crash or heat shutdown = P0. Cosmetic misalignment that blocks nothing = P2.
- **Watch:** everything in section 4; this flow is where rotation lock, Low Power Mode and the keyboard get their dedicated pass.
- **Evidence:** the flow clip per phone (the 20 minutes may be one long clip; note the timestamp of each screen visited).

## 6. Evidence checker

After each session, run the offline checker on the build folder (outside the repo; it refuses a path inside any git checkout, reads only
folder listings and file sizes, never file contents):

```
node scripts/phoneGateRecordingsCheck.mjs ~/Documents/Racehorse-Device-Pass/1.0-1
```

It prints a flow-by-phone coverage table and reports: missing flows per phone, zero-byte clips, names that do not match the pattern above,
a phone letter that does not match its folder, case-only duplicates, base clips for one flow on two different dates (use `-rerunN`), a
missing build screenshot per phone, and stray files. Exit code 0 only when all 24 clips and both build screenshots are present and clean.
It checks files, not that a flow passed. Its test (`client/scripts/phoneGateRecordingsCheck.test.ts`) builds fake folders in a temp dir.

## 7. Logging a defect

One entry per defect, in the owner's private notes (not the public repo). The longer template with every field is in DEVICE_PASS section 4;
this is the minimum:

```
Flow id:                 NN (and step)
Build:                   <version> (<build>) from the TestFlight app
Device model + iOS:      phone A or B, model name, iOS version
Repro steps:             numbered; note airplane mode, background, lock, force-quit, network switch and for how long
Expected / Actual:
Recording:               file name and timestamp (mm:ss) of the moment
Did it repeat:           N of N tries
Severity:                P0 / P1 / P2 (triage rule, LAUNCH_V1 section 6)
Suspected area:          client UI / layout / audio / network + reconnect / server multiplayer / rating / auth / legal copy / unknown
```

Never paste a password, token, email or room code. A new P0 also gets a line in section 2 of `docs/LAUNCH_V1.md` in the PR that fixes it,
with the reproduction. Rating, persistence, matchmaking, auth or Daily Fritz verifier findings are Tier C: the owner reads the PR; it is never merged without them.

## 8. Results table (copy per build)

Record in `app-store-candidate/device-matrix.md` as well. A flow passes only when both phones pass. A rerun after a fix replaces the earlier result only when the clip name carries `-rerunN`.

| Flow | Phone A (PASS/FAIL, clip) | Phone B (PASS/FAIL, clip) | Class if FAIL | Defect ref | Rerun after fix |
|---|---|---|---|---|---|
| 01 Install, launch, sign up (launch s: __/__/__) | | | | | |
| 02 Fritz to result (+D1) | | | | | |
| 03 Daily Fritz | | | | | |
| 04 Puzzle Rush | | | | | |
| 05 Quick Match | | | | | |
| 06 Private room (+D2, D3) | | | | | |
| 07 Airplane and network | | | | | |
| 08 Disconnect and idle forfeit | | | | | |
| 09 Background and lock | | | | | |
| 10 Sign out, switch, reset | | | | | |
| 11 Safety and delete account | | | | | |
| 12 Landscape and endurance | | | | | |

## 9. Go / no-go rule

- **Go** only when all 12 flows PASS on both phones with a recording each, the checker exits 0 on the final build folder, and no P0 is open.
- The on-device LCP median (5 cold loads, `docs/lcp-device-measurement.md`) is recorded; it is a number to write down, not a pass/fail.
- **Any P0 is a no-go.** It is fixed in its own PR (Tier A, B or C per the files; Tier C waits for the owner) with bundle impact stated, which
  reopens main CI (G1: three consecutive green runs on the final commit chain) and the freeze review; the build changes, so the flow that failed
  is re-run on both phones, and any flow touching the changed area is re-run too. Each fix is re-verified on both phones.
- **P1:** fixed before submission only if it takes under a day and is inside the IN scope; otherwise it becomes P2.
- **P2:** one line in the roadmap, queued after launch, not started. It does not block go.
- From the freeze (week of 2027-01-18) only P0 fixes merge. A fix that needs more than two days and is not P0 is cut: move the feature to the OUT list.
- Passing this gate is not a claim of production safety.

## Not verified

Nothing here was run on a phone. Not verified: Apple menu and Control Centre wording, Low Power Mode effects, that a recording keeps system audio
with the microphone off, that TestFlight shows the build on the page named, the App Review guideline numbers cited (read from section 2c of LAUNCH_V1 by name only; check
against Apple's current text), that haptics are where the cards expect them, and that the checker has been run against a real recordings folder (only against fake temp folders in its unit test).
