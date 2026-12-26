# Accessibility pass, launch scope (2026-12-23)

Queue item 6, Tier B (client only). Scope is the IN list of `docs/LAUNCH_V1.md`. Triage follows the launch rule: P1 is fixed when it is under a day and in scope, P2 is listed and not built.

## Method

1. **Automated devtool** (not run by CI): `client/tools/a11y-audit/` (`playwright.config.ts`, `domAudit.ts`, `audit.spec.ts`). axe-core is not a dependency and none was added; the audit is a lightweight DOM pass. Run it against a dev server you started yourself:
   `A11Y_BASE_URL=http://localhost:5461 PLAYWRIGHT_SKIP_WEBSERVER=1 npx playwright test -c tools/a11y-audit/playwright.config.ts` (env: `A11Y_SIZES`, `A11Y_SCREENS`, `A11Y_VERDANA=1`, `A11Y_OUT`). Signed-in screens use the existing `home/not-played` mobile fixture.
   It records, per screen and viewport: accessible names for interactive elements, form labels, image alt, heading order, landmarks (main count, unlabelled navs), duplicate ids, dangling aria references, aria-hidden containing focusables, positive tabindex, dialog name and `aria-modal`, targets under 44 CSS px, text contrast (computed colour with alpha composited over the nearest solid backgrounds, WCAG ratio, 4.5 or 3 for large text), a Tab walk with a focus-indicator check, reduced-motion animations that keep running, and an `ariaSnapshot` per screen.
2. **Matrix run:** 12 screens (signed-out Home, sign-in dialog, signed-in Home, Daily Fritz hub, Puzzle Rush hub, Play vs Fritz hub, Learn, Settings signed in and out, Support, Privacy, Terms) at 844x390, 667x375, 390x844 and 1280x800, plus `rh-native` set after goto (not at 1280), 84 runs; plus a Verdana font-fallback pass at 844x390 and 390x844, 48 runs.
3. **Fixes** use existing primitives and tokens only. Each has a test that failed on the old code.

## Result in one line

No missing accessible names, no unlabelled form controls, no images without alt, no duplicate ids, no dangling aria references, no aria-hidden focusables, no positive tabindex and no duplicated or skipped headings anywhere in the 132 runs (the Verdana pass found none either). The real problems were dialog focus handling, missing `main` landmarks, an unnamed second `nav`, contrast on a handful of small labels, and touch targets under 44px.

## Findings

Status: **fixed**, **P2** (deferred, one line), **owner** (needs an owner decision), **device** (needs VoiceOver on a real phone).

