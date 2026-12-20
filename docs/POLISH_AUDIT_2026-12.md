# Polish audit: what a v1 player sees (2026-12-19)

Evidence first. Every finding below has a screenshot in `docs/polish-audit/` (41 JPEGs, each under 80 KB, numbered; the table links them). Nothing was fixed. Five fix batches that fit before the **2027-01-15** freeze are in section 6, with bundle cost.

## 1. How this was done, and what it cannot show

**Tool.** `client/tooling/polish-tour/` (new folder, not in CI, not in any workflow or npm script): a Playwright tour that starts the same local game server the e2e suite uses (in-memory Daily Fritz store, `Bearer e2e-daily-fritz` sign-in shim, **no database**) and a client dev server on its own port with the iOS build flags (tournaments, guest play and review **off**). It makes `@capacitor/core` report platform `ios` (it checks `webkit.messageHandlers.bridge`), so the app takes its real native paths (no tournament tab, native Home, native legal footer), adds `rh-native` and landscape safe areas, and captures 667x375 (iPhone SE), 844x390 (iPhone 14/15) and 932x430 (Pro Max). Run notes are in `client/tooling/polish-tour/README.md`.

**Measured in Chromium on a Mac, not on an iPhone.** Timings are relative: a production-flag build served by `vite preview`, headless Chromium, CDP CPU throttling. Nothing here was seen on a real device. The simulator frames from the earlier launch work are a separate, also-not-real-device, source.

**Four honest limits that shape the evidence:**
1. **No database, so no real multiplayer game.** With no Supabase the host's *Start Match* answers "Hand update couldn't be saved" (the server persists matches), and rated Quick Match needs a verified account. What was captured for multiplayer: Quick Match up to *searching*, private rooms (create, wait, join by code, join by link, full-room link), and the **in-game, disconnect, reconnect, idle and game-over states rendered from the real components in a harness** (`e2e/harness/*` and `tooling/polish-tour/harness/live-match.html`, fixture data). Those are marked *harness* below. The harness has no real layout height, so its clipped rack is **not** reported.
2. **Signed-in screens use fixture data or the no-database server**, so empty and "Loading…" states on Games, Leaderboard, Stats and Rating History are environment, not findings. The Privacy Policy's "[effective date — to be confirmed]" is a dev placeholder that the iOS release guard refuses to ship.
3. **The laptop's network blipped during early runs**, which painted the app's "You're offline" banner on captures; those were recaptured with a guard (`navigator.onLine`), and the offline banner is reported only where it was deliberately provoked.
4. **Puzzle Rush play needs a real database row** (its runs have a foreign key), so only its hub was captured.

**Not checked:** sound and haptics (no audio or haptic evidence at all), real touch accuracy, VoiceOver and dynamic type (only automated tap-target and text-size counts), contrast ratios (judged by eye), a real Quick Match or idle forfeit, sign-up, sign-in, password reset and delete-account flows, Journey and Tournament (out of v1), review screens (off in the iOS build), friend profiles with data, scroll behaviour of inner panels beyond five controls probed.

## 2. Summary

