# Match feel audit, 2026-12-23 (launch polish lane B)

Scope: how a match feels in a Play vs Fritz (bot) match on a throttled phone profile, the result and share path of Daily Fritz, and what could not be measured. Evidence, not opinion. Tier A (tooling, one e2e spec, this doc): no `client/src` or `server/src` change. No P0 and no P1 was found, so no fix is in this PR (launch triage: nothing to fix is a valid outcome).

Builds on `docs/perceived-lag-phase1.md` and `docs/perceived-lag-phase1b-transitions.md` (2026-11-13). Several of their causes are already fixed on `main` (audio context created at idle, #508; board camera layout reads cut, `useBoardCamera.measure.test.tsx`), so the first-tap stall and the 79 forced layouts per placement are not re-measured here.

## Method (so it can be re-run)

Harness: `client/scripts/perf/matchFeel.mjs` (driver and in-page recorder) and `matchFeelSummary.mjs` (tables). Bot matches only.

```
VITE_SERVER_URL=http://127.0.0.1:3001 npx vite build --outDir /tmp/dist          # production build
node client/scripts/perf/staticServer.mjs /tmp/dist 5401 &                        # brotli + Vercel cache headers
node client/scripts/perf/matchFeel.mjs --mode bot --profile native --net 4g --cpu 4 --moves 20 --out run.json   # or --full for a whole game
node client/scripts/perf/matchFeelSummary.mjs run.json
```

* Profiles: `native` = iPhone 14 landscape (844x390, touch), `portrait` = iPhone 14 (390x844), `desktop` = 1440x900. CPU throttle by CDP `Emulation.setCPUThrottlingRate` (4x). Network: CDP `Network.emulateNetworkConditions`; `4g` = 40 ms latency, 12 / 6 Mbps; `3gfast` = 150 ms latency, 1.6 Mbps / 750 kbps (the Lighthouse mobile profile). This shapes HTTP only.
* Input to feedback: the page records the `pointerdown` `event.timeStamp` (so input delay is included), then a MutationObserver marks when the tile gains `.selected`, the drop zone `.placement-zone.active` appears, the board tile count rises, and the turn label text changes. Each mark is taken after the next paint (`requestAnimationFrame` plus a message-channel task). The driver taps a playable tile, then the zone, 20 times (or a whole game with `--full`).
* Jank: `PerformanceObserver` `longtask` and `long-animation-frame`, plus a `requestAnimationFrame` sampler that keeps frames over 32 ms. They are attributed to phase windows: deal (pre-game draw), draw (1.8 s after a boneyard tap), tile play (0.7 s after the zone tap), score change (a change in any `[class*="score"]` text, -0.1 s to +1.2 s) and match over (-0.3 s to +2.5 s). Windows overlap, so per-phase counts can exceed the totals; read the totals first.
* Local server and no Supabase; headless Chromium with software raster, so slow frames at desktop size say little about a GPU.

## Results: bot match, p50 / p95 in ms

| Profile | Select highlight | Tap tile to tile on board | Turn label change after own play | Bot reply (deliberate pacing included) |
|---|---|---|---|---|
| desktop, no throttle (20 plays) | 13 / 18 | 12 / 18 | 17 / 2074 | 1573 / 5717 |
| native 844x390, 4G, 4x CPU (20 plays) | 52 / 85 | 67 / 119 | 79 / 731 | 1578 / 11015 |
| native 844x390, 3G-fast, 4x CPU (20 plays) | 54 / 66 | 70 / 105 | 76 / 5607 | 1577 / 5503 |
| native 844x390, 4G, 4x CPU, one full game (66 plays) | 57 / 85 | 81 / 115 | 107 / 1460 | 1575 / 7567 |

(The drop-zone-visible row equals the select row: the zone is drawn in the same frame as the highlight.)

Reading it:

* Input feedback (select highlight) is under 100 ms at p95 in every profile, including 4x CPU. Nothing is over the 100 ms input budget at p50. Tile on board is 105 to 119 ms at p95 on the 4x phone profile: marginal, P2.
* The bot reply p50 is 1.58 s in every profile: it is the fixed Fritz pacing, not lag. The tails (5 to 11 s) are draw chains and passes. The turn label tail is the same thing (the label does not change while Fritz draws).
* No acknowledgement budget (300 ms) applies to a bot match: nothing waits on a server. Multiplayer acks were NOT measured (see below).

## Results: jank, native 844x390, 4G, 4x CPU, one full game (66 plays)

Totals: 27 long tasks over 50 ms (max 187 ms), 117 frames over 32 ms (max 218 ms), 1 page error (the benign `ResizeObserver loop` warning).

| Phase window | Windows | Long tasks (n, max ms) | Frames over 32 ms (n, max ms) |
|---|---|---|---|
| deal (pre-game draw) | 1 | 2, 102 | 4, 100 |
| draw | 253 | 50, 128 | 207, 133 |
| tile play | 66 | 2, 66 | 40, 68 |
| score change | 165 | 20, 125 | 99, 117 |
| match over | 1 | 1, 125 | 2, 117 |

Cause, where identifiable (long-animation-frame attribution, 18 frames over 80 ms): the three slowest (313, 206, 154 ms) have no script time over 10 ms, so they are style, layout and paint at 4x (a 4x throttle makes a 75 ms frame read 300 ms). The scripted ones are React render work in `vendor-core` (`wt`, 33 to 102 ms) and the app chunk (130 ms), usually next to a draw or a score change, with 28 to 74 ms of forced style and layout inside two of them. No audio start, image decode or listener leak showed up. Single tile plays are clean (2 long tasks in 66 plays). The other runs: 20 plays at 4G/4x had 9 long tasks (max 217 ms) and 3G-fast had 6 (max 124 ms) plus one unexplained 1.5 s frame (P2, not reproduced).

Verdict: draw and score changes at 4x are the roughest moments (a 100 to 190 ms hitch roughly every other draw or score pop on a 4x phone profile). On a real phone CPU the 4x factor is pessimistic. It is below the P1 bar: nothing is stuck or lost, and a fix is a render-breadth refactor of the match screen (days), not a day.

## Result and share (Daily Fritz)

`client/e2e/daily-fritz-result-share.spec.ts` (harness `e2e/harness/daily-result.html`) mounts the real Daily Fritz result card and the real share path (`shareOrCopy`, `useShareFeedback`) with `navigator.share` and the clipboard stubbed. At phone portrait, native landscape, short landscape and desktop it checks: the card renders, Share Result is inside the viewport with no horizontal overflow, the browser share sheet receives exactly one text containing the site domain and no `undefined`/`NaN`, the button reads Shared; without a share sheet the text is copied and the button reads Copied then returns; a refused clipboard reads "Couldn’t copy"; no console error. 60 of 60 passed with `--repeat-each=10 --retries=0 --workers=1`.

Finding: the button is **42 px tall on the web** (`.dfd__btn { height: 42px }`), under 44 px. In the installed app `touch-slop.css` adds a 44 px hit area, so the App Store build is fine; the web is 2 px short (P2, a CSS change, under an hour, left out to keep this PR tooling-only). The spec pins 42 as the floor so a regression is caught.

Not covered: the share wording table is pinned by `shareCard.wordings.test.ts` (unit); the build-time wording flag cannot be switched per page in a dev server, so the e2e runs the default wording. The native iOS share sheet cannot run in a browser (`shareOrCopy.nativeSheet.test.ts` covers it with the plugin mocked). The result screen after a bot match is already covered at every phone size by `fritz-end-card.spec.ts`; it has no share button.

## Findings

No P0. No P1.

P2 (queued after launch, none started):

| # | Item | Size |
|---|---|---|
| 1 | Multiplayer ack and opponent-move latency not measured. Run the real e2e helpers (`createPrivateLobbyAsHost`, `joinPrivateLobby`, `startPrivateMatchFromLobby`) with timing markers, plus a latency proxy for the socket (Chrome does not shape WebSocket frames); the existing `[mp-perf]` markers (`localStorage mp_debug=1`) already give emit, state and ack times. | 1 day |
| 2 | Multiplayer reconnect drills (offline then online mid-turn, tab background and foreground, socket drop during the opponent's move) are not written. In this environment (no Supabase) even the existing `multiplayer-in-match-reconnect.spec.ts` "transport loss" test cannot start a private match: Start Match shows "Hand update couldn’t be saved — try again" and `.game-screen` never appears (same failure on the unchanged helpers, so it is the environment, not a new regression). Needs a persistence stub or a Supabase-backed run first. | 1 to 2 days |
| 3 | Draw and score-change hitches on a 4x phone profile (100 to 190 ms): render breadth of the match screen. Profile with CPU profiles before touching. | 2+ days |
| 4 | Tile on board p95 105 to 119 ms at 4x. | with 3 |
| 5 | Web `.dfd__btn` is 42 px; make it 44 px on the web result card. | under 1 hour |
| 6 | One unexplained 1.5 s frame in the 3G-fast run; not reproduced. | 2 hours to chase |
| 7 | Hand-boundary multiplayer persistence waits (0.9 s host) from `perceived-lag-phase1b-transitions.md` remain; server side, Tier C. | Tier C, listed only |

Portrait (390x844): a phone in portrait shows the full-screen "Rotate to Play" overlay instead of the match, by design (`rotate-overlay.css`), so there is no portrait match to measure; the harness run wedged on it (screenshot taken and read). Not a defect.

## Not verified

Real devices (a real iPhone, GPU raster, real audio output), a real network (the 4G and 3G-fast profiles are emulated and shape HTTP only), multiplayer acks and opponent-move timing (P2 1), reconnect drills (P2 2), Supabase persistence latency, the native iOS share sheet, wording C end to end in a browser (unit-pinned only), the Daily Fritz match itself (only its result card was exercised).
