# Cold start to Home: why it is not 2.3 s, and what the floor is made of (2026-12-20)

Question from `docs/POLISH_AUDIT_2026-12.md` (measurements table): "cold start to Home content takes about 2.3 s regardless of CPU speed.
Fonts, a minimum splash time, or the first API call?" This is the diagnosis. **Nothing was changed in the app.**

## 1. Answer in four lines

1. **2.3 s does not reproduce.** The audit's own measurement (`client/tooling/polish-tour/m-measure.tour.ts`, M1 cold start: fresh context, production build,
   3 runs, same 82 requests / ~1.0 MB) re-run on `origin/main` today gives **Home at 0.80 s at 1x CPU and 1.0 s at 4x** (0.80, 0.80, 0.84 s and 0.98, 1.01, 0.99 s).
   The 1.5 s target is met on this build. The 2.3 s in the audit is most likely a loaded-machine measurement (macOS background load stalls runs, and the audit session was
   running other work), not a property of the app; section 5 says why that is an inference. It was never checked on a device.
2. **Not CPU-bound**, as the audit said: 4x CPU slowdown adds ~0.2 s, not 4x.
3. **What the time is made of** (production build, localhost, so no network latency): about **0.26 s** to first paint and to the loader, then a fixed
   **~0.30 s hold**, then Home at ~0.56 s on the best runs and ~0.80 s typical. The hold is **React's own Suspense reveal throttle**, not an app timer (section 3).
4. **The one thing that scales with the player's network is the Google Fonts stylesheet** (render-blocking `<link>` in `index.html`). Slowing it by 400 ms moves
   Home by +510 ms; removing it does not move Home (section 4). On a phone on cellular that request is the variable part of cold start.

## 2. Method and evidence

Production bundle (`vite build --mode ios`, served by `vite preview`), Chromium, 844x390, fresh browser context per run (cold HTTP cache, empty storage),
first-launch card dismissed, API available on loopback. Scripts, all in `client/tooling/polish-tour/` (not CI): `z-cold.tour.ts` (variants),
`z-cold2.tour.ts` (in-page timeline and waterfall), `z-cold3.tour.ts` (every timer of 50 ms or more in the first 900 ms).
Run: `TOUR_PROD=1 TOUR_OUT=<dir> npx playwright test -c tooling/polish-tour/playwright.config.ts z-cold` (and `z-cold2`, `z-cold3`).

### 2.1 Variants (median of 3, ms)

| Variant | Home visible | First contentful paint | Fonts CSS done | JS done |
|---|---|---|---|---|
| baseline | 804 | 548 | 216 | 609 |
| Google Fonts blocked (request aborted) | 822 | 108 | 13 | 419 |
| Google Fonts answered instantly (empty CSS) | 831 | 120 | 12 | 421 |
| Google Fonts delayed 400 ms | 1314 | 1028 | 620 | 1030 |
| API blocked (`:3001` aborted) | 807 | 320 | 218 | 613 |

Reading: blocking or instant fonts barely change Home (804 -> ~825: the floor below dominates), a **slow** font stylesheet adds ~0.5 s because scripts wait
behind a pending stylesheet, and a dead API changes nothing (Home renders before its first API call even starts).

### 2.2 In-page timeline (best runs, ms from navigation start)

`#root` has a child at 6 ms (the prerendered shell), first paint 244, the app's loader at 261, **every JS chunk Home needs finished by 303**, first contentful paint
(Home) **540**, `/api/home/daily-summary` request starts at 564 (after Home is on screen). Between 303 and ~560 nothing is loading and the main thread is idle
(no long task in those runs).

### 2.3 The hold, identified

`z-cold3` logged a burst of `setTimeout` calls from the same minified function in the entry chunk (`Cy`, called from `Fy`), each with a delay that counts
down to **the same absolute moment**: run 1: 278 + 292, 284 + 286, 307 + 263, 310 + 260 = **570 ms** every time; run 0: 419 + 266, 428 + 257 = 685 ms.
Reading the minified code at that offset shows React's scheduler: `(lanes & 62914560) === lanes && (u = pu + 300 - Je(), 10 < u)` then
`timeoutHandle = setTimeout(commit, u)` with the label `"Throttled"`. That is React 19's **Suspense reveal throttle**: once a fallback has been
committed, content that resolves later is held until 300 ms after the fallback appeared. The app's first render commits the loader (a lazy route chunk is
not yet resolved), so Home is revealed at about (loader time + 300 ms) even though it was ready ~250 ms earlier.

## 3. What was tried

An uncommitted experiment awaited `import('./AppRoutes')` and `import('./screens/HomeScreen')` before `createRoot`, hoping to avoid committing a fallback.
**It changed nothing** (loader still at ~265 ms, Home still at ~570 ms): a lazy component whose module is already cached still suspends once on first render,
so React still commits the fallback and starts the 300 ms clock. Reverted; no change is in the tree.

## 4. What would actually fix it (not done: not trivial, and product code)

| Option | Effect (estimate from the data above) | Cost / risk |
|---|---|---|
| Import the launch screen (`HomeScreen`) statically in the native build so the first render never suspends | removes the ~0.25-0.3 s hold; Home at ~0.3-0.55 s | grows the index chunk by Home's size; touches `routes/soloPlayRoutes.tsx` / entry wiring; needs a bundle-ratchet decision |
| Self-host the two fonts (already a deferred item in `native-surface-audit.md` §3) and drop the render-blocking Google `<link>` | removes the variable network term: +0.5 s at a 400 ms RTT disappears; also removes Google receiving the player's IP (see `app-privacy-answers.md` M3) | adds ~100-200 kB of font files to the app bundle (local, so no network); one HTML change plus `@font-face` |
| `<link rel="preload">` / non-blocking `media="print" onload` pattern for the fonts stylesheet | stops the stylesheet blocking first paint and scripts | brief fallback-font flash; smaller than self-hosting but keeps the third-party request |

The fonts option is the only one that also improves privacy, so it is the one to schedule first if cold start matters before launch.

## 5. Not proven

- **No device measurement.** All numbers are a desktop Chromium on loopback. On an iPhone the assets are local (so JS is fast) and the Google Fonts request
  is a real network round trip (here 0.2 s over a real connection to Google, not loopback); `docs/ops/app-store-candidate/device-matrix.md` still needs the
  real cold-start row.
- The 300 ms throttle is read from the minified bundle and matches React 19's documented behaviour; I did not bisect it by patching React. The "no change"
  result of the preload experiment is consistent with it but does not prove it by itself.
- The audit's 2.3 s: attributed to machine load because the identical harness gives 0.8 s now. I did not re-create the load, so that explanation is an inference.
