# Simulator screenshot pass (owner-assisted)

Written 2026-12-24 (polish lane C, Tier A). The owner runs the iOS Simulator; the repo supplies the shot list, the exact commands and a
capture script. Nothing here was run against a real build: no signed-in iOS screen has been captured yet (`docs/ops/app-store-candidate/screenshot-plan.md`
section 5). Sizes come from `docs/ops/app-store-readiness.md` section 6, which says to re-confirm them in App Store Connect at upload.
No password, key or real account name belongs in this file, the script or any commit.

## 1. Sizes (iPhone only, landscape only)

| Set (`--set`) | Simulator | Landscape pixels | Class and role |
|---|---|---|---|
| `6.9in` | iPhone 18 Pro Max | 2868 x 1320 | Dynamic Island, large. **The primary set** (screenshot-plan.md measured this size on 2026-12-20) |
| `6.3in` | iPhone 18 Pro | 2622 x 1206 | Dynamic Island, medium. readiness.md lists "at least one screenshot required" for this class; capture it if App Store Connect will not scale the 6.9in set down (owner confirms at upload) |
| `6.5in` | RH iPhone 16 Plus | 2796 x 1290 | Dynamic Island, large (a listed size). The Face ID size 2778 x 1284 used by the Chromium placeholder set has **no simulator on this machine**; it is only required when no large Dynamic Island set is given, so it is not planned |

Rules: 1 to 10 shots per size, PNG or JPEG, sRGB, **no alpha channel**, no rounded corners, no device frame. The script checks pixel size and
alpha after every capture and, with `--flatten`, writes a JPEG when a PNG has alpha. Unverified: the 6.3in and 6.5in pixel sizes were not
measured here (the 6.9in size was, on 2026-12-20); the script warns on any mismatch.

## 2. Shot list

Order is the order players see them; every shot supports a sentence in `store-listing-final.md` and shows only what the iOS build offers
(`VITE_ENABLE_TOURNAMENTS=false`, guest play off, review off). File name: `<set>-<NN>-<name>.png` (the same convention as the committed
placeholders), for example `6.9in-03-daily-fritz.png`.

