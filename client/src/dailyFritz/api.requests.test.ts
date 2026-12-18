/**
 * Daily Fritz client API (client/src/dailyFritz/api.ts): what each call sends and what it does when the server says no.
 *
 * The first card on Home is Daily Fritz, and its network layer had no test of its own (43.6% line coverage, 22 fix commits in the audit). The HTTP
 * client is mocked, so nothing here touches a network. The paths that matter to a player are the failure ones:
 *   - a slow server is a plain "taking longer than expected" message, not a hang;
 *   - a checkpoint save that fails returns null and never interrupts play;
 *   - next-hand failures keep the server's authority revision, authoritative state and hand index, which the run controller needs to RESUME
 *     from where the server is instead of where the client thought it was;
 *   - the terminal "no hands remain" conflict is the end of the run, not an error;
 *   - telemetry can never throw.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiResult } from '../api/client';

const apiGet = vi.hoisted(() => vi.fn());
const apiPost = vi.hoisted(() => vi.fn());
const track = vi.hoisted(() => vi.fn());

vi.mock('../api/client', () => ({ apiGet, apiPost }));
vi.mock('../lib/analytics', () => ({ track }));

const api = await import('./api');
const errors = await import('./apiErrors');
const { DAILY_FRITZ_REQUEST_ID_HEADER } = await import('./dailyFritzRequestIds');

const ok = <T,>(data: T, status = 200): ApiResult<T> => ({ data, error: null, status });
const fail = (error: string, status: number, extra: Partial<ApiResult<unknown>> = {}): ApiResult<never> => ({ data: null, error, status, ...extra }) as ApiResult<never>;

beforeEach(() => {
  apiGet.mockReset();
  apiPost.mockReset();
  track.mockReset();
});

describe('getTodayDailyFritz', () => {
  it('returns the server payload and sends a request id header so a support trace can find the call', async () => {
    apiGet.mockResolvedValue(ok({ attempt_status: 'in_progress' }));
    await expect(api.getTodayDailyFritz()).resolves.toEqual({ attempt_status: 'in_progress' });
    const [path, options] = apiGet.mock.calls[0]!;
    expect(path).toBe('/api/daily-fritz/today');
    expect(options.headers[DAILY_FRITZ_REQUEST_ID_HEADER]).toMatch(/\S+/);
  });

  it('throws the server error as an Error, not a half-empty result', async () => {
    apiGet.mockResolvedValue(fail('Sign in to play Daily Fritz', 401));
    await expect(api.getTodayDailyFritz()).rejects.toThrow('Sign in to play Daily Fritz');
  });

  it('explains a misrouted deployment instead of showing raw HTML', async () => {
    apiGet.mockResolvedValue(fail('<!DOCTYPE html><html>…', 200));
    await expect(api.getTodayDailyFritz()).rejects.toThrow(/returned HTML for \/api\/daily-fritz\/today/);
  });

  it('names the path and status when there is no message to show (the resolver is what the request path uses)', () => {
    expect(errors.resolveDailyFritzApiError('/api/daily-fritz/today', '', 503).message).toBe('/api/daily-fritz/today failed with 503');
    expect(errors.resolveDailyFritzApiError('/api/daily-fritz/today', '', undefined).message).toBe('/api/daily-fritz/today failed with unknown');
  });

  it('turns a slow server into a plain "taking longer than expected" message once its timeout passes', async () => {
    apiGet.mockImplementation((_path: string, options: { signal?: AbortSignal }) =>
      new Promise((_resolve, reject) => {
        options.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      }),
    );
    await expect(api.getTodayDailyFritz({ timeoutMs: 20 })).rejects.toThrow('The game server is taking longer than expected. Please try again.');
  });

  it('does not swallow a failure that is not a timeout', async () => {
    apiGet.mockRejectedValue(new Error('network down'));
    await expect(api.getTodayDailyFritz({ timeoutMs: 5000 })).rejects.toThrow('network down');
  });
});

describe('startDailyFritz', () => {
  it('counts the open, then tells the server which protocol, rules and policy versions this client can speak', async () => {
    apiPost.mockResolvedValue(ok({ attempt_id: 'a1', verified_match_id: 'v1' }));
    await api.startDailyFritz();
    expect(track).toHaveBeenCalledWith('game_opened', { mode: 'daily_fritz' });
    const [path, body] = apiPost.mock.calls[0]!;
    expect(path).toBe('/api/daily-fritz/start');
    expect(body).toMatchObject({
      supported_transcript_protocol_versions: [1, expect.any(Number)],
      supported_state_digest_versions: [1, 2],
      client_release: expect.any(String),
    });
    expect(body.supported_fritz_policies.map((p: { version: number }) => p.version)).toEqual([1, 2, 3]);
    expect(body.verification_protocol_version).toBe(body.supported_transcript_protocol_versions[1]);
  });

  it('throws when the server refuses to start a run', async () => {
    apiPost.mockResolvedValue(fail('Daily Fritz is not available yet', 403));
    await expect(api.startDailyFritz()).rejects.toThrow('Daily Fritz is not available yet');
  });
});

describe('saveDailyFritzCheckpoint (best effort: a failed save never interrupts the game)', () => {
  const input = { attemptId: 'a1', verifiedMatchId: 'v1', checkpoint: { hand: 3 } };

  it('posts the attempt, match and checkpoint and returns the revisions', async () => {
    apiPost.mockResolvedValue(ok({ ok: true, checkpoint_revision: 4, authority_revision: 9 }));
    await expect(api.saveDailyFritzCheckpoint(input)).resolves.toEqual({ ok: true, checkpoint_revision: 4, authority_revision: 9 });
    expect(apiPost.mock.calls[0]![0]).toBe('/api/daily-fritz/checkpoint');
    expect(apiPost.mock.calls[0]![1]).toEqual({ attempt_id: 'a1', verified_match_id: 'v1', checkpoint: { hand: 3 } });
  });

  it('returns null when the server rejects the save', async () => {
    apiPost.mockResolvedValue(fail('stale', 409));
    await expect(api.saveDailyFritzCheckpoint(input)).resolves.toBeNull();
  });

  it('returns null when the request itself fails', async () => {
    apiPost.mockRejectedValue(new Error('offline'));
    await expect(api.saveDailyFritzCheckpoint(input)).resolves.toBeNull();
  });
});

describe('nextDailyFritzHand', () => {
  const base = {
    attemptId: 'a1',
    verifiedMatchId: 'v1',
    runDate: '2026-12-18',
    completedHandIndex: 2,
    transcript: null,
    completedHandScores: { you: 35, fritz: 10 },
  };

  it('posts the completed hand, defaulting to game 1 and leaving out an absent transcript and fallback', async () => {
    apiPost.mockResolvedValue(ok({ hand_index: 3 }));
    await expect(api.nextDailyFritzHand(base)).resolves.toEqual({ hand_index: 3 });
    expect(apiPost.mock.calls[0]![0]).toBe('/api/daily-fritz/next-hand');
    expect(apiPost.mock.calls[0]![1]).toEqual({
      attempt_id: 'a1',
      verified_match_id: 'v1',
      run_date: '2026-12-18',
      game_number: 1,
      completed_hand_index: 2,
      completed_hand_scores: { you: 35, fritz: 10 },
    });
  });

  it('includes the transcript when there is one, and the unverified fallback with its attempt count when the player is stuck', async () => {
    apiPost.mockResolvedValue(ok({}));
    const transcript = { protocolVersion: 2 } as never;
    await api.nextDailyFritzHand({ ...base, transcript, gameNumber: 2, unverifiedFallback: { attempts: 3 } });
    expect(apiPost.mock.calls[0]![1]).toMatchObject({ transcript, game_number: 2, unverified_fallback: true, verification_attempts: 3 });
  });

  it('turns a 408 (raised when the request timer fires) into a timeout message that names the wait, never shorter than one second', async () => {
    apiPost.mockResolvedValue(fail('Request timed out', 408));
    await expect(api.nextDailyFritzHand({ ...base, timeoutMs: 10 })).rejects.toThrow('Timed out loading the next Daily Fritz hand after 1000ms.');
  });

  it('treats the terminal "no hands remain" conflict as the END OF THE RUN, not an error', async () => {
    apiPost.mockResolvedValue(fail('No hands remain in this Daily Fritz run.', 409));
    await expect(api.nextDailyFritzHand(base)).rejects.toBeInstanceOf(errors.DailyFritzEndOfRunError);
    // Any OTHER conflict must not auto-complete the set.
    apiPost.mockResolvedValue(fail('Hand already advanced', 409));
    await expect(api.nextDailyFritzHand(base)).rejects.toBeInstanceOf(errors.DailyFritzNextHandHttpError);
  });

  it('keeps everything the server says about where it is on any other conflict, so the run can RESUME from the server\'s state', async () => {
    const authoritative = { hand_index: 4, you: 40, fritz: 20 };
    apiPost.mockResolvedValue(fail('stale revision', 409, {
      errorCode: 'stale_revision',
      errorData: { authority_revision: 12, authoritative_state: authoritative, current_hand_index: 4 },
    }));
    const error = await api.nextDailyFritzHand(base).catch((e) => e);
    expect(error).toBeInstanceOf(errors.DailyFritzNextHandHttpError);
    expect(error).toMatchObject({
      message: 'stale revision',
      status: 409,
      verifierCode: 'stale_revision',
      authorityRevision: 12,
      authoritativeState: authoritative,
      currentHandIndex: 4,
    });
    // A conflict is the server telling us where it is, not an outage: it must not be retried blindly.
    expect(errors.isRetryableDailyFritzNextHandError(error)).toBe(false);
  });

  it('ignores authority fields that are the wrong type instead of resuming from garbage', async () => {
    apiPost.mockResolvedValue(fail('conflict', 409, { errorData: { authority_revision: '12', authoritative_state: 'nope', current_hand_index: 1.5 } }));
    const error = await api.nextDailyFritzHand(base).catch((e) => e);
    expect(error).toBeInstanceOf(errors.DailyFritzNextHandHttpError);
    expect(error).toMatchObject({ authorityRevision: null, authoritativeState: null, currentHandIndex: null });
  });

  it('raises an HTTP error that keeps the status for a server failure, so the controller can decide whether to retry', async () => {
    apiPost.mockResolvedValue(fail('Internal error', 500));
    const error = await api.nextDailyFritzHand(base).catch((e) => e);
    expect(error).toBeInstanceOf(errors.DailyFritzNextHandHttpError);
    expect(error).toMatchObject({ message: 'Internal error', status: 500 });
    expect(errors.isRetryableDailyFritzNextHandError(error)).toBe(true);
  });

  it('keeps the server\'s authority revision, state and hand index on a NON-409 failure too (the same extraction, a separate branch)', async () => {
    const authoritative = { hand_index: 6 };
    apiPost.mockResolvedValue(fail('Server error', 500, { errorCode: 'internal', errorData: { authority_revision: 21, authoritative_state: authoritative, current_hand_index: 6 } }));
    const error = await api.nextDailyFritzHand(base).catch((e) => e);
    expect(error).toMatchObject({ status: 500, verifierCode: 'internal', authorityRevision: 21, authoritativeState: authoritative, currentHandIndex: 6 });
  });

  it('a network failure that reaches us as an error result with no status is retryable', async () => {
    apiPost.mockResolvedValue(fail('Failed to fetch', undefined as unknown as number));
    const error = await api.nextDailyFritzHand(base).catch((e) => e);
    expect(error).toBeInstanceOf(errors.DailyFritzNextHandHttpError);
    expect(error.status).toBeNull();
    expect(errors.isRetryableDailyFritzNextHandError(error)).toBe(true);
  });

  it('lets a transport failure through unchanged', async () => {
    apiPost.mockRejectedValue(new TypeError('Failed to fetch'));
    await expect(api.nextDailyFritzHand(base)).rejects.toThrow('Failed to fetch');
  });
});

describe('completeDailyFritz, recordDailyFritzGame, abandonDailyFritz', () => {
  it('complete: counts the completion and posts the hash with the final score, move log and (optional) set result', async () => {
    apiPost.mockResolvedValue(ok({ ok: true }));
    await api.completeDailyFritz({
      attemptId: 'a1', verifiedMatchId: 'v1', runDate: '2026-12-18', completionHash: 'h', finalScore: 60, opponentScore: 30, won: true, movesUsed: 41, handsPlayed: 5, moveLog: [1, 2],
    });
    expect(track).toHaveBeenCalledWith('game_completed', { mode: 'daily_fritz' });
    expect(apiPost.mock.calls[0]![0]).toBe('/api/daily-fritz/complete');
    expect(apiPost.mock.calls[0]![1]).toMatchObject({ completion_hash: 'h', final_score: 60, opponent_score: 30, won: true, moves_used: 41, hands_played: 5, move_log: [1, 2], set_result: null });
  });

  it('complete: sends the set result when there is one', async () => {
    apiPost.mockResolvedValue(ok({ ok: true }));
    const setResult = { version: 2, setWinner: 'player', games: [] } as never;
    await api.completeDailyFritz({
      attemptId: 'a1', verifiedMatchId: 'v1', runDate: '2026-12-18', completionHash: 'h', finalScore: 2, opponentScore: 1, won: true, movesUsed: 30, handsPlayed: 9, moveLog: [], setResult,
    });
    expect(apiPost.mock.calls[0]![1].set_result).toBe(setResult);
  });

  it('complete: throws the server error', async () => {
    apiPost.mockResolvedValue(fail('already completed', 409));
    await expect(api.completeDailyFritz({
      attemptId: 'a', verifiedMatchId: 'v', runDate: 'd', completionHash: 'h', finalScore: 0, opponentScore: 0, won: false, movesUsed: 0, handsPlayed: 0, moveLog: [],
    })).rejects.toThrow('already completed');
  });

  it('record-game: posts the game and throws a RECOVERABLE authority error (with the server\'s revision) for a recoverable code', async () => {
    apiPost.mockResolvedValueOnce(ok({ ok: true }));
    await api.recordDailyFritzGame({ attemptId: 'a1', verifiedMatchId: 'v1', runDate: '2026-12-18', gameNumber: 2, transcript: null, playerScore: 60, fritzScore: 20, movesUsed: 30, handsPlayed: 3 });
    expect(apiPost.mock.calls[0]![0]).toBe('/api/daily-fritz/record-game');
    expect(apiPost.mock.calls[0]![1]).toMatchObject({ game_number: 2, player_score: 60, fritz_score: 20 });
    expect(apiPost.mock.calls[0]![1]).not.toHaveProperty('transcript');

    apiPost.mockResolvedValueOnce(fail('state mismatch', 409, { errorCode: 'fritz_state_mismatch', errorData: { authority_revision: 7 } }));
    const error = await api.recordDailyFritzGame({ attemptId: 'a1', verifiedMatchId: 'v1', runDate: 'd', gameNumber: 2, transcript: null, playerScore: 1, fritzScore: 0, movesUsed: 1, handsPlayed: 1 }).catch((e) => e);
    expect(error).toBeInstanceOf(errors.DailyFritzAuthorityRecoveryError);
    expect(error.verifierCode).toBe('fritz_state_mismatch');
  });

  it('abandon: posts the attempt id, and throws if the server refuses', async () => {
    apiPost.mockResolvedValueOnce(ok({ ok: true }));
    await api.abandonDailyFritz('a1');
    expect(apiPost.mock.calls[0]![0]).toBe('/api/daily-fritz/abandon');
    expect(apiPost.mock.calls[0]![1]).toEqual({ attempt_id: 'a1' });
    apiPost.mockResolvedValueOnce(fail('not yours', 403));
    await expect(api.abandonDailyFritz('a2')).rejects.toThrow('not yours');
  });
});

describe('buildDailyFritzCompletionHash', () => {
  const input = { runDate: '2026-12-18', attemptId: 'a1', verifiedMatchId: 'v1', currentHandIndex: 4, finalScore: 60, opponentScore: 30, won: true, movesUsed: 41, handsPlayed: 5, moveLog: [1, 2] };

  it('is a stable 64-hex SHA-256 of the run, so the server and client agree on it', async () => {
    const a = await api.buildDailyFritzCompletionHash(input);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(await api.buildDailyFritzCompletionHash({ ...input })).toBe(a);
  });

  it('changes when any field of the result changes', async () => {
    const a = await api.buildDailyFritzCompletionHash(input);
    expect(await api.buildDailyFritzCompletionHash({ ...input, finalScore: 61 })).not.toBe(a);
    expect(await api.buildDailyFritzCompletionHash({ ...input, won: false })).not.toBe(a);
    expect(await api.buildDailyFritzCompletionHash({ ...input, moveLog: [1, 3] })).not.toBe(a);
  });
});

describe('recordDailyFritzTelemetry', () => {
  it('posts snake_case fields with null defaults', async () => {
    apiPost.mockResolvedValue(ok({ ok: true }));
    await api.recordDailyFritzTelemetry({ eventId: 'e1', eventType: 'start_requested' });
    expect(apiPost.mock.calls[0]![0]).toBe('/api/daily-fritz/telemetry');
    expect(apiPost.mock.calls[0]![1]).toMatchObject({ event_id: 'e1', event_type: 'start_requested', attempt_id: null, run_date: null, payload: {} });
  });

  it('never throws, whatever goes wrong', async () => {
    apiPost.mockRejectedValue(new Error('offline'));
    await expect(api.recordDailyFritzTelemetry({ eventId: 'e2', eventType: 'first_move' })).resolves.toBeUndefined();
    apiPost.mockResolvedValue(fail('nope', 500));
    await expect(api.recordDailyFritzTelemetry({ eventId: 'e3', eventType: 'first_move' })).resolves.toBeUndefined();
  });
});

describe('fetchDailyFritzLeaderboard', () => {
  it('returns the rows, and throws the server error', async () => {
    apiGet.mockResolvedValueOnce(ok({ leaderboard: [{ rank: 1, username: 'a' }] }));
    await expect(api.fetchDailyFritzLeaderboard('2026-12-18')).resolves.toEqual([{ rank: 1, username: 'a' }]);
    expect(apiGet.mock.calls[0]![0]).toBe('/api/daily-fritz/leaderboard/2026-12-18');
    apiGet.mockResolvedValueOnce(fail('boom', 500));
    await expect(api.fetchDailyFritzLeaderboard('2026-12-18')).rejects.toThrow('boom');
  });
});
