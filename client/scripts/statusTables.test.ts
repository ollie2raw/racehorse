import { describe, expect, it } from 'vitest';
// @ts-expect-error -- plain .mjs script, no type declarations
import * as st from './statusTables.mjs';

const NOW = new Date('2099-01-02T03:04:05Z');

const prs = [
  { number: 790, title: 'feat: thing | with pipe (Tier B)', isDraft: false, reviewDecision: 'APPROVED', labels: [], statusCheckRollup: [
    { __typename: 'CheckRun', name: 'a', status: 'COMPLETED', conclusion: 'SUCCESS' },
    { __typename: 'CheckRun', name: 'b', status: 'COMPLETED', conclusion: 'SUCCESS' } ] },
  { number: 676, title: 'ci(ops): synthetic check (Tier A tooling)', isDraft: true, reviewDecision: '', labels: [], statusCheckRollup: [
    { __typename: 'CheckRun', name: 'a', status: 'COMPLETED', conclusion: 'FAILURE' },
    { __typename: 'CheckRun', name: 'b', status: 'IN_PROGRESS', conclusion: '' } ] },
  { number: 800, title: 'no tier here', isDraft: false, reviewDecision: '', labels: [{ name: 'tier-c' }], statusCheckRollup: [
    { __typename: 'CheckRun', name: 'a', status: 'QUEUED', conclusion: '' } ] },
];

describe('rollupState', () => {
  it('failing beats running beats green; no checks reads as none', () => {
    expect(st.rollupState(prs[0].statusCheckRollup)).toBe('green');
    expect(st.rollupState(prs[1].statusCheckRollup)).toBe('failing (1)');
    expect(st.rollupState(prs[2].statusCheckRollup)).toBe('running');
    expect(st.rollupState([])).toBe('no checks');
  });
  it('treats cancelled and skipped as neither failing nor running', () => {
    expect(st.rollupState([{ status: 'COMPLETED', conclusion: 'CANCELLED' }, { status: 'COMPLETED', conclusion: 'SKIPPED' }])).toBe('green');
  });
});

describe('open pull requests table', () => {
  const md = st.renderOpenPrs(prs);
  it('lists PRs in number order with tier, draft flag and CI state', () => {
    const rows = md.split('\n').filter((l: string) => l.startsWith('| #'));
    expect(rows.map((r: string) => r.split('|')[1].trim())).toEqual(['#676', '#790', '#800']);
    expect(md).toContain('| A |');
    expect(md).toContain('| C |');
    expect(md).toContain('draft; CI failing (1)');
    expect(md).toContain('CI green; approved');
  });
  it('escapes pipes in titles so the table does not break', () => {
    expect(md).toContain('thing \\| with pipe');
  });
  it('says so when nothing is open', () => {
    expect(st.renderOpenPrs([])).toContain('No open pull requests');
  });
});

describe('CI at a glance table', () => {
  const runs = [
    { databaseId: 3, status: 'in_progress', conclusion: '', headSha: 'c'.repeat(40), event: 'push', createdAt: '2099-01-02T03:00:00Z', updatedAt: '2099-01-02T03:03:00Z', displayTitle: 'newest (#3)' },
    { databaseId: 2, status: 'completed', conclusion: 'failure', headSha: 'b'.repeat(40), event: 'push', createdAt: '2099-01-02T02:00:00Z', updatedAt: '2099-01-02T02:12:00Z', displayTitle: 'broke it (#2)' },
    { databaseId: 1, status: 'completed', conclusion: 'success', headSha: 'a'.repeat(40), event: 'schedule', createdAt: '2099-01-01T04:23:00Z', updatedAt: '2099-01-01T04:40:00Z', displayTitle: 'older (#1)' },
  ];
  it('reports main as red from the latest finished run, not the one still running', () => {
    const md = st.renderCi(runs, NOW);
    expect(md).toContain('main is RED');
    expect(md).toContain('`bbbbbbbb`');
  });
  it('reports green when the latest finished run passed, and gives the minutes', () => {
    const md = st.renderCi([runs[2], ...runs.slice(0, 0)], NOW);
    expect(md).toContain('main is green');
    expect(md).toContain('17 min');
  });
  it('handles no runs', () => {
    expect(st.renderCi([], NOW)).toContain('no CI runs');
  });
});

