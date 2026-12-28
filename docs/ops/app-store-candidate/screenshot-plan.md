# App Store screenshot plan (iOS 1.0, 6.9-inch landscape)

Plan and capture script for the store screenshots. Written 2026-12-20. Nothing was captured for the store: no signed-in iOS screen has
been seen yet ([LAUNCH_STATUS.md](../../LAUNCH_STATUS.md)), and screenshots must come from a real build, not a mock-up
(Guideline 2.3.3: they must show the app in use). Capture script: [`scripts/capture-store-screenshots.sh`](scripts/capture-store-screenshots.sh).

## 1. Size

| Fact | Value | Source |
|---|---|---|
| Required set | **6.9-inch iPhone**, landscape **2868 x 1320 px** (the app is iPhone-only and landscape-only, so no iPad and no portrait set) | `Info.plist`, `TARGETED_DEVICE_FAMILY = 1`; Apple's size table *(from memory: confirm the accepted list in App Store Connect when you upload)* |
| Count | at least 1, at most 10; plan uses 7 | Apple *(from memory)* |
| Format | PNG or JPEG, sRGB, **no alpha**, no rounded corners | Apple *(from memory)*; `sips -g hasAlpha` to check |
| Simulator that produces it | **iPhone 18 Pro Max**: portrait screenshot measured **1320 x 2868** on 2026-12-20, so a landscape-locked app captures at **2868 x 1320** | measured with `simctl io screenshot` and `sips` |
| Smaller sizes | App Store Connect scales the 6.9" set down for smaller iPhones if no other set is uploaded | Apple *(from memory)* |

## 2. Shot list

Order is the order players see them. Signed in as demo account A ([app-review-notes.md](app-review-notes.md) §2) with some history, unless noted.
Every shot supports a sentence in [store-listing-final.md](store-listing-final.md); nothing is shown that the listing does not claim, and
nothing the build does not offer.

| # | File | Screen | Must be visible | Supports |
|---|---|---|---|---|
| 1 | `01-home` | Home | Daily Fritz and Daily Puzzles cards, a streak or rating, the tab bar | "Play every day" |
| 2 | `02-fritz-in-play` | Single Player > Play vs Fritz, mid-hand | the board, the race/score track, your tiles | "Race to the target score", "Play Fritz anytime" |
| 3 | `03-daily-fritz` | Daily Fritz hub | Best of 3, the day's set, the leaderboard | "Daily Fritz" |
| 4 | `04-puzzle-rush` | Puzzle Rush hub or a puzzle | stages Warm-Up / Building / Master, "Beat the clock" | "Puzzle Rush" |
| 5 | `05-quick-match` | A live match against account B (two devices), or the Quick Match lobby | opponent name and a rating | "Play people" |
| 6 | `06-learn` | Learn > Guided Match | a coached move with the explanation card | "New to the game?" |
| 7 | `07-social` | Social: leaderboard or a profile | rating history or standings | "Social" |

**Never show:** a tournament screen, Journey, post-game review (unless a build with `VITE_ENABLE_REVIEW=true` is what you submit and the
listing says so), a "coming soon" or locked card, the Settings Delete account button, an error or loading state, a debug overlay, the
keyboard, a real person's email, a real username other than the two demo handles, or a sleeping-server wait.

## 3. Data hygiene

1. Use account A and B only ([app-review-notes.md](app-review-notes.md) §2); play enough on A first that the screens are not empty.
2. The status bar is overridden to 9:41, full battery, four bars by the script, and cleared when it exits.
3. Do not capture the simulator window (it adds a frame and shadow): the script uses `simctl io screenshot`, which is pixel-exact.
4. Look at every image at full size. Open the folder in Quick Look and check names, emails, dates and the status bar.
5. Confirm size and alpha: `sips -g pixelWidth -g pixelHeight -g hasAlpha <file>` must read `2868`, `1320`, `no`. If `hasAlpha: yes`,
   re-encode with `sips -s format jpeg --out <file>.jpg <file>` and upload the JPEG.

## 4. Capture steps

Build for the simulator from the checkout you archive from (so the `.env.ios` guard passes):

```sh
npm run build:ios --prefix client          # refuses dev/localhost/e2e config by design; needs the owner's client/.env.ios
# simulator build (commands as in docs/native-shell-status.md):
xcodebuild -project client/ios/App/App.xcodeproj -scheme App -configuration Debug \
  -destination "id=<UDID>" -derivedDataPath client/ios/DerivedData/<UDID> build -quiet
```

Then capture:

```sh
sh docs/ops/app-store-candidate/scripts/capture-store-screenshots.sh --probe --out <scratch dir>     # confirm device and size
sh docs/ops/app-store-candidate/scripts/capture-store-screenshots.sh --out <dir> \
  --app client/ios/DerivedData/<UDID>/Build/Products/Debug-iphonesimulator/App.app
```

`<UDID>` comes from `xcrun simctl list devices available | grep "iPhone 18 Pro Max"`. The script boots the device, applies the clean status
bar, installs and launches `com.playracehorse.dominoes`, then for each row in §2 tells you what to put on screen, waits for Enter, captures,
and warns if the file is not exactly 2868 x 1320.

**The simulator cannot receive taps from the command line**, so you navigate by hand in the Simulator window. Portrait output means the
app is not rotated: use Device > Rotate (the app is landscape-only and normally launches landscape).

## 5. What was proven, and what was not

| | State |
|---|---|
| The device and its size | **Proven 2026-12-20.** `--probe` booted iPhone 18 Pro Max, applied the status bar, captured, and reported `1320x2868` (portrait home screen), so landscape capture is 2868 x 1320 |
| Script syntax and argument handling | `sh -n` clean; `--probe` runs end to end |
| The interactive capture loop and the landscape size check | **Not run.** It needs the app installed in the simulator and a person pressing Enter; no build with the owner's `.env.ios` exists in this checkout, and no signed-in iOS screen has been seen |
| Final screenshots | none exist |

Fallback if a Simulator pass is not possible: Playwright can render the iOS-flag web build at 1434 x 660 CSS px at device scale factor 2
(2868 x 1320); `client/tooling/polish-tour` does the same at the three iPhone sizes for the polish audit, but not at this size yet. Those lack the real status bar and are web-engine renders,
not the app, so use them only as a stand-in for layout review, never as store images.
