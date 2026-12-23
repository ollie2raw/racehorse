# App Store screenshots (iOS 1.0, landscape)

Generated from the real client UI, not mock-ups: the built client runs in headless Chromium in the iOS shell look
(`@capacitor/core` reports `ios`, the `rh-native` class is set after navigation, landscape safe areas), at the iPhone logical size
times device scale factor 3. Regenerate with:

```
cd client
STORE_SETS=6.9in npx playwright test -c tooling/store-screenshots/playwright.config.ts store   # the committed 6.9in set, writes to docs/ops/app-store-screenshots
STORE_SETS=6.5in STORE_OUT=/some/scratch/dir npx playwright test -c tooling/store-screenshots/playwright.config.ts store   # 6.5in: never into the committed folder
STORE_SETS=6.9in STORE_ONLY=01-home npx playwright test -c tooling/store-screenshots/playwright.config.ts store   # one shot
```

Not run by CI (it lives in `client/tooling`, like `polish-tour`). `client/scripts/appStoreScreenshots.test.ts` pins the committed files:
exact pixel size, PNG colour type without alpha, no `tRNS` chunk, no tEXt/iTXt/zTXt/eXIf metadata chunks, naming, and no `6.5in-*` file in the folder.

## Size caveat (owner must confirm at upload)

Apple's size list is **unverified**: it is taken from `docs/ops/app-store-readiness.md` section 6 (lines about 122-129), which itself came from a
partial fetch of Apple's page. That table says at least one screenshot of the medium Dynamic Island class (2622 x 1206 or 2556 x 1179) is
required. This set is 2868 x 1320 (large class); it satisfies the medium requirement **only if App Store Connect accepts scaling it down**.
The owner confirms that when uploading; if it does not, the medium sizes need their own capture.

## Sizes

The app is iPhone-only and landscape-only, so Apple's sizes are used rotated (landscape pixels). Sizes follow `docs/ops/app-store-readiness.md`
section 6; that table itself says to re-confirm in App Store Connect at upload.

| Set | Logical size (CSS px) x3 | Pixels | Committed |
|---|---|---|---|
| 6.9-inch class (Dynamic Island, large) | 956 x 440, safe L/R 62, bottom 21 | 2868 x 1320 | yes (6 files, about 3.5 MB) |
| 6.5-inch class (Face ID, large) | 926 x 428, safe L/R 47, bottom 21 | 2778 x 1284 | no: the full pair was 9.8 MB, over the size budget; regenerate into a scratch folder with the 6.5in command above (a test fails if a `6.5in-*` file is committed) |

The portrait pixel sizes in the task text (1320 x 2868, 1284 x 2778) are the same sizes rotated; the 1242 x 2688 size was not produced.

## Shots (6.9in files; the 6.5in set has the same six)

Identity everywhere: generic handle `demo_player` (initials DP), starting rating 1,200, no friends; no email or real person. API answers come from the
repo's mobile fixture (`client/e2e/fixtures/mobile`) with the clock pinned to its date (2026-09-25); unmatched calls go to the local no-database dev server.

| File | Route | Source | Notes |
|---|---|---|---|
| `6.9in-01-home.png` | `/` | fixture `home/not-played` | Today's Race: Daily Fritz and Puzzle Rush cards, streak strip, tab bar. The "3 day streak, 3/7 days" strip is fixture state for the demo account, not a product claim. |
| `6.9in-02-play-vs-fritz-tiers.png` | `/solo/fritz` | fixture `solo/populated`, scrolled to "1. Choose difficulty" | Rookie and Standard visible, the two harder tiers cut off by the screen height. Tier strength text is the product's own copy. |
| `6.9in-03-fritz-in-play.png` | `/solo/fritz`, Rookie | signed out, real client-side bot match played with the e2e move loop until 12+ board tiles | Real mid-hand board. Signed out on purpose: a signed-in Fritz match is rated and needs the real server and database. Hand contents differ on every run. |
| `6.9in-04-daily-fritz.png` | `/daily-fritz` | fixture `home/not-played`, scrolled to "2. Best of 3" | Best of 3, first to 60, "Resets in 12:00:00" (frozen fixture clock). No leaderboard rows: none are invented. No strength or Elite wording on screen. |
| `6.9in-05-puzzle-rush.png` | `/puzzle-rush` | `/api/puzzle-rush/today` mocked in the script (nothing played, no personal best) | Daily streak (3 days, from the fixture's daily summary), not played yet, Stage 1 Warm-Up. Building and Master are below the fold. |
| `6.9in-06-learn.png` | `/learn` | fixture `learn/default` | Learn hub with How to Play and Guided Match. |

Framing: each file is the full-bleed app screen (no device bezel, no overlay text), which keeps every pixel a real UI pixel. The surrounding bands are the app's own safe-area backgrounds.

## Not produced

- Live multiplayer match with an opponent name and rating (shot 5 of the plan): needs two real accounts, a database and sockets; the repo has only a component harness, which would not be the real flow.
- Social leaderboard or profile with rating history (shot 7): `/stats`, `/players/:u` read server data; with no database they are empty, and inventing rows is not allowed.
- A coached Guided Match move (shot 6 in the plan names Guided Match): the hub is captured; the automated walk into the first coached move did not reach it reliably, so it is left for the device pass.
- Result or review screen: review is off in the iOS build (`VITE_ENABLE_REVIEW=false`).

## Unverified

- Apple's current size list (taken from the readiness doc, itself from a partial fetch). Real-device or simulator capture: none; these are Chromium renders of the web UI, which `screenshot-plan.md` says are a stand-in, not the app. Guideline 2.3.3 asks for screenshots of the app in use; the owner decides whether these are acceptable or whether the Simulator pass replaces them.
- The status bar (9:41) is absent; the bottom and side bands may look different in the real WebView.
- The frozen fixture clock (countdown shows 12:00:00) and the Learn hub subtitle ("Coach Oliver's practice modes...") are product copy and fixture state as rendered; check both before submission.
- Every image was viewed after capture; no error toast, debug overlay or offline banner was present (the script also refuses to save a page showing "unavailable", "retry" or offline text).
