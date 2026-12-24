# Real-user performance dashboard: spec

**Status: NOT BUILT.** This is a specification. No event, endpoint, dashboard, alert or insight described under "To build" exists, nothing here is enabled, and
nothing in the client or server changes with this document. Written 2026-12-24 for roadmap item L7; the owner rulings of 2026-12-23 are the constraints
(no consent banner in v1, no personal data, coarse properties, and the privacy wording must be updated before any new event is switched on).

Lab numbers and budgets: [`docs/perf-budget.md`](../perf-budget.md). The existing first-party beacon: [`rum-beacon.md`](rum-beacon.md).

## 1. What exists today (verified in the code, 2026-12-24)

| Source | What it captures | Where it goes | Gaps |
|---|---|---|---|
| `client/src/debug/reportWebVitals.ts` (production builds only, `web-vitals` is already a dependency, loaded as a lazy chunk) | CLS, INP, LCP, FCP, TTFB per page load | Sentry, as measurements on the current transaction plus a breadcrumb | Only the 10% of loads that Sentry traces (`tracesSampleRate: 0.1` in `main.tsx`) carry a transaction to attach them to, so the sample is small and not chosen by us. CLS is stored multiplied by 1000 under the unit "millisecond" (a quirk: divide by 1000 when reading). Sentry is an error tool first: no percentile-by-segment views are set up |
| `client/src/rum/` and `server/src/rum/` (first-party beacon, [`rum-beacon.md`](rum-beacon.md)) | Transition timings (home to hub, Start Match to match, first playable tile, hand end to playable, multiplayer acks) and INP, medians per page load, grouped by platform, form factor, screen band, memory band, connection class | Hourly totals in the server log, optionally `public.rum_hourly`; no identifier; five-summary floor | No LCP, CLS, TTFB or long-task data. No dashboard: it is read from a Render log line or a bearer-token GET |
| PostHog (`client/src/lib/analytics.ts`) | Named product events; `capture_pageview: false`, `autocapture: false`, `capture_performance: false`; IP discard on (owner verified 2026-12-23) | PostHog | Deliberately carries no performance data. Identifies signed-in users to their account id |
| Server Sentry (20% tracing), `/health` | Server timings and errors | Sentry, Render | Not player-experienced |

So the decision this spec makes is where each missing metric lives, not whether the library exists.

## 2. Recommendation: one pipe, the existing first-party beacon

Extend the first-party beacon (schema v1 to v2) rather than sending vitals to PostHog.

Why not PostHog: it stores an analytics identifier on the device and links it to the account id after sign-in (the privacy text says so), so a performance event
sent through it would be linkable to a person, which is the opposite of the beacon's posture. `capture_performance` is off on purpose. Why not Sentry alone: the 10%
trace sample is not ours to choose and Sentry cannot give a p75 per segment cheaply.

What the beacon would add (all `web-vitals` calls, already a dependency; the collector chunk is lazy and not in the cold-load JS, so the entry bytes do not change):

| Metric name (beacon `m` key) | Source | Unit | Notes |
|---|---|---|---|
| `vital.lcp` | `onLCP`, final value at hide | ms | Report once per page load. The first-visit Home screen is the number that matters |
| `vital.inp` | already sent as `inp` | ms | Keep the existing name; do not duplicate |
| `vital.cls` | `onCLS` | score x 1000, integer | Whole numbers like every other beacon field. Store the real score x 1000 and say so in the schema, instead of Sentry's mislabelled unit |
| `vital.ttfb` | `onTTFB` | ms | Includes the redirect and the Vercel edge; separates a slow origin from a slow client |
| `vital.fcp` | `onFCP` | ms | Optional; the lab Tier 2 number is FCP, so it ties field to lab |
| `longtask.count`, `longtask.max` | `PerformanceObserver` type `longtask`, first 10 s after load plus during the first match | count, ms | Counts and the maximum only (no attribution, no script URLs: the long-animation-frame attribution contains file names and is not wanted). Chromium only; `na` elsewhere |

Dimensions stay exactly the existing coarse set (`plat`, `form`, `scr`, `mem`, `net`, and the build `app`): nothing new is added, so no re-identification surface grows.
The five-summary floor, the hourly aggregation and the 12-month deletion apply unchanged.

## 3. Privacy posture and sequencing

1. **No consent banner in v1** (owner ruling): that is acceptable only because the beacon carries no identifier and stores nothing on the device. A new metric must keep both properties. Anything that needs a device id, a cookie, `localStorage`, a URL or path, a user agent or an account value is out of scope and needs a new owner decision.
2. **No personal data.** Allowed values are numbers and banded enums from section 2. Not allowed: route names beyond the existing screen families, query strings, element selectors, script URLs, user ids, session ids.
3. **Policy wording first** (owner ruling 2026-12-23). The "Speed measurements" paragraph in `client/src/legal/legalContent.mjs` lists the measured things ("how long a screen takes to appear...", "how quickly the app reacted to your taps"). Before any new metric is enabled that paragraph must name it in plain words (how fast the first screen appeared, whether the layout jumped, how long the server took to answer the first request, whether the app froze briefly). That is Tier C-adjacent copy: owner reads it. The row-by-row proof table in `rum-beacon.md` must be extended in the same PR, and the sample-rate sentence stays true only while `VITE_RUM_SAMPLE_RATE` is unset or 0.25.
4. **Kill switches already exist and must be reused:** `VITE_RUM_SAMPLE_RATE=0` (client) and `RUM_INGEST_ENABLED=false` (server). The server must reject unknown metric names (v1 clients keep working; v2 names are added to its allowlist before the client sends them).
5. Order of work when built: policy text and owner sign-off, then the server allowlist and schema v2 (accepts both), then the client collector, then the dashboard. Never the other way round.

