# LCP on a real iPhone: one number for the first screen

Launch gate G3 (`docs/ops/launch-gate-audit-2026-12-24.md`). Written 2026-12-24. Nothing in this page has been run on a device; every method
below is marked as expected or not verified.

## What "LCP locked" means for v1 (proposed, owner to confirm)

LCP is **locked** when all three hold at the freeze:
1. **Lab figure.** Largest Contentful Paint on the throttled lab profile stays at or under the figure stated in `docs/perf-budget.md`: about
   4.05 to 4.10 s (signed-out Home, phone 390 px, CPU 4x, Slow 4G, median of 10 interleaved runs, measured 2026-12-23 after the entry split in #784;
   it was 4.52 s). The figure is re-measured once after the last perf-affecting merge and written into that row.
2. **Byte budget.** The enforced Tier 1 budgets hold: JS before first paint at most 380,000 B brotli in 4 to 8 files (measured 342,256 B in 6),
   plus the bundle ratchet (`initialJs` raw and gzip, eager stylesheet list, forbidden-chunk list). Both are checked automatically; see below.
3. **One device number.** One LCP (or the closest measurable substitute, see "If the device cannot report LCP") from the first screen of the
   TestFlight build on one iPhone, recorded in the table at the end. It is an observation, not a gate: a bad number is a P1 finding with a
   reproduction, not an automatic block.

Field LCP from real users (RUM) is **after launch** (the audit's recommendation: it needs new events and a privacy wording change, which the
no-consent-banner constraint defers).

A 4 s lab LCP on a throttled profile is not a good number even when locked. "Locked" here means no regression, not "good".

## What already enforces the bytes (no new work)

| Guard | Where | When it runs | Holds |
|---|---|---|---|
| Bundle ratchet | `client/scripts/checkBundleRatchet.mjs`, `npm run check:bundle-ratchet --prefix client` | every PR (CI) | total JS +1,000 B tolerance, `initialJs` raw (1,246,558 B, +1.0 kB) and gzip (379,511 B), eager stylesheet list, chunks that must never be in the cold load; a justified raise is one `BASELINE:` commit of at most 1.5 kB |
| Perf Budgets, Tier 1 | `.github/workflows/perf-budgets.yml`, `client/scripts/perf/perfBudgetsTier1.mjs`, thresholds in `client/scripts/perf/perf-budgets.json` | pushes to `main` and nightly, **not on PRs** | JS before first paint 250,000 to 380,000 B brotli, 4 to 8 files |
| Tier 2 timings | same job, `perfTimingTier2.mjs` | same, report only | not enforced (`docs/perf-budget.md`, decision of 2026-12-24) |
| Budget statement | `docs/perf-budget.md`, `perfBudgetDoc.test.ts` | every PR | the numbers in that page must equal the JSON and the ratchet |

Consequence: **no LCP time is enforced anywhere**; only bytes and file counts are. The lab LCP is a re-measured figure, not a check. A regression
between the last measurement and the freeze would show first as a Tier 1 or ratchet failure, because the cold-load bytes are what moved LCP last time.

## What exists to measure LCP (read, not invented)

| Tool | Reports LCP | Notes |
|---|---|---|
| Lab harness `client/scripts/perf/transitionHarness.mjs` (`--mode load --profile phone`) with `analyzeTransitions.mjs` | yes (`PerformanceObserver` `largest-contentful-paint`, prints `lcp`, `lcpEl`, `lcpUrl`) | Chromium with CDP throttling. This is the source of the 4.05 to 4.10 s figure family. Also `loadDetail.mjs`, `earlySummary.mjs`, `viewTransitions.mjs` read the same field |
| RUM beacon (`client/src/rum/`, `docs/ops/rum-beacon.md`) | **no** | Its metric list is navigation and match timings plus `inp`; no `lcp` field exists, and a grep of `client/src` finds no LCP observer in the RUM code. Do not use it for this |
| Lighthouse CI | yes, report only | A `Lighthouse CI` step in `.github/workflows/ci.yml` (`@lhci/cli`, one run on `client/dist`, desktop-style defaults, thresholds are `warn` and the step ends in `|| true`) uploads to temporary public storage. It never fails a build and is not the throttled phone profile, so it is not the lab figure; do not cite it as a gate |

## Getting the device number

### Which build to measure

The gate cares about the iOS app, so the preferred target is the TestFlight build (a WKWebView inside the app). A second, easier target is the
**web build in Mobile Safari** on the same phone: same WebKit engine, no TestFlight needed, same bundle family. They differ in network
(the app serves files from the bundle, not over the network) and so the app will normally be faster; the Safari number is a worst-case proxy.
Record which one each number is from.

### Method A: Safari Web Inspector from a Mac (preferred; not verified for the TestFlight build)

Prerequisites: a Mac with Safari, a USB cable, the phone with Settings, Safari, Advanced, Web Inspector on; on the Mac Safari, Settings,
Advanced, "Show features for web developers".

1. **Mobile Safari target (works without any app change).** Open the production web URL on the phone. On the Mac: Safari, Develop menu, the
   phone's name, the open tab. The inspector opens.