- **First impression is strong.** Home, Fritz, the hand-over card and the result cards look premium and consistent at all three sizes ([1](polish-audit/01-home-first-run-844x390.jpg) [29](polish-audit/29-fritz-pregame-draw-844x390.jpg) [31](polish-audit/31-fritz-ingame-844x390.jpg) [33](polish-audit/33-fritz-hand-over-844x390.jpg) [34](polish-audit/34-fritz-result-844x390.jpg)).
- **Three things look broken**, in the order a player meets them: the in-match status banners (opponent disconnected, reconnecting, **idle forfeit warning**) are drawn behind the turn pill and cannot be read ([35](polish-audit/35-mp-opponent-disconnected-harness-844x390.jpg) [36](polish-audit/36-mp-own-reconnecting-harness-844x390.jpg) [37](polish-audit/37-mp-idle-warning-harness-844x390.jpg)); the signed-in Settings cards overprint their labels at 667 and 844 ([11](polish-audit/11-settings-overprint-667x375.jpg) [12](polish-audit/12-settings-overprint-844x390.jpg)); and at 667x375 the status pill is covered by the OPEN chip, so "YOUR MOVE" reads "…OVE" ([30](polish-audit/30-fritz-thinking-pill-covered-667x375.jpg) [32](polish-audit/32-fritz-14-tiles-pill-covered-667x375.jpg)).
- **The tightest size, 667x375 (iPhone SE), has the most defects**: clipped cards, truncated copy, a primary button half off-screen. Everything else is mostly fine at 844 and 932.
- **First failure states are good in places and silent in others.** Daily Fritz's "Couldn't load… may be waking up" is clear ([23](polish-audit/23-daily-fritz-error-844x390.jpg) [26](polish-audit/26-asleep-daily-fritz-15s-844x390.jpg)); Quick Match gives no explanation for about 40 seconds on a sleeping server ([24](polish-audit/24-asleep-quick-match-3s-844x390.jpg) [25](polish-audit/25-asleep-quick-match-40s-844x390.jpg)).
- **Fritz feels slow to answer**: median 1.6 to 6.2 s per Fritz turn, up to 19 s, not related to tier (section 3).

Counts: **2 P0, 13 P1, 10 P2**. Effort adds to about 66 hours. (The native build has no first-run welcome modal at all, unlike the web build; recorded, not a defect.)

## 3. Feel measurements (production-flag build, headless Chromium, one machine)

