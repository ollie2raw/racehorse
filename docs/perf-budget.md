# Perf budget

One page. What the app costs a player in time and bytes, what each merged perf PR changed, what the budget is, and how to measure it again.
The numbers are from the Phase 1 / 1b reports (`perceived-lag-phase1.md`, `perceived-lag-phase1b-transitions.md`, measured 2026-11-13) and from the PR that changed each row.

**Rules**
1. A PR that changes one of these numbers updates its row in the same PR: the "now" column, the "last verified" date, and the PR in the history column. A perf PR that has no row adds one.
2. Numbers must come from the harness named in the row, with before and after from the same build and machine. If a number cannot be re-measured, say so in the Gaps section.
3. **Budget** is what a future PR must not exceed. `enforced` means a blocking CI check holds it (the Tier 1 budgets, see "Enforcement"); `proposed` means nothing enforces it yet, and the timing budgets stay report-only until they are calibrated on CI hardware.
4. Tags: **[M]** measured by the harness, **[C]** read from code, **[G]** guess. Everything below is [M] unless marked.

**How to measure** (all in `client/scripts/perf/`; phone = iPhone 14 landscape, CDP CPU throttle 4x, 10 Mbps / 150 ms RTT; desktop = 1440x900 at 1x; serve a production build with `node scripts/perf/staticServer.mjs <dist> <port>`; multiplayer needs the server started with `SUPABASE_URL=http://127.0.0.1:54399 ... E2E_AUTH_SHIM=1` and `node scripts/perf/supabaseStub.mjs 54399 <latencyMs>`; Daily Fritz needs a production build with only `e2eDevAuth`'s DEV gate forced (`scripts/perf/vite.perf-daily.config.mjs`); the exact env is in `perceived-lag-phase1.md` section 1):
* tap to screen and hand end: `node scripts/perf/transitionHarness.mjs --mode load|pvf|daily|mp --profile phone|desktop --maxHands 3 --base <url> --out run.json`, then `analyzeTransitions.mjs run.json`
* placement, INP, long tasks: `node scripts/perf/lagHarness.mjs --mode pvf|daily|mp --cpu 4 --profile phone ...` then `analyzeRun.mjs`
* Daily Fritz checkpoint posts and bytes: `node scripts/perf/checkpointPosts.mjs --base <url> --hands 3 --cpu 4`; durability: `checkpointResume.mjs --base <url>`
* server event loop: `EVENT_LOOP_LAG_WARN_MS=1` on the server plus `pingProbe.mjs`; CPU profile: `serverProfile.mjs`
* bundle: `npm run build --prefix client` (or `npx vite build` locally) then `npm run check:bundle-ratchet --prefix client`
* multiplayer hand boundary and room-session bytes: the built server on `supabaseStub.mjs <port> 290 <timeline.jsonl>`, then `node scripts/perf/mpMatchDriver.mjs --server http://127.0.0.1:3001 --mode boundary --gap 10`; a whole 30-point match: `--mode full`; server CPU and event-loop window: the `eventLoopWindow.cjs` preload (usage in its header)
* all Tier 1 budgets in one go (what CI runs): `node scripts/perf/perfBudgetsTier1.mjs`; the report-only timings: `node scripts/perf/perfTimingTier2.mjs`. Thresholds live in `scripts/perf/perf-budgets.json`.

## Client: taps and transitions (median of 3 runs unless a range is shown)

| Metric | Phase 1/1b baseline | Now | Budget | Last verified | History |
|---|---|---|---|---|---|
| Home -> hub, tap to first frame, desktop cold | 464 ms | **160 ms** | proposed <= 300 | 2026-11-14 | #507 (the 300 ms Suspense reveal on first-time lazy screens is gone) |
| Home -> hub, phone cold | 475 ms | **144 ms** | proposed <= 300 | 2026-11-14 | #507 |
| Hub -> Play vs Fritz setup, phone cold | 398 ms | **116 ms** | proposed <= 250 | 2026-11-14 | #507 |
| Start Match -> match, desktop cold | 330 ms | **31 ms** | proposed <= 150 (loose: 31 ms measured; a regression to 140 ms would pass, the old 330 ms would not; tighten to <= 100 once CI data exists) | 2026-11-14 | #507 |
| Start Match -> match, phone cold | 624 ms | **380 ms** (waits for the 126 KB match chunk if the tap lands before idle prefetch) | proposed <= 600 | 2026-11-14 | #507 |
| Daily Fritz Start -> match first frame, desktop cold | 487 ms (at #507) | **54 ms** | proposed <= 200 | 2026-11-14 | #508 |
| Daily Fritz Start -> match, **phone cold** | 1.19 s (1b) / 844 ms (at #507) | **261 ms** | proposed <= 500 | 2026-11-14 | #508 (`/start` overlaps the match chunk load) |
| Daily hand end: wait beyond the 5 s reveal timer, phone | +174 ms | **~0 ms** | proposed <= 50 | 2026-11-14 | #508 (`next-hand` is sent at reveal start) |
| First-tap long task (AudioContext created in the tap), desktop / phone | 116 / 103 ms | **0 / 0 ms** | proposed 0 (no task > 50 ms on the first tap) | 2026-11-14 | #508 (context created at idle, `resume()` stays in the gesture) |
| AudioContext cold start (the first `new AudioContext()` in the browser process), Chromium, 8 fresh browsers per option | n/a | **84-87 ms median at 4x CPU, 117 ms at 1x, headless and headed alike**; the same for default, `latencyHint` playback/balanced and `sampleRate` 44100/48000; a second context in the same browser costs 2.5 ms | report only (not reducible: one native call that opens the audio device) | 2026-11-20 | Fires from the idle callback in `audioEngine.ts` (`createContextWhenIdle`), with no interaction in all 20 profiled Play vs Fritz sessions. Creating it in the first tap instead would add about 115 ms to that tap, so nothing was changed. Not measured on iOS: needs a real iPhone (first-sound latency, mute switch, background and return) |
| Start Match click, Event Timing duration p50 / p98, PvF phone 4x (`eventsHarness.mjs`, 10 sessions per side, interleaved) | 128 / 144 ms (script 101 ms in the click, 7 long tasks > 100 ms in 10 sessions) | **32 / 48 ms, 0 long tasks > 100 ms** | proposed p98 <= 100 ms (2x the measured 48; timing budgets stay report-only until CI data exists) | 2026-11-20 | #546 (the navigation is a `startTransition`, so the ~105 ms match-screen render is sliced instead of running inside the tap) |
| Start Match tap to match-screen first frame, PvF phone cold (`transitionHarness.mjs`, 10 per side, interleaved) | median 273 ms (246-312) | **median 276 ms (230-298)** (unchanged: the transition makes the work non-blocking, not shorter) | existing row above | 2026-11-20 | #546 |
| Tile flight main-thread time per multiplayer seat, 60 moves, phone 4x (CPU profile, `eventsHarness.mjs --mode mp --cpuprofile`, 20 seats per side, interleaved) | 683 ms (`liveTo` 649 ms: a forced layout per frame from reading the real tile's box) | **145 ms (`liveTo` 111 ms)** with #547 | report only | 2026-11-20 | #547 (one DOM read per flight, then the target follows the camera transform; events, not polling, invalidate it). Placement p98 160 -> 144 ms and long tasks 15 -> 12 did not move beyond noise at n=20; this removes per-frame cost, not long tasks |
| Tile placement, tap to board paint, p50 / p95 | 9 ms / 17 ms desktop, 60 ms phone (p95) | not re-measured after #507/#508 | proposed p95 <= 100 ms phone (60 ms measured, so 1.7x headroom: tight for a CI runner, report-only) | 2026-11-13 | none |
| Forced layout reads per tile placement (`getBoundingClientRect` calls, PvF phone 4x, `expHarness.mjs` + `analyzeExp.mjs`, full game, 3 runs) | **81.6 / 79.6 / 78.5** (mean 79.9; 9-11k calls per game) | **22.2 / 21.2 / 21.5** (mean 21.6) | proposed <= 25 now (the camera's share is gone); target <= 10 needs the tile flight's per-frame reads (about 18 per placement) removed | 2026-11-16 | camera fit measures once and re-measures only on resize / overlay change (#PR-A). Forced-layout time per placement **27.6 -> 18.8 ms (-32%)**; main-thread busy share, style-recalc share (38-40%), INP p98 and long tasks did **not** change (see Gaps) |
| INP on a phone, solo modes | p98 96-168 ms, up to 69 interactions > 100 ms per game | not re-measured | proposed p75 <= 200 ms. This is Google's "good" line, not a regression guard: desktop PvF p75 measured 48 ms, so a 4x regression would still pass. Phone p75 was never recorded; do that before choosing a guard | 2026-11-13 | none (79 forced layouts per placement are still there) |
| Cold load, phone: first paint / first working tap | 1.15 s / 1.64 s | unchanged | proposed first working tap <= 2.5 s (the earlier 2.0 s was 1.2x the measured 1.64 s: too tight for a slower runner) | 2026-11-13 | none |
| Cold load, JS before first paint (brotli) | 449 KB phone, 473 KB desktop (harness, 19 files incl. late dynamic imports) | **Tier 1 measure** (entry + the 5 `modulepreload`s in `dist/index.html`, brotli q6): **342,256 B in 6 files** (was 440,185 B in 14 files). The entry no longer pulls the bot engine, the review analyzer, the guided lessons or the review UI (about 110 KB gzip). Signed-out Home, phone 390 px, CPU 4x, Slow 4G, median of 10 interleaved runs (scratch harness, not committed: a gzip static server, CDP throttling, PerformanceObserver): LCP 4.52 s -> 4.05-4.10 s, FCP 3.77 s -> 3.17 s, JS at the load event 492.7 KB -> 380.9 KB gzip in 6 requests instead of 14. Tap Solo -> Play vs Fritz -> Start Match on the same profile: after 6 s on Home the match appears in 158 ms (was 1,338 ms; the match chunk is now prefetched 3 s after idle); tapped within a second of the load it takes 1.5 s + 1.8 s (was 1.0 s + 1.4 s) because the engine is no longer in the entry | **<= 380,000 B and 4-8 files on the Tier 1 measure (enforced)**; the bundle ratchet also holds `initialJs` raw bytes (1,246,558 B, +1.0 kB), gzip (379,511 B, +3 kB for zlib differences), the eager stylesheet list (`app-core`) and a list of chunks that may never be in the cold load | 2026-12-23 | #507; budget corrected in PR B; entry split in the PR that adds `app-core` / `vendor-core` (see `vite.config.ts` manualChunks). **LCP caveat:** the 4.05-4.10 s LCP and the 3.17 s FCP are lab figures from 2026-12-23 on the signed-out Home before the Home variant changes (#866, #881, #885) and the Puzzle Rush art crop (#892); they were **not re-measured** after those, and no CI check holds LCP (see "LCP: what is and is not known" below). Bytes re-measured 2026-12-26 on a local CI-equivalent build of `74efb10c`: entry plus the 5 `modulepreload`s = **343,618 B brotli q6 in 6 files**, inside the enforced 380,000 B / 4-8 files |
| Total JS (bundle ratchet baseline) | 3455.8 kB (before #507) | **3474.3 kB** after #542 and #547 (baseline file total 3,556,287 B on main before #547) | ratchet: +1.0 kB per PR, update the baseline in the PR that grows it | 2026-12-23 (3,491.6 kB, baseline 3,575,440 B after the entry split; shrank from main's 3,590,225 B) | #507/#510 +4.1 kB (lazyScreen, navigation gate, prefetch), #515 +0.9 kB, #520 +1.1 kB |

## Multiplayer: the hand boundary and the server (stub Supabase)

| Metric | Phase 1/1b baseline | Now | Budget | Last verified | History |
|---|---|---|---|---|---|
| Second player's `hand:ready` ack at 290 ms DB latency | 871 ms [864-880] = three sequential writes under the room lock | **306 ms [303-307] with `MP_HAND_BOUNDARY_FAST=true`** (flag default OFF, so production still pays 871) | **awaited room writes = 1 with the flag on (enforced; median of 3 boundaries, second tap 10 ms after the first)**; ack <= 500 ms report-only (one write ~306 ms, two ~600, three ~870, so 500 separates them and does not depend on CPU) | 2026-11-15 | #519 (flag), #520 (client resends `hand:ready` after a reconnect so a lost, acknowledged mark cannot strand a player) |
| First player's ack at 290 ms | 308 ms | **3 ms** (flag on) | proposed <= 50 ms with the flag on (loose: a regression to awaiting the write would be 290 ms, caught; 3 -> 40 ms would not) | 2026-11-15 | #519 |
| Second player's ack at 0 ms latency | 14 ms | 11 ms | proposed <= 50 ms | 2026-11-15 | #519 |
| Second tap 300 ms after the first (mark write already in flight), 290 ms | 604 ms | 376 ms (writes 3 -> 2) | report only | 2026-11-15 | #519 |
| Hand-ending tile appears for the opponent, 290 ms | 424 ms | 424-512 ms (not affected; that is the `game:action` path) | report only | 2026-11-15 | none |
| Room-session upload per full 30-point match | P1: 77.7 MB (285 KB average write) in one long match | 13.2 MB (9.6-15.5) with `LIVE_SESSION_LOG_ENTRIES` off; **2.3 MB (1.6-2.7) on** (S1, default OFF); different matches, same driver for the two figures | **<= 2,000 B per game-state step at a hand boundary (enforced)**: the new-hand snapshot grows with the match (26 KB after hand 1, 49-75 KB after hand 2, 91-118 KB after hand 3 with S1 off), so bytes per step is the comparable figure: measured 1,055-1,485, median per run 1,187-1,357; S1 on would be about 300 | 2026-11-15 | #518 (S1 fallback hardening, flag still off) |
| Persistence path CPU per action | n/a | 2.2-2.8 ms flag off, **1.2 ms on**; whole-process CPU difference inside the noise | report only | 2026-11-15 | #518 |
| Server event loop during one MP match (10 s window max, median) | 112-144 ms (worst 484 ms), p99 `/ping` 147-329 ms | not re-measured on production hardware | not enforceable as written ("no regression" has no number); drop it unless a stub run with a fixed driver gives one (the `eventLoopWindow.cjs` preload exists for that) | 2026-11-13 | #514, #515 |
| `/ping` p99 while a review job is queued and a match is live | 282 / 297 / 220 ms | **144 / 200 / 184 ms** (review decisions evaluated while live: 70 / 78 / 65 -> 0 / 1 / 2); worst single stall 325 / 520 / 243 -> 358 / 440 / 333 ms (**no improvement**) | proposed: 0 review decisions while a room is live | 2026-11-15 | #515 (CPU-scarce runs only; no effect unconstrained) |
| Boot CPU benchmark (20 searches, ~19 s wall, ~30 s after boot) | on; the production container was CPU-throttled for 62.6 s in the first 12 min after boot | removed by default (`REVIEW_CPU_BENCHMARK_ENABLED`) | proposed: none at boot | 2026-11-15 | #514 (not re-measured on Render) |

## Daily Fritz bytes

| Metric | Phase 1 baseline | Now | Budget | Last verified | History |
|---|---|---|---|---|---|
| Checkpoint posts / bytes over 3 hands, phone 4x | 26 posts / 1,039,967 B (Phase 1 over a whole game: 74 posts / 8.8 MB, p50 118 KB each) | **6 posts / 259,092 B** (3 identical runs) | **<= 12 posts and <= 450,000 B over 3 hands (enforced)**; PR A proposed 10 / 400 KB, loosened because the posts follow wall-clock time (a slower runner plays the 3 hands over a longer time, so more 12 s windows); the old debounce gave 26 / 1.04 MB, so 12 / 450 KB still catches it | 2026-11-15 | #517 (12 s window, flush on hide / pagehide / leave, retry on failure; hand end still posts at once, before `next-hand`) |
| Reload / hide / offline durability | n/a | reload restores exactly; hide then a fresh device restores from the server; offline resends the latest on reconnect | must stay true | 2026-11-15 | #517 (`checkpointResume.mjs`) |

## Not a number: audio, and what was undone
* **Tile / score sound static (#513):** sounds now fade to silence instead of stopping mid-audible. The e2e `audio-bench` spec asserts the tail is below -55 dBFS, but the original complaint was a listening one and the follow-up listening tests were never reported, so there is no measurement that the static is gone.
* **#509 (prefetch of the multiplayer chunk) was reverted (#512)** after main's Playwright went red; its gains are not in the numbers above and the cause was never proven.

## Attribution of the remaining long tasks (2026-11-20, current main `b4a89888`; full write-up in `docs/perceived-lag-attribution-2026-11-20.md`)

| Long task | What it is | Evidence | Status |
|---|---|---|---|
| 100-318 ms "e in bot-hand-lifecycle" | `create` -> `ensureContext()`: the audio engine's first `AudioContext` from an idle callback | 5 of 6 profiled sessions, about 90 ms in the profile (104-128 ms in the long-task logs); never inside an interaction | not reducible (see the AudioContext row above); no change |
| Start Match `yb` (96-108 ms) | one synchronous React render of the match screen inside the click: hooks about 39 ms, screen about 40 ms, commit about 38 ms (`updateHandTileSize` about 19 ms, `useMatchTurnStack` about 15 ms) | 5 profiled flushes | sliced by #546; the work itself is unchanged |
| Multiplayer forced layout in `useTileFlight` | `getBoundingClientRect` per frame, about 0.4-0.65 s of main thread per seat over 60 moves | CPU profiles, 20 seats per side | removed by #547 |
| Headed vs headless presentation delay | headed was slower (placement p98 28 -> 104 ms), not faster | 10 sessions each on the same build, load average 22 | inconclusive on size: the headed runs ran on a loaded machine; the headless delay is not an under-estimate caused by missing rasterization |

Long tasks over 100 ms in 10 Play vs Fritz phone sessions on current main: 10 minified, 9 unminified, 7 before #546 and 0 after for the Start Match click alone. No Tier 1 budget (bytes and counts) moved with #546 or #547, and Tier 2 timings stay report-only until ten PRs of CI data exist, so no budget in `perf-budgets.json` was changed; the bundle ratchet baseline grew with #542 (+1.7 kB) and #547 (+1.1 kB), each justified in its PR.

## LCP: what is and is not known (written 2026-12-26)
* **No CI check holds LCP.** The blocking checks are bytes and file counts (Tier 1) and the bundle ratchet. The report-only Tier 2 timing `coldLoadFcpMsPhone` is first contentful paint, not LCP. Field LCP does not exist yet (the RUM beacon is a post-launch decision, `docs/LEAD_STATE.md`).
* **The one LCP number is a lab figure:** 4.05-4.10 s (signed-out Home, phone 390 px, CPU 4x, Slow 4G, median of 10, 2026-12-23, scratch harness not in the repo; see the cold-load row). It predates #866, #881, #885 and #892. Treat it as an upper bound on a throttled profile, not as what a phone on Wi-Fi sees, and not as current.
* **Hero art preloads in `dist/index.html` (client/vite.config.ts, `preloadHeroImagePlugin`, #892, changed by #910; checked on a build of the #910 branch, 2026-12-28).** Each is `rel="preload" as="image" fetchpriority="high"` with a media query so a layout fetches only the file it paints:

  | Preload | Media | Size on disk |
  |---|---|---|
  | `newHOMEdailyfritz` (Daily Fritz art) | wide shell: `(min-width: 769px) and (min-height: 600px)` | 54,294 B |
  | `homefinalpuzzle` (Puzzle Rush full scene) | wide shell: `(min-width: 769px) and (min-height: 600px)` | 42,228 B |

  Since the Dec 15 Home restore (#910) there is no `homefinalpuzzle-crop` preload (the crop file was deleted): a wide (1024 px and up) cold Home load now preloads 42,228 B of Puzzle art instead of 14,298 B (+27,930 B at high priority). LCP was not re-measured.

  The compact shell (phones, short landscape) has **no hero preload**: it paints the `mobile/*-1x` / `-2x` WebPs (Fritz 10,090 / 26,130 B, Puzzle 4,702 / 11,328 B) chosen by CSS `image-set` once the Home cards render. Whether the compact Home LCP element is one of those images or text was **not** established from the repo.
* **Not re-measured, and why:** no device LCP after #866, #881, #885, #892 (needs the owner's device); no Lighthouse or other probe of the production site from the agent machine (the host blocks it, and prod is not a lab target). Do not infer an LCP change from the byte numbers above.
* **How to re-measure on a device:** `docs/lcp-device-measurement.md`.

## Asset diet findings (2026-12-24, queued as P2 after launch; nothing changed)
Measured on a CI-equivalent build of `fd1682c5` (total JS 3496.6 kB, 371.3 kB gzip initial); the cold signed-out Home loads 41 KB of images, all WebP, and two self-hosted font subsets, so there is nothing to win on Home.
* **Three WebPs can be re-encoded** from their PNG sources at `cwebp -q 80 -m 6`, same dimensions: `dailyPuzzle/newnewladderfinal.webp` 242,158 to 186,736 B, `ghost/ghostblue.webp` 196,840 to 155,486 B, `learn/learnmodeimages.webp` 146,550 to 112,946 B (about 130 KB in all, about 23%), on lazy screens only (Puzzle Rush hub, Ghost setup, Learn hub). Against the current WebP the decoded PSNR is 39.1 to 41.7 dB with a maximum channel difference of about 35. The visual-conformance specs (`learn-`, `solo-visual-conformance`, `maxDiffPixelRatio` 0.02) must pass 10 times before such a change merges.
* **Two public PNGs are unreferenced:** `client/public/fritz2.png` (1.7 MB) and `client/public/fritzwave.png` (362 KB); their WebP twins are the ones used. Removing them saves about 2 MB of deploy size and no player bytes.
* **Sourcemaps are present in `dist/assets`** (123 `.map` files, about 15 MB). Whether the deploy serves them was not verified.
* **No AVIF encoder** (`avifenc`, `sharp`) is installed here, so AVIF was not tried.
* **No bundled puzzle JSON exists** (puzzle data comes from the server API). The large JSON files are fetched lazily (guided lesson 1.2 MB raw, about 24 KB brotli; `public/data/noBrainers*.json` about 22 KB and 13 KB brotli), and minifying them saves under 3 KB on the wire.

## Gaps (what these numbers cannot tell you)
* **WebKit (Playwright, Safari 26.5 build, unthrottled iPhone 14 landscape profile, 3 runs; `transitionHarness.mjs --browser webkit`)** is about 1.5-2.7x slower than Chromium on the same Mac for the same taps (median ms, Chromium vs WebKit): home -> hub 53 vs 102, Start Match 40 vs 108, Daily start 71 vs 155, multiplayer start 349 vs 490. It has no CPU throttle, long-task or long-animation-frame data, so the 4x phone rows below remain Chromium-only.
* **No real iPhone or Capacitor shell.** Phone rows are headless Chromium with CPU throttling on a laptop; the first-tap long-task numbers and every frame-time number are headless and software-rasterized.
* **No real Render or Supabase latency.** The multiplayer rows use a stub with a chosen delay (290 ms was inferred from `/healthz` minus `/ping` from one location, 160-350 ms). In-match Supabase round trips on Render were never measured. The 0.15-CPU container behaviour is read from `/health`, not reproduced.
* **Daily Fritz timing runs use a build with the dev-auth gate forced**, so they are slightly pessimistic; the Daily checkpoint numbers are deterministic per fixture and do not depend on it.
* **Not re-measured since Phase 1:** tile placement p95, INP, the cold-load first working tap, game end to result card, the event-loop numbers under a real match. Rows say "not re-measured" instead of repeating an old value as if it were new.
* **Resolved since the Phase 1 write-up (checked 2026-12-26):** the Google Fonts stylesheet is gone (fonts are self-hosted with two font preloads in `index.html`, #620) and the review chunks are no longer in the home `modulepreload`s (the entry split, #784: the five `modulepreload`s are `vendor-core`, `vendor-react-compiler`, `vendor-supabase`, `vendor-socket` and `app-core`).
* **Not fixed yet:** the tile flight's per-frame layout reads (about 18 per placement; the camera's 60 are gone, #PR-A; the flight's own per-frame read of the target tile is removed by #547, pending merge), style recalculation (38-40% of main-thread time at 4x, unchanged by removing the reads) and whole-screen re-renders on the phone, and the multiplayer hand boundary in production (the flag is off, and the client needs its resend fix, #520, deployed first).
* **The multiplayer hand-boundary, room-session-bytes and server-CPU drivers are now in the repo** (`mpMatchDriver.mjs`, `supabaseStub.mjs` with a timeline, `eventLoopWindow.cjs`), but the Phase 1 / 1b server-CPU numbers were taken with earlier scratch versions of them.
* **Field data starts with PR C** (`docs/ops/rum-beacon.md`): a sampled first-party beacon (25% of page loads) reports medians per transition, grouped by platform, form factor, screen, memory and connection, in hourly totals. Until it has run for a while there are no field numbers in this document, and the rows above stay synthetic.

## Enforcement

This section is the single statement of what is checked, where and with which number. The tables between the HTML comments are read by
`client/scripts/perf/perfBudgetDoc.test.ts`, which fails if they differ from `perf-budgets.json` or `checkBundleRatchet.mjs`; change a number in
both places in the same PR.

**What blocks a pull request.** Only `CI Gate` (`ci.yml`), and inside it the **Bundle ratchet** step (`npm run check:bundle-ratchet`) and the
`size-check` step. The Perf Budgets workflow does **not** run on pull requests (it was taken off the PR path in #700/#701 for the fast gate): it runs on
every push to `main` that touches client, server, game-core, the lockfile or the perf scripts, nightly, and on demand, so a Tier 1 failure is found after the
merge, not before. It is also not a required check, and must not become one while its trigger is path-filtered.
<!-- perf-budget-triggers: push, schedule, workflow_dispatch -->

**Bundle ratchet** (`client/scripts/checkBundleRatchet.mjs`, baseline `client/bundle-ratchet-baseline.json`, blocking on PRs). Raw bytes of the built
JS, compared with the committed baseline; growth beyond the tolerance fails, shrinking never fails (run `--update` in the same PR so the room cannot be
spent again; a PR that moves the baseline carries one commit labelled `BASELINE:` with before and after numbers, at most 1.5 kB of growth).
It holds: total JS, every chunk of 10,000 B or more by name (a new large chunk fails), `initialJs` raw bytes (the entry plus its static imports; the
tight, machine-independent bound), `initialJs` gzip (loose, because the zlib build of the machine moves it: 1.1 kB seen between a laptop and CI), the eager
stylesheet list and order, a list of chunks that may never be in the cold load (`initialJs.forbidden`), and the built CSS order (`cssOrderCheck.mjs`).
<!-- perf-budget-ratchet:begin -->
| Constant | Bytes |
|---|---|
| TOLERANCE_BYTES (total, per chunk, initial JS raw) | 1,000 |
| GZIP_TOLERANCE_BYTES (initial JS gzip) | 3,000 |
| TRACKED_MIN_BYTES (a chunk this size gets its own baseline line) | 10,000 |
<!-- perf-budget-ratchet:end -->
So the earlier "gzip 3 kB versus raw 1 kB" is not a contradiction: gzip is 3,000 B because the compressor varies, raw is 1,000 B because it does not.
`LAUNCH_V1.md` E5 quotes the headroom at a date; this section holds the rule.

**Tier 1, blocking on `main` pushes and nightly** (job "Perf Budgets (Tier 1)", `perfBudgetsTier1.mjs`, thresholds in `perf-budgets.json`). Counts and bytes only,
so runner speed does not matter. There are six budgets:
<!-- perf-budget-tier1-count: 6 -->
1. JS before first paint (`jsBeforeFirstPaintBrotliBytes`, `jsBeforeFirstPaintFiles`): brotli bytes of the entry script and the `modulepreload`s in `dist/index.html`, and
   their number. Two-sided: the old one-sided check passed at 0 bytes when the tag parse stopped matching. Tags are parsed attribute-order- and quote-independent
   (`firstPaintAssets.mjs`). A deliberate split changes min and max in the same PR with the measurement.
2. Daily Fritz checkpoint posts and bytes over 3 hands, phone 4x (`dailyCheckpointPostsOver3Hands`, `dailyCheckpointBytesOver3Hands`). The floors prove the measure saw data.
3. Room writes the second player awaits at a hand boundary (`awaitedRoomWritesSecondPlayer`), `MP_HAND_BOUNDARY_FAST=true`, stub at 290 ms: exactly 1.
4. Room-session bytes per game-state step at a hand boundary (`roomSessionBytesPerStepAtHandBoundary`).

A check outside its range (NaN counts as outside) is run once more and fails only if both attempts are outside.

**Tier 2, report only** (`tier2` in the JSON; the limits are never enforced, see below).
<!-- perf-budget-numbers:begin -->
| Key | Min | Max |
|---|---|---|
| tier1.jsBeforeFirstPaintBrotliBytes | 250,000 | 380,000 |
| tier1.jsBeforeFirstPaintFiles | 4 | 8 |
| tier1.dailyCheckpointPostsOver3Hands | 3 | 12 |
| tier1.dailyCheckpointBytesOver3Hands | 40,000 | 450,000 |
| tier1.awaitedRoomWritesSecondPlayer | 1 | 1 |
| tier1.roomSessionBytesPerStepAtHandBoundary | 500 | 2,000 |
| tier2.mpSecondAckMsAt290 | - | 500 |
| tier2.mpDealtMsAt290 | - | 500 |
| tier2.pvfStartMatchToMatchMsPhoneCold | - | 1,400 |
| tier2.pvfHomeToHubMsPhoneCold | - | 400 |
| tier2.coldLoadFcpMsPhone | - | 3,500 |
<!-- perf-budget-numbers:end -->

**Demotion rule.** A blocking check that gives two false failures (a failure on a commit that did not change what the check measures, shown by a green rerun of the same commit) is demoted to report-only in the next PR: move its budget from `tier1` to a report-only section of `perf-budgets.json`, say why in this section, and keep measuring it. A check is promoted back only with a threshold set from CI data.

| Date | Check | Action | Why |
|---|---|---|---|
| (none yet) | | | |

**Tier 2 decision (2026-12-24): keep report-only, do not promote, do not kill.** Evidence: the last 30 runs of the job on `main` (2026-12-23 14:40 to 2026-12-24 05:28 UTC, all green, about 5 to 9 minutes each; GitHub-hosted runners on a public repository, so the cost is wall time in the queue, not billed minutes). Medians of 3 per run, then the distribution over the 30 runs:

| Timing | min | median | p95 | max | Reading |
|---|---|---|---|---|---|
| Play vs Fritz home -> hub, phone cold (ms) | 79 | 111 | 129 | 144 | noisy (+-30%), no step |
| Start Match -> match, phone cold (ms) | 244 | 338 | 531 | 548 | two regimes: 244-348 before #784, 380-548 after |
| Cold first contentful paint, phone (ms) | 1,088 | 1,290 | 1,360 | 1,372 | two regimes: 1,276-1,372 before #784, 1,088-1,192 after |
| Multiplayer second ack at 290 ms (ms) | 292 | 295 | 296 | 296 | steady, but set by the stub latency, and the write count is already a blocking Tier 1 budget |
| Multiplayer both dealt at 290 ms (ms) | 303 | 306 | 306 | 307 | same |

It caught one real thing: #784 (the entry split) moved FCP down by about 150 ms and Start Match up by about 150 ms (the match chunk is no longer in the entry), visible as a step in the trend with no limit firing. The step is large against the within-regime spread for FCP (about 9%) and not for the other two, so only FCP could carry a blocking limit, and a post-merge-only job cannot block a PR anyway. Promoting needs a PR-time comparison against the base commit in the same job; that is a new check, not a promotion, and is not worth building before launch. So: the job stays, `continue-on-error`, and the provisional limits are now 2.5x the p95 above (400 / 1,400 / 3,500 ms; the old 1,000 / 1,500 / 4,000 were placeholders) so the summary flags only an extreme run.

**Demotion and kill rule for Tier 2.** If, over any 30 consecutive runs, the job fails to produce a result in more than 3 of them (errors, not slow timings), delete the job and this paragraph in the next PR and keep the manual `perfTimingTier2.mjs`. A timing becomes blocking only when a same-job base-versus-PR comparison exists and its run-to-run spread (p95 / median) is under 1.25.

**First CI run (GitHub `ubuntu-latest`, 2026-11-15, PR #522, wall time Tier 1 4 min 51 s, Tier 2 5 min 19 s):** Tier 1 JS before first paint 440,182 B; Daily checkpoint 7 posts / 294,538 B; awaited room writes 1; room-session bytes 1,083 per step. Tier 2 (phone, cold): Play vs Fritz home -> hub 111 ms, Start Match -> match 198 ms, first contentful paint 1,248 ms; multiplayer second ack 295 ms and deal 305 ms. Note the CI runner was **not slower** than the laptop on these (it was faster on two), so the CPU-speed worry behind the loose Play vs Fritz / paint placeholders is unconfirmed; collect ten PRs before changing them. The first workflow run failed only because the script path was wrong (`client/client/...`), a configuration error that does not count towards the demotion rule.
