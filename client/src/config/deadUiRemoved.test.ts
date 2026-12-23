import { describe, expect, it } from 'vitest';

/**
 * Source scan (Vite ?raw globs, as in playerFacingNames.test.ts): the "Soon" pill and the dormant
 * head-to-head panel were removed because no reachable state supplied them. Reintroducing either
 * needs a data source or a flag path, not a revived prop.
 */
const sources: Record<string, string> = {
  ...import.meta.glob(['../**/*.{ts,tsx,css}', '../../e2e/harness/**/*.{ts,tsx}', '../../tooling/**/*.{ts,tsx}', '!../**/*.{test,spec}.*'], {
    query: '?raw',
    import: 'default',
    eager: true,
  }) as Record<string, string>,
};

function files(re: RegExp): string[] {
  return Object.entries(sources)
    .filter(([, text]) => re.test(text))
    .map(([file]) => file);
}

describe('dead UI stays removed', () => {
  it('has no Soon pill code', () => {
    expect(files(/rh-soon-pill/)).toEqual([]);
  });

  it('has no comingSoon field on tab definitions', () => {
    expect(files(/\bcomingSoon\b/)).toEqual([]);
  });

  it('has no head-to-head panel in the match-found overlay', () => {
    expect(files(/mm-found-stats/)).toEqual([]);
    expect(sources['../matchmaking/MatchFoundOverlay.tsx']).not.toMatch(/headToHead/);
  });
});
