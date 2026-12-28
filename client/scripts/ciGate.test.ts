import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error -- plain .mjs script, no type declarations
import { ALL_JOBS, NON_BLOCKING_JOBS, RISKY_PATH_PATTERNS, evaluateGate, touchesRiskyPath } from './ciGate.mjs';

type Needs = Record<string, { result: string; outputs?: Record<string, string> }>;

const everything: Needs = {
  changes: { result: 'success', outputs: { e2e_required: 'true', server_required: 'true', full: 'true', review_engine_required: 'true', migrations_required: 'true', risky: 'false' } },
  'lint-and-static': { result: 'success' },
  'unit-tests': { result: 'success' },
  'unit-shards': { result: 'success' },
  'build-and-audit': { result: 'success' },
  'mobile-reachability': { result: 'success' },
  'e2e-shards': { result: 'success' },
  'e2e-repeat': { result: 'success' },
  server: { result: 'success' },
  'server-shards': { result: 'success' },
  'review-engine-shards': { result: 'success' },
  'mp-private-soak': { result: 'success' },
  'migrations-apply-clean': { result: 'success' },
};
const docsOnly: Needs = {
  ...everything,
  changes: { result: 'success', outputs: { e2e_required: 'false', server_required: 'false', full: 'false', review_engine_required: 'false', migrations_required: 'false', risky: 'false' } },
  'mobile-reachability': { result: 'skipped' },
  'e2e-shards': { result: 'skipped' },
  'e2e-repeat': { result: 'skipped' },
  server: { result: 'skipped' },
  'server-shards': { result: 'skipped' },
  'review-engine-shards': { result: 'skipped' },
  'mp-private-soak': { result: 'skipped' },
  'migrations-apply-clean': { result: 'skipped' },
};
const with_ = (base: Needs, patch: Needs): Needs => ({ ...base, ...patch });

describe('CI Gate decisions', () => {
  it('passes when everything ran and passed', () => {
    expect(evaluateGate(everything)).toEqual({ ok: true, problems: [] });
  });

  it('passes a docs-only PR: E2E, Server Validation and the soak are skipped because `changes` said so', () => {
    expect(evaluateGate(docsOnly)).toEqual({ ok: true, problems: [] });
  });

  it('passes a PR that needs E2E but not the server tests', () => {
    const needs = with_(docsOnly, { changes: { result: 'success', outputs: { e2e_required: 'true', server_required: 'false', full: 'false', review_engine_required: 'false', migrations_required: 'false', risky: 'false' } }, 'e2e-repeat': { result: 'success' } });
    expect(evaluateGate(needs).ok).toBe(true);
  });

  it.each(['lint-and-static', 'unit-tests', 'unit-shards', 'build-and-audit', 'mobile-reachability', 'e2e-shards', 'e2e-repeat', 'server', 'server-shards', 'review-engine-shards', 'mp-private-soak', 'migrations-apply-clean'])(
    'fails when %s fails',
    (job) => {
      const result = evaluateGate(with_(everything, { [job]: { result: 'failure' } }));
      expect(result.ok).toBe(false);
      expect(result.problems.join()).toContain(job);
    },
  );

  it.each(['lint-and-static', 'unit-tests', 'unit-shards', 'build-and-audit'])('fails when the always-on job %s is skipped or cancelled', (job) => {
    expect(evaluateGate(with_(everything, { [job]: { result: 'skipped' } })).ok).toBe(false);
    expect(evaluateGate(with_(everything, { [job]: { result: 'cancelled' } })).ok).toBe(false);
  });

  it('fails when a job that `changes` said was required was skipped', () => {
    expect(evaluateGate(with_(everything, { 'e2e-shards': { result: 'skipped' } })).ok).toBe(false);
    expect(evaluateGate(with_(everything, { server: { result: 'skipped' } })).ok).toBe(false);
    expect(evaluateGate(with_(everything, { 'server-shards': { result: 'skipped' } })).ok).toBe(false);
    expect(evaluateGate(with_(everything, { 'review-engine-shards': { result: 'skipped' } })).ok).toBe(false);
    expect(evaluateGate(with_(everything, { 'mp-private-soak': { result: 'skipped' } })).ok).toBe(false);
    expect(evaluateGate(with_(everything, { 'migrations-apply-clean': { result: 'skipped' } })).ok).toBe(false);
  });

  it('accepts a skipped changed-spec repeat when E2E is required (a push has no PR diff), but not a cancelled one', () => {
    expect(evaluateGate(with_(everything, { 'e2e-repeat': { result: 'skipped' } })).ok).toBe(true);
    expect(evaluateGate(with_(everything, { 'e2e-repeat': { result: 'cancelled' } })).ok).toBe(false);
  });

  it('fails when the Playwright job fails even if the (non-gating) join job passed', () => {
    expect(evaluateGate(with_(everything, { 'e2e-shards': { result: 'failure' }, e2e: { result: 'success' } })).ok).toBe(false);
  });

  it('fails when `changes` itself failed (its dependents read as skipped, which GitHub counts as passing)', () => {
    const broken = with_(docsOnly, { changes: { result: 'failure', outputs: {} } });
    const result = evaluateGate(broken);
    expect(result.ok).toBe(false);
    expect(result.problems.join()).toContain('changes: failure');
  });

  it('fails when `changes` succeeded but gave no usable output', () => {
    const result = evaluateGate(with_(docsOnly, { changes: { result: 'success', outputs: {} } }));
    expect(result.ok).toBe(false);
  });

  it('fails when the server jobs are skipped while E2E ran (a half-skipped diff the allow-list never produces)', () => {
    const needs = with_(everything, { changes: { result: 'success', outputs: { e2e_required: 'true', server_required: 'false', full: 'true', review_engine_required: 'true', migrations_required: 'true', risky: 'false' } }, server: { result: 'success' } });
    expect(evaluateGate(needs).ok).toBe(false); // server must be skipped when server_required=false
  });

  it('fails when a needed job is missing from the needs object', () => {
    const { 'e2e-shards': _omitted, ...rest } = everything;
    expect(evaluateGate(rest).ok).toBe(false);
  });

  it('fails on a job it does not know about that failed, so a new job cannot be added silently red', () => {
    expect(evaluateGate(with_(everything, { 'new-job': { result: 'failure' } })).ok).toBe(false);
  });
});

