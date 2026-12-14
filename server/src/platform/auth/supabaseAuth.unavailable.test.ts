import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../config', () => ({
  config: { supabaseUrl: 'https://example.supabase.co', supabaseServiceKey: 'service-key' },
}));

import { AuthUnavailableError } from './authTypes';
import {
  getAuthenticatedUserId,
  getAuthenticatedUserIdFromToken,
  isGuestBearerToken,
  resetAuthenticatedUserIdCache,
  verifyBearerToken,
} from './supabaseAuth';

const fetchMock = vi.fn();
const res = (status: number, body: unknown = {}, headers: Record<string, string> = {}) => ({
  ok: status >= 200 && status < 300,
  status,
  headers: { get: (n: string) => headers[n.toLowerCase()] ?? null },
  json: async () => body,
});

beforeEach(() => {
  vi.useFakeTimers();
  resetAuthenticatedUserIdCache();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  resetAuthenticatedUserIdCache();
});

/** Regression for the reconnect-herd defect: a 503/429 on a VALID token used to read as "signed out" (null => anonymous). */
describe('transient provider failure is never a signed-out identity', () => {
  it('a persistent 503 on a valid token throws AuthUnavailableError instead of returning null', async () => {
    fetchMock.mockResolvedValue(res(503));
    const p = getAuthenticatedUserIdFromToken('valid-token').then(
      (v) => ({ v }),
      (e: unknown) => ({ e }),
    );
    await vi.runAllTimersAsync();
    const out = await p;
    expect('v' in out ? out.v : undefined).toBeUndefined(); // old code: { v: null }
    expect((out as { e: unknown }).e).toBeInstanceOf(AuthUnavailableError);
  });

  it('a 429 does not become null either, and the token still works after recovery (nothing negative-cached)', async () => {
    fetchMock.mockResolvedValue(res(429, {}, { 'retry-after': '1' }));
    const p = verifyBearerToken('valid-token').catch((e: unknown) => e);
    await vi.runAllTimersAsync();
    expect(await p).toBeInstanceOf(AuthUnavailableError);
    await vi.advanceTimersByTimeAsync(6_000);
    fetchMock.mockReset();
    fetchMock.mockResolvedValue(res(200, { id: 'user-1' }));
    expect(await verifyBearerToken('valid-token')).toBe('user-1');
  });

  it('a transient failure followed by success is retried to an authenticated result', async () => {
    fetchMock.mockResolvedValueOnce(res(503)).mockResolvedValue(res(200, { id: 'user-1' }));
    const p = getAuthenticatedUserIdFromToken('valid-token');
    await vi.runAllTimersAsync();
    expect(await p).toBe('user-1');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('isGuestBearerToken throws (not false) when verification is unavailable', async () => {
    fetchMock.mockResolvedValue(res(502));
    const p = isGuestBearerToken('t').catch((e: unknown) => e);
    await vi.runAllTimersAsync();
    expect(await p).toBeInstanceOf(AuthUnavailableError);
  });

  it('getAuthenticatedUserId(req) throws on unavailable and keeps null for no token', async () => {
    fetchMock.mockResolvedValue(res(500));
    const req = { headers: { authorization: 'Bearer valid-token' } } as never;
    const p = getAuthenticatedUserId(req).catch((e: unknown) => e);
    await vi.runAllTimersAsync();
    expect(await p).toBeInstanceOf(AuthUnavailableError);
    expect(await getAuthenticatedUserId({ headers: {} } as never)).toBeNull();
  });
});