| # | Screen | Finding | Sev | File | Status |
|---|---|---|---|---|---|
| 1 | All dialogs (sign-in, leave game, game over, Daily Fritz result and set interstitial, Play vs Fritz result, share preview) | Focus did not move into the dialog, Tab was not trapped, focus was not restored on close | P1 | `components/primitives/Modal.tsx`, `hooks/useDialogFocus.ts` (new), `auth/AuthModal.tsx`, `components/GameOverModal.tsx`, `dailyFritz/DailyFritzFinalResultOverlay.tsx`, `bot/BotDailyFritzSetOverlay.tsx`, `bot/PlayVsFritzResultOverlay.tsx` | fixed |
| 2 | Leave-game modal | Escape did nothing | P1 | `components/LeaveGameModal.tsx` | fixed (Escape = Cancel) |
| 3 | Daily Fritz result, set interstitial, Play vs Fritz result | `role="dialog"` without `aria-modal`, so VoiceOver can read the page behind | P1 | same three overlays | fixed |
| 4 | Account menu | Focus stayed on the trigger when the menu opened; Escape lost focus | P1 | `components/GlobalNav.tsx` | fixed |
| 5 | Play vs Fritz and multiplayer match | Whose move it is was not announced | P1 | `components/TurnStatus.tsx` (`role="status"`) | fixed |
| 6 | Settings, Support, Privacy, Terms, Daily Fritz hub, Puzzle Rush hub | No `main` landmark | P1 | `screens/SettingsScreen.tsx`, `legal/LegalPage.tsx`, `dailyFritz/DailyFritzHubView.tsx`, `puzzleRush/PuzzleRushHubView.tsx` (element tag only, no CSS) | fixed. Re-audit 2026-12-26: How to Play and the Play vs Fritz setup screen still had none at any size; fixed by an element tag change on `learn/LearnHowToPlayRacehorse.tsx` and `bot/PlayVsFritz.tsx` (`e2e/a11y-native-settings-targets.spec.ts`) |
| 7 | Every screen with two or three navs | Top bar `nav` had no name next to the bottom tab bar and legal navs | P1 | `components/GlobalNav.tsx` ("Top navigation") | fixed |
| 8 | Settings | Eyebrow and field labels 3.1 to 3.2:1 | P1 | `screens/settingsScreen.css` (`--text-dim`, `--text-secondary`) | fixed |
| 9 | Home signed in | "Not played yet today" 3.2:1 (hardcoded `#6A6778`) | P1 | `screens/HomeScreen.tsx` (`--text-muted`) | fixed |
| 10 | Bottom tab bar | Inactive labels 4.48:1 (inline 0.45 alpha) | P1 | `components/nav/AppBottomTabBar.tsx` (`--text-dim`) | fixed |
| 11 | Sign-in dialog | Input focus border at 42 percent gold, weak against the field | P1 | `auth/authModal.css` (`--tier-elite`) | fixed |
| 12 | Sign-in dialog | Close 32x32, "Forgot password" 22px, mode toggle 26px | P1 | `auth/authModal.css` (44px hit area by pseudo-element, dialog layout unchanged) | fixed |
| 13 | Settings | Sound, Fast Fritz, Save, Update, Change email, Delete account 28 to 34px tall | P1 | `screens/settingsScreen.css` (`min-height: var(--touch-min)`) | fixed. Re-audit 2026-12-26: regressed under `.rh-native` landscape (28px); `styles/native-landscape.css` `.rh-native .rh-settings-section .rh-btn` set `height: 28px !important`, now `var(--touch-min)` (same declaration, no new `!important`) |
| 14 | Home (native look) | "Play" and "Sign in to play" card buttons 160x40 | P1 | `styles/native-landscape.css` (`.rh-native .today-home .home-daily-grid .home-card-action`) | fixed by #891 (height and min-height now `--touch-min`, 44px; originally left out of the PR because #786 edited the same native Home area) |
| 15 | Primary `Button` | White text on `--tier-standard` #3C83F7 was 3.63:1 (Settings Save, Update, Change email, Sign in; share preview). Owner ruling: darken minimally, keep white text | P1 | `styles/tokens.css` (`--button-primary-fill: #1D6FF6`), `components/primitives/Button.css` `.rh-btn--primary` | fixed: 3.63:1 to 4.51:1 (see below); screenshots in `docs/polish-audit/fixes/a11y-primary-button/` |
| 16 | Daily Fritz hub | Progress eyebrow, hint and status text 2.1 to 3.4:1 (over art, verify) | P2 | `dailyFritz/dailyFritz.css` 5313 to 5370 | P2: shared with the Puzzle Rush hub; not touched |
| 17 | Daily Fritz and Puzzle Rush hubs | "Play Today's Set" and "Start Puzzle Rush" 40px, "View Leaderboard" 32px | P2 | hub CSS | P2: hub layout is another lane's |
| 18 | Puzzle Rush hub | Nav tab labels 4.04:1 over the art (verify) | P2 | hub CSS | P2 |
| 19 | Learn hub | "Play" and "Start" buttons 150x40; the 1.17:1 reading is text over an image, almost certainly a false positive | P2 | `learn/learn-pvf-theme.css` 170 | P2: lesson player area, not touched |
| 20 | Play vs Fritz hub | Stat labels 3.65:1 at 9 to 10px | P2 | `screens/SinglePlayerModes.css` 220 | P2 |
| 21 | Nav | Friends block 59x32 to 84x41 | P2 | `styles/rh-mobile-chrome.css` 41 | P2 |
| 22 | Support, Privacy, Terms | Table-of-contents links 357x36; footer links 63x32 | P2 | `legal/legalPage.css` 107 | P2 (all above the 24px WCAG 2.2 AA minimum) |
| 23 | Home, Learn, Solo | Subtitle 3.02:1 over art, 20px (verify; large text needs 3:1) | P2 | home art CSS | P2 |
| 24 | Account menu | `role="menu"` without arrow-key movement (every item is still reachable by Tab) | P2 | `components/GlobalNav.tsx` | P2 |
| 25 | Match board | Hand tiles are buttons with names and `aria-pressed`; choosing the board end by keyboard is a redesign | P2 | `components/DominoTile.tsx`, board | P2 (needs design); also needs device check |
| 26 | All audited screens | Reduced motion: no infinite or long animation was still running under `prefers-reduced-motion: reduce` in any of the 132 runs (match and Puzzle Rush play views not covered) | none | n/a | no finding |

### Measurement notes

- Some audit hits are artefacts: "focus not visible" on the sign-in input (11) was a transition measured mid-way, and "focus offscreen" on Settings is the Tab walk reading a rectangle inside a scroll region; both need the manual keyboard walk below. Contrast over images is flagged "verify" because the tool only composites solid layers.
- The auth dialog submit button reading 2.21:1 is the disabled state (exempt).

## Not verified (honest list)

