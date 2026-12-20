# Polish tour

Screenshot and measurement tour behind `docs/POLISH_AUDIT_2026-12.md`. **Not part of CI**: it lives outside `client/e2e`, and no workflow or npm script runs it.

It starts the local game server the e2e suite uses (in-memory Daily Fritz store, the `Bearer e2e-daily-fritz` sign-in shim, **no database**) and a client dev server on port 5391 with the iOS flags (tournaments, guest play, review off). The page is made to report the `ios` platform to `@capacitor/core` (a stub of `webkit.messageHandlers.bridge`), gets the `rh-native` class and landscape safe areas, and is captured at 667x375, 844x390 and 932x430.

```
cd client
export TOUR_OUT=/some/scratch/dir            # PNGs go to $TOUR_OUT/png/<size>/, notes to $TOUR_OUT/notes/
npx playwright test -c tooling/polish-tour/playwright.config.ts a2-screens   # one group, all three sizes
TOUR_VIEWPORTS=844x390 npx playwright test -c tooling/polish-tour/playwright.config.ts e-failure
TOUR_PROD=1 npx playwright test -c tooling/polish-tour/playwright.config.ts m-measure   # measurements: production build, run alone
node tooling/polish-tour/sheet.mjs $TOUR_OUT sheet-name capture-a capture-b             # contact sheet of the three sizes side by side
```

| File | What it does |
|---|---|
| `a1-firstrun`, `a3-guided` | first run and the guided game (advanced with its own buttons) |
| `a2-screens` | every static screen, signed out and signed in (fixture data where the fixture has it), with overflow, small-target and tiny-text counts |
| `b-fritz` | Play vs Fritz at each tier to the result screen, plus the 14-tile deal |
| `d-multiplayer` | Quick Match to *searching*, private rooms (code, valid link, full-room link) and the harness-rendered in-game and result states |
| `e-failure` | loading, error, offline, server asleep (requests that never answer) and rate-limited (429), simulated at the network layer |
| `m-measure` | cold start, tap to tile, Fritz turn time (from a turn-indicator log), animation durations, layout shift, at 1x and 4x CPU |
| `z-reach` | can a clipped control be scrolled into view and hit-tested |
| `harness/live-match.html` | the real `LiveMatchScreen` with query-string variants (`opp=1`, `recovery=reconnecting\|resyncing\|failed`, `idle=1`, `turn=me`) |

Limits to know before trusting a number: no database means a real two-player game cannot start (the server persists matches) and rated Quick Match needs a verified account; the tour is resumable (it skips captures whose PNG exists, delete a file to redo it); on a laptop the network can blip and `navigator.onLine` paints the app's offline banner, so `shot()` waits for it. Timings come from Chromium on a Mac, not an iPhone.