describe('production table', () => {
  const probes = {
    health: { status: 200, body: { ok: true, release: '012c86295c154824ef96863d5f21910e506e11db', reviewYield: { liveRooms: 2 } } },
    healthz: { status: 200 },
    ready: { status: 503 },
    daily: { status: 401 },
  };
  it('shows each endpoint with an ok mark only when it answers as expected (daily expects 401)', () => {
    const md = st.renderProduction(probes);
    expect(md).toMatch(/\/healthz.*\| 200 \| ok/);
    expect(md).toMatch(/\/ready.*\| 503 \| UNEXPECTED/);
    expect(md).toMatch(/daily-fritz\/today.*\| 401 \| ok/);
    expect(md).toContain('`012c8629`');
    expect(md).toContain('liveRooms 2');
  });
  it('an unreachable endpoint reads as unreachable, never as ok', () => {
    const md = st.renderProduction({ ...probes, healthz: { error: 'timeout' } });
    expect(md).toMatch(/\/healthz.*unreachable \(timeout\)/);
  });
});

describe('owner actions status table', () => {
  const owner = ['| # | Do this | x |', '|---|---|---|', '| 6 | Merging #676 and also #999 | y |', '| 7 | Nothing referenced | y |'].join('\n');
  it('maps each row to the state of the PRs it names', () => {
    const md = st.renderOwnerStatus(owner, [{ number: 676, state: 'OPEN' }, { number: 999, state: 'MERGED' }]);
    expect(md).toContain('| 6 | #676 open, #999 merged |');
    expect(md).toContain('| 7 | no PR named |');
  });
  it('an unknown PR number is reported as not found', () => {
    expect(st.renderOwnerStatus(owner, [])).toContain('#676 not found');
  });
});

describe('marked regions', () => {
  const doc = ['intro', '<!-- generated:start prs -->', 'old', '<!-- generated:end -->', 'middle', '<!-- generated:start ci -->', '<!-- generated:end -->', 'tail'].join('\n');
  it('replaces only the content between the markers, keeping the text around it', () => {
    const out = st.applyRegions(doc, { prs: 'NEW PRS', ci: 'NEW CI' });
    expect(out).toBe(['intro', '<!-- generated:start prs -->', 'NEW PRS', '<!-- generated:end -->', 'middle', '<!-- generated:start ci -->', 'NEW CI', '<!-- generated:end -->', 'tail'].join('\n'));
  });
  it('leaves a region alone when no content was generated for it, and applying twice changes nothing', () => {
    const once = st.applyRegions(doc, { prs: 'X' });
    expect(once).toContain('old'.replace('old', 'X'));
    expect(st.applyRegions(once, { prs: 'X' })).toBe(once);
  });
  it('lists the regions a file declares and flags a start with no end', () => {
    expect(st.regionNames(doc)).toEqual(['prs', 'ci']);
    expect(() => st.applyRegions('<!-- generated:start a -->\nx', { a: 'y' })).toThrow(/no matching end/);
  });
  it('staleness ignores the Generated timestamp line', () => {
    const a = st.applyRegions(doc, { prs: '_Generated 2099-01-01T00:00:00Z_\nrow' });
    expect(st.staleRegions(a, { prs: '_Generated 2099-02-02T00:00:00Z_\nrow' })).toEqual([]);
    expect(st.staleRegions(a, { prs: '_Generated 2099-02-02T00:00:00Z_\nrow changed' })).toEqual(['prs']);
  });
});

describe('run (CLI core)', () => {
  const deps = (file: string | null) => ({
    gh: (args: string[]) => (args[0] === 'pr' ? '[]' : '[]'),
    probe: async () => ({ status: 200 }),
    now: () => NOW,
    readFile: () => file ?? '',
    writeFile: () => {},
    log: () => {},
  });
  it('--check exits 1 when a region is stale and 0 when it is current', async () => {
    const stale = '<!-- generated:start open-prs -->\nold\n<!-- generated:end -->';
    expect(await st.run(['--check', '--file', 'x.md', '--only', 'open-prs'], deps(stale))).toBe(1);
    const fresh = st.applyRegions(stale, { 'open-prs': await st.generate('open-prs', deps(null)) });
    expect(await st.run(['--check', '--file', 'x.md', '--only', 'open-prs'], deps(fresh))).toBe(0);
  });
  it('--check on a file with a missing region fails rather than passing vacuously', async () => {
    expect(await st.run(['--check', '--file', 'x.md', '--only', 'open-prs'], deps('no markers here'))).toBe(1);
  });
  it('rejects an unknown table name', async () => {
    expect(await st.run(['--only', 'nope'], deps(null))).toBe(2);
  });
});
