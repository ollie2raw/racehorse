# WebKit device-pass preflight (2026-12-22)

What it is: a CI run, separate from CI Gate and informational, that plays the e2e specs standing in for a `docs/DEVICE_PASS.md` flow in **WebKit** (the iPhone's browser engine; the Chromium jobs never touch it) at two iPhone landscape sizes (844x390, 667x375), against the same local e2e servers. Workflow: `.github/workflows/webkit-preflight.yml`; projects `webkit-iphone-844` and `webkit-iphone-667` in `client/playwright.config.ts` (on only with `PW_WEBKIT=1`); the list of specs is `DEVICE_PASS_PREFLIGHT_SPECS` there. Locally: `cd client && PW_WEBKIT=1 npx playwright test --project=webkit-iphone-844 e2e/<spec>` (WebKit must be installed: `npx playwright install webkit`).
It is **not a substitute for the real two-iPhone pass**: Linux WebKit is not iOS Safari, there is no touch pinch, no keyboard, no safe-area hardware, no audio route, no background or lock.

## 1. What the runs showed
**Discovery run 1 (2026-12-22):** 26 spec files at the two sizes; 14 passed every case at 844x390; the failures were specs that do not apply to an iPhone in WebKit (listed in section 3) plus timing.
**Discovery run 2 (same day, after trimming the list): 21 spec files, 540 cases passed and 10 failed, all four shards reporting.** The 10 failures: `compact-touch-targets` (4: both sizes, both runs; it passes on a Mac WebKit run, so it is a CI-only timing problem in its "real draw" cases), and one each (flaky, not repeated) in `daily-fritz-hud-clearance` (667), `failure-states` (667, the race fixed in #670), `puzzle-rush-complete-retry` (844), `tight-screens-geometry` (844, the guided-game card) and two in `truthful-home-signed-out` (844).
**Stable x10, first attempt:** 14 specs, 10 repeats, 1,820 runs: the job hit its 75-minute limit after 1,482 runs (cancelled), and `first-game-hints.spec.ts` was seen retrying (flaky in WebKit). The result is therefore **not** "stable": the list was cut to 7 cheaper specs (`client/e2e/webkit-preflight-stable.txt`, about 600 runs) for the next attempt.

## 2. Flow by flow: what the preflight covers and what still needs a real device
| DEVICE_PASS flow | Covered in WebKit now | Still needs a real device |
|---|---|---|
| 1 Install, first launch, sign up, relaunch | Home signed out and in, new-player Home, fonts load, relaunch state (signed-in Home) | The App Store install, the home-screen icon and label, launch time with a stopwatch, no white flash at launch, the keyboard over sign-up fields, relaunch after force-quit |
| 2 Play vs Fritz to the result | The end card, first-game hints, drag geometry (layout) | A whole game to the result in WebKit timed out at 10 minutes in CI (the spec runs 600 s; not stable there), touch drags and pinch (they use a Chromium-only protocol session: those cases cannot run in WebKit at all), Fritz move pace, tile feel and sound |
| 3 Daily Fritz | Starts and stays mounted, HUD geometry | Force-quit mid-game and resume, the share sheet (the browser share API is not the iOS sheet), leaderboard on a phone |
| 4 Puzzle Rush | Retry path | Playing a run to the end (that spec needs a signed-in test account fixture and is skipped) |
| 5 Quick Match (two phones) | none | everything: two devices, real network |
| 6 Private room by code | Lobby layout and Leave Room in landscape (private-lobby spec), game-over clarity | Two real phones, the code field's autocorrect, rematch |
| 7 Airplane mode and network change | Failure and waiting screens (offline banner, sleeping server) | A real network drop and recovery mid-match |
| 8 Disconnect, forfeit, idle warning | The opponent-left banner | Real disconnects, the idle-forfeit timing, notification of the opponent |
| 9 Background and lock mid-match | none | everything |
| 10 Sign out, switch account, password reset | none (needs real mailboxes) | everything |
| 11 Safety and account deletion | none here (covered by unit tests and by the owner's live check) | the real flow on a phone |
| 12 Landscape, safe areas, keyboard, links, endurance | Landscape layout at iPhone sizes, tight screens, text and target sizes, touch-target menus | Notch and Dynamic Island, the keyboard over fields, orientation change, 20-minute endurance and heat, links that open Safari |

## 3. Findings
- **Real WebKit-only layout difference (listed, not fixed here):** in the private lobby the guest's "You" marker ends about 9 px past the right edge of its card at 844x390 in WebKit (`lobby-and-game-over-clarity.spec.ts`, "the marker sits on the name line ... inside the card horizontally": limit 322.4, measured 331.1; reproduced on a Mac WebKit run, so it is not a CI artefact). Chromium passes. The case is excluded from the WebKit projects until it is fixed, so the run does not stay permanently red. Likely cause: the name row is a centred wrapping flex row whose text plus the marker (letter-spaced, 11 px) is wider than the narrow card (about 100 px of inner width) in WebKit's font metrics. A fix (tighter marker spacing at this width, or letting the marker wrap under the name) is a small Tier B CSS change that needs the WebKit run to prove it.
- **Specs that are not WebKit failures but do not apply:** `smoke.spec.ts` expects desktop navigation labels; `mobile-shell-contract.spec.ts` asserts a 390-wide portrait contract; the two board-control cases resize to desktop and tablet sizes. They are left out of the preflight, not failing silently.
- **Timing flake found on the way, fixed separately:** the Quick Match "server never answers" case assumed a 5-second transient text and failed on loaded shards (pull request #670).

## 4. Stable x10 and whether it blocks
`client/e2e/webkit-preflight-stable.txt` lists the specs the "stable x10" job repeats 10 times at 844x390 with `--retries=0` (currently 7; see section 1). **The preflight stays informational (not in CI Gate).** Why: one full discovery run plus one x10 run is not enough history to block merges on a second browser engine on a shared runner; Linux WebKit also differs from iOS Safari, so a failure there is a prompt to look, not proof of an iPhone bug. Rule for making it blocking later: the x10 job green on at least five consecutive pull requests, with the failures per week from the informational job near zero, and then moving the job into `ci.yml` and the CI Gate list as a deliberate change.

## 5. Triage of the 10 failures of discovery run 2 (2026-12-22)
Evidence: the run's `webkit-report.json` files (run 51026558892) and the failure screenshots. Passing durations on the same runner are 20 to 31 s for the cases that timed out at 30 s, against 2 to 5 s on a Mac WebKit run: the preflight runner is about 3x slower, so the 30 s default test timeout and the 10 s settle allowance are too tight there.
| Failure | Verdict | Cause and action |
|---|---|---|
| `compact-touch-targets` real-draw and "every count" (4, both sizes) | Slow-runner allowance (not reproduced locally, even with 4 busy loops) | `waitForAnimationsSettled` 10 s on a real game; now 30 s when `PW_WEBKIT=1`, and a timeout names what was still animating, so a repeat is diagnosable. Not claimed as proven. Follow-up: none yet (no diagnostic PR for this cause exists). A settle over 10 s that still passes now logs a console warning naming the helper and the time. |
| `compact-touch-targets` LiveMatchScreen 667 (one, 844 project) | Spec budget | Passed in 11.8 and 13.1 s elsewhere, timed out at 37 s on a loaded shard: WebKit project timeout is now 90 s. |
| `daily-fritz-hud-clearance` (844 shard) | Leave flaky, cause known | The start request exceeded the client's allowance ("The game server may be waking up" in the failure screenshot) on a slow runner; the spec already limits itself to one start per run. Real server behaviour, not a layout bug. |
| `puzzle-rush-complete-retry` 409 | Spec budget | 28.5 s pass vs 32.4 s timeout: WebKit timeout 90 s. |
| `tight-screens-geometry` Guided game, first card | Spec budget | 20 to 31 s passes vs one 35 s timeout; page fully rendered in the failure snapshot: WebKit timeout 90 s. |
| `truthful-home-signed-out` (2) | Spec budget | 22 s passes vs 35 s timeouts; page fully rendered: WebKit timeout 90 s. |
| `failure-states` Quick Match | Fixed in #670 | |
| `first-game-hints` second game | Slow runner | 30 s timeout: WebKit timeout 90 s. |
