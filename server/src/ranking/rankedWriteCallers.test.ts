/**
 * Every place that writes a ranked game (and so a rating) is one of FOUR production call sites of insertRankedGameIdempotent. The unrated Quick Match
 * Fritz practice game (docs/quick-match-fritz-backfill-design.md) is safe because it reaches none of them: no live room, no rated forfeit, no registered
 * Fritz/ghost match. This pins the four, so a fifth writer is a visible change that has to be reviewed against that argument.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const src = join(dirname(fileURLToPath(import.meta.url)), '..');
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return name === 'node_modules' ? [] : files(p);
    return /\.ts$/.test(name) && !/\.(test|testkit|integration\.test)\./.test(name) ? [p] : [];
  });
}
const code = (f: string) => readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');

describe('who can write a ranked game', () => {
  it('insertRankedGameIdempotent is called from exactly these production files', () => {
    const callers = files(src)
      .filter((f) => /\binsertRankedGameIdempotent\s*\(/.test(code(f)) && !f.endsWith(join('ranking', 'insertRankedGameIdempotent.ts')))
      .map((f) => relative(src, f))
      .sort();
    expect(callers).toEqual([
      'ghost/service.ts',
      'multiplayer/ratedForfeitCompletion.ts',
      'realtime/gameOverPersistence.ts',
      'shared/fritzMatchLifecycle.ts',
    ]);
  });

  it('roomForfeit reaches ranking only through completeRatedForfeit, not by writing a game itself', () => {
    const forfeit = code(join(src, 'multiplayer', 'roomForfeit.ts'));
    expect(forfeit).not.toMatch(/insertRankedGameIdempotent\s*\(/);
    expect(forfeit).toMatch(/completeRatedForfeit/);
  });
});
