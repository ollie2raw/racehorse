/**
 * Daily Fritz run controller: the failure and recovery paths a player actually meets.
 *
 * useDailyFritzRunController.test.tsx covers the resume fall-throughs. This file covers what happens when the network or the server says no,
 * because Daily Fritz is the first card on Home and these are the moments a run can be lost or confusing:
 *   - Start fails: the hub shows a plain message (not the raw error), the button is usable again, and a second press works. Two presses at once
 *     start ONE run.
 *   - Saving a finished game fails: the player sees a "finished, not saved yet" overlay with the real error, the next try is allowed, and after
 *     three failed tries on the same hand the client stops retrying instead of hammering the server.
 *   - The server says the client is out of step (an authority recovery error): the local checkpoint is discarded, the embedded match closes and the
 *     hub reloads from the server, with a message that verified progress is safe.
 *   - Completing the set fails: the final-error overlay appears and Retry completes it.
 * The HTTP layer (./api) is mocked, so nothing here touches a network.
 */
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DailyFritzSetResult, DailyFritzStartResponse, DailyFritzTodayResponse } from './api';
import { DailyFritzAuthorityRecoveryError } from './apiErrors';
import { useDailyFritzRunController } from './useDailyFritzRunController';

const apiMocks = vi.hoisted(() => ({
  buildDailyFritzCompletionHash: vi.fn(),
  completeDailyFritz: vi.fn(),
  recordDailyFritzGame: vi.fn(),
  recordDailyFritzTelemetry: vi.fn(),
  startDailyFritz: vi.fn(),
}));

vi.mock('./api', async (importOriginal) => ({
  ...await importOriginal<typeof import('./api')>(),
  ...apiMocks,
}));

const oneGameWon: DailyFritzSetResult = {
  version: 2,
  format: 'best_of_3',
  playerGamesWon: 1,
  fritzGamesWon: 0,
  totalPointDiff: 20,
  setWinner: null,
  games: [
    { gameNumber: 1, seed: 'g1', playerWon: true, playerScore: 60, fritzScore: 40, pointDiff: 20, movesUsed: 10, handsPlayed: 3, completedAt: '2026-12-18T10:00:00Z' },
  ],
} as unknown as DailyFritzSetResult;

const wonSet: DailyFritzSetResult = {
  version: 2,
  format: 'best_of_3',
  playerGamesWon: 2,
  fritzGamesWon: 1,
  totalPointDiff: 22,
  setWinner: 'player',
  games: [
    { gameNumber: 1, seed: 'g1', playerWon: true, playerScore: 60, fritzScore: 40, pointDiff: 20, movesUsed: 10, handsPlayed: 3, completedAt: '2026-12-18T10:00:00Z' },
    { gameNumber: 2, seed: 'g2', playerWon: false, playerScore: 42, fritzScore: 60, pointDiff: -18, movesUsed: 11, handsPlayed: 4, completedAt: '2026-12-18T10:10:00Z' },
    { gameNumber: 3, seed: 'g3', playerWon: true, playerScore: 60, fritzScore: 40, pointDiff: 20, movesUsed: 9, handsPlayed: 3, completedAt: '2026-12-18T10:20:00Z' },
  ],
} as unknown as DailyFritzSetResult;

function today(overrides: Partial<DailyFritzTodayResponse> = {}): DailyFritzTodayResponse {
  return {
    ok: true,
    run_date: '2026-12-18',
    challenge_id: 'daily-fritz:2026-12-18',
    fritz_tier: 'elite',
    deal_size: 7,
    winning_score: 60,
    attempt_status: 'not_started',
    authority_revision: 0,
    current_game_number: null,
    needs_completion: false,
    streak: 2,
    result: null,
    set_result: null,
    rank: null,
    leaderboard_preview: [],
    ...overrides,
  } as DailyFritzTodayResponse;
}

