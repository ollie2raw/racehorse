Tier B (client-only UI and copy). Source: live audit 2026-12-22, signed-out Home does not explain the product or funnel a new visitor.

## What a signed-out visitor sees

Before: "Today's Race / Two ways to test your strategy. One daily tradition." The coached-game card disappears for good after one tap or a dismissal. The Daily Puzzles button says "Play" and lands on a sign-in wall.

After:
- One line under the title: "Competitive dominoes. Race Fritz to 60. Free, no account needed to play solo."
- A permanent "New here? Play the guided match - free" button (em dash in the UI string) that opens the existing guided match. It shows whenever the dismissible first-game card is not on screen, so it never goes away.
- The Daily Puzzles button says "Sign in to play" (the Puzzle Rush hub needs an account). Daily Fritz already said "Play as guest" or "Sign in to play".
- Zero counts: Home has no "0 online" or "0 players" text for anyone; a test now pins that for signed-out visitors (already true on main, no code needed).

Signed-in Home is unchanged (hero swap, entry and puzzle label are gated on a guest identity).

## Evidence
- Failing first: `HomeScreen.funnel.test.tsx` failed 3 of 6 on old code (hero, permanent entry, puzzle label); passes now. `HomeScreen.truthful.test.tsx` and `e2e/truthful-home-signed-out.spec.ts` updated for the honest label.
- Playwright `home-funnel-signed-out.spec.ts` + `truthful-home-signed-out.spec.ts`: 90/90 with `--repeat-each=10 --retries=0`. Sizes 375x667, 1280x800, 667x375, 844x390.
- Screenshots (returning visitor, card already used): `signed-out-375x667.png`, `signed-out-1280x800.png` in this folder.
- Short landscape: the pre-existing rule hides the subtitle (so the hero line) at 667x375 to keep the Play buttons on screen; the entry stays reachable (shell scrolls). Not verified on a real phone.

## Bundle
Total JS before 3495.7 kB, after 3496.1 kB (+about 0.4 kB, under the 1,000 B tolerance; no BASELINE commit needed). CI-equivalent build + `checkBundleRatchet.mjs`: OK.

## Self-review
- [x] Tokens only, no new colours; no gradients; no `!important`
- [x] Button primitive (ghost, sm); `rh-` class prefix
- [x] No copy overclaim: "free" is true for solo play and guided match; the puzzle button says what it needs
- [x] A11y: real button with its full text as the name
- [x] Short-landscape fit checked at 667x375 and 844x390 (no sideways overflow, entry reachable)
- [x] Signed-in behaviour unchanged (tests); auth untouched
- Not verified: real device, production data, the guided match end to end after the click (only that Home is left).
