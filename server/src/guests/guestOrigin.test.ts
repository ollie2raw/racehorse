import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../supabaseUtils', () => ({ supabaseFetch: vi.fn() }));
vi.mock('../platform/auth/supabaseAuth', () => ({ isGuestBearerToken: vi.fn() }));

import { isGuestBearerToken } from '../platform/auth/supabaseAuth';
import { supabaseFetch } from '../supabaseUtils';
import {
  excludeGuestOrigin,
  guestOriginColumn,
  guestOriginState,
  isGuestDailyPlayOpen,
  isGuestDailyStartRefused,
  probeGuestOriginColumn,
  setGuestOriginStateForTests,
  watchGuestOriginColumn,
} from './guestOrigin';
import { fetchRankedRushLeaderboard, getLatestGuestRushRun, listCompletedRushRuns, resetRankedRushLeaderboardCooldown } from '../http/stores/puzzleRushStore';
import { getDailyFritzStreak, listDailyFritzAttemptsForDate } from '../http/stores/dailyFritzStore';

const MISSING = new Error('Supabase request failed: 400 {"code":"42703","message":"column daily_fritz_attempts.guest_origin does not exist"}');
const fetchMock = vi.mocked(supabaseFetch);
const guestMock = vi.mocked(isGuestBearerToken);
const req = (authorization?: string) => ({ headers: { authorization } }) as never;

describe('guest_origin column and the guest play switch', () => {
  beforeEach(() => {
    vi.stubEnv('DAILY_FRITZ_MEMORY_STORE', 'false');
    fetchMock.mockReset();
    guestMock.mockReset();
    setGuestOriginStateForTests('unknown');
    resetRankedRushLeaderboardCooldown();
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });

  it('deployed before the SQL: no query mentions the column, so the dailies keep working', async () => {
    fetchMock.mockRejectedValue(MISSING);
    expect(await probeGuestOriginColumn()).toBe('missing');
    fetchMock.mockReset();
    fetchMock.mockResolvedValue([]);
    await listDailyFritzAttemptsForDate('2027-01-01');
    await getDailyFritzStreak('u', '2027-01-01');
    await listCompletedRushRuns(1, 1);
    expect(await getLatestGuestRushRun('u')).toBeNull();
    expect(fetchMock.mock.calls.length).toBeGreaterThan(0);
    for (const [path] of fetchMock.mock.calls) expect(path).not.toContain('guest_origin');
    fetchMock.mockResolvedValue({ rows: [], totalPlayers: 3, self: null });
    expect(await fetchRankedRushLeaderboard({ userId: 'u', offset: 0, limit: 1 })).toMatchObject({ totalPlayers: 3 });
  });

  it('boot check timed out and the SQL is not applied: the first read recovers by itself', async () => {
    fetchMock.mockRejectedValueOnce(MISSING).mockResolvedValue([]);
    expect(await listDailyFritzAttemptsForDate('2027-01-01')).toEqual([]);
    expect(fetchMock.mock.calls.map(([path]) => path.includes('guest_origin'))).toEqual([true, false]);
    expect(guestOriginState()).toBe('missing');
  });

  it('a late "no such column" answer to one read does not undo a newer check that found the column', async () => {
    setGuestOriginStateForTests('ready');
    fetchMock.mockRejectedValue(MISSING);
    await expect(listDailyFritzAttemptsForDate('2027-01-01')).rejects.toThrow();
    expect(guestOriginState()).toBe('ready');
    expect(excludeGuestOrigin()).toBe('&guest_origin=eq.false');
  });

  it('any other failure is not retried without the exclusion', async () => {
    fetchMock.mockRejectedValue(new Error('Supabase request failed: 500 boom'));
    await expect(listCompletedRushRuns(1, 1)).rejects.toThrow('boom');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('asks for the exclusion while the check has not succeeded, and never un-learns the column', async () => {
    fetchMock.mockRejectedValue(new Error('network down'));
    expect(await probeGuestOriginColumn()).toBe('unknown');
    expect(excludeGuestOrigin()).toBe('&guest_origin=eq.false');
    expect(guestOriginColumn()).toBe(',guest_origin');
    fetchMock.mockResolvedValue([]);
    expect(await probeGuestOriginColumn()).toBe('ready');
    fetchMock.mockRejectedValue(new Error('network down'));
    expect(await probeGuestOriginColumn()).toBe('ready');
  });

  it('notices the SQL being applied without a restart', async () => {
    vi.useFakeTimers();
    fetchMock.mockRejectedValue(MISSING);
    await watchGuestOriginColumn();
    expect(guestOriginState()).toBe('missing');
    fetchMock.mockReset();
    fetchMock.mockResolvedValue([]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(guestOriginState()).toBe('ready');
  });

  it.each([
    [undefined, 'ready', true],
    ['TRUE', 'ready', true],
    ['true', 'missing', true],
    ['true', 'unknown', true],
    ['true', 'ready', false],
  ] as const)('switch %s with the column %s: a guest start refused = %s', async (flag, state, refused) => {
    if (flag) vi.stubEnv('GUEST_DAILY_PLAY_ENABLED', flag);
    setGuestOriginStateForTests(state);
    guestMock.mockResolvedValue(true);
    expect(await isGuestDailyStartRefused(req('Bearer guest-token'))).toBe(refused);
    expect(isGuestDailyPlayOpen()).toBe(!refused);
  });

  it('never refuses an account, and does not read "could not check" as an account', async () => {
    guestMock.mockResolvedValue(false);
    expect(await isGuestDailyStartRefused(req('Bearer account-token'))).toBe(false);
    guestMock.mockRejectedValue(new Error('auth unavailable'));
    await expect(isGuestDailyStartRefused(req('Bearer t'))).rejects.toThrow('auth unavailable');
  });

  it('turning guest play off keeps old guest results excluded', () => {
    setGuestOriginStateForTests('ready');
    expect(isGuestDailyPlayOpen()).toBe(false);
    expect(excludeGuestOrigin()).toBe('&guest_origin=eq.false');
  });
});
