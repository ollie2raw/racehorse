import { describe, expect, it } from 'vitest';
// @ts-expect-error -- plain .mjs script, no type declarations
import * as dc from './diffCoverage.mjs';

const diff = [
  'diff --git a/client/src/a.ts b/client/src/a.ts',
  '--- a/client/src/a.ts',
  '+++ b/client/src/a.ts',
  '@@ -1,2 +10,3 @@',
  '+one',
  '+two',
  '+three',
  '@@ -20 +30 @@',
  '+single',
  'diff --git a/client/src/a.test.ts b/client/src/a.test.ts',
  '--- a/client/src/a.test.ts',
  '+++ b/client/src/a.test.ts',
  '@@ -0,0 +1,2 @@',
  '+t1',
  '+t2',
  'diff --git a/client/src/gone.ts b/client/src/gone.ts',
  '--- a/client/src/gone.ts',
  '+++ /dev/null',
  '@@ -1,3 +0,0 @@',
  '-x',
  'diff --git a/client/src/b.tsx b/client/src/b.tsx',
  '--- a/client/src/b.tsx',
  '+++ b/client/src/b.tsx',
  '@@ -5 +5,0 @@',
  '-removed only',
].join('\n');

describe('parseAddedLines', () => {
  it('collects added line numbers per file from the hunk headers, including single-line hunks', () => {
    const added = dc.parseAddedLines(diff);
    expect([...added.get('client/src/a.ts')]).toEqual([10, 11, 12, 30]);
  });
  it('ignores deleted files and hunks that only remove lines', () => {
    const added = dc.parseAddedLines(diff);
    expect(added.has('client/src/gone.ts')).toBe(false);
    expect(added.has('client/src/b.tsx')).toBe(false);
  });
});

describe('isCountedSource', () => {
  it('counts client src ts and tsx, not tests, type declarations, test helpers or devtools', () => {
    expect(dc.isCountedSource('client/src/a.ts')).toBe(true);
    expect(dc.isCountedSource('client/src/ui/B.tsx')).toBe(true);
    expect(dc.isCountedSource('client/src/a.test.ts')).toBe(false);
    expect(dc.isCountedSource('client/src/a.test.tsx')).toBe(false);
    expect(dc.isCountedSource('client/src/types.d.ts')).toBe(false);
    expect(dc.isCountedSource('client/src/test/setup.ts')).toBe(false);
    expect(dc.isCountedSource('client/src/devtools/x.ts')).toBe(false);
    expect(dc.isCountedSource('client/src/x.behaviorTests.ts')).toBe(false);
    expect(dc.isCountedSource('client/src/style.css')).toBe(false);
    expect(dc.isCountedSource('server/src/a.ts')).toBe(false);
  });
});

describe('parseLcov', () => {
  it('reads line hit counts per source file', () => {
    const lcov = ['TN:', 'SF:src/a.ts', 'DA:10,3', 'DA:11,0', 'end_of_record', 'SF:src/c.ts', 'DA:1,1', 'end_of_record'].join('\n');
    const parsed = dc.parseLcov(lcov);
    expect(parsed.get('src/a.ts').get(10)).toBe(3);
    expect(parsed.get('src/a.ts').get(11)).toBe(0);
    expect(parsed.get('src/c.ts').get(1)).toBe(1);
  });
});

describe('computeDiffCoverage', () => {
  const added = new Map([['client/src/a.ts', new Set([10, 11, 12, 30])], ['client/src/untested.ts', new Set([1, 2])], ['client/src/a.test.ts', new Set([1])]]);
  const lcov = new Map([['src/a.ts', new Map([[10, 2], [11, 0], [12, 1]])]]);
  const result = dc.computeDiffCoverage(added, lcov);
  it('counts only changed lines that are executable (have a DA record) and are covered', () => {
    // line 30 has no record (a comment or type), so it is not counted; 2 of 3 executable lines are hit.
    expect(result.total).toBe(3);
    expect(result.covered).toBe(2);
    expect(result.percent).toBeCloseTo(66.67, 1);
  });
  it('lists uncovered lines and reports a changed file with no coverage data separately, never as 0 or 100', () => {
    expect(result.files).toEqual([{ file: 'client/src/a.ts', covered: 2, total: 3, uncovered: [11] }]);
    expect(result.noData).toEqual(['client/src/untested.ts']);
  });
  it('excludes test files from the count', () => {
    expect(result.noData).not.toContain('client/src/a.test.ts');
  });
  it('percent is null when nothing executable changed', () => {
    expect(dc.computeDiffCoverage(new Map(), new Map()).percent).toBeNull();
  });
});

describe('renderSummary', () => {
  it('states the percentage against the target and says it is report-only', () => {
    const md = dc.renderSummary({ total: 10, covered: 9, percent: 90, files: [{ file: 'client/src/a.ts', covered: 9, total: 10, uncovered: [4] }], noData: [] }, 80);
    expect(md).toContain('90.0%');
    expect(md).toContain('meets the 80% target');
    expect(md).toContain('report-only');
    expect(md).toContain('client/src/a.ts');
  });
  it('flags below target without failing language', () => {
    const md = dc.renderSummary({ total: 10, covered: 5, percent: 50, files: [], noData: ['client/src/z.ts'] }, 80);
    expect(md).toContain('below the 80% target');
    expect(md).toContain('client/src/z.ts');
  });
  it('explains when no executable client source line changed', () => {
    expect(dc.renderSummary({ total: 0, covered: 0, percent: null, files: [], noData: [] }, 80)).toContain('No executable client source lines changed');
  });
});
