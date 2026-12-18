import { describe, expect, it } from 'vitest';
// @ts-expect-error -- plain .mjs script, no type declarations
import { changedSpecs, flattenReport, summarizeQuarantine } from './e2eQuarantine.mjs';

describe('changedSpecs', () => {
  it('keeps only e2e spec files, relative to client/, sorted and de-duplicated', () => {
    expect(
      changedSpecs([
        'client/e2e/b.spec.ts',
        'client/e2e/a.spec.ts',
        'client/e2e/a.spec.ts',
        'client/e2e/helpers/multiplayerMatch.ts',
        'client/src/App.tsx',
        'server/e2e/c.spec.ts',
        'client/e2e/sub/d.spec.ts',
        '',
      ]),
    ).toEqual(['e2e/a.spec.ts', 'e2e/b.spec.ts', 'e2e/sub/d.spec.ts']);
  });

  it('returns nothing when no spec changed, so the repeat-each step is skipped', () => {
    expect(changedSpecs(['client/src/App.tsx', 'docs/x.md'])).toEqual([]);
  });
});

const report = {
  suites: [
    {
      title: 'private-lobby.spec.ts',
      file: 'private-lobby.spec.ts',
      specs: [],
      suites: [
        {
          title: 'private lobby at 844x390',
          specs: [
            {
              title: 'is tappable',
              file: 'private-lobby.spec.ts',
              tests: [
                {
                  projectName: 'chromium-multiplayer',
                  status: 'unexpected',
                  results: [{ status: 'failed', error: { message: '\u001b[31mTimeout 5000ms exceeded\u001b[0m\n  more detail' } }],
                },
              ],
            },
            {
              title: 'is visible',
              file: 'private-lobby.spec.ts',
              tests: [{ projectName: 'chromium-multiplayer', status: 'expected', results: [{ status: 'passed' }] }],
            },
          ],
        },
      ],
    },
  ],
};

describe('summarizeQuarantine', () => {
  it('flattens nested suites into one row per test with the first error line', () => {
    const rows = flattenReport(report);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      title: 'private-lobby.spec.ts > private lobby at 844x390 > is tappable',
      outcome: 'unexpected',
      message: 'Timeout 5000ms exceeded',
    });
  });

  it('reports failures in the table and as warnings, and never as an exit condition', () => {
    const { markdown, warnings, failed, total } = summarizeQuarantine(report);
    expect(total).toBe(2);
    expect(failed).toBe(1);
    expect(markdown).toContain('1 passed, 1 failed');
    expect(markdown).toContain('**FAILED**');
    expect(warnings).toEqual([expect.stringContaining('is tappable')]);
  });

  it('says plainly when nothing is quarantined', () => {
    const { markdown, warnings } = summarizeQuarantine({ suites: [] });
    expect(markdown).toContain('No test carries `@quarantine`');
    expect(warnings).toEqual([]);
  });
});
