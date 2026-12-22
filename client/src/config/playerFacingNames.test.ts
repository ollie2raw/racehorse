import { describe, expect, it } from 'vitest';
import prerenderRoutesSource from '../../scripts/prerenderRoutes.mjs?raw';
import indexHtmlSource from '../../index.html?raw';

/**
 * One player-facing name per area (docs/LAUNCH_V1.md section 1): the daily puzzle area is "Puzzle Rush",
 * the No Brainer area is "The Lab", and the game is spelled "dominoes". Source scan, so a new string
 * with an old name fails here rather than being found by a player.
 */
// Vite ?raw globs rather than node:fs: the app tsconfig has no node types (see dailyPuzzleIsRush.test.ts).
const sources: Record<string, string> = {
  ...import.meta.glob(['../**/*.{ts,tsx,mjs}', '!../**/*.{test,spec}.*'], {
    query: '?raw',
    import: 'default',
    eager: true,
  }) as Record<string, string>,
  'scripts/prerenderRoutes.mjs': prerenderRoutesSource,
  'index.html': indexHtmlSource,
};

/** Lines holding the phrase, outside comment lines; identifiers (daily_puzzle) never match. */
function hits(phrase: RegExp): string[] {
  const out: string[] = [];
  for (const [file, text] of Object.entries(sources)) {
    text.split('\n').forEach((line, i) => {
      const t = line.trim();
      if (t.startsWith('//') || t.startsWith('*') || t.startsWith('/*') || t.startsWith('{/*')) return;
      if (phrase.test(line)) out.push(`${file}:${i + 1}`);
    });
  }
  return out;
}

describe('player-facing names', () => {
  it('never calls the puzzle area "Daily Puzzle(s)"; it is Puzzle Rush', () => {
    expect(hits(/Daily Puzzles?\b/)).toEqual([]);
  });

  it('never spells the game "dominos"', () => {
    expect(hits(/\b[Dd]ominos\b/)).toEqual([]);
  });

  it('pins the guard itself: it scans the files that carry the names', () => {
    expect(Object.keys(sources)).toEqual(expect.arrayContaining(['../screens/HomeScreen.tsx', '../learn/LearnHome.tsx', 'index.html']));
  });

  it('does not rename The Lab in loading text or page titles', () => {
    expect(hits(/No Brainer Lab…|usePageTitle\('Practice'\)/)).toEqual([]);
  });
});