| Measure | Result | Target (and why) | Reading |
|---|---|---|---|
| Cold start to Home content | 2.3 s at 1x; 2.4 s at 4x (3 runs each; FCP = LCP 2.0 to 2.3 s) | Home visible in 1.5 s or less on a mid-range iPhone (assets are local in the app) | **Misses**, and it is not CPU-bound: the CPU probe shows the throttle works (19 ms at 1x, 72 ms at 4x) yet Home barely moves. 1.8 s to DOMContentLoaded for 1.0 MB over 82 requests on localhost points at waiting (fonts, a minimum splash time or the first API call), not work. Not diagnosed. |
| Layout shift on Home load | CLS 0.004 | under 0.1 | Good |
| Long tasks during load | one 133 ms task in one of three runs at 1x; two tasks of about 65 ms in every run at 4x | none over 100 ms at 4x | Good at 4x |
| Tap a hub tab to the next screen | 39 to 207 ms at 1x; 88 to 100 ms at 4x | under 100 ms typical, 200 ms worst | Good |
| Tap a placement zone to the tile on the board | median 11 ms at 1x, 31 ms at 4x; p90 97 ms at 1x; **p90 1.6 s at 4x** and a 1.6 to 1.8 s maximum at both | tile visible within 100 ms (p90), at rest within 300 ms | Median is fine; the 1.6 s outliers could not be attributed (possibly Fritz's reply racing the measurement). Treat as a lead, not a result. |
| Tile settles after the tap | median 124 ms at 1x, 154 ms at 4x; max 533 / 1,789 ms | 300 ms | Fine typically |
| **Fritz turn (our tile placed to "YOUR MOVE" again)** | 1x: Rookie 6.1 s, Standard 3.5 s, Elite 6.2 s, Master 5.7 s (medians; maxima 10 to 19 s). 4x: 2.8 / 2.4 / 1.6 / 1.8 s (maxima 4 to 14 s). 8 turns per cell, one game each. | median 2 s or less and nothing over 5 s against a casual bot (my choice: chess apps answer a bot in about a second) | **Misses.** The time includes Fritz drawing several tiles and the app's own pacing, so it is not engine speed. It is not ordered by tier (Rookie is not faster than Master), and 1x is slower than 4x, which I cannot explain (variance, move mix, or the paced animation). Indicative only. |
| Animations in play | tile flight **1,138 ms**; board zone 600; hand deck 550; top rail 500; score digits 360; tile ring 280; unplayable shake 160 | feedback 400 ms or less, transitions 700 ms or less | The 1.1 s flight is the outlier (it repeats on every draw). |
| Layout shift during a match | CLS 0.04 to 0.12 (16 matches; 2 above 0.1: 0.1045 and 0.119) | under 0.1 | Borderline; the camera re-fit and the score chips are the likely sources (not traced). |

## 4. Rubric coverage

| Rubric | What was seen | Where the findings are |
|---|---|---|
| First impression | Home, Daily cards, Fritz game: premium, dark, restrained, consistent ([1](polish-audit/01-home-first-run-844x390.jpg) [31](polish-audit/31-fritz-ingame-844x390.jpg)) | none |
| Clarity | Mostly good; HUD banners unreadable, truncated card copy, ambiguous disabled buttons | P0-1, P1-3 to P1-8 |
| Feedback (sound, haptics, motion) | **Sound and haptics: not checked.** Motion durations measured (section 3) | P1-13, P2-10 |
| States (loading, empty, error, offline, asleep, rate-limited, signed out) | All captured; see the table | P1-7 to P1-12, P2-5 |
| Consistency (spacing, type, colour) | Colour and type consistent; spacing collisions at 667 | P0-2, P1-1 to P1-6, P2-1 to P2-3 |
| Touch ergonomics | Counted, not tapped: median 2 targets under 44 px per screen; worst at 844: Social feed 9, Settings 8, How to Play 7. Document overflow 0 on every screen (the shell is locked, as designed). | P2-6 |
| Copy | One raw server string leaks; one message is excellent ([18](polish-audit/18-invite-link-full-room-toast-667x375.jpg)) | P1-12 |
| Accessibility | Automated only: 31 to 32 of 46 screens at each size contain text under 11 px. **Labels and VoiceOver not checked.** | P2-6 |
| Performance | Section 3 | P1-13 |

## 5. Findings

Severity: **P0** blocks a v1 flow or looks broken; **P1** a player notices; **P2** nice to have. Effort is my estimate in hours including a Playwright geometry check. "Where" says which size shows it. *harness* = real component with fixture data.

| ID | Sev | Where | What I see | Screenshot | Effort | Files |
|---|---|---|---|---|---|---|
| P0-1 | P0 | In-match, all sizes (*harness*) | The opponent-disconnected banner, the "Connection lost — reconnecting…" bar and the **idle-forfeit warning** are drawn on top of or behind the turn pill: only slivers of the text show ("…to reconnect.", "M…:59"). The warning that prevents a forfeit cannot be read. Confirm in a real match. | [35](polish-audit/35-mp-opponent-disconnected-harness-844x390.jpg) [36](polish-audit/36-mp-own-reconnecting-harness-844x390.jpg) [37](polish-audit/37-mp-idle-warning-harness-844x390.jpg) | 8 | `match/LiveMatchScreen.tsx`, `match/OpponentDisconnectBanner.css`, `match/IdleForfeitBanner.tsx`, `styles/native-landscape.css` |
| P0-2 | P0 | Settings, signed in, 667 and 844 | Handle, Email and Password cards print their field labels over the inputs and the helper text over the fields; "Update password" is cut off; the Legal list is cut at the bottom (all reachable by an inner scroll, probed) | [11](polish-audit/11-settings-overprint-667x375.jpg) [12](polish-audit/12-settings-overprint-844x390.jpg) | 3 | `screens/SettingsScreen.tsx`, `screens/settingsScreen.css` |
| P1-1 | P1 | Fritz game, 667 | The OPEN chip covers the status pill: "FRITZ IS THINKING…" reads "HINKING…", "YOUR MOVE" reads "…OVE" (in the 14-tile game too) | [30](polish-audit/30-fritz-thinking-pill-covered-667x375.jpg) [32](polish-audit/32-fritz-14-tiles-pill-covered-667x375.jpg) | 2 | `styles/native-landscape.css`, `components/TurnStatus.tsx` |
| P1-2 | P1 | Puzzle Rush hub, 667 | "Start Puzzle Rush" starts at y=360 of 375: half off-screen, with no scroll cue (reachable after scrolling, probed); stage cards wrap "Warm-\nUp" and cut "Puzzles 9…" | [13](polish-audit/13-puzzle-rush-cta-clipped-667x375.jpg) | 2 | `puzzleRush/PuzzleRushHubView.tsx`, `puzzleRush/puzzleRush.css` |
| P1-3 | P1 | Learn hub, all sizes | Card descriptions cut to three words with an ellipsis ("Learn the rules an…") | [8](polish-audit/08-learn-descriptions-truncated-844x390.jpg) | 2 | `learn/LearnHome.tsx`, `learn/learn.css` |
| P1-4 | P1 | How to Play step 1, 667 and 844 | The amber "momentum swings" callout is a thin sliver at 667 (text hidden) and its last line is cropped at 844 | [9](polish-audit/09-how-to-play-callout-sliver-667x375.jpg) [10](polish-audit/10-how-to-play-callout-cropped-844x390.jpg) | 2 | `learn/howToPlay/howToPlayModules.ts`, `learn/learn-pvf-theme.css` |
| P1-5 | P1 | Guided game, 667 and 844 | Lesson card text runs past the card at 667 ("the hand later" cut); the board column is narrow so board tiles are about 25 px at 844. The lesson is 77 steps. | [2](polish-audit/02-guided-lesson-card-clipped-667x375.jpg) [3](polish-audit/03-guided-board-small-844x390.jpg) | 4 | `learn/learnGuidedMatch.css`, `learn/guidedMatch/*` |
| P1-6 | P1 | Single Player hub, 667 and 844 | 667: the Ghost Mode card is cut at the right edge with no cue. 844: card copy and "WIN RATE" / "CONFIDENCE" labels run under the mascot art | [4](polish-audit/04-solo-hub-ghost-card-clipped-667x375.jpg) [5](polish-audit/05-solo-hub-labels-under-art-844x390.jpg) | 3 | `screens/SinglePlayerModes.css`, `screens/SinglePlayerHubScreen.tsx` |
| P1-7 | P1 | Quick Match on a sleeping server | The Find Match button is dimmed with **no explanation for about 40 s**, then "Waking up game server… Retry now". Daily Fritz is better: at 15 s "The game server may be waking up" with Retry | [24](polish-audit/24-asleep-quick-match-3s-844x390.jpg) [25](polish-audit/25-asleep-quick-match-40s-844x390.jpg) [26](polish-audit/26-asleep-daily-fritz-15s-844x390.jpg) | 3 | `matchmaking/MatchmakingScreen.tsx` |
| P1-8 | P1 | Quick Match, signed out | Find Match is muted like a disabled button with no reason and no sign-in prompt (what a tap does: not checked) | [15](polish-audit/15-quick-match-signed-out-844x390.jpg) | 2 | `matchmaking/MatchmakingScreen.tsx` |
| P1-9 | P1 | Home, server error, 667 and 844 | "Status unavailable" on both cards and "Streak unavailable right now" with truncated sub-copy; the **Retry link appears only at 932**, not at 667 or 844 | [21](polish-audit/21-home-error-no-retry-667x375.jpg) [22](polish-audit/22-home-error-with-retry-932x430.jpg) | 2 | `screens/HomeScreen.tsx`, `home/components/HomeStreakStrip.tsx` |
| P1-10 | P1 | Offline (device offline) | The red "You're offline" banner overlays the top 40 px of every screen, half-covering the logo and nav tabs; dismissible | [27](polish-audit/27-offline-banner-844x390.jpg) | 1.5 | `components/OfflineBanner.tsx`, `App.tsx` |
| P1-11 | P1 | Ghost Mode, signed out | A mostly empty panel; the only button, "Play Ghost", looks greyed and there is no Sign in action | [7](polish-audit/07-ghost-signed-out-844x390.jpg) | 2 | `ghost/GhostSetupScreen.tsx` |
| P1-12 | P1 | Social feed, signed out, 667 | The error state prints the server's raw text "SUPABASE_URL is required." The signed-in error state is clean ("The activity feed could not be loaded. Retry") | [19](polish-audit/19-social-raw-error-string-667x375.jpg) [20](polish-audit/20-social-error-state-844x390.jpg) | 1.5 | `social/ActivityFeedPanel.tsx` |
| P1-13 | P1 | Fritz turn pace (section 3) | Fritz answers in a median 1.6 to 6.2 s (max 19 s); not tier-ordered; the flying tile takes 1.1 s | n/a (timings, section 3) | 8 | bot match session pacing (search `Fast Fritz` in `screens/SettingsScreen.tsx` for the toggle; the delay constants were not pinned down), `match/gameLayoutLayers.css` |
| P2-1 | P2 | Fritz setup, 667 and 844 | "A world-class bot. Pick a tier and play." collides with the mascot; "Extended 14-tile forma[t]" is cut | [6](polish-audit/06-fritz-setup-collisions-667x375.jpg) | 1.5 | `bot/PlayVsFritz.css` |
| P2-2 | P2 | Daily Fritz hub, 667 and 844 | "Play Today's Set" label clipped; "Win Gam…" and "Win Game 1 fir…" truncated; the mascot caption collides with the art | [14](polish-audit/14-daily-fritz-truncation-667x375.jpg) | 1.5 | `dailyFritz/DailyFritzHubView.tsx` |
| P2-3 | P2 | Private lobby (guests) | Both seats read "Guest" with "—" and no "You" marker; the guest's disabled "Waiting for host…" looks like a pressable blue button | [17](polish-audit/17-private-lobby-guest-844x390.jpg) | 2 | `multiplayer/PrivateMatchLobbyMatchupView.tsx` |
| P2-4 | P2 | Game over, opponent left | The opponent's name turns into "Player 2"; "Your opponent has left the room." is small grey text | [41](polish-audit/41-mp-opponent-left-harness-844x390.jpg) | 1 | `match/LiveMatchScreen.tsx` (`GameOverOverlay`) |
| P2-5 | P2 | Rate-limited (HTTP 429) | Renders as the generic "Couldn't load… Please try again" with an instant Retry, no "wait a moment" | [28](polish-audit/28-rate-limited-844x390.jpg) | 2 | `dailyFritz/DailyFritzHubView.tsx`, `screens/HomeScreen.tsx` |
| P2-6 | P2 | Tiny text and targets | 31 to 32 of 46 screens contain text under 11 px (series and HUD captions are 7 to 8 px); median 2 targets under 44 px per screen, worst Social feed 9, Settings 8, How to Play 7 | [39](polish-audit/39-mp-game-over-harness-844x390.jpg) | 6 | several, start with `match/match-live.css`, `screens/settingsScreen.css` |
| P2-7 | P2 | Social, 667 and 844 | The right-hand column ("Recent highlights") is cut at the bottom | [19](polish-audit/19-social-raw-error-string-667x375.jpg) | 1 | `social/*` styles |
| P2-8 | P2 | Fritz setup, tier cards | Unselected tier subtitles ("Balanced", "Competitive", "Expert") are very dim | [6](polish-audit/06-fritz-setup-collisions-667x375.jpg) [29](polish-audit/29-fritz-pregame-draw-844x390.jpg) | 1 | `bot/PlayVsFritz.css` |
| P2-9 | P2 | Result cards | The Fritz result is a small card in a big dim screen; "Change setup" and "Home" are low-contrast grey | [34](polish-audit/34-fritz-result-844x390.jpg) | 1 | `bot/PlayVsFritzResultOverlay.tsx` |
| P2-10 | P2 | Match layout shift | CLS 0.10 and 0.12 in 2 of 16 match runs | [31](polish-audit/31-fritz-ingame-844x390.jpg) | 3 | `components/board/*`, `match/*` (not traced) |

**Looked good, no action:** Home ([1](polish-audit/01-home-first-run-844x390.jpg)); the Fritz pre-game draw, in-game board and hand-over card ([29](polish-audit/29-fritz-pregame-draw-844x390.jpg) [31](polish-audit/31-fritz-ingame-844x390.jpg) [33](polish-audit/33-fritz-hand-over-844x390.jpg)); both result cards ([34](polish-audit/34-fritz-result-844x390.jpg) [39](polish-audit/39-mp-game-over-harness-844x390.jpg)); the rematch-requested state ([40](polish-audit/40-mp-rematch-requested-harness-844x390.jpg)); the full-room invite link message ([18](polish-audit/18-invite-link-full-room-toast-667x375.jpg)); Daily Fritz error ([23](polish-audit/23-daily-fritz-error-844x390.jpg)).

**Not reproducible here, so not reported:** Games, Leaderboard, Stats and Rating History stuck on "Loading…" or showing "userId must be a registered player id" (fake user, no database); the 'LOADING…' frames after going offline (lazy chunks come from the dev server, a real app has them bundled).

## 6. Five fix batches before the 2027-01-15 freeze

Bundle cost is estimated against `client/bundle-ratchet-baseline.json` (JavaScript only; CSS is covered by the separate CSS ratchet, which must not gain `!important`, hex colours or gradients). Before #604, total JS had about 20 B of room, so **any batch that adds JavaScript must ship an offset** (merging #604 frees about 185 kB in the iOS build; #595 frees 34 kB of the index chunk but adds 1.8 kB total). Costs are estimates, not measurements.

| # | Batch | Fixes | Player impact | Effort | Bundle cost | When |
|---|---|---|---|---|---|---|
| 1 | **Nothing in a match may hide the status** | P0-1, P1-1 | Highest: this is the forfeit warning and the disconnect message. Add a geometry test on the LiveMatchScreen harness (no two top-rail elements overlap) | about 10 h | CSS only; JS 0 to 150 B | week of 21 Dec |
| 2 | **Fit the tight screens** | P0-2, P1-2 to P1-6, P2-1, P2-2, P2-8 | A SE-size iPhone is where the app looks worst: cards, copy and one primary button | about 18 h | CSS only; JS 0 B (copy edits a few bytes) | 21 Dec to 28 Dec |
| 3 | **Failure and waiting states say what is happening** | P1-7 to P1-12, P2-5 | Cold-start on a free server is the reviewer's and a new player's first impression; Retry everywhere; no raw server text | about 14 h | JS +0.4 to 0.9 kB (state and copy); needs an offset first | 28 Dec to 4 Jan |
| 4 | **Fritz pace and motion** | P1-13, P2-10 | Every game is paced by it; needs an owner decision on target pace and a real-phone check | about 11 h | JS about 0 (constants); CSS durations | 4 Jan to 11 Jan, then verify in the device pass |
| 5 | **Small clarity** | P2-3, P2-4, P2-6, P2-7, P2-9 | Names and "You" in the lobby, readable captions, larger targets | about 14 h | JS +0.3 to 0.6 kB | only if time remains before 11 Jan; later items move to after launch |

Total about 67 hours across the batches (the table above sums to 66; both are estimates). From **2027-01-11** the device pass starts (LAUNCH_STATUS section 5) and only P0 fixes should merge, so batches 4 and 5 are the ones to cut if the schedule slips.