function started(overrides: Partial<DailyFritzStartResponse> = {}): DailyFritzStartResponse {
  return {
    ok: true,
    attempt_id: 'attempt-1',
    verified_match_id: 'verified-1',
    authority_revision: 3,
    run_date: '2026-12-18',
    challenge_id: 'daily-fritz:2026-12-18',
    current_hand_index: 0,
    current_game_number: 1,
    needs_completion: false,
    set_result: null,
    fritz_tier: 'elite',
    deal_size: 7,
    winning_score: 60,
    first_hand: { player_tiles: [{ low: 0, high: 0 }], fritz_tiles: [{ low: 1, high: 1 }], boneyard: [], locked: [] },
    draw_winner: 'you',
    draw_player_tile: { low: 0, high: 1 },
    draw_fritz_tile: { low: 0, high: 2 },
    ...overrides,
  } as DailyFritzStartResponse;
}

const finishedGame = { winner: 'you' as const, yourScore: 60, botScore: 40, movesUsed: 10, handsPlayed: 3, currentHandIndex: 2, moveLog: [] };

function mount(overrides: Partial<DailyFritzTodayResponse> = {}) {
  const setHubError = vi.fn();
  const refreshToday = vi.fn().mockResolvedValue(undefined);
  const hook = renderHook(() => useDailyFritzRunController({ today: today(overrides), hubError: null, setHubError, refreshToday }));
  return { ...hook, setHubError, refreshToday };
}

beforeEach(() => {
  vi.clearAllMocks();
  apiMocks.buildDailyFritzCompletionHash.mockResolvedValue('completion-hash');
  apiMocks.recordDailyFritzTelemetry.mockResolvedValue(undefined);
});

describe('starting a run', () => {
  it('opens the match when the server starts the run, and says the press was counted (telemetry start_requested)', async () => {
    apiMocks.startDailyFritz.mockResolvedValue(started());
    const { result } = mount();
    await act(async () => { await result.current.beginRun(); });
    expect(result.current.hasEmbeddedMatch).toBe(true);
    expect(result.current.activeRun?.attempt_id).toBe('attempt-1');
    expect(result.current.startActionPending).toBe(false);
    expect(apiMocks.recordDailyFritzTelemetry).toHaveBeenCalledWith(expect.objectContaining({ eventType: 'start_requested', runDate: '2026-12-18' }));
  });

  it.each([
    ['The game server is taking longer than expected. Please try again.', 'The game server may be waking up.'],
    ['Timed out loading the next hand', 'The game server may be waking up.'],
    ['Unauthorized', 'Please sign in again to play Daily Fritz.'],
    ['Failed to fetch', 'Please try again.'],
    ['something nobody planned for', 'Please try again.'],
  ])('shows a plain message when starting fails with "%s", not the raw error', async (raw, shown) => {
    apiMocks.startDailyFritz.mockRejectedValue(new Error(raw));
    const { result, setHubError } = mount();
    await act(async () => { await result.current.beginRun(); });
    expect(setHubError).toHaveBeenLastCalledWith(shown);
    expect(result.current.hasEmbeddedMatch).toBe(false);
  });

  it('is usable again after a failure: the button is not stuck pending and the next press starts the run', async () => {
    apiMocks.startDailyFritz.mockRejectedValueOnce(new Error('Failed to fetch')).mockResolvedValueOnce(started());
    const { result, setHubError } = mount();
    await act(async () => { await result.current.beginRun(); });
    expect(result.current.startActionPending).toBe(false);
    expect(result.current.hasEmbeddedMatch).toBe(false);
    await act(async () => { await result.current.beginRun(); });
    expect(setHubError).toHaveBeenLastCalledWith(null);
    expect(result.current.hasEmbeddedMatch).toBe(true);
    expect(apiMocks.startDailyFritz).toHaveBeenCalledTimes(2);
  });

  it('starts ONE run when the button is pressed twice at once', async () => {
    let finishStart!: (value: DailyFritzStartResponse) => void;
    apiMocks.startDailyFritz.mockReturnValue(new Promise((resolve) => { finishStart = resolve; }));
    const { result } = mount();
    let first!: Promise<void>;
    let second!: Promise<void>;
    act(() => {
      first = result.current.beginRun();
      second = result.current.beginRun();
    });
    expect(result.current.startActionPending).toBe(true);
    await act(async () => { finishStart(started()); await Promise.all([first, second]); });
    expect(apiMocks.startDailyFritz).toHaveBeenCalledTimes(1);
    expect(result.current.hasEmbeddedMatch).toBe(true);
  });
});

