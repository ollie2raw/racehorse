import { describe, expect, it } from 'vitest';
// @ts-expect-error -- plain .mjs script, no type declarations
import { FORBIDDEN_IN_IOS, REQUIRED_IN_WEB, findSurfaceViolations } from './checkIosBundleSurfaces.mjs';

const src = (paths: string[]) => paths.map((p) => `../../src/${p}`);
const webOk = src(['main.tsx', ...REQUIRED_IN_WEB]);

describe('findSurfaceViolations', () => {
  it('passes when iOS lacks every hidden module and the web keeps its own', () => {
    expect(findSurfaceViolations(src(['main.tsx', 'screens/HomeScreen.tsx', 'tournament/TournamentHubScreen.tsx']), webOk)).toEqual([]);
  });

  it('names a hidden module that came back into the iOS bundle, wherever its chunk ended up', () => {
    const problems = findSurfaceViolations(src(['main.tsx', 'tournament/TournamentBracketScreen.tsx', 'analyzer/moveAnalyzer.ts']), webOk);
    expect(problems).toHaveLength(2);
    expect(problems.join('\n')).toContain('src/tournament/TournamentBracketScreen.tsx');
    expect(problems.join('\n')).toContain('src/analyzer/moveAnalyzer.ts');
  });

  it('fails when the website lost a module it still shows (the guard must not over-prune)', () => {
    const problems = findSurfaceViolations(src(['main.tsx']), src(['main.tsx', 'analyzer/GameReviewer.tsx']));
    expect(problems.length).toBe(REQUIRED_IN_WEB.length - 1);
    expect(problems.join('\n')).toContain('web bundle lost src/modules/review/SavedGameReview.tsx');
  });

  it('matches whole path segments: a module that merely ends with the same letters is not a hit', () => {
    expect(findSurfaceViolations(src(['analyzer/notmoveAnalyzer.ts', 'modules/review/MySavedGameReview.tsx']), webOk)).toEqual([]);
  });

  it('keeps the tournament hub required on the web (the "unavailable" screen renders it) and out of the forbidden list', () => {
    expect(REQUIRED_IN_WEB).toContain('tournament/TournamentHubScreen.tsx');
    expect(FORBIDDEN_IN_IOS).not.toContain('tournament/TournamentHubScreen.tsx');
  });

  it('forbids the Journey trail screen and its lesson host in iOS, and requires the screen on the web (admins still use it there)', () => {
    expect(FORBIDDEN_IN_IOS).toEqual(expect.arrayContaining(['journey/RacehorseJourneyScreen.tsx', 'journey/lessonHost/JourneyLessonHost.tsx']));
    expect(REQUIRED_IN_WEB).toContain('journey/RacehorseJourneyScreen.tsx');
    const problems = findSurfaceViolations(src(['main.tsx', 'journey/RacehorseJourneyScreen.tsx']), webOk);
    expect(problems.join('\n')).toContain('src/journey/RacehorseJourneyScreen.tsx');
  });
});
