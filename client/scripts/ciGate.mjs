#!/usr/bin/env node
/**
 * CI Gate: the single check that branch protection should require.
 *
 * Why it exists: GitHub counts a job that was SKIPPED as passing a required check, so with the individual jobs required, a
 * failed `changes` job (which makes Server Validation, Playwright E2E and the soak "skipped") or a wrongly skipped job reads as
 * green. This job runs `if: always()` after every real job and decides from their results:
 *
 *   always-on jobs        must be `success`
 *   changes               must be `success`, and its outputs must say what the diff needs
 *   Playwright shards       full suite: `success` when e2e_required=true; pull request: must be `skipped`
 *   (e2e-shards)
 *   changed-spec repeat   `success` or `skipped` (it is skipped on a push), never failed or cancelled
 *   Server Validation and
 *   MP Private Soak       `success` when changes says server_required=true, otherwise `skipped`
 *   anything else (failure, cancelled, missing from `needs`)    fails the gate
 *
 *   risky path (PR)        when `changes` says risky=true, a successful full dispatch run on the same head must exist (FULL_RUN_ON_HEAD=success), else the gate fails
 *
 * A docs-only PR therefore passes with E2E / Server Validation / the soak skipped, because `changes` said they were not needed;
 * the same skips after a broken `changes` job fail the gate. Reads the `needs` context as JSON from NEEDS_JSON.
 *
 *   NEEDS_JSON='{"changes":{"result":"success","outputs":{...}},...}' node scripts/ciGate.mjs
 */
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const ALWAYS_ON = ['changes', 'lint-and-static', 'unit-tests', 'unit-shards', 'build-and-audit'];
// FAST GATE: `mobile-reachability` runs only in the full suite (pushes to main, nightly, manual dispatch), not on a pull request.
export const FULL_ONLY = ['mobile-reachability'];
// `e2e-shards` (the four Playwright shards: full suite only, never on a pull request) must succeed when E2E is required. The `e2e` join (it only merges
// the shard reports and was a second, slower copy of this verdict) is no longer a gate input: it sits in NON_BLOCKING_JOBS. `e2e-repeat` (the 10x repeat of changed specs) only exists on a pull_request, so it may also be skipped when required.
export const E2E_JOBS = ['e2e-shards'];
export const E2E_PR_ONLY_JOBS = ['e2e-repeat'];
export const SERVER_JOBS = ['server', 'server-shards', 'review-engine-shards', 'mp-private-soak', 'migrations-apply-clean'];
// Of the server jobs, a pull request needs only these; the others run when the full suite runs, or (review-engine, migrations) when `changes` says the diff touches them.
// (The soak needs the full suite and never runs on a pull request.)
export const SERVER_ALWAYS_WHEN_REQUIRED = ['server', 'server-shards'];
/**
 * RISKY PATHS: the single list of paths whose change on a pull request needs a COMPLETE successful validation run before CI Gate passes: a `workflow_dispatch` CI run for the
 * SAME head SHA that concluded `success` (the full suite: every Playwright shard, review-engine, migrations, soak, reachability). It is deliberately broad: the CI workflows and
 * this gate, the packages (game rules and review engine), the database, the lockfile and root package files, and ALL of server/src, sql, workers and scripts and server/package.json (multiplayer, ranking, persistence, auth,
 * matchmaking, Daily Fritz verifier). A mechanical backstop, not a replacement for review. The `changes` job feeds the changed file list to `node ciGate.mjs --risky`.
 */
export const RISKY_PATH_PATTERNS = [
  '^\\.github/',
  '^client/scripts/ciGate',
  '^packages/',
  '^supabase/',
  '^package\\.json$',
  '^package-lock\\.json$',
  '^server/(src|sql|workers|scripts)/',
  '^server/package\\.json$',
];
/** @param {string[]} files */
export function touchesRiskyPath(files) {
  const res = RISKY_PATH_PATTERNS.map((p) => new RegExp(p));
  return files.some((f) => f.includes('..') || res.some((re) => re.test(f)));
}
export const ALL_JOBS = [...ALWAYS_ON, ...FULL_ONLY, ...E2E_JOBS, ...E2E_PR_ONLY_JOBS, ...SERVER_JOBS];
/**
 * Jobs that deliberately sit OUTSIDE the gate: they run and report, but a failure never blocks a merge. Only the quarantine run and the nightly tournament journeys belong here
 * (docs/CODE_HEALTH_2026-12.md section 4c; docs/ops/tournament-launch-qa.md). ciGate.test.ts requires every other job of ci.yml to be gated and these to be absent from the
 * gate's needs, so a new job can never end up outside the gate by accident.
 * `full-run-report` only names failing jobs in the run summary of a full (non-PR) run. `diff-coverage` is the report-only changed-line coverage job (docs/ci-diff-coverage.md).
 */
export const NON_BLOCKING_JOBS = ['e2e-quarantine', 'e2e', 'tournament-e2e', 'diff-coverage', 'full-run-report'];

/**
 * @param {Record<string, {result?: string, outputs?: Record<string, string>}>} needs
 * @param {{fullRunOnHead?: string}} [extra] fullRunOnHead: 'success' when a completed workflow_dispatch CI run with conclusion success exists for this head SHA; anything else means none.
 */