describe('saving a finished game', () => {
  async function inRun() {
    apiMocks.startDailyFritz.mockResolvedValue(started());
    const mounted = mount();
    await act(async () => { await mounted.result.current.beginRun(); });
    expect(mounted.result.current.hasEmbeddedMatch).toBe(true);
    return mounted;
  }

  it('moves to the between-games screen when the server saves the game and names the next one', async () => {
    const { result } = await inRun();
    apiMocks.recordDailyFritzGame.mockResolvedValue({ ok: true, authority_revision: 4, set_result: oneGameWon, next_game_number: 2 });
    await act(async () => { await result.current.handleDailyFritzGameComplete(finishedGame); });
    expect(apiMocks.recordDailyFritzGame).toHaveBeenCalledWith(expect.objectContaining({ attemptId: 'attempt-1', gameNumber: 1, playerScore: 60, fritzScore: 40 }));
    expect(result.current.setOverlay).toMatchObject({ kind: 'between', nextGameNumber: 2 });
  });

  it('shows "finished, not saved yet" with the real error when the save fails, and lets the player try again', async () => {
    const { result } = await inRun();
    apiMocks.recordDailyFritzGame.mockRejectedValueOnce(new Error('Failed to fetch'));
    await act(async () => { await result.current.handleDailyFritzGameComplete(finishedGame).catch(() => undefined); });
    expect(result.current.setOverlay).toMatchObject({
      kind: 'record-error',
      message: 'Game 1 is finished, but the result has not been saved yet.',
      error: 'Failed to fetch',
    });
    expect(apiMocks.recordDailyFritzTelemetry).toHaveBeenCalledWith(expect.objectContaining({ eventType: 'recovery_started', failureCode: 'Error' }));

    apiMocks.recordDailyFritzGame.mockResolvedValueOnce({ ok: true, authority_revision: 4, set_result: oneGameWon, next_game_number: 2 });
    await act(async () => { await result.current.handleDailyFritzGameComplete(finishedGame); });
    expect(result.current.setOverlay).toMatchObject({ kind: 'between', nextGameNumber: 2 });
  });

  it('stops retrying after three failed saves of the same hand, without calling the server a fourth time', async () => {
    const { result } = await inRun();
    apiMocks.recordDailyFritzGame.mockRejectedValue(new Error('Internal error'));
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      await act(async () => { await result.current.handleDailyFritzGameComplete(finishedGame).catch(() => undefined); });
    }
    expect(apiMocks.recordDailyFritzGame).toHaveBeenCalledTimes(3);
    await act(async () => {
      await expect(result.current.handleDailyFritzGameComplete(finishedGame)).rejects.toThrow('stopped retrying record-game after 3 attempts');
    });
    expect(apiMocks.recordDailyFritzGame).toHaveBeenCalledTimes(3);
    expect(result.current.setOverlay).toMatchObject({
      kind: 'record-error',
      error: expect.stringContaining('stopped retrying this save automatically'),
    });
  });

  it('gives each hand its own retry budget: three failures on one hand do not block the next hand', async () => {
    const { result } = await inRun();
    apiMocks.recordDailyFritzGame.mockRejectedValue(new Error('Internal error'));
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      await act(async () => { await result.current.handleDailyFritzGameComplete({ ...finishedGame, currentHandIndex: 2 }).catch(() => undefined); });
    }
    expect(apiMocks.recordDailyFritzGame).toHaveBeenCalledTimes(3);
    await act(async () => { await result.current.handleDailyFritzGameComplete({ ...finishedGame, currentHandIndex: 3 }).catch(() => undefined); });
    expect(apiMocks.recordDailyFritzGame).toHaveBeenCalledTimes(4);
    expect(apiMocks.recordDailyFritzGame).toHaveBeenLastCalledWith(expect.objectContaining({ gameNumber: 1 }));
  });

  it('says so when the server saved the game but did not say what comes next', async () => {
    const { result } = await inRun();
    apiMocks.recordDailyFritzGame.mockResolvedValue({ ok: true, authority_revision: 4, set_result: oneGameWon });
    await act(async () => { await result.current.handleDailyFritzGameComplete(finishedGame); });
    expect(result.current.setOverlay).toMatchObject({ kind: 'record-error', message: 'Game saved, but the next match could not be determined.' });
  });

  it('RECOVERS from the server when the client is out of step: drops the local checkpoint, closes the match, reloads, and tells the player progress is safe', async () => {
    const { result, setHubError, refreshToday } = await inRun();
    apiMocks.recordDailyFritzGame.mockRejectedValue(new DailyFritzAuthorityRecoveryError('stale', 409, 'stale_revision', 12, { hand_index: 4 }));
    await act(async () => { await result.current.handleDailyFritzGameComplete(finishedGame); });
    expect(setHubError).toHaveBeenLastCalledWith('Daily Fritz restored the last verified hand. Your verified progress is safe.');
    expect(result.current.hasEmbeddedMatch).toBe(false);
    expect(result.current.setOverlay).toBeNull();
    expect(refreshToday).toHaveBeenCalled();
    const events = apiMocks.recordDailyFritzTelemetry.mock.calls.map(([event]) => event.eventType);
    expect(events).toContain('recovery_started');
    expect(events).toContain('recovery_succeeded');
    expect(apiMocks.recordDailyFritzTelemetry).toHaveBeenCalledWith(expect.objectContaining({ eventType: 'recovery_started', failureCode: 'stale_revision' }));
  });

  it('keeps the recovery message and reports recovery_failed when the reload itself fails', async () => {
    const { result, setHubError, refreshToday } = await inRun();
    refreshToday.mockRejectedValueOnce(new Error('offline'));
    apiMocks.recordDailyFritzGame.mockRejectedValue(new DailyFritzAuthorityRecoveryError('stale', 409, 'fritz_state_mismatch'));
    await act(async () => { await result.current.handleDailyFritzGameComplete(finishedGame); });
    expect(setHubError).toHaveBeenLastCalledWith('Daily Fritz restored the last verified hand. Your verified progress is safe.');
    const events = apiMocks.recordDailyFritzTelemetry.mock.calls.map(([event]) => event.eventType);
    expect(events).toContain('recovery_failed');
    expect(events).not.toContain('recovery_succeeded');
  });
});