2. **TestFlight app target (uncertain).** The Develop menu lists a web view inside an app only if that web view is inspectable. Capacitor sets that
   from its config; `client/capacitor.config.ts` has no `webContentsDebuggingEnabled` setting, and distribution-signed TestFlight builds are
   normally not inspectable. **Expect that the TestFlight app does not appear in the Develop menu.** If it does not, do not change the release
   build to make it appear (it is a security-relevant setting and the build is the artefact under test): use the Mobile Safari target and the
   stopwatch fallback below. (Not verified on the actual build; whether a build change is acceptable is an owner decision.)
3. In the inspector Console, run, **before** loading the page if you can (reload with the Console open), or paste and then reload:

   ```js
   new PerformanceObserver((l) => {
     for (const e of l.getEntries()) console.log('LCP', Math.round(e.startTime), 'ms', e.element && e.element.tagName, e.url || '');
   }).observe({ type: 'largest-contentful-paint', buffered: true });
   ```
   Also check support first: `PerformanceObserver.supportedEntryTypes.includes('largest-contentful-paint')`. If this prints `false`, this Safari
   does not expose LCP: go to the fallback. (Whether the phone's iOS version supports the entry type is not verified here.)
4. Conditions, so the number is comparable: signed out, cold launch (force-quit the app or close the tab and clear nothing else), phone on the same
   Wi-Fi as normal, Low Power Mode off, battery above 50 percent, screen on, landscape, phone not hot. Do 5 runs and write all five; the median is
   the figure. Wake the server first (`curl -s -o /dev/null -w '%{http_code} %{time_total}s\n' https://racehorse.onrender.com/healthz`, expect 200 in
   under 2 s; `docs/DEVICE_PASS.md` section 3) so a sleeping free server does not stretch the number.
5. Note the `element` and `url` the LCP points at. The lab run uses signed-out Home; the largest element should be an image or heading on Home.
   If it is a different element on the device, that is a finding by itself.

### Method B: if the device cannot report LCP (fallback, always available)

Use the screen recording that flow 1 of the device pass already makes (`docs/DEVICE_PASS.md` flow 1: stopwatch from icon tap to Home cards tappable,
3 runs). With iOS screen recording at 60 fps, step the video frame by frame (QuickTime or any editor) and record:
- t0 = the frame where the launch screen first appears after the icon tap;
- t1 = the first frame where the largest piece of Home content (the hero image or main heading) is fully drawn.
`t1 - t0` is a visual LCP proxy, accurate to about 17 ms plus the recording overhead. Label it "video proxy, not an LCP entry". It includes native
launch time that a web LCP does not, so compare it to the lab figure only as an upper bound.

### Method C: lab re-measure on the throttled profile (Claude or the owner, on a Mac)

Per `docs/perf-budget.md` "How to measure": build for production, serve it with `node client/scripts/perf/staticServer.mjs <dist> <port>`, then
`node client/scripts/perf/transitionHarness.mjs --mode load --profile phone --maxHands 3 --base http://127.0.0.1:<port> --out run.json` and
`node client/scripts/perf/analyzeTransitions.mjs run.json`; read `lcp`. Take the median of 10 interleaved runs, as the existing row did. Run only
under the repo's heavy-job lock and one at a time. Write the new figure into the same perf-budget row in the same PR.

## What to record

Fill this table (keep the filled copy outside the repo if it contains a device identifier; the repo is public). Put only the final median and
the build in the PR or in `docs/perf-budget.md`.

| Field | Value |
|---|---|
| Date | |
| Phone model, iOS version | |
| Build (TestFlight build number, or web URL commit) | |
| Target (TestFlight app, Mobile Safari) | |
| Method (A inspector, B video proxy) | |
| Network, Low Power Mode, signed in or out | |
| 5 runs, ms | |
| Median, ms | |
| LCP element and url | |
| `supportedEntryTypes` includes LCP (yes or no) | |

## Comparing, and what to do with the result

| Number | Verdict |
|---|---|
| Within the lab figure (about 4.1 s) or below | Record it. Gate G3 part 3 done |
| Above the lab figure by up to 50 percent | Record it. Open a P2 roadmap line. Not a blocker. A real phone on fast Wi-Fi with the app serving from its bundle should be faster than the throttled lab; if it is not, that is worth a note |
| More than 2x the lab figure, or the LCP element is not the Home hero | P1: reproduce and read why (an image or font on the critical path, a sleeping server, a blocking script) before the freeze; fix only if under a day and in scope |
| App unusable on first launch (blank screen over about 10 s with a woken server) | P0 (broken first run) |

## Staying locked until launch

- Every PR that touches `client/src`, `client/index.html` or the build config is already held by the bundle ratchet; nothing extra is needed.
- After the last perf-affecting merge before the freeze, re-run Method C once and update the perf-budget row. Any later client change reopens the
  figure (`launch-gate-audit-2026-12-24.md`, G3 "Earliest close").
- Do not add an LCP time threshold to CI: runner variance made the Tier 2 timings report-only (`docs/perf-budget.md`), and the same would apply here.

## Scripted trace parsing: skipped

A small script to extract LCP from an exported Chrome or Safari timeline was considered and **not written**. Chrome traces are produced by the
existing harness, which already prints LCP; Safari's Web Inspector timeline export does not carry a documented LCP entry that the owner could rely on
(not verified), and the console observer above gives the number directly. A parser with no producer would be untested code.
