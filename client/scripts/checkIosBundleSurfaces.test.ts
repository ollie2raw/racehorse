import { describe, expect, it } from 'vitest';
// @ts-expect-error -- plain .mjs script, no type declarations
import { FORBIDDEN_IN_IOS, REQUIRED_IN_WEB, chunkName, findSurfaceViolations } from './checkIosBundleSurfaces.mjs';

const hashed = (names: string[]) => names.map((n, i) => `${n}-Ab${i}Cd_Ef.js`);

describe('chunkName', () => {
  it('strips the content hash', () => {
    expect(chunkName('index-AbCd1234.js')).toBe('index');
    expect(chunkName('game-reviewer-B_c-1234.js')).toBe('game-reviewer');
    expect(chunkName('TournamentHubScreen-xYz98765.js')).toBe('TournamentHubScreen');
  });
});

describe('findSurfaceViolations', () => {
  const web = hashed(['index', ...REQUIRED_IN_WEB]);

  it('passes when iOS lacks every hidden surface and the web keeps its own', () => {
    expect(findSurfaceViolations(hashed(['index', 'HomeScreen', 'bot-guided']), web)).toEqual([]);
  });

  it('names a hidden surface that came back into the iOS bundle', () => {
    const problems = findSurfaceViolations(hashed(['index', 'TournamentHubScreen', 'SavedGameReview']), web);
    expect(problems).toHaveLength(2);
    expect(problems.join('\n')).toContain('"TournamentHubScreen"');
    expect(problems.join('\n')).toContain('"SavedGameReview"');
  });

  it('fails when the website lost a surface it still shows (the guard must not over-prune)', () => {
    const problems = findSurfaceViolations(hashed(['index']), hashed(['index', 'analyzer']));
    expect(problems.length).toBe(REQUIRED_IN_WEB.length - 1);
    expect(problems.join('\n')).toContain('web bundle lost "SavedGameReview"');
  });

  it('ignores non-JS assets and does not match a name that merely contains a hidden one', () => {
    expect(findSurfaceViolations(['TournamentHubScreen-Ab12Cd34.css', 'MyTournamentHubScreenHelper-Ab12Cd34.js'], web)).toEqual([]);
  });

  it('lists the surfaces it protects', () => {
    expect(FORBIDDEN_IN_IOS).toContain('TournamentHubScreen');
    expect(FORBIDDEN_IN_IOS).toContain('GuidedMatchRecorderScreen');
  });
});