describe('completing the set', () => {
  it('shows a final-error overlay when /complete fails, and Retry completes the set', async () => {
    apiMocks.startDailyFritz.mockResolvedValue(started({ current_game_number: 3, needs_completion: true, set_result: wonSet }));
    apiMocks.completeDailyFritz.mockRejectedValueOnce(new Error('Failed to fetch'));
    const { result } = mount({ attempt_status: 'started', needs_completion: true, set_result: wonSet });

    await waitFor(() => expect(result.current.setOverlay?.kind).toBe('final-error'));
    expect(result.current.setOverlay).toMatchObject({ kind: 'final-error', error: 'Failed to fetch' });
    expect(apiMocks.recordDailyFritzTelemetry).toHaveBeenCalledWith(expect.objectContaining({ eventType: 'recovery_started', failureCode: 'Error' }));

    apiMocks.completeDailyFritz.mockResolvedValueOnce({ ok: true, authority_revision: 5, rank: 3, leaderboard_preview: [] });
    await act(async () => { await result.current.retryFinalSubmission(); });
    await waitFor(() => expect(result.current.setOverlay?.kind).toBe('final'));
    expect(result.current.setOverlay).toMatchObject({ kind: 'final', rank: 3 });
    expect(apiMocks.completeDailyFritz).toHaveBeenCalledTimes(2);
  });
});