## 4. Dashboard: insights to build by hand

The hourly totals reach a server log line and optionally `public.rum_hourly`. A hosted PostHog insight cannot read them unless the totals are also sent
there as server-side events with no distinct id (a server-to-PostHog hourly totals event, `rum_hourly_total`, one event per group and metric, properties `plat`, `form`,
`scr`, `mem`, `net`, `metric`, `reports`, `p50`, `p75`, `p95`; `distinct_id` a fixed constant such as `rum-aggregator`, never a person). That keeps PostHog
as the viewing tool without it ever seeing a player. Nothing about that is built. Without it the same views are saved SQL queries over `public.rum_hourly` (owner-run, read-only).

Insights (each is one saved chart; build by hand, weekly review):

| # | Insight | Definition | Break down by |
|---|---|---|---|
| 1 | Home LCP p75, trend | `vital.lcp`, p75, `all`, last 30 days | `plat`, `form` |
| 2 | LCP p75 by connection and memory | same, groups `net:*` and `mem:*` (never combined) | `net`, `mem` |
| 3 | INP p75 and p95 | `inp` | `form`, `scr` |
| 4 | CLS p75 | `vital.cls` / 1000 | `plat` |
| 5 | TTFB p75 | `vital.ttfb` | `plat` |
| 6 | Long tasks | `longtask.count` p75 and `longtask.max` p95 | `form`, `mem` |
| 7 | Release regression | the same five numbers by `app` (build), last 5 builds | `app` |
| 8 | Transitions | the existing `nav.*` and `match.first_playable.*` p75 | `form` |
| 9 | Sample health | summaries per hour and the share folded into `other:*` | none |

Insight 9 matters: with a 25% sample and a five-summary floor a small audience makes most segment rows unpublished; read segments only when `reports` is well over 5.

## 5. Thresholds

Field thresholds are Google's published "good" lines for the 75th percentile (LCP 2.5 s, INP 200 ms, CLS 0.1, TTFB 800 ms), which are the right first targets for the audience-facing page. They are not regression guards: the lab budgets in `perf-budget.md` are. Set the real alert levels from the first four weeks of field data, at about 1.25x the p75 of a calm week (the same rule the Tier 2 data used).

| Metric | Good (p75) | Warn | Alert | Window |
|---|---|---|---|---|
| LCP, `plat:web`, `form:phone` | <= 2,500 ms | > 2,500 ms | > 4,000 ms | 3 days of hourly totals |
| INP | <= 200 ms | > 200 ms | > 500 ms | 3 days |
| CLS (score) | <= 0.1 | > 0.1 | > 0.25 | 3 days |
| TTFB | <= 800 ms | > 800 ms | > 1,800 ms | 24 h (server or edge problems show here first) |
| `longtask.max` p95 | informational | > 500 ms | > 1,000 ms | 7 days |
| `nav.start_to_match.pvf` p75, `form:phone` | lab Tier 2 is 244-548 ms | > 1,000 ms | > 2,000 ms | 3 days |

## 6. Alert rules (to build, not built)

- **Alert (page the owner by email, not a pager): a p75 above its "Alert" level for two consecutive daily evaluations** with at least 50 reports in the window. One day or fewer than 50 reports is noise at this size.
- **Warn (weekly review only, no message): a p75 above its "Warn" level** or a release (`app`) whose p75 is more than 25% above the previous build with at least 50 reports each.
- **Pipe health: zero summaries received for 6 hours while the server is up** means the beacon or ingest broke (or the flag is off); this is the one alert that needs no history.
- Delivery: PostHog alerts on the insights in section 4 if the server-to-PostHog totals are built; otherwise a weekly owner read of the log line or the saved SQL. No new alerting service.

## 7. Decisions needed from the owner before building

1. Add the five metrics to the existing beacon (recommended), or stay with the current beacon plus Sentry vitals and skip a dashboard for launch.
2. Send hourly totals to PostHog as person-less events so the insights can live there, or read them from `public.rum_hourly` / the log line.
3. Approve the plain-language sentence in the privacy text for the new measurements (must precede enabling anything).

## 8. Not verified

Not verified: the real LCP, INP, CLS or TTFB of any production visit (nothing collects them at a usable rate); the size in bytes of the v2 beacon (estimated to stay under 600 B); whether
PostHog accepts person-less constant-id events without creating one anonymous "person" (it does create a person record per distinct id; one constant id is one record, to be confirmed in the PostHog project); how long Render keeps the logs the hourly totals go to.
