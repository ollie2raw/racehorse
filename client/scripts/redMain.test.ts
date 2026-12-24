import { describe, expect, it } from 'vitest';
// @ts-expect-error -- plain .mjs script, no type declarations
import { LABEL, buildBody, classifyRun, failedJobs, handleRun, issueTitle } from './redMain.mjs';

const baseRun = {
  repo: 'owner/repo',
  runId: '42',
  runUrl: 'https://github.com/owner/repo/actions/runs/42',
  workflow: 'CI',
  headSha: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
  headBranch: 'main',
  event: 'push',
  conclusion: 'failure',
};

/** A fake `gh` that answers by the first words of the command and records every call. */
function fakeGh(answers: { issues?: unknown[]; jobs?: unknown[]; lastGreen?: unknown[] } = {}) {
  const calls: { args: string[]; input?: string }[] = [];
  const gh = (args: string[], input?: string) => {
    calls.push({ args, input });
    const joined = args.join(' ');
    if (joined.startsWith('issue list')) return JSON.stringify(answers.issues ?? []);
    if (joined.startsWith('api') && joined.includes('/jobs')) return JSON.stringify({ jobs: answers.jobs ?? [] });
    if (joined.startsWith('run list')) return JSON.stringify(answers.lastGreen ?? []);
    if (joined.startsWith('issue create')) return 'https://github.com/owner/repo/issues/7\n';
    return '';
  };
  return { gh, calls };
}

describe('classifyRun', () => {
  it('only a failed push, schedule or manual run on main counts as red', () => {
    expect(classifyRun(baseRun)).toBe('red');
    expect(classifyRun({ ...baseRun, event: 'schedule' })).toBe('red');
    expect(classifyRun({ ...baseRun, event: 'workflow_dispatch' })).toBe('red');
    expect(classifyRun({ ...baseRun, conclusion: 'timed_out' })).toBe('red');
  });
  it('a green run on main is green', () => {
    expect(classifyRun({ ...baseRun, conclusion: 'success' })).toBe('green');
  });
  it('ignores pull requests, other branches, cancelled and skipped runs', () => {
    expect(classifyRun({ ...baseRun, event: 'pull_request' })).toBe('ignore');
    expect(classifyRun({ ...baseRun, headBranch: 'feature/x' })).toBe('ignore');
    expect(classifyRun({ ...baseRun, conclusion: 'cancelled' })).toBe('ignore');
    expect(classifyRun({ ...baseRun, conclusion: 'skipped' })).toBe('ignore');
  });
});

describe('failedJobs', () => {
  it('lists failed and timed-out jobs, not skipped or cancelled ones', () => {
    const jobs = [
      { name: 'Lint', conclusion: 'failure', html_url: 'u1' },
      { name: 'E2E', conclusion: 'skipped', html_url: 'u2' },
      { name: 'Server', conclusion: 'timed_out', html_url: 'u3' },
      { name: 'Build', conclusion: 'cancelled', html_url: 'u4' },
      { name: 'Unit', conclusion: 'success', html_url: 'u5' },
    ];
    expect(failedJobs(jobs).map((j: { name: string }) => j.name)).toEqual(['Lint', 'Server']);
  });
});

describe('buildBody', () => {
  it('names the run, the failing jobs and the commit range since the last green run', () => {
    const body = buildBody({ run: baseRun, jobs: [{ name: 'Lint', html_url: 'https://j/1' }], lastGreenSha: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' });
    expect(body).toContain(baseRun.runUrl);
    expect(body).toContain('[Lint](https://j/1)');
    expect(body).toContain('compare/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa...bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb');
  });
  it('says so when there is no earlier green run to compare against', () => {
    const body = buildBody({ run: baseRun, jobs: [], lastGreenSha: null });
    expect(body).toContain('No earlier green run');
    expect(body).toContain('no failed job');
  });
});

describe('handleRun', () => {
  it('opens one labelled issue on the first red run', () => {
    const { gh, calls } = fakeGh({ jobs: [{ name: 'Lint', conclusion: 'failure', html_url: 'j' }], lastGreen: [{ headSha: 'a'.repeat(40) }] });
    const result = handleRun({ run: baseRun, gh });
    expect(result).toEqual({ action: 'opened', issue: 7 });
    const create = calls.find((c) => c.args.slice(0, 2).join(' ') === 'issue create');
    expect(create?.args).toContain(issueTitle('CI'));
    expect(create?.args).toContain(LABEL);
    expect(create?.input).toContain('Lint');
  });
  it('comments on the open issue instead of opening a second one (dedupe)', () => {
    const { gh, calls } = fakeGh({ issues: [{ number: 5, title: issueTitle('CI') }] });
    const result = handleRun({ run: baseRun, gh });
    expect(result).toEqual({ action: 'commented', issue: 5 });
    expect(calls.some((c) => c.args.slice(0, 2).join(' ') === 'issue create')).toBe(false);
    expect(calls.some((c) => c.args.slice(0, 2).join(' ') === 'issue comment' && c.args.includes('5'))).toBe(true);
  });
  it('keeps one issue per workflow', () => {
    const { gh } = fakeGh({ issues: [{ number: 5, title: issueTitle('Production smoke (nightly)') }] });
    expect(handleRun({ run: baseRun, gh }).action).toBe('opened');
  });
  it('closes the open issue on a green run, with a comment', () => {
    const { gh, calls } = fakeGh({ issues: [{ number: 5, title: issueTitle('CI') }] });
    const result = handleRun({ run: { ...baseRun, conclusion: 'success' }, gh });
    expect(result).toEqual({ action: 'closed', issue: 5 });
    expect(calls.some((c) => c.args.slice(0, 2).join(' ') === 'issue close' && c.args.includes('5'))).toBe(true);
  });
  it('does nothing on a green run with no open issue, and never calls gh for an ignored run', () => {
    expect(handleRun({ run: { ...baseRun, conclusion: 'success' }, gh: fakeGh().gh }).action).toBe('none');
    const { gh, calls } = fakeGh();
    expect(handleRun({ run: { ...baseRun, event: 'pull_request' }, gh }).action).toBe('none');
    expect(calls).toHaveLength(0);
  });
  it('still opens an issue when the job lookup fails', () => {
    const calls: string[][] = [];
    const gh = (args: string[]) => {
      calls.push(args);
      if (args[0] === 'api') throw new Error('boom');
      if (args[0] === 'issue' && args[1] === 'list') return '[]';
      if (args[0] === 'run') return '[]';
      return 'https://github.com/owner/repo/issues/9';
    };
    expect(handleRun({ run: baseRun, gh })).toEqual({ action: 'opened', issue: 9 });
  });
});