describe('the workflow wires the gate to every job', () => {
  const workflow = readFileSync(join(__dirname, '..', '..', '.github', 'workflows', 'ci.yml'), 'utf8');
  const jobsSection = workflow.slice(workflow.indexOf('\njobs:'));
  const allJobIds = [...jobsSection.matchAll(/^ {2}([a-z0-9-]+):\s*$/gm)].map((m) => m[1]).filter((id) => id !== 'ci-gate');
  const jobIds = allJobIds.filter((id) => !NON_BLOCKING_JOBS.includes(id));
  const gateBlock = workflow.slice(workflow.indexOf('\n  ci-gate:'));

  it('lists every other job of ci.yml in the gate\'s needs', () => {
    expect(jobIds.length).toBeGreaterThan(5);
    const needsLine = gateBlock.match(/needs:\s*\[([^\]]*)\]/)?.[1] ?? '';
    const needed = needsLine.split(',').map((s) => s.trim()).filter(Boolean);
    expect([...needed].sort()).toEqual([...jobIds].sort());
  });

  it('keeps the non-blocking jobs out of the gate, and only jobs that exist', () => {
    const needsLine = gateBlock.match(/needs:\s*\[([^\]]*)\]/)?.[1] ?? '';
    const needed = needsLine.split(',').map((s) => s.trim()).filter(Boolean);
    for (const job of NON_BLOCKING_JOBS) {
      expect(allJobIds, `${job} is listed as non-blocking but ci.yml has no such job`).toContain(job);
      expect(needed, `${job} is non-blocking, so the gate must not wait on it`).not.toContain(job);
    }
  });

  it('knows exactly the jobs ci.yml defines', () => {
    expect([...ALL_JOBS].sort()).toEqual([...jobIds].sort());
  });

  it('runs even when needed jobs fail or are skipped, and is named CI Gate', () => {
    expect(gateBlock).toMatch(/if:\s*always\(\)/);
    expect(gateBlock).toMatch(/name:\s*CI Gate/);
  });
});

