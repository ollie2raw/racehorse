# Accessibility device pass (iPhone, TestFlight build)

Launch gate G4 (`docs/ops/launch-gate-audit-2026-12-24.md`). Written 2026-12-24 against `origin/main`. This is the owner's checklist for the
accessibility part of the device pass (`docs/DEVICE_PASS.md`). Run it on the same two phones and the same TestFlight build as the 12 flows;
most items are a second look at screens you are already on, so budget about 2 hours in total.

**Status of the evidence.** Nothing here has been run on a physical iPhone. The code-side audit is `docs/audits/accessibility-pass-2026-12-23.md`
(merged with #787); it lists 26 findings and says VoiceOver, Dynamic Type, Switch Control and Reduce Motion on a real iPhone were not verified.
Every "expected" below is a code-read expectation, not an observation. Write what you actually saw.

**What this pass decides.** It does not decide a conformance level. "Fully playable with VoiceOver" is **not** a v1 claim (match board play by
screen reader is audit row 25, P2, needs design). The pass decides whether anything in the in-scope flows is broken or unsafe for an assistive
technology user (P0), or cheap to fix (P1), and records the rest as P2.

## How to triage what you find

Same rule as `CLAUDE.md` "Launch triage rule" and `docs/LAUNCH_V1.md`:

| Severity | Meaning here | Example |
|---|---|---|
| P0 | blocks v1: a crash, a trap the user cannot leave, a broken in-scope flow, an App Review failure | VoiceOver user opens a dialog and cannot close it; a screen that cannot be left with Switch Control; text clipped so a primary button is unreachable |
| P1 | fixed before submission only if under a day and inside the IN scope | a control with no spoken name on Home; a turn change not announced |
| P2 | queued after launch, one line in the roadmap, not started | contrast of a small caption; a 40 px button; arrow keys in a menu |

Record each failure as: phone (A or B), iOS version, screen, what happened, a screen recording name (`a11y-<phone>-<item>-<date>.mov`, kept
outside the repo; the repo is public), and your severity guess. Claude re-triages.

## Setup (once per phone)

1. Install the TestFlight build. Sign in as the test account.
2. Landscape only (the app is landscape only, `docs/DEVICE_PASS.md` section 1).
3. Know the shortcuts: Settings, Accessibility, Accessibility Shortcut (triple-click the side button) can toggle VoiceOver, Reduce Motion and
   Larger Text quickly. Set it up first or you will lose time in Settings.
4. VoiceOver basics: swipe right or left to move, double-tap to activate, two-finger scrub to go back or close, three-finger swipe to scroll.
   Turn on Settings, Accessibility, VoiceOver, VoiceOver Recognition off (it can mask missing labels with guessed ones; you want to hear what
   the app actually exposes). Turn on Caption Panel to read what is spoken in a recording.

## 1. VoiceOver

Where to look: each screen below. Pass criterion for every control: VoiceOver speaks a name that says what it does and, for toggles, its
state; focus order follows reading order; nothing hidden behind a dialog is reachable while the dialog is open.

| # | Screen | What to do | Pass criterion | Fails as |
|---|---|---|---|---|
| V1 | Home, signed out | Swipe through every element | Order: brand, Sign in, the Today's Race heading, the two daily cards (Daily Fritz, then Puzzle Rush), the guided item, the streak strip, the game modes, then the legal footer (signed out only, last). On a signed-out first visit the guided item is the first-game card, not the guided row (audit checklist item 1). Each button names its action ("Sign in to play", not "Play"). No element reads as just "button" or an image file name | unlabelled control P1; unreachable primary action P0 |
| V2 | Home, signed in | Swipe through | Streak strip reads "Daily streak: N days", each day has a state. Stats read as text. Bottom tab bar items read name and selected state | P1 |
| V3 | Sign-in dialog | Open it | Focus lands on the email field; swiping cannot reach Home behind it; Close returns focus to the Sign in button | dialog traps focus with no exit P0; others P1 |
| V4 | Account menu | Open it, then two-finger scrub | Focus goes into the menu; scrub closes it; focus returns to the account button | P1 |
| V5 | Play vs Fritz hub and setup | Swipe through tier and tile-count choices | Every option reads its name and selected state; Start Match is reachable | P1; cannot start a match P0 |
| V6 | Daily Fritz hub | Swipe through, start set | Game 1 start, locked games 2 and 3 read as locked (set progression, not a bug), Leaderboard reachable | P1 |
| V7 | Puzzle Rush hub and run | Swipe through, play 20 s | Hub reads; during the run the timer and stage changes are reachable; result reads score. Whether the run is playable by VoiceOver is not claimed; note what happens | hub P1; app crash P0 |
| V8 | Match screen, board | Swipe through the board | Records what a user hears for the board (it is a visual playing surface; audit row 25 expects no spoken placement targets). Note it, do not fail it for this alone | note only (P2, row 25) |
| V9 | Match screen, hand tiles | Swipe through the hand | Each tile reads its two pip counts and its selected state (`aria-pressed`) | unnamed tile P1 |
| V10 | Match screen, turn changes | Play a Fritz game with VoiceOver on and wait for Fritz | "Your move" and the opponent state are spoken when the turn changes without moving focus (`TurnStatus` is `role="status"`) | silent turn change P1 |
| V11 | Match screen, score changes | Win a hand | The new score is reachable by swipe and the hand-over dialog is announced as a dialog. Since this fix a polite live region (`ScoreChangeAnnouncer`, `data-ui="score-announcer"`) says the final totals once after a change (for example "Score update: You 35, Fritz 20. You scored 15."), not on every count-up tick and not on screen open; the animated score stays `role="img"` with the final value as its label (`client/src/components/AnimatedScore.tsx`). Record whether VoiceOver speaks it once, in a sensible place in the queue, and whether it collides with the turn announcement or the score toast (+N, `role="status"` polite). In multiplayer it also fires for hand-end bonus points while the hand is inactive. This improves announcements only: it is **not** a claim that a match is playable with VoiceOver, and the store listing must not say so | P2 unless the result cannot be reached (P0) |
| V11a | Profile, Block or Unblock | Open another player's profile, turn VoiceOver on, double-tap Block, then Unblock | The confirmation toast (`role="status"`, polite, inside `ToastLiveRegion`) is spoken once, not on screen mount and not twice, and does not talk over or repeat `ScoreChangeAnnouncer` or the score toast (V11). The toast text also appears on screen unchanged. Known limit: a toast set in the same render as a route change may not be announced | silent confirmation P1; double announcement P2 |
| V12 | Leave-game dialog | Open from the match menu | Reads as a dialog, Cancel is first, the match behind is not readable, Escape or two-finger scrub = Cancel | P1; trap P0 |
| V13 | Result screens (Play vs Fritz result, Daily Fritz result and set interstitial, game over) | Finish a game | Announced as dialogs; Rematch, Review (if the build has it), Home and Share are reachable and named; focus restored on close | cannot leave P0 |
| V14 | Share preview | Open from Daily Fritz result | Cancel returns to Share Result; sheet reads | P1 |
| V15 | Settings | Swipe through | Sound, Fast Fritz and Haptics read on or off; Privacy, Terms and Support read as links; Delete account asks for confirmation and that confirmation is a dialog you can cancel | unlabelled toggle P1; cannot cancel Delete P0 |
| V16 | Learn and How to Play | Rotor to Headings | Headings let you move between lessons | P2 |
| V17 | Dialog escape, all of the above | In each dialog, two-finger scrub, and (if you have a keyboard paired) Escape | Closes or cancels; never leaves you inside | P0 if it cannot be left |
| V18 | Rotor and Screen Curtain | Triple-tap three fingers to turn the screen off and run V1 and V10 | Spoken content is complete without the screen | P1 |

Announcements (V10, V11) to also record: whether a **draw**, a **pass** and **opponent disconnect** is spoken. The disconnect banner is
`role="status"` (`client/src/match/OpponentDisconnectBanner.tsx`), the live regions in `client/src/match/LiveMatchScreen.tsx` are `polite` and
one is `assertive`: confirm the assertive one is not spoken on every move (it would be noisy).

## 2. Dynamic Type and larger text, in landscape

Important: the app runs in a web view. Text in a web view follows iOS Larger Text only if the CSS opts in (for example `font: -apple-system-body`).
A search of `client/src` for `-apple-system-body` and `text-size-adjust` found no match on 2026-12-24 (not verified beyond that grep). Expectation:
**Larger Text probably changes nothing**, and that is acceptable for v1 only if you confirm text is readable at the default size.

How to check:
1. Settings, Accessibility, Display and Text Size, Larger Text, turn on Larger Accessibility Sizes and drag to the largest size.
2. Relaunch the app (the web view reads it at launch). Open Home, Play vs Fritz setup, a match, a result dialog, Settings.
3. Record: did any text size change (yes or no); if yes, is anything clipped, overlapping or unreachable in landscape (the short screen is the
   risk).

| # | Check | Pass criterion | Fails as |
|---|---|---|---|
| T1 | Larger Text has no effect | Nothing breaks and the default size is readable (record as "ignored by web view") | P2 (post-launch roadmap: honour Larger Text) |
| T2 | Larger Text does take effect somewhere | Primary buttons and the hand stay reachable, nothing clipped | clipped primary action P0, else P1 |
| T3 | Display Zoom (Settings, Display and Brightness, Display Zoom: Larger Text) | Layout still fits landscape | clipped primary action P0 |
| T4 | Bold Text on | Nothing overflows | P2 |

## 3. Reduce Motion

Settings, Accessibility, Motion, Reduce Motion on (Prefer Cross-Fade Transitions on too), relaunch.

Code-side finding (read-only, 2026-12-24): see "Code-side reduced-motion audit" below. In short, `client/src/styles/responsive.css` has a global
`prefers-reduced-motion: reduce` catch-all that shortens every CSS animation and transition to 0.01 ms and runs animations once, and the board
camera, score count-up and tile flight check `useMotionAllowed`. Whether WKWebView reports iOS Reduce Motion as `prefers-reduced-motion: reduce`
is expected but **not verified on a device**: that is what this section checks.

| # | Check | Pass criterion | Fails as |
|---|---|---|---|
| M1 | Home and Daily Fritz hub | Nothing loops or drifts; hero art is still | P2 |
| M2 | Match, play a hand | Tiles appear in place without flying; the board does not glide; score changes without counting | P2 |
| M3 | Dialogs open and close | No slide or scale; content just appears | P2 |
| M4 | Loading screens and spinners | Loading is still understandable when the spinner does not turn (the global rule runs a spinner once, so a stopped spinner can look frozen) | P1 if a load looks hung |
| M5 | Toggle Reduce Motion off again and relaunch | Motion returns (confirms M1 to M3 were the setting, not a missing animation) | note only |
| M6 | If M1 to M3 still show motion | The web view is not forwarding the setting | P1 (a fix is a small client change, but not verified) |

## 4. Contrast on the dark theme

Where to look: Home, hubs, Settings, match HUD, result dialogs, in a dim room and in sunlight, brightness at 50 percent and at auto.
Settings, Accessibility, Display and Text Size, Increase Contrast on, then repeat.

| # | Check | Pass criterion | Fails as |
|---|---|---|---|
| C1 | Body text and buttons | Readable at 50 percent brightness without effort. The audit measured fixed rows 8 to 10, 15 | unreadable primary text P1 |
| C2 | Known weak spots (audit P2 rows 16, 18, 20, 23): Daily Fritz hub captions over art, Puzzle Rush tab labels, Play vs Fritz stat labels, Home subtitle | You can read them in normal use. Write which you cannot | P2 each |
| C3 | Increase Contrast on | Labels from audit rows 8 to 10 remain readable | P2 |
| C4 | Sunlight or max-brightness glare | Dark pip dots on tiles are distinguishable | P1 if tiles cannot be told apart |

## 5. Tap targets

The audit measured targets in a browser; this checks real thumbs. Where to look: Settings buttons, dialog close, "Forgot password", hub buttons,
the hand tiles, the bottom tab bar. Pass criterion: you hit the intended control on the first try 10 times in a row; the hand never picks the
wrong neighbouring tile (also in `docs/DEVICE_PASS.md` flow 2). Known sub-44 px targets, all P2 unless they cause a mis-tap: audit rows 14, 17,
19, 21, 22 (hub buttons 40 px, Play card buttons 40 px, leaderboard link 32 px). A control you cannot reliably hit with a normal thumb on the small
phone is P1; one you cannot hit at all is P0.

## 6. Colour-only information

Settings, Accessibility, Display and Text Size, Color Filters, Grayscale on (and, once, Differentiate Without Color on). Pass criterion: you can
still tell whose turn it is, which tile is selected, which hand tiles are playable, win from loss on a result card, and locked from available
on Daily Fritz. Expected sources of risk (code-read, unverified): the your-turn versus opponent-turn label in `TurnStatus` has text, so that is
likely fine; selected and playable tile states (`.highlight`, `aria-pressed`) may be colour or glow only; verify. A state that cannot be told
apart in grayscale in a primary flow is P1; where it only affects a decoration it is P2.

## 7. Haptics and sound toggles

Where to look: Settings, Sound and Haptics (`client/src/screens/SettingsScreen.tsx`). Pass criterion: Sound off silences tile, score and result
sounds immediately and survives relaunch; Haptics off stops taps vibrating and survives relaunch; with the hardware silent switch on, there is
no sound regardless (`docs/ios-device-checklist.md` covers audio in depth); VoiceOver reads each toggle as on or off. Wrong state after
relaunch is P1; sound that ignores the toggle is P0 only if it plays with the toggle off in a rated match, else P1.

## 8. Switch Control smoke

Settings, Accessibility, Switch Control, Switches, add Screen as a switch (tap anywhere, Full Screen). Recipe, Auto Scanning on. Pass criterion:
you can sign in, start Play vs Fritz, play one tile (or draw), open the menu, leave the game and reach Home, using only the switch. This is a
smoke run, not a full audit: not completing the match by switch is expected (board end selection, row 25) and is P2. Being unable to leave a
dialog or the match is P0.

## 9. Bold Text and Button Shapes

Bold Text: see T4. Button Shapes (Settings, Accessibility, Display and Text Size, Button Shapes on): web content is not drawn by iOS, so
expect no change; record "no effect". P2 at most.

## 10. LCP on the iPhone (part of the device pass, owner ruling 2026-12-26)

On one of the two phones, measure Largest Contentful Paint on the signed-out production Home: 5 cold loads, write down the median and the LCP element, following `docs/lcp-device-measurement.md` (Method A). It is a measurement, not a pass/fail: the lab figure (4.05 to 4.10 s) is the only number so far, and this one replaces it as the device figure. Record it in the results table of that document and in the result sheet below. Not run yet.

## Result sheet

| Item | Phone A | Phone B | Severity | Recording |
|---|---|---|---|---|
| V1 to V18 | | | | |
| T1 to T4 | | | | |
| M1 to M6 | | | | |
| C1 to C4 | | | | |
| Tap targets | | | | |
| Colour-only | | | | |
| Haptics, sound | | | | |
| Switch Control | | | | |

## Code-side reduced-motion audit (read-only, 2026-12-24)

Method: grep over `client/src` at `origin/main` `8b61167c`. No code changed. A device is still needed to confirm iOS forwards the setting.

**What exists**
- Global catch-all: `client/src/styles/responsive.css` lines 48 to 58, imported once from `client/src/App.tsx`. Under `prefers-reduced-motion: reduce` it sets
  `animation-duration: 0.01ms !important`, `animation-iteration-count: 1 !important`, `transition-duration: 0.01ms !important` and
  `scroll-behavior: auto !important` on every element and pseudo-element. That covers every CSS animation and transition in the app, including the
  19 stylesheets below that have no guard of their own.
- JS: `client/src/ui/motion.ts` (`useMotionAllowed`: false under reduce or a hidden tab). Used by `components/Board.tsx` (camera spring snaps,
  `useBoardCameraSpring.ts`), `hooks/useAnimatedScore.ts` (count-up skipped) and the tile flight (`components/board/useTileFlight.ts` header says
  its caller already excludes reduced motion).
- 33 stylesheets also carry their own `prefers-reduced-motion` blocks (placement feedback, turn status, toast, match HUD, Daily Fritz, Puzzle
  Rush, home hub, screen loader, rotate overlay and others).

**Stylesheets with `@keyframes` or `animation:` and no own guard** (covered only by the global catch-all; listed so a reviewer can see which
animations have never had an explicit reduced variant):
`index.css`, `ui/leaderboardPage.css`, `home/components/HomeStreakStrip.css`, `learn/learnHowToPlayImmersive.css`,
`learn/learnHowToPlayRacehorse.css`, `learn/academy/learnAcademy.css`, `auth/authModal.css`, `match/RoomRecoveryBar.css`, `learning/coach.css`,
`tournament/tournamentHub.css`, `tournament/tournamentResult.css`, `journey/racehorseJourney.css`, `matchmaking/matchFoundOverlay.css`,
`styles/match-gameplay.css` (5 keyframes, the largest), `components/leaveGameModal.css`, `components/match-score-header.css`,
`components/handOver/handOverModal.css`, `components/primitives/Modal.css`, `multiplayer/privateMatchLobby.css` (4 keyframes).
In-scope for v1 among these: sign-in dialog (`auth/authModal.css`), modals (`components/primitives/Modal.css`), leave-game and hand-over dialogs,
match gameplay and score header, quick-match found overlay (`matchmaking/matchFoundOverlay.css`), Home streak strip, room recovery bar.
Tournament, Journey and private lobby are OUT of v1.

**Gaps and risks (no change made)**
1. Spinners and "pulsing" indicators: the catch-all runs an `infinite` animation once, so a loading spinner stops after its first frame and can
   look hung (`styles/screen-loader.css` has its own guard; check the others on device, item M4).
2. JS-driven motion not gated by `useMotionAllowed` in the grep: `components/board/contactRing.ts` (`ring.animate(...)`, reached from the tile
   flight, so likely gated by the same caller, not verified) and `modules/player-turn/usePlayerDrawAnimation.ts` (uses `requestAnimationFrame`;
   whether it checks reduced motion was not established). The Web Animations API is not covered by the CSS catch-all.
3. `scroll-behavior: smooth` in `learn/howToPlay/howToPlayArticle.css` (has an own guard) and `screens/settingsScreen.css` line 30 (no own guard;
   the catch-all sets it to `auto`).
4. Because the catch-all is the only defence for most screens, anything that moves its `@media` out of the cascade or changes it to non-`!important`
   would silently remove coverage for 19 stylesheets. There is no test pinning the catch-all that was found in this search (not verified:
   search was by file name and grep). Cheap hardening, P2: a unit test that reads `responsive.css` and asserts the block.
5. The earlier audit's automated check covered 12 screens and found no animation running under reduce, but did not cover the match and Puzzle Rush
   play views (`accessibility-pass-2026-12-23.md` row 26). The match and Puzzle Rush play views are where this device pass adds information (M2).
