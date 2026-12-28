# E2E quarantine register (Tier A)

Rule: `CLAUDE.md`, "Flaky e2e specs". A spec flaky in at least 2 of the last 20 runs is tagged `{ tag: '@quarantine' }`. The blocking
Playwright job skips it (`grepInvert` in `client/playwright.config.ts`); the non-blocking `Playwright Quarantine` job
(`npm run e2e:quarantine`, retries 0) runs it on pushes to main and nightly. Each entry has an owner and a 7-day expiry: fix, rewrite or
delete before it lapses. Evidence: `docs/ops/main-ci-flake-audit-2026-12-24.md` (PR #846).

## Register

| Spec / test | Tagged | Expiry | Owner | Evidence | Suspected cause | Plan |
|---|---|---|---|---|---|---|
| `e2e/routing.spec.ts`, shared-logo test (5 routes) | 2026-12-24 | 2026-12-31 | fix lane (assigned 2026-12-24) | flaky in 8 of the last 20 main runs | FIXED, tag removed in this PR. Root cause from CI logs and the trace of 6 failing runs: URL is already `/` but the page still shows the Home loading skeleton (`status: Loading`) for the whole 15 s, so the lazy Home chunk fetch from the CI dev server stalled; the click is the first time the browser requests that chunk. Not reproducible locally even with 20x CPU throttle | Test now imports the Home module first with a long budget, then clicks. 120/120 passed locally (x10, retries 0, workers 1). Failing-first not shown: no local repro. If it flakes again, delete the test and cover the logo in a unit test |
| `e2e/board-camera.spec.ts`, "board auto-fits after placement and its pan/zoom controls behave" | 2026-12-24 | 2026-12-31 | fix lane (assigned 2026-12-24) | 4 of the last 20 | FIXED, tag removed in this PR. Two causes, both test-side. (1) Zoom read after a fixed 250 ms while the zoom still glides (CI: 0.834 against > 0.845); now polled. (2) The "tile must not jump" probe measured the tile's screen position, but tiles sit at 50% of the canvas, so when the board container itself resizes (the draw to play hand dock settling just as the probe starts) every tile moves by half the height change in one frame. A diagnostic run caught it: first tile, camera transform unchanged and already settled, 26 px step, container 474 px high. That is layout, not a camera snap; no product defect found. | The probe now measures tile position relative to the container centre, so a container resize cancels while camera snaps and glides stay visible. 20/20 locally, retries 0 (the old probe failed 1 of 10 and 1 of 14). Not shown: why the container resizes at that moment (hand dock, by inference); a 52 px layout shift at draw to play is a possible polish item, not a blocker |
| `e2e/web-rack-breakpoint.spec.ts`, "web 932x430 and 932x500: a fresh 7-tile hand is fully visible" | 2026-12-24 | 2026-12-31 | fix lane (assigned 2026-12-24) | 2 of the last 20 | FIXED, tag removed in this PR. Root cause (CI log): the failing run read tileW 80 at 932x500, which is the 14-tile size; a 7-tile deal can open with extra tiles from the pre-game draw, and this test, unlike the width sweep, did not re-deal. | The test re-deals until exactly 7 tiles (as the sweep does) and asserts n===7. 10/10 locally, retries 0 |
| `e2e/tight-screens-geometry.spec.ts`, "Daily Fritz hub: fits ..." at 844x390 only | 2026-12-28 | 2027-01-04 | coordinator | 1 of 10 repeats failed in the `Playwright changed specs x10` job of PR #910 (run 52324705873); the same test passed in 9 other repeats and in every earlier run (#611 fix, short-screens and fritz-ghost-short PRs). The signature: `Play Today's Set` 68% visible, chevron 79%, `View Leaderboard` 72%, cut by `section.pvf-control-panel.df-pvf-control-panel` | FIXED, tag removed in this PR (run 52324705873 is the original failure). Most likely cause, not proven: the hub panel was held to the screen height with about 3 pt to spare, so any extra line pushed Play Today's Set out. Local reproduction (text widened by about 8% with letter-spacing) gives the exact failure signature (68% / 79% / 72%) and a wrapped "Same for all" tile is one way to get there. Because it failed 1 of 10 repeats, not every repeat, a time-dependent tile text (the Resets In countdown, the date tile) is a candidate for the intermittency, as is the loading state before the data swap. The fix gives the hub real slack, so none of these can push the button out | Done in this PR: hub-only CSS slack, a spec case per short-landscape size with wider text and 8 px of spare height, tag removed. Follow-up (not here): `gap: 16px !important` in `_pvf-layout.css` makes the native panel gap rules never apply

P2 polish note (not a blocker, not started): at draw to play the board container resizes (about 52 px of height, by inference the hand dock settling), which shifts every board tile by about 26 px in one frame. Found by the board-camera diagnostic; the spring camera is not involved.

Evidence run ids: the audit lists the per-run hits; the three newest green runs it cites are 51600501174, 51599578110, 51599564192.

## Status 2026-12-28: nothing is quarantined
The tight-screens Daily Fritz hub test at 844x390 was quarantined earlier the same day and is FIXED, its tag removed in the same PR (the row above keeps the record). Most likely cause (see the register row): the hub panel had about 3 pt of spare height, so a wider system font or a changed tile text could push the primary button out. The fix is CSS scoped to the Daily Fritz hub (`native-landscape.css`: wider deal column, smaller paddings, the compact tier extended to 400 pt tall, hints wrap) plus a spec case per short-landscape size that widens the text and requires 8 px of spare panel height. Status 2026-12-25 below, kept as the record: nothing was quarantined then.

## Status 2026-12-25: nothing is quarantined
All three specs are FIXED and their `@quarantine` tags removed (#850 routing logo, #853 rack 932, #856 board camera); `git grep @quarantine client/e2e` finds no tag. The feature-PR block therefore does not apply. The history below is kept as the record.

## Consequence of three at once

Three quarantined specs block NEW FEATURE PRs by the repo rule (fixes still merge). That is acceptable now: no new feature lands
before the launch freeze, so the rule costs nothing this week. Counting rule: the routing entry is one test title over five routes
and is counted as one spec (the file). If the owner reads it as five, the block applies the same.

Quarantine does not make the gate weaker for what these tests cover only in this sense: the blocking run no longer exercises them, so a
real regression in the logo return path, the board camera fit, or the 932 px rack would show only in the non-blocking job. Watch the
`Playwright Quarantine` run summary.

## Security posture workflow (resolved 2026-12-24: the owner applied the E2 migration and a manual dispatch of the workflow succeeded, cascade job included)

`Security posture` (weekly, Mondays 09:00 UTC) has failed on every scheduled run since at least 2026-11-02 (8 of 8 listed, latest
2026-12-21). One of its four jobs fails; the other three (`posture`, `policy-manifest`, `published-artifact-freshness`) pass.
The failing job is `cascade-delete-completeness`. It is not a missing secret and not tooling: the check reaches production, reads 38
foreign keys to `profiles`/`auth.users` (32 cascade, 5 allow-listed) and reports one finding: `public.review_completion_jobs(user_id)`
was `ON DELETE SET NULL`, not `CASCADE`. This was tracked as E2 in `docs/LAUNCH_V1.md`: the fix migration
`supabase/migrations/2026-12-17_review_completion_jobs_user_cascade.sql` is merged (#589) but not applied to production; it is an
owner checklist item. Until it is applied (or an allow-list entry with a reason is added), the weekly check stays red. It is a
launch-relevant item only through App Review 5.1.1(v) (account deletion removes the data): the check says a deleted account can leave
job rows behind. No change was made to the workflow, and nothing was applied anywhere.

## Not verified

Causes in the table are hypotheses; no trace or log of a first-attempt failure was read. The `@quarantine` selection was verified by
`playwright test --list` only (blocking list omits the three; `E2E_QUARANTINE=only` lists exactly 7 tests in 3 files); no spec was
run.
