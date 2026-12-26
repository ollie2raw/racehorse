# Simulator reshoot runbook (after PR #882)

Written 2026-12-25 (Tier A, docs and script only). Nothing here was run: the script was checked with `bash -n` and `--dry-run` only.
No password, key or real account name belongs in this file. Images stay outside the repo and are never committed.

## 1. One command

Run only after the short-landscape bound change (#882) is on `main`, from a terminal with free disk of at least 5.5 GiB (the script refuses below that):

```sh
bash scripts/simulatorReshoot.sh --expect-commit <merge sha of #882> /private/tmp/rh-reshoot-clone
bash scripts/simulatorReshoot.sh --dry-run /private/tmp/rh-reshoot-clone     # print the plan, run nothing
bash scripts/simulatorReshoot.sh --owner-steps                                # print the tap-driven steps of section 2
```

It clones `origin/main` into the throwaway path (never the main checkout), copies the owner's `client/.env.ios` in (contents never printed),
builds once, then on each of the three installed simulators (iPhone 18 Pro Max 2868x1320, iPhone 18 Pro 2622x1206, RH iPhone 16e layout check
2532x1170) opens six routes with the `appStartPath` trick (`docs/native-shell-status.md`): home `/`, solo hub `/solo`, fritz setup `/solo/fritz`,
how-to-play `/learn/how-to-play`, learn `/learn`, settings `/settings`. Per shot it waits at least 8 s, then polls until two frames are identical
and not blank (cap 25 s, `--wait`), captures with `simctl io screenshot`, flattens alpha, and verifies the exact pixel size and `hasAlpha no`.
On exit it clears the status bars, shuts the simulators down and deletes the clone, derived data and env copy (`--keep` keeps the clone).
Output: `~/Documents/Racehorse-Store-Shots/<date>/<size>/<size>-<name>.png` (`6.9in`, `6.3in`, `layout-16e`).

Unverified: the 16e pixel size 2532x1170 is the expected value, not a measurement; the readiness poll is a frame-stability heuristic;
flattening is a JPEG q100 round trip through `sips` (no ImageMagick on this machine). Only the unsigned simulator build runs, so every route is signed out.

## 2. Owner-assisted shots (tap-driven or signed in)

`simctl` cannot tap. Use one booted simulator at a time, the production build, test accounts only: A `review_demo_a` and B `review_demo_b`
(handles per `moderation-live-check-script.md` section 0a; sign in by hand, never paste a password anywhere). Check `/healthz` answers in under 2 s first.

1. Set the status bar once per device (`simctl status_bar <UDID> override --time 9:41 --batteryState charged --batteryLevel 100 --dataNetwork wifi --wifiMode active --wifiBars 3 --cellularMode notSupported --operatorName ""`). Landscape iPhones hide the status bar, so 9:41 will not be visible; that is expected. Clear it afterwards.
2. `guided-match`: Home, tap "Play a guided game", stop on the first coached move with the explanation card visible.
3. `fritz-in-play`: Single Player, Play vs Fritz, pick a tier, make 4 to 6 moves, stop with 12 or more tiles on the board.
4. `daily-fritz`, `puzzle-rush`: signed in as A, open the card from Home, scroll to Best of 3 or the stage list.
5. `quick-match`: A creates a private room, B joins by code (second device or the website); capture with opponent name and rating visible.
6. `social`: signed in as A, Social tab, leaderboard.

Capture with `xcrun simctl io <UDID> screenshot <file>` (never a window screenshot), flatten and verify as the script does
(`sips -g pixelWidth -g pixelHeight -g hasAlpha`), and save into the same dated folder. The full shot list and the checklist for account data are in
`simulator-screenshot-pass.md` sections 2 and 6.

## 3. Acceptance checklist: "store-grade"

Open every image full size in Quick Look, on 6.9in and 6.3in (and on 16e for layout). Any failure is a retake or a bug, never a reason to fake a state.

- [ ] No clipped logo: the header logo is fully inside the top edge.
- [ ] No overlap: header, title row, cards and body text do not touch or cover each other.
- [ ] Content fills the width: no wide unused side bands.
- [ ] No half-hidden controls: no card, button or tile cut off mid-word or mid-shape above the tab bar; the primary action of the screen is fully visible.
- [ ] Exact pixel size for the device and `hasAlpha no`.
- [ ] Not blank, not the navy first-paint frame, no spinner, skeleton, error toast or debug overlay.
- [ ] No real name or email; only A and B. No tournament, Journey, review, locked or "coming soon" UI.

Regression list from the 2026-12-25 pass (#878); each must now be fixed, on both sizes:

1. The header logo was clipped by the top edge.
2. The logo overlapped the title row.
3. The content column was narrower than the screen, with unused side bands.
4. Single Player cards were cut off mid-word ("Fritz", "Mode") with about 320 pt of scrollable height above the tab bar.
5. How to Play "Core rhythm" tiles overlapped each other and the body text.

If any of the five reproduces, stop and report it with the image path; do not upload the set.