export function evaluateGate(needs, extra = {}) {
  const problems = [];
  const resultOf = (job) => needs?.[job]?.result;
  const expect = (job, allowed, why) => {
    const result = resultOf(job);
    if (result === undefined) problems.push(`${job}: missing from the gate's needs (${why})`);
    else if (!allowed.includes(result)) problems.push(`${job}: ${result}, expected ${allowed.join(' or ')} (${why})`);
  };

  for (const job of ALWAYS_ON) expect(job, ['success'], 'always required');

  const outputs = needs?.changes?.outputs ?? {};
  const flag = (name) => (outputs[name] === 'true' ? true : outputs[name] === 'false' ? false : null);
  const e2eRequired = flag('e2e_required');
  const serverRequired = flag('server_required');
  if (e2eRequired === null) problems.push(`changes: output e2e_required is "${outputs.e2e_required ?? ''}", expected true or false`);
  if (serverRequired === null) problems.push(`changes: output server_required is "${outputs.server_required ?? ''}", expected true or false`);

  for (const job of E2E_PR_ONLY_JOBS) {
    // A failure or cancellation is never allowed; `skipped` is (a push has no PR diff to repeat).
    if (e2eRequired === null) expect(job, ['success', 'skipped'], 'needs unknown');
    else expect(job, ['success', 'skipped'], e2eRequired ? 'changes said e2e_required=true (skipped only on a push)' : 'changes said e2e_required=false');
  }
  // `full` is true on pushes to main, the nightly and manual dispatch (every job runs); false on a pull request (fast gate).
  const full = flag('full');
  const reRequired = flag('review_engine_required');
  const migRequired = flag('migrations_required');
  if (full === null) problems.push(`changes: output full is "${outputs.full ?? ''}", expected true or false`);
  if (reRequired === null) problems.push(`changes: output review_engine_required is "${outputs.review_engine_required ?? ''}", expected true or false`);
  if (migRequired === null) problems.push(`changes: output migrations_required is "${outputs.migrations_required ?? ''}", expected true or false`);
  const mustRun = (condition) => (condition === null ? null : condition);
  // The Playwright shards are full-suite only: required on main, nightly and manual runs (when E2E is required), skipped on a pull request.
  for (const job of E2E_JOBS) {
    if (full === null || e2eRequired === null) expect(job, ['success'], 'needs unknown, so it must have run');
    else if (full && e2eRequired) expect(job, ['success'], 'full suite and changes said e2e_required=true');
    else if (full) expect(job, ['skipped', 'success'], 'changes said e2e_required=false');
    else expect(job, ['skipped'], 'changes said full=false (fast gate): the shards run only in the full suite');
  }
  for (const job of FULL_ONLY) {
    if (full === null) expect(job, ['success'], 'needs unknown, so it must have run');
    else if (full) expect(job, ['success'], 'changes said full=true');
    else expect(job, ['skipped'], 'changes said full=false (fast gate)');
  }
  const serverNeeds = {
    server: serverRequired,
    'server-shards': serverRequired,
    'review-engine-shards': serverRequired === null || full === null || reRequired === null ? null : serverRequired && (full || reRequired),
    'migrations-apply-clean': serverRequired === null || full === null || migRequired === null ? null : serverRequired && (full || migRequired),
    'mp-private-soak': serverRequired === null || full === null ? null : serverRequired && full,
  };
  for (const job of SERVER_JOBS) {
    const need = mustRun(serverNeeds[job]);
    if (need === null) expect(job, ['success'], 'needs unknown, so it must have run');
    else if (need) expect(job, ['success'], `changes said ${job} is required`);
    else expect(job, ['skipped'], `changes said ${job} is not required on this diff`);
  }

  // RISKY-PATH FULL RUN (pull requests only: `full` is false there): the diff touched a risky path, so a successful full dispatch run on this head must exist.
  const risky = flag('risky');
  if (full === false) {
    if (risky === null) problems.push(`changes: output risky is "${outputs.risky ?? ''}", expected true or false`);
    else if (risky && extra.fullRunOnHead !== 'success') {
      problems.push('risky path changed and no successful full run exists for this head: dispatch a full run on this head (gh workflow run CI --ref <branch>), wait for it to finish green, then re-run this CI Gate job');
    }
  }

  const extras = Object.keys(needs ?? {}).filter((job) => !ALL_JOBS.includes(job));
  for (const job of extras) expect(job, ['success', 'skipped'], 'a job this gate does not know about: add it to ciGate.mjs');
  return { ok: problems.length === 0, problems };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href && process.argv[2] === '--risky') {
  // `git diff --name-only ... | node ciGate.mjs --risky`: exit 0 when any listed file is on a risky path, 1 otherwise.
  const files = readFileSync(0, 'utf8').split('\n').filter(Boolean);
  // Prints true or false; the workflow treats anything but an explicit false (including a crash) as risky.
  const risky = touchesRiskyPath(files);
  console.log(risky ? 'true' : 'false');
  process.exit(risky ? 0 : 1);
} else if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  let needs;
  try {
    needs = JSON.parse(process.env.NEEDS_JSON ?? '');
  } catch {
    console.error('CI Gate: NEEDS_JSON is missing or not JSON.');
    process.exit(1);
  }
  const { ok, problems } = evaluateGate(needs, { fullRunOnHead: process.env.FULL_RUN_ON_HEAD });
  for (const job of Object.keys(needs)) console.log(`${job.padEnd(22)} ${needs[job].result}`);
  if (!ok) {
    console.error(`\nCI Gate FAILED:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
    process.exit(1);
  }
  console.log('\nCI Gate passed.');
}