- Geometry specs after the one native CSS change in row 14: home-fit, mobile-390-hub-containment and tight-screens-geometry x10 `--retries=0 --workers=1`. The heavy lock was withheld for another lane; row 14 stays out of the commit until these pass.
- A scripted keyboard-only walk of: sign-in, Daily Fritz set and result, Puzzle Rush run and result, Play vs Fritz setup, match, game over, leave game, share preview. The dialog rules are covered by unit tests only.
- The full vitest suite, both lint configs on the final tree, `checkCssRatchet`, and the bundle ratchet.
- VoiceOver, Dynamic Type, Switch Control and Reduce Motion on a real iPhone (checklist below).

## VoiceOver checklist for the owner (real iPhone, iOS 16.4+, landscape)

Settings, Accessibility, VoiceOver on. Swipe right and left to move, double-tap to activate, two-finger scrub to go back.

1. Home signed out: the order is brand, Sign in, the Today's Race heading, the two daily cards (Daily Fritz, then Puzzle Rush), the guided item, the streak strip, the game modes, then the legal footer (signed out only, last). On a signed-out first visit the guided item is the first-game card, not the guided row. Each button says what it does ("Sign in to play", not just "Play").
2. Sign in: opening the dialog lands on the email field; swipe cannot reach the Home page behind; close returns to Sign in.
3. Home signed in: streak strip reads "Daily streak: N days" and each day has a state.
4. Account menu: opening lands on the first item; two-finger scrub closes it and focus is on the account button.
5. Daily Fritz: set overlay and result are announced as dialogs; the share preview opens, Cancel returns to Share Result.
6. Puzzle Rush: the run, the timer and the result are all reachable and say what changed.
7. Play vs Fritz match: "Your move" and the opponent state are spoken when the turn changes; each hand tile reads its pips and selected state; say whether placing a tile on an end is possible without sight (expected: not yet, row 25).
8. Leave game: the confirm reads as a dialog, Cancel is first, and the match behind is not readable.
9. Game over: the result is announced and Rematch, Review and Home are reachable.
10. Settings: Sound, Fast Fritz and Haptics read their on or off state; Privacy, Terms and Support read as links; Delete account asks for confirmation.
11. Learn and How to Play: headings let you rotor through the lessons.
12. Settings, Accessibility, Motion, Reduce Motion on: nothing keeps looping. Display, Larger Text: nothing is cut off.
13. Turn Increase Contrast on: labels from rows 8 to 10 remain readable.

## Rollback

Revert the PR. No flags, no data, no server change.

## Primary Button fill (owner ruling)

`--tier-standard` is also used as accent text, border and ring across the app, so it is unchanged. A dedicated token `--button-primary-fill` is used only by the filled `.rh-btn--primary` (background and border). Hue and saturation are held and lightness lowered to the least that reaches AA with white text.

| | fill | white text ratio |
|---|---|---|
| before | #3C83F7 | 3.63:1 |
| after | #1D6FF6 | 4.51:1 |

The hover and active states change only the glow and lift (no fill change), so they inherit the same fill and ratio. `buttonPrimaryContrast.test.ts` pins the ratio at 4.5 or more and that the Button uses the token (it failed on the old CSS). The leave-game Cancel button is the gold elite style, not this variant, so it was never affected. `rh-btn--tier-standard` is a translucent outline style, not a fill.

Filled blue surfaces outside the Button primitive, not changed (report only):
- `.identity-btn--primary` in `social/publicProfile.css` (public profile sheet): raw `--tier-standard` fill with white text, same 3.63:1.
- `.dfd--blue .dfd__btn--primary` in `styles/dossierRecord.css` (multiplayer result card primary): `--tier-standard` fill with `--df-paper` text.
- `.df-progress-deck--blue .df-progress-card__play.rh-btn` in `dailyFritz/dailyFritz.css` (Daily Fritz progress card, hub CSS).
- Non-text blue fills (progress bars and dots in Puzzle Rush, review accuracy trend, set-step marker) need only 3:1 and are untouched.

## Verification run on the final tree

- Keyboard walk (`tools/a11y-audit/flows.spec.ts`): Tab and Shift+Tab stayed inside the sign-in dialog across 14 presses (stops: email, password, Forgot password, mode toggle, Close), focus opened on the email field, Escape closed it and focus returned to the Sign in button. The Play vs Fritz walk reached setup and a match by keyboard (Start Match by Enter); the match announced "Tap a tile to draw" through the status region. The match menu and leave-game button could not be found by name in the script, so the leave-game dialog is covered by unit tests only (focus in, Escape, mouse and keyboard buttons).
- Geometry: on the pre-merge tree, tight-screens-geometry x10 failed 90 of 740 runs with home-fit and hub-containment fully passing. The same three screens (Puzzle Rush hub, Daily Fritz hub, Guided game first card at 667x375, 844x390, 932x430) fail identically on a clean origin/main (measured in a separate worktree), so they were the main-red defect fixed by #786, not this change. The final run on the tree merged with #786 is in the PR body.
