import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  FRITZ_ELITE_ID,
  FRITZ_GRANDMASTER_ID,
  FRITZ_MASTER_ID,
  FRITZ_ROOKIE_ID,
  FRITZ_STANDARD_ID,
} from '../ranking/glicko2';
import { createRankedDealSnapshot, replayRankedMoveLog } from './rankedDealAuthority';
import {
  RATED_BOT_MAX_SAMPLES_PER_WINDOW,
  RATED_BOT_SAMPLE_EVERY,
  RATED_BOT_SUMMARY_MAX_EVENTS,
  RATED_BOT_SUMMARY_WINDOW_MS,
  flushRatedBotSummary,
  getRatedBotPolicyCounters,
  noteRatedBotGame,
  setRatedBotClockForTests,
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

describe('rated bot policy aggregation', () => {
  const T0 = Date.UTC(2099, 0, 1, 0, 0, 0);
  const game = (over: Partial<Parameters<typeof noteRatedBotGame>[0]> = {}) => ({
    matchId: 'm', tier: 'elite', mode: 'observe' as const, botPlays: 20, deviations: 0, errors: 0, firstDeviationIndex: null, ...over,
  });
  let now = T0;
  let warn: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    resetRatedBotPolicyStateForTests();
    now = T0;
    setRatedBotClockForTests(() => now);
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    resetRatedBotPolicyStateForTests();
    vi.restoreAllMocks();
  });
  const lines = (prefix: string) => warn.mock.calls.filter((c) => String(c[0]).startsWith(prefix));

  it('writes no per-game line for a clean game and nothing before the window is due', () => {
    noteRatedBotGame(game());
    expect(warn).not.toHaveBeenCalled();
    expect(getRatedBotPolicyCounters()).toMatchObject({ checked: 1, wouldRefuse: 0 });
  });

  it('emits ONE summary per time window with per-tier counts, then starts a new window', () => {
    noteRatedBotGame(game({ tier: 'elite', deviations: 3 }));
    noteRatedBotGame(game({ tier: 'rookie' }));
    noteRatedBotGame(game({ tier: 'rookie', errors: 1 }));
    now = T0 + RATED_BOT_SUMMARY_WINDOW_MS;
    noteRatedBotGame(game({ tier: 'master', deviations: 1 }));
    const summaries = lines('[rated-bot-policy] summary');
    expect(summaries).toHaveLength(1);
    expect(summaries[0]![1]).toMatchObject({
      checked: 4,
      wouldRefuse: 2,
      refused: 0,
      errors: 1,
      byTier: {
        elite: { checked: 1, wouldRefuse: 1, refused: 0, errors: 0 },
        rookie: { checked: 2, wouldRefuse: 0, refused: 0, errors: 1 },
        master: { checked: 1, wouldRefuse: 1, refused: 0, errors: 0 },
      },
    });
    expect(flushRatedBotSummary()).toBe(false);
  });

  it('flushes by event count too', () => {
    for (let i = 0; i < RATED_BOT_SUMMARY_MAX_EVENTS; i += 1) noteRatedBotGame(game());
    expect(lines('[rated-bot-policy] summary')).toHaveLength(1);
  });

  it('samples one in N deviating games with a per-window cap, never a line per game', () => {
    for (let i = 0; i < 10 * RATED_BOT_SAMPLE_EVERY; i += 1) {
      noteRatedBotGame(game({ deviations: 2, firstDeviationIndex: 4, matchId: `m${i}` }));
      now += 1;
    }
    const samples = lines('[rated-bot-policy] sample');
    expect(samples.length).toBeGreaterThan(0);
    expect(samples.length).toBeLessThanOrEqual(RATED_BOT_MAX_SAMPLES_PER_WINDOW * 3);
    expect(samples.length).toBeLessThan(10 * RATED_BOT_SAMPLE_EVERY / 10);
    expect(getRatedBotPolicyCounters().wouldRefuse).toBe(10 * RATED_BOT_SAMPLE_EVERY);
  });

  it('enforce counts refusals, not would-refuse', () => {
    noteRatedBotGame(game({ mode: 'enforce', deviations: 1 }));
    expect(getRatedBotPolicyCounters()).toMatchObject({ refused: 1, wouldRefuse: 0 });
  });
});
