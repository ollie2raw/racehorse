import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const fetchMock = vi.hoisted(() => vi.fn());
const insertMock = vi.hoisted(() => vi.fn());
const bothMock = vi.hoisted(() => vi.fn());
const singleMock = vi.hoisted(() => vi.fn());
const matchEndMock = vi.hoisted(() => vi.fn());
vi.mock('../supabaseUtils', () => ({ supabaseFetch: fetchMock }));
vi.mock('../ranking/insertRankedGameIdempotent', () => ({ insertRankedGameIdempotent: insertMock }));
vi.mock('../ranking/periodService', () => ({
  processRealtimeMultiplayerGame: bothMock,
  processRealtimeSinglePlayerGame: singleMock,
}));
vi.mock('../matchmaking/persistence', () => ({ recordMatchEnd: matchEndMock }));

import { completeRatedForfeit, type RatedForfeitCompletionInput } from './ratedForfeitCompletion';

const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const MATCH = '11111111-1111-4111-8111-111111111111';
const profile = (id: string, rating: number, rd: number) => ({ id, glicko_rating: rating, glicko_rd: rd, glicko_vol: 0.06 });
const contextRow = (rating: number, rd: number) => ({
  rating_context: {
    version: 1, treatment: 'standard', cause: 'completed', outcome: 'win',
    player: { rating: 1500, rd: 80, vol: 0.06, gamesPlayed: 10, peakRating: 1500 },
    opponent: { rating, rd },
  },
});

function input(overrides: Partial<RatedForfeitCompletionInput> = {}): RatedForfeitCompletionInput {
  return {
    roomCode: 'ROOM1', sourceMatchId: MATCH,
    a: { seatId: 'seat-a', userId: A }, b: { seatId: 'seat-b', userId: B },
    scoreA: 10, scoreB: 30, abandonerSeatId: 'seat-a', forfeitReason: 'disconnect_timeout',
    playedAt: '2026-12-21T10:00:00.000Z', matchmakingMatchId: null, winnerUserId: B,
    ...overrides,
  };
}

/** Profiles keyed by user id; `ranked_games` lookups answered from `lastKnown`. */
function wireDb(profiles: Record<string, unknown>, lastKnown: unknown[] = []) {
  fetchMock.mockImplementation(async (path: string) => {
    const m = /profiles\?id=eq\.([0-9a-f-]+)/.exec(path);
    if (m) return profiles[m[1]!] ? [profiles[m[1]!]] : [];
    if (path.includes('/rest/v1/ranked_games')) return lastKnown;
    throw new Error(`unexpected fetch ${path}`);
  });
}

beforeEach(() => {
  vi.unstubAllEnvs();
  for (const m of [fetchMock, insertMock, bothMock, singleMock, matchEndMock]) m.mockReset();
  insertMock.mockImplementation(async (i: { playerId: string }) => ({ isNew: true, game: { id: `g-${i.playerId}`, player_id: i.playerId } }));
  bothMock.mockResolvedValue({ playerA: { delta: -5 }, playerB: { delta: 5 } });
  singleMock.mockResolvedValue({ newRating: 1, newRD: 1, delta: 7, applied: true });
});
afterEach(() => vi.unstubAllEnvs());

describe('both profiles present (unchanged)', () => {
  it('inserts both rows with no snapshot override and rates both sides', async () => {
    wireDb({ [A]: profile(A, 1500, 80), [B]: profile(B, 1600, 70) });
    const result = await completeRatedForfeit(input());
    expect(result).toEqual({ status: 'logged', ratingResult: { playerA: { delta: -5 }, playerB: { delta: 5 } } });
    expect(insertMock).toHaveBeenCalledTimes(2);
    for (const call of insertMock.mock.calls) expect(call).toHaveLength(1);
    expect(insertMock.mock.calls[0]![0]).toMatchObject({ playerId: A, opponentId: B, outcome: 'loss', ratingTreatment: 'disconnect_forfeit', completionCause: 'disconnect_timeout' });
    expect(insertMock.mock.calls[1]![0]).toMatchObject({ playerId: B, opponentId: A, outcome: 'win' });
    expect(bothMock).toHaveBeenCalledTimes(1);
    expect(singleMock).not.toHaveBeenCalled();
    expect(fetchMock.mock.calls.every(([p]) => String(p).includes('/rest/v1/profiles'))).toBe(true);
  });
});

