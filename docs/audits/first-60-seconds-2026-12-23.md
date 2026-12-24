# First 60 seconds audit, 2026-12-23 (launch polish lane A)

Scope: a brand-new, signed-out player on web phone portrait (390x844), web phone landscape (844x390), the native landscape shell (`.rh-native`, class set after load, 844x390 with 47/21 pt safe areas, 667x375, 932x430 with 59/21) and desktop (1280x800). Path: cold load, Home, Single Player hub, Play vs Fritz setup and start, Daily Fritz (signed out), the sign-in dialog and Escape, Learn. A scratch Playwright driver (not committed) loaded the dev build with the welcome flag seeded, the API answering 401 (a visitor with no session) and recorded, per step, a screenshot, controls under 44 px, controls off screen, clipped text, layout-shift entries and font requests. Triage per `docs/LAUNCH_V1.md` section 6. This is not a security document: it states properties of the experience only.

## Findings

| id | step | viewport | observation (evidence) | class | action |
|---|---|---|---|---|---|
| F1 | Sign-in dialog | web, window shorter than ~480 px (844x390, 667x375) | The dialog card was taller than the window, clipped with `overflow: hidden` and no scrolling: the title, the close button, the Sign in button and the "Create one" link were out of reach, and the only exit was Escape or a tap outside. Daily Fritz and Quick Match need an account, so this blocks the first sign-in on a phone held sideways in a browser. The native shell has its own layout and was fine. Before: `docs/polish-audit/fixes/first-60-seconds/signin-844x390-web-before.jpg` | P1 (under a day, IN scope, first-run) | Fixed in `auth/authModal.css`: the card is capped to the window height and scrolls inside itself. Spec `e2e/auth-modal-short-web-window.spec.ts` failed on old code (card top at -82 px) and passes 20/20 (10 repeats, 2 sizes, retries 0). After: `signin-844x390-web-after.jpg` |
| F2 | First Play vs Fritz game | web phone portrait | The "Rotate to Play" screen replaced the game with no control at all. A phone with rotation locked (common) could not leave it except by the browser back gesture. Same overlay in live match and Puzzle Rush. Before: `rotate-portrait-before.jpg` | P1 | Fixed: a "Go back" button on the overlay (browser history back, the same step the back gesture takes). Component test `RotateOverlay.test.tsx` failed on old code, passes. After: `rotate-portrait-after.jpg` |
| F3 | Sign-in dialog | all | When the app has no Supabase configuration the dialog prints the environment variable names ("Set VITE_SUPABASE_URL ..."). Release builds are configured, so a player should not see it; not verified against a release build. | P2 | Queued: replace with "Sign-in is unavailable right now." (one line, `lib/supabase.ts`) |
| F4 | Home, signed out | native landscape (3 sizes) | The two "Sign in to play" buttons are 40 px high (the compact native rule). The text hero line ("Free, no account needed to play solo") is not shown in native landscape; the guided-match card is. | P2 | Queued with the touch-target programme (`compact-touch-targets.spec.ts` owns the 40 px decision) |
| F5 | Single Player hub | native 667x375 | The right-hand Play control starts at x=595 (off screen). Same as the 2026-12-19 audit P1-6 (a carousel peek with no scroll cue). | P2 | Already tracked as P1-6 in `docs/POLISH_AUDIT_2026-12.md` |
| F6 | Daily Fritz hub, auth dialog | all | "View leaderboard" is 32 px high; the close button is 32 px; Forgot password and Create one have padded hit areas from the a11y pass (#787). | P2 | Queued |
| F7 | Fritz setup | desktop | The four tier chips are 27 px high. | P2 | Queued |

## Checks that passed (property, evidence)

- Copy truth on the path: the Home hero says "Race Fritz to 60" and game-core `winningScore` is 60; the Daily Fritz hub says "Each game is first to 60", "Best of 3", "Same deal for everyone" (the daily seed is shared); no Daily surface makes a strength claim (`dailyFritzCopy.noStrengthClaims.test.tsx` is untouched and green on the touched code paths); no invented numbers or "online now" text appeared in any captured step; with guest play off the Daily and Puzzle Rush buttons read "Sign in to play" and open the sign-in dialog.
- Layout shift on first paint of Home: 0.042 at 390x844, 0.010 at 844x390 web, 0.008 to 0.011 at the three native sizes, 0.000 on desktop (limit 0.1). Home shows "Loading" for the first moments and then settles; no flash of a signed-in layout was seen for a signed-out visitor.
- Fonts: only Outfit and Barlow Condensed are requested, both from the app's own `/fonts/` folder (no third-party font host); a visible swap was not measured (not verified).
- No horizontal page scroll at any step and size; Escape closes the sign-in dialog and returns to the Daily Fritz hub; the back button exists on every hub visited.
- Play vs Fritz starts at the draw step with the single instruction "Tap a tile to draw"; one primary action per screen was seen on Home (the guided match).

## Not verified

Signed-in states; a real device or real Safari; offline and slow-server states on this path (covered by `failure-states.spec.ts`, not re-run here); the Guided Match itself; a finished first game and its result card; the Daily Fritz play screen; the Learn lessons beyond the hub; any production data. Bundle impact is stated in the PR.