| NN | name | Screen and state | How to reach it | Account |
|---|---|---|---|---|
| 01 | `home` | Home: Daily Fritz and Daily Puzzles cards, streak strip, tab bar. No legal footer (hidden on native hubs since #786) | launch, signed in; play a Daily Fritz game and a Fritz game first so the strip is not empty | A |
| 02 | `fritz-in-play` | Play vs Fritz mid-hand: board, race track, your tiles | Single Player, Play vs Fritz, pick a tier, play 4 to 6 moves, stop while the board shows 12 or more tiles | A (a signed-in Fritz game is rated and needs the server) or signed out for a client-only game |
| 03 | `daily-fritz` | Daily Fritz hub: Best of 3, the day's set, leaderboard entry | Home, Daily Fritz card; scroll to "Best of 3" | A |
| 04 | `puzzle-rush` | Puzzle Rush hub: Warm-Up, Building, Master stages (or a puzzle in progress) | Home, Daily Puzzles card | A |
| 05 | `quick-match` | A live match against B with the opponent name and rating visible (or the Quick Match lobby if no second device) | A: Multiplayer, create a private room; B (second device or the website): join by code. Quick Match needs a second searcher | A and B |
| 06 | `learn` | Learn, Guided Match: a coached move with the explanation card | Learn, Guided Match, first coached move | A or signed out |
| 07 | `social` | Social: leaderboard or a profile with rating history | Social tab, leaderboard; or a friend profile | A |

**Never show:** a tournament screen, Journey, post-game review, a "coming soon" or locked card, Delete account, an error or loading
state, a debug overlay, the keyboard, a real person's email or name, a sleeping-server wait.

## 3. Accounts and backend

Use **test accounts only**, created for this purpose (the plan for review accounts A, B, C is in `app-store-candidate/app-review-notes.md`
section 2; their moderation-test cousins are in `production-test-accounts.md` and must not be reused). The owner types the sign-in into the
Simulator by hand; nothing here stores or passes a credential.

| Purpose | Backend | Build | Notes |
|---|---|---|---|
| Rehearsal (layout, flow, finding broken states) | **dev backend**: local server (`npm run dev --prefix server`, port 3001) with the dev Supabase project (`docs/ops/dev-supabase-project.md`); throwaway accounts on it | simulator build with `VITE_SERVER_URL=http://localhost:3001` from `.env` for the dev project (never the production values) | The local server must allow the origin `capacitor://localhost` (`server/src/http/corsOrigins.ts`, `docs/ops/ios-release-build.md`). Data is empty-ish: seed games first. Rehearsal images are never uploaded |
| Final store set | **production** server and demo accounts A and B (the same data a reviewer sees) | `npm run build:ios --prefix client` with the owner's `client/.env.ios` (the guard refuses anything not production), simulator build below | Server must be awake (`/healthz` 200 in under 2 s). Play enough on A first |
| Without a window server (agent environment) | not possible | | taps need a real Simulator window; `docs/native-shell-status.md` has the `appStartPath` trick for opening a route without tapping, for rehearsal only (it edits the installed copy) |

Simulator build (from `docs/native-shell-status.md`; `<UDID>` from `xcrun simctl list devices available`):

```sh
npm run build:ios --prefix client
xcodebuild -project client/ios/App/App.xcodeproj -scheme App -configuration Debug \
  -destination "id=<UDID>" -derivedDataPath client/ios/DerivedData/<UDID> build -quiet
xcrun simctl boot <UDID>
xcrun simctl install <UDID> client/ios/DerivedData/<UDID>/Build/Products/Debug-iphonesimulator/App.app
xcrun simctl launch <UDID> com.playracehorse.dominoes
```

(Xcode 27: `npx cap run ios` fails because Simulator.app is now DeviceHub.app; use the commands above.) Boot one extra simulator at a time:
each costs about 200 processes.

## 4. The commands (what `scripts/simulatorShots.sh` runs)

```sh
xcrun simctl boot <UDID>; xcrun simctl bootstatus <UDID> -b
xcrun simctl status_bar <UDID> override --time 9:41 --batteryState charged --batteryLevel 100 \
  --dataNetwork wifi --wifiMode active --wifiBars 3 --cellularMode notSupported --operatorName ""
xcrun simctl io <UDID> screenshot <file>.png          # pixel-exact; never screenshot the Simulator window (frame and shadow)
sips -g pixelWidth -g pixelHeight -g hasAlpha <file>.png
xcrun simctl status_bar <UDID> clear                   # the script does this on exit
```

Run it:

```sh
sh scripts/simulatorShots.sh --list --set 6.9in           # print the shot list, touch nothing
sh scripts/simulatorShots.sh --dry-run --set 6.9in        # print every command, run none
sh scripts/simulatorShots.sh --set 6.9in                  # guided capture
sh scripts/simulatorShots.sh --set 6.9in --only 03        # retake one shot
sh scripts/simulatorShots.sh --set 6.3in --flatten        # medium class; JPEG if a PNG has alpha
```

Output goes to `~/Documents/Racehorse-Store-Shots/<date>/<set>/` (override `--out`, `--date`). The script reads nothing from the repo, writes
nothing into it, and refuses an `--out` inside any git checkout. **Never commit the images**: the repo is public and a shot can show
account data.

Rotate: the app is landscape-only; if a capture reads 1320 x 2868 the Simulator is portrait (Device, Rotate) and the script warns.

The repeatable, build-from-a-throwaway-clone route shots (home, solo, fritz setup, how-to-play, learn, settings) on 6.9in, 6.3in and the 16e
layout check are now `bash scripts/simulatorReshoot.sh <clone-dir>`; see `docs/ops/simulator-reshoot-runbook.md` (also the owner steps and the acceptance checklist).

## 5. Order of work

1. Rehearse on the dev backend with `--dry-run`, then a real run into a scratch date folder; fix any shot that cannot be reached (that is a bug to report, not a reason to fake a state).
2. Build the production simulator build, sign in as A, seed history, run the final `6.9in` pass.
3. Repeat for `6.3in` only if App Store Connect needs it.
4. Run the checklist below on every image, retake failures.

## 6. Checklist (every image, full size, in Quick Look)

- [ ] Size reads exactly as the set says and `hasAlpha` is `no` (the script prints both)
- [ ] Status bar: 9:41, full charged battery, Wi-Fi, no carrier name, no "Not Charging", no recording dot
- [ ] No real name, email, phone or handle other than test accounts A and B; no friend with a real name
- [ ] No debug banner, version overlay, dev-server URL, red error toast, loading spinner or skeleton
- [ ] No tournament, Journey, review, "coming soon", locked or admin UI; no Delete account
- [ ] The legal footer is hidden on native hubs (#786): Home, Single Player, Daily Fritz, Puzzle Rush must end at the tab bar, not at Terms/Privacy links
- [ ] Clock-dependent text ("Resets in 12:00:00") is plausible; dates are not stale
- [ ] The screen supports a sentence of the listing (`store-listing-final.md`) and nothing the build lacks
- [ ] Rating and streak numbers are the real state of A, not edited or invented
- [ ] No keyboard, no pop-up, no selection handles

## 7. Replacing the Chromium placeholder set (#779)

`docs/ops/app-store-screenshots/6.9in-*.png` (six files, about 3.5 MB) were rendered in headless Chromium by `client/tooling/store-screenshots`:
real client UI in the iOS look, but a web engine, no real status bar and fixture data. They are a stand-in for layout review and must not be
uploaded as the final set (Guideline 2.3.3: screenshots must show the app in use). To replace them:

1. Capture the final set with this pass into `~/Documents/Racehorse-Store-Shots/<date>/6.9in/` and upload it to App Store Connect from there.
2. In a Tier A PR, delete `docs/ops/app-store-screenshots/6.9in-*.png`, and update `client/scripts/appStoreScreenshots.test.ts`, which today requires 1 to 10 `6.9in-*` files in that folder (it must pass on an empty or missing folder), and `docs/ops/app-store-screenshots/README.md` and `app-store-candidate/screenshot-plan.md` to point here. Do not add the real images to the repo.
3. Keep `client/tooling/store-screenshots` only if the team still wants layout rehearsal renders; it is not run by CI.

## 8. Not verified

The script was syntax-checked (`sh -n`) and run with `--list` and `--dry-run` only; no simulator was booted and no capture was taken. The
`6.3in` and `6.5in` pixel sizes and the Apple size table are unconfirmed. The dev-backend steps are assembled from existing docs and were
not re-run today.

## 9. Pass of 2026-12-25 (agent run, no account, no automation tool)

Built from a throwaway clone of `origin/main` at `40f4bb5a` with the owner's `client/.env.ios` (names only read), `npm run build:ios` (four plugins synced, guard
"production origins only"), then `xcodebuild ... -configuration Debug -sdk iphonesimulator CODE_SIGNING_ALLOWED=NO`. Clone, derived data and the copied env
file were deleted afterwards. Images are in `~/Documents/Racehorse-Store-Shots/2026-12-25/` (outside the repo, never committed).

**Devices (iOS 27.0 runtime, both already installed, nothing created):** iPhone 18 Pro Max `30ABBB09-8BF8-4DD6-B950-38A2BCDAD16A` measured **2868 x 1320**
(landscape, no rotate needed); iPhone 18 Pro `84FA3987-4BAD-4DE5-BE28-F624FF1326BB` (2622 x 1206 expected, **not measured**: see below).

| Shot (6.9in) | Route | Result |
|---|---|---|
| `6.9in-home.png` | `/` | captured, signed out |
| `6.9in-solo.png` | `/solo` (Single Player hub) | captured |
| `6.9in-fritz-setup.png` | `/solo/fritz` (Play vs Fritz setup) | captured |
| `6.9in-how-to-play.png` | `/learn/how-to-play` | captured |
| `6.9in-learn.png` | `/learn` | captured |
| `6.9in-settings.png` | `/settings` | captured |
| guided match in progress, daily-fritz, puzzle-rush, quick-match, social | | **owner-assisted**: need taps and/or demo accounts A and B |

**Method.** `simctl` cannot tap and no automation tool is installed, so routes were opened with the `appStartPath` trick of `docs/native-shell-status.md` on
the installed copy (edit `capacitor.config.json`, `mkdir public/<route>`, ad-hoc `codesign`, relaunch, wait 25 s, `simctl io screenshot`). The first paint
after launch takes 15 to 20 s (navy screen); a shorter wait captures a blank frame. The guided match is started by a tap on Home ("Play a guided game"),
so it needs a hand tap; so do Play vs Fritz in progress and anything signed in. The unsigned build cannot use the Keychain plugin, so it is always signed out.

**Findings: these captures are not store-grade yet (owner decision).** All six are 2868 x 1320 but `hasAlpha` is `yes` (use `--flatten`, or export JPEG).
The landscape layout on this class shows: the header logo is clipped by the top edge and overlaps the title row; the content column is narrower than the
screen with unused side bands; the Single Player cards are cut off mid-word ("Fritz", "Mode") with only about 320 pt of scrollable height above the tab
bar; on How to Play the "Core rhythm" tiles overlap each other and the body text. Landscape iPhones hide the status bar, so the 9:41 override is not visible.
The Chromium placeholders (#779) do not show these defects, so replacing them with these images would make the store set worse. Fix the landscape layout
first, or capture after tapping into states that fit.

**Not done: the 6.3in pass.** Free disk fell to 5.0 GiB during the build (rule: stop below 7 GiB), so the iPhone 18 Pro was not booted. After cleanup it
was 5.9 GiB. The built app (unmodified, about the size of a debug bundle) is kept at `/private/tmp/claude-501/sim-app/App.app` (cleared by reboot); rebuild
per section 3 if it is gone. Not verified: Apple's size table, the 2622 x 1206 pixel size, any signed-in screen, whether the layout defects also occur on a
real device (the build is the same web bundle).

## 8. Re-shoot pass 2026-12-26 (after #882 and #885; Tier A record)

Run with `scripts/simulatorReshoot.sh` (runbook `simulator-reshoot-runbook.md`) from a fresh clone of `origin/main` at `5dcac23b`, which contains #882
(short-landscape bound 440, `f72f821a`) and #885 (Home guided line, `ef1a9f42`). Devices: iPhone 18 Pro Max (6.9in, 2868 x 1320), iPhone 18 Pro
(6.3in, 2622 x 1206), RH iPhone 16e (layout check, 2532 x 1170). All 18 images have the exact pixel size and `hasAlpha no`; all signed out (unsigned simulator
build). Images are kept outside the repo in `~/Documents/Racehorse-Store-Shots/2026-12-26/`. The script needed one fix (warm-up launch: the first launch
after an install stayed on the Loading screen, so the first route, Home, was captured as Loading or blank on every device; Home was retaken).

| Route | 6.9in | 6.3in | 16e (layout) |
|---|---|---|---|
| home `/` | PASS (tab bar touches the bottom edge) | PASS | PASS |
| solo `/solo` | PASS | PASS | PASS (stat labels close under the card text) |
| fritz-setup `/solo/fritz` | PASS | FAIL: "A world-class bot" text runs over the robot's hand | FAIL: same overlap |
| how-to-play `/learn/how-to-play` | PASS | FAIL: the "Racehorse has momentum swings" box is cut off mid-sentence | FAIL: same |
| learn `/learn` | PASS | PASS | PASS (The Lab art touches the word "win") |
| settings `/settings` | PASS | PASS | PASS |

The five #878 findings: logo clipped (fixed on all 18), content narrower than the screen (fixed), Solo cards cut mid-word (fixed), How to Play "Core rhythm"
tiles overlapping (fixed; no overlap on any device), Home under the tab bar (fixed; the whole card row and the guided line sit above the tab bar).
New defects found on 6.3in and 16e only (shorter than 6.9in): the How to Play momentum box clips its last line, and the Play vs Fritz opponent blurb overlaps the art.

**Store-grade: no for the 6.3in set and the layout check, yes for the 6.9in set of these six signed-out routes.** The 6.9in set is not a full store set: the
tap-driven shots (guided match, Fritz in play, signed-in Daily Fritz, Puzzle Rush, quick match, social) are still owner-assisted.

Another pass is required after two Tier B changes in progress: the native daily-card action 40 to 44 px and the Puzzle Rush art crop (the tile art sits
behind the Puzzle Rush Play button on Home). Retake Home on all devices then, with `--route home`.