describe('the fast gate (pull requests) versus the full suite (main, nightly, manual)', () => {
  const fastCode: Needs = {
    ...everything,
    changes: { result: 'success', outputs: { e2e_required: 'true', server_required: 'true', full: 'false', review_engine_required: 'false', migrations_required: 'false', risky: 'false' } },
    'mobile-reachability': { result: 'skipped' },
    'e2e-shards': { result: 'skipped' },
    'review-engine-shards': { result: 'skipped' },
    'migrations-apply-clean': { result: 'skipped' },
    'mp-private-soak': { result: 'skipped' },
  };
  it('passes a code PR that needs neither review-engine, migrations, the soak nor mobile reachability, with them skipped', () => {
    expect(evaluateGate(fastCode)).toEqual({ ok: true, problems: [] });
  });
  it.each(['mobile-reachability', 'e2e-shards', 'review-engine-shards', 'migrations-apply-clean', 'mp-private-soak'])('on a PR that did not need it, %s must be skipped (a run means the gate meaning drifted)', (job) => {
    expect(evaluateGate(with_(fastCode, { [job]: { result: 'success' } })).ok).toBe(false);
  });
  it('requires review-engine when the diff touches packages, and migrations when it touches supabase', () => {
    const packages = with_(fastCode, { changes: { result: 'success', outputs: { ...fastCode.changes.outputs, review_engine_required: 'true' } } });
    expect(evaluateGate(packages).ok).toBe(false);
    expect(evaluateGate(with_(packages, { 'review-engine-shards': { result: 'success' } })).ok).toBe(true);
    const db = with_(fastCode, { changes: { result: 'success', outputs: { ...fastCode.changes.outputs, migrations_required: 'true', risky: 'false' } } });
    expect(evaluateGate(db).ok).toBe(false);
    expect(evaluateGate(with_(db, { 'migrations-apply-clean': { result: 'success' } })).ok).toBe(true);
  });
  it('the full suite (main, nightly, manual) requires every job, including mobile reachability and the soak', () => {
    expect(evaluateGate(everything).ok).toBe(true);
    expect(evaluateGate(with_(everything, { 'mobile-reachability': { result: 'skipped' } })).ok).toBe(false);
    expect(evaluateGate(with_(everything, { 'mp-private-soak': { result: 'skipped' } })).ok).toBe(false);
    expect(evaluateGate(with_(everything, { 'review-engine-shards': { result: 'skipped' } })).ok).toBe(false);
  });
  it('a PR still runs the changed-spec repeat: its failure or cancellation fails the gate, while the Playwright shards stay skipped', () => {
    expect(evaluateGate(with_(fastCode, { 'e2e-repeat': { result: 'failure' } })).ok).toBe(false);
    expect(evaluateGate(with_(fastCode, { 'e2e-repeat': { result: 'cancelled' } })).ok).toBe(false);
    expect(evaluateGate(with_(fastCode, { 'e2e-shards': { result: 'cancelled' } })).ok).toBe(false);
  });
  it('the full run report job is outside the gate', () => {
    expect(NON_BLOCKING_JOBS).toContain('full-run-report');
  });
  it('fails when `changes` gave no `full` output', () => {
    const outputs = { e2e_required: 'true', server_required: 'true', review_engine_required: 'true', migrations_required: 'true', risky: 'false' };
    expect(evaluateGate(with_(everything, { changes: { result: 'success', outputs } })).ok).toBe(false);
  });
});

