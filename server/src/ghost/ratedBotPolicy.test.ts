import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  FRITZ_ELITE_ID,
  FRITZ_GRANDMASTER_ID,
  FRITZ_MASTER_ID,
  FRITZ_ROOKIE_ID,
  FRITZ_STANDARD_ID,
} from '../ranking/glicko2';
import { createRankedDealSnapshot, replayRankedMoveLog } from './rankedDealAuthority';
import {
  officialTierForFritzOpponent,
  ratedBotPolicyMode,
  ratedBotRefusalCount,
  recordRatedBotRefusal,
  resetRatedBotPolicyStateForTests,
} from './ratedBotPolicy';
import { playRatedBotGame } from '../testing/ratedBotSelfPlay';

describe('rated bot policy switch and helpers', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('mode is off unless exactly observe or enforce', () => {
    expect(ratedBotPolicyMode()).toBe('off');
    for (const [value, mode] of [['observe', 'observe'], ['enforce', 'enforce'], ['ENFORCE', 'off'], ['1', 'off'], ['', 'off']] as const) {
      vi.stubEnv('RATED_BOT_POLICY_REPLAY', value);
      expect(ratedBotPolicyMode()).toBe(mode);
    }
  });

  it('maps the Fritz opponent id to the official tier', () => {
    expect(officialTierForFritzOpponent(FRITZ_ROOKIE_ID)).toBe('rookie');
    expect(officialTierForFritzOpponent(FRITZ_STANDARD_ID)).toBe('standard');
    expect(officialTierForFritzOpponent(FRITZ_ELITE_ID)).toBe('elite');
    expect(officialTierForFritzOpponent(FRITZ_MASTER_ID)).toBe('master');
    expect(officialTierForFritzOpponent(FRITZ_GRANDMASTER_ID)).toBe('master');
    expect(officialTierForFritzOpponent(null)).toBeNull();
  });

  it('refusal counts are per match and the map stays bounded', () => {
    resetRatedBotPolicyStateForTests();
    expect(recordRatedBotRefusal('a')).toBe(1);
    expect(recordRatedBotRefusal('a')).toBe(2);
    expect(ratedBotRefusalCount('b')).toBe(0);
    for (let i = 0; i < 5_100; i += 1) recordRatedBotRefusal(`m-${i}`);
    expect(ratedBotRefusalCount('a')).toBe(0);
    expect(ratedBotRefusalCount('m-5099')).toBe(1);
  });
});

describe('replayRankedMoveLog bot policy report', () => {
  const { snapshot } = createRankedDealSnapshot({ seed: 'policy-report-seed-1', dealSize: 7, winningScore: 20, matchStarter: 'you' });

  it('reports no deviation for the official line and never changes ok', () => {
    const game = playRatedBotGame(snapshot, { tier: 'elite', botStrategy: 'official' });
    const result = replayRankedMoveLog(snapshot, game.moveLog, { botPolicyTier: 'elite' });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.botPolicy).toMatchObject({ tier: 'elite', checked: game.botPlays, deviations: 0, firstDeviationIndex: null });
  });

  it('reports deviations for a weak line but still replays it', () => {
    const game = playRatedBotGame(snapshot, { tier: 'elite', botStrategy: 'weak' });
    const result = replayRankedMoveLog(snapshot, game.moveLog, { botPolicyTier: 'elite' });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.botPolicy?.deviations).toBe(game.weakBotPlays);
    expect(result.botPolicy?.firstDeviationIndex).not.toBeNull();
  });

  it('adds no report when no tier is given (Daily and ghost paths are unchanged)', () => {
    const game = playRatedBotGame(snapshot, { tier: 'elite', botStrategy: 'official' });
    const result = replayRankedMoveLog(snapshot, game.moveLog);
    expect(result.ok && 'botPolicy' in result).toBe(false);
  });
});