describe('one account deleted mid-match', () => {
  it('deleted player quit: the opponent wins and is rated against the last known rating and RD', async () => {
    wireDb({ [B]: profile(B, 1600, 70) }, [contextRow(1432, 61)]);
    const result = await completeRatedForfeit(input());
    expect(result.status).toBe('logged');
    expect(insertMock).toHaveBeenCalledTimes(1);
    const [row, options] = insertMock.mock.calls[0]!;
    expect(row).toMatchObject({
      playerId: B, opponentId: A, outcome: 'win', ratingTreatment: 'disconnect_forfeit',
      completionCause: 'disconnect_timeout', source: { sourceType: 'live_room', sourceMatchId: MATCH },
    });
    expect(options).toEqual({ opponentSnapshot: { rating: 1432, rd: 61 } });
    expect(singleMock).toHaveBeenCalledTimes(1);
    expect(singleMock.mock.calls[0]![0]).toMatchObject({ opponent: { rating: 1432, rd: 61 } });
    expect(bothMock).not.toHaveBeenCalled();
  });

  it('deleted player was the winner: the remaining player who quit takes the loss on the same path', async () => {
    wireDb({ [A]: profile(A, 1500, 80) }, [contextRow(1700, 55)]);
    await completeRatedForfeit(input({ winnerUserId: B }));
    expect(insertMock).toHaveBeenCalledTimes(1);
    expect(insertMock.mock.calls[0]![0]).toMatchObject({ playerId: A, opponentId: B, outcome: 'loss' });
    expect(insertMock.mock.calls[0]![1]).toEqual({ opponentSnapshot: { rating: 1700, rd: 55 } });
  });

  it('no row is ever written for the deleted seat', async () => {
    wireDb({ [B]: profile(B, 1600, 70) }, [contextRow(1432, 61)]);
    await completeRatedForfeit(input());
    expect(insertMock.mock.calls.map((c) => c[0].playerId)).toEqual([B]);
  });

  it('with no surviving record of the deleted player it stays unrated, as before', async () => {
    wireDb({ [B]: profile(B, 1600, 70) }, []);
    const result = await completeRatedForfeit(input());
    expect(result).toEqual({ status: 'unrated', reason: 'profile_missing' });
    expect(insertMock).not.toHaveBeenCalled();
  });

  it('a malformed stored context is treated as no record, not an error', async () => {
    wireDb({ [B]: profile(B, 1600, 70) }, [{ rating_context: { version: 9 } }]);
    expect(await completeRatedForfeit(input())).toEqual({ status: 'unrated', reason: 'profile_missing' });
    expect(insertMock).not.toHaveBeenCalled();
  });

  it('both accounts deleted: nothing to rate', async () => {
    wireDb({}, [contextRow(1432, 61)]);
    expect(await completeRatedForfeit(input())).toEqual({ status: 'unrated', reason: 'profile_missing' });
    expect(insertMock).not.toHaveBeenCalled();
  });

  it('kill switch off (exactly false): unrated exactly as before, and no extra lookup', async () => {
    vi.stubEnv('RATE_WIN_VS_DELETED_PLAYER', 'false');
    wireDb({ [B]: profile(B, 1600, 70) }, [contextRow(1432, 61)]);
    expect(await completeRatedForfeit(input())).toEqual({ status: 'unrated', reason: 'profile_missing' });
    expect(insertMock).not.toHaveBeenCalled();
    expect(fetchMock.mock.calls.every(([p]) => String(p).includes('/rest/v1/profiles'))).toBe(true);
  });

  it('any other flag value leaves it on', async () => {
    vi.stubEnv('RATE_WIN_VS_DELETED_PLAYER', '0');
    wireDb({ [B]: profile(B, 1600, 70) }, [contextRow(1432, 61)]);
    expect((await completeRatedForfeit(input())).status).toBe('logged');
    expect(insertMock).toHaveBeenCalledTimes(1);
  });

  it('a replay (row already inserted) writes nothing new and does not rate again', async () => {
    wireDb({ [B]: profile(B, 1600, 70) }, [contextRow(1432, 61)]);
    insertMock.mockResolvedValue({ isNew: false, game: null });
    const result = await completeRatedForfeit(input());
    expect(result).toEqual({ status: 'logged', ratingResult: null });
    expect(singleMock).not.toHaveBeenCalled();
  });

  it('a transient lookup failure throws so the completion stays pending for replay', async () => {
    fetchMock.mockImplementation(async (path: string) => {
      if (path.includes('/rest/v1/profiles?id=eq.' + B)) return [profile(B, 1600, 70)];
      if (path.includes('/rest/v1/profiles')) return [];
      throw new Error('supabase 503');
    });
    await expect(completeRatedForfeit(input())).rejects.toThrow('supabase 503');
    expect(insertMock).not.toHaveBeenCalled();
  });

  it('runs the stale-instance guard after the lookup and before the insert', async () => {
    wireDb({ [B]: profile(B, 1600, 70) }, [contextRow(1432, 61)]);
    const guard = vi.fn(async () => { expect(insertMock).not.toHaveBeenCalled(); });
    await completeRatedForfeit(input({ beforeRankedInsert: guard }));
    expect(guard).toHaveBeenCalledTimes(1);
  });

  it('ends the matchmaking record without deltas when one exists', async () => {
    wireDb({ [B]: profile(B, 1600, 70) }, [contextRow(1432, 61)]);
    await completeRatedForfeit(input({ matchmakingMatchId: 'mm-1' }));
    expect(matchEndMock).toHaveBeenCalledWith(expect.objectContaining({ matchId: 'mm-1', status: 'forfeit', winnerId: B }));
  });
});