describe('risky-path full run requirement (pull requests)', () => {
  const riskyPr: Needs = {
    ...everything,
    changes: { result: 'success', outputs: { e2e_required: 'true', server_required: 'true', full: 'false', review_engine_required: 'true', migrations_required: 'false', risky: 'true' } },
    'mobile-reachability': { result: 'skipped' },
    'e2e-shards': { result: 'skipped' },
    'migrations-apply-clean': { result: 'skipped' },
    'mp-private-soak': { result: 'skipped' },
  };
  it('fails a risky PR with no full dispatch run on its head, naming the command to run', () => {
    const result = evaluateGate(riskyPr, { fullRunOnHead: 'none' });
    expect(result.ok).toBe(false);
    expect(result.problems.join()).toContain('gh workflow run CI --ref');
    expect(evaluateGate(riskyPr).ok).toBe(false);
    expect(evaluateGate(riskyPr, { fullRunOnHead: '' }).ok).toBe(false);
  });
  it('passes a risky PR once a successful full dispatch run exists on its head', () => {
    expect(evaluateGate(riskyPr, { fullRunOnHead: 'success' })).toEqual({ ok: true, problems: [] });
  });
  it('does not let a green dispatch run excuse a failing job in the PR run itself', () => {
    expect(evaluateGate(with_(riskyPr, { 'unit-shards': { result: 'failure' } }), { fullRunOnHead: 'success' }).ok).toBe(false);
  });
  it('a non-risky PR needs no dispatch run', () => {
    const plain = with_(riskyPr, { changes: { result: 'success', outputs: { ...riskyPr.changes.outputs, risky: 'false', review_engine_required: 'false' } }, 'review-engine-shards': { result: 'skipped' } });
    expect(evaluateGate(plain)).toEqual({ ok: true, problems: [] });
  });
  it('fails a PR when `changes` gave no usable risky output', () => {
    const outputs = { ...riskyPr.changes.outputs };
    delete (outputs as Record<string, string>).risky;
    expect(evaluateGate(with_(riskyPr, { changes: { result: 'success', outputs } }), { fullRunOnHead: 'success' }).ok).toBe(false);
  });
  it('a full run (main, nightly, dispatch) is never subject to the requirement', () => {
    expect(evaluateGate(everything)).toEqual({ ok: true, problems: [] });
  });
  it.each(['.github/workflows/ci.yml', '.github/CODEOWNERS', 'client/scripts/ciGate.mjs', 'client/scripts/ciGate.test.ts', 'packages/game-core/src/x.ts', 'supabase/migrations/1.sql', 'package-lock.json', 'package.json', 'server/src/ranking/elo.ts', 'server/src/auth/x.ts', 'server/scripts/verifyMigrationsApplyClean.sh', 'server/sql/001.sql', 'server/workers/w.ts', 'server/scripts/other.ts', 'server/package.json', 'a/../b'])(
    'treats %s as a risky path',
    (file) => expect(touchesRiskyPath([file])).toBe(true),
  );
  it.each(['docs/ci-fast-gate.md', 'README.md', 'client/src/App.tsx', 'client/e2e/foo.spec.ts', 'client/scripts/other.mjs', 'client/package.json'])('does not treat %s as risky', (file) => {
    expect(touchesRiskyPath([file])).toBe(false);
  });
  it('the base copy of the list still judges a diff that removes patterns from ciGate.mjs (self-edit)', () => {
    // The workflow runs the BASE ciGate.mjs on the same diff; a diff editing ciGate.mjs is risky under any copy that lists it.
    expect(touchesRiskyPath(['client/scripts/ciGate.mjs'])).toBe(true);
    const workflow = readFileSync(join(__dirname, '..', '..', '.github', 'workflows', 'ci.yml'), 'utf8');
    expect(workflow).toContain('git show "$BASE_SHA:client/scripts/ciGate.mjs"');
    expect(workflow).toContain('[ "$head_r" = "false" ] && [ "$base_r" = "false" ]');
  });
  it('--risky prints an explicit true or false', () => {
    const run = (input: string) => spawnSync('node', [join(__dirname, 'ciGate.mjs'), '--risky'], { input, encoding: 'utf8' });
    expect(run('docs/a.md\n').stdout.trim()).toBe('false');
    expect(run('server/sql/x.sql\n').stdout.trim()).toBe('true');
  });
  it('keeps the path list in one place that the workflow feeds', () => {
    expect(RISKY_PATH_PATTERNS.length).toBeGreaterThan(5);
    const workflow = readFileSync(join(__dirname, '..', '..', '.github', 'workflows', 'ci.yml'), 'utf8');
    expect(workflow).toContain('ciGate.mjs --risky');
    expect(workflow).toContain("event=workflow_dispatch&status=completed");
  });
});
