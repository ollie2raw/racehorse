// @vitest-environment jsdom
/**
 * Newcomer ramp, client side. The client never decides that a set is over: it follows the server's set result. These tests pin
 * that a game 1 skunk the server did NOT end (no setWinner, no instantSkunk) leaves the set open for game 2, and that the result
 * card tells a warm-up player their set counts toward the streak but not the board.
 */
import { describe, expect, it } from 'vitest';
import { buildDailyFritzFinalOverlayViewModel } from './buildFinalOverlayViewModel';
import { normalizeSetResult, resolveStartNextAction } from './dailyFritzScreenHelpers';
import type { DailyFritzSetResult, DailyFritzStartResponse } from './api';

const at = '2026-12-22T18:00:00Z';
const g = (n: number, p: number, f: number) => ({ gameNumber: n, seed: `s${n}`, playerWon: p > f, playerScore: p, fritzScore: f, pointDiff: p - f, completedAt: at });

describe('a game 1 skunk the server did not end', () => {
  const afterGame1 = {
    version: 2, format: 'best_of_3', playerGamesWon: 0, fritzGamesWon: 1, totalPointDiff: -47,
    games: [{ ...g(1, 16, 63), skunk: true, skunkBy: 'fritz' }], hasSkunk: true, instantSkunk: false, skunkGameNumber: 1, skunkBy: 'fritz',
  };

  it('stays open: no set winner, one game played, next game is game 2', () => {
    const normalized = normalizeSetResult(afterGame1);
    expect(normalized?.setWinner).toBeUndefined();
    expect(normalized?.instantSkunk).toBeFalsy();
    expect(normalized?.games).toHaveLength(1);
    expect(normalized?.playerGamesWon).toBe(0);
    expect(normalized?.fritzGamesWon).toBe(1);
  });

  it('a /start answer for it asks the client to play on, not to finalize', () => {
    const started = {
      ok: true, attempt_id: 'a', set_result: normalizeSetResult(afterGame1), needs_completion: false, next_action: 'play_game', newcomer_ramp: true, fritz_tier: 'standard',
    } as unknown as DailyFritzStartResponse;
    expect(resolveStartNextAction(started)).not.toBe('finalize_set');
  });

  it('the same game with a server-ended instant skunk is still shown as over (unchanged for everyone else)', () => {
    const ended = normalizeSetResult({ ...afterGame1, setWinner: 'fritz', instantSkunk: true, playerGamesWon: 0, fritzGamesWon: 2 });
    expect(ended?.setWinner).toBe('fritz');
    expect(ended?.fritzGamesWon).toBe(2);
  });
});

describe('result card for a warm-up set', () => {
  const set = {
    version: 2, format: 'best_of_3', playerGamesWon: 2, fritzGamesWon: 1, totalPointDiff: 20,
    games: [g(1, 60, 40), g(2, 30, 63), g(3, 63, 50)], setWinner: 'player',
  } as unknown as DailyFritzSetResult;
  const build = (over: Record<string, unknown> = {}) => buildDailyFritzFinalOverlayViewModel({
    setResult: set, rank: null, runDate: '2026-12-22', fritzTier: 'standard', canViewLeaderboard: true, shareStreak: 1,
    verificationStatus: 'verified', onPrimary: () => {}, onSecondary: () => {}, ...over,
  } as never);

  it('says the set counts toward the streak, not the board', () => {
    expect(build({ newcomerRamp: true }).note).toBe('Warm-up set: it counts toward your streak, not the board');
  });
  it('does not show a rank for it', () => {
    expect(build({ newcomerRamp: true }).rankValue).toBeNull();
  });
  it('is unchanged for everyone else', () => {
    expect(build().note).toBeNull();
    expect(build({ newcomerRamp: false }).note).toBeNull();
  });
});
