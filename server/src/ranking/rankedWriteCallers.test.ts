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

  it('the ghost unlock-progress read only reads: no ranked write, no PATCH/POST/PUT/DELETE, no rating column write', () => {
    const unlock = code(join(src, 'ghost', 'unlockProgress.ts'));
    const route = code(join(src, 'http', 'routes', 'ghost.ts'));
    const handler = route.slice(route.indexOf("'/api/ghost/unlock-progress'"), route.indexOf("'/api/ghost/profile/:userId'"));
    expect(handler.length).toBeGreaterThan(100);
    for (const text of [unlock, handler]) {
      expect(text).not.toMatch(/insertRankedGameIdempotent|completeGhostGame|commit_glicko|ranked_games\b/);
      expect(text).not.toMatch(/method:\s*['"](POST|PATCH|PUT|DELETE)['"]/);
    }
    expect(unlock).not.toMatch(/ranked_games_played/);
  });

  it('unlockMarkerStore.ts (the file scanned) has exactly one PATCH, on profiles filtered ghost_unlocked_at=is.null, with exactly the body { ghost_unlocked_at }', () => {
    const store = code(join(src, 'ghost', 'unlockMarkerStore.ts'));
    const patches = store.match(/method:\s*['"]PATCH['"]/g) ?? [];
    expect(patches).toHaveLength(1);
    const patchCall = store.slice(store.indexOf("method: 'PATCH'") - 200, store.indexOf("method: 'PATCH'") + 200);
    expect(patchCall).toMatch(/rest\/v1\/profiles\?id=eq\.[^`]*&ghost_unlocked_at=is\.null/);
    expect(patchCall).toContain('body: JSON.stringify({ ghost_unlocked_at: now().toISOString() })');
    expect(store).not.toMatch(/ranked_games|rating|glicko/i);
  });
});
