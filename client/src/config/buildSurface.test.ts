import { describe, expect, it } from 'vitest';
import { AUTHORING_TOOLS_BUILT, IOS_BUILD, REVIEW_CODE_BUILT, TOURNAMENT_CODE_BUILT, notBuilt } from './buildSurface';

describe('buildSurface (compile-time switches, evaluated here in Vite test mode, which is neither the website nor iOS mode)', () => {
  it('is not an iOS build, so review and the authoring tools are built in, exactly as on the website', () => {
    expect(IOS_BUILD).toBe(false);
    expect(REVIEW_CODE_BUILT).toBe(true);
    expect(AUTHORING_TOOLS_BUILT).toBe(true);
  });

  it('builds the tournament screens only when VITE_ENABLE_TOURNAMENTS is exactly "true" (unset here)', () => {
    expect(TOURNAMENT_CODE_BUILT).toBe(import.meta.env.VITE_ENABLE_TOURNAMENTS === 'true');
  });

  it('notBuilt rejects with an error that names the missing piece', async () => {
    await expect(notBuilt('TournamentHubScreen')).rejects.toThrow('TournamentHubScreen is not part of this build.');
  });
});
