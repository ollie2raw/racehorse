# Diff coverage check (report-only)

Tier A (CI). Roadmap L4 part 4. Job `diff-coverage` ("Diff coverage (report-only)") in `.github/workflows/ci.yml`; logic in `client/scripts/diffCoverage.mjs` (tests: `diffCoverage.test.ts`).

## What it measures
On a pull request only: of the executable lines in `client/src/**/*.ts(x)` that the PR added or changed (tests, `.d.ts`, `src/test`, `src/devtools` excluded), the percentage the related tests run. Target: **80 percent**. The result is written to the job summary (Actions run page, "Summary"). No pull-request comment, and it never fails: the job is `continue-on-error`, is not in CI Gate's `needs`, and is listed in `NON_BLOCKING_JOBS` in `client/scripts/ciGate.mjs` (`ciGate.test.ts` enforces both).

## How
1. `git diff -U0` against the merge base gives the changed lines.
2. `vitest run --changed <merge-base> --coverage` runs only the tests related to the changed files (existing `@vitest/coverage-v8` provider, configured in `client/vite.config.ts`; default test behaviour is unchanged, all coverage flags are on the CI command line). The global coverage thresholds are set to 0 on that command so the subset run cannot fail on them. `--coverage.include` lists the changed files so an untested file still gets a record.
3. A changed line counts only if lcov has a record for it (executable line); a changed file with no record is listed as "no coverage data", never as 0 or 100.

Cost: related tests only, so usually under 2 minutes plus install and the two package builds; hard cap 12 minutes.

## Known limits (why it is report-only)
- `--changed` selects tests by import graph, so a change to a widely imported file runs many tests, and a line covered only by an unrelated test (or a Playwright spec) reads as uncovered.
- Server code and `packages/` are not measured yet (client only).
- Not yet observed on a real pull request run; first runs should be read for noise.

## Decision for the owner: make it blocking?
Keep report-only for about two weeks (10 or more PRs), read the summaries, then decide. To make it blocking:
1. Remove `diff-coverage` from `NON_BLOCKING_JOBS` in `client/scripts/ciGate.mjs`.
2. Add it to the `needs:` list of `ci-gate` in `ci.yml`, add it to the gate's expectations in `ciGate.mjs` (success or skipped; it is skipped on pushes), and update `ciGate.test.ts`.
3. Remove `continue-on-error: true` and add an exit-1 branch in `diffCoverage.mjs report` when `percent < target`, with an escape for PRs with fewer than about 5 executable changed lines (a one-line change should not be gated on a percentage).
Recommended threshold if blocking: 80 percent, docs and CSS-only PRs unaffected (they have no counted lines).
