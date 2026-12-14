import { describe, expect, it, vi } from 'vitest';

vi.mock('../platform/auth/supabaseAuth', () => ({
  verifyBearerToken: vi.fn(),
  isGuestBearerToken: vi.fn(),
}));
vi.mock('../supabaseUtils', () => ({ supabaseFetch: vi.fn() }));
vi.mock('../scheduledTournament/persistence', () => ({
  fetchMatchById: vi.fn(), fetchMatchByRoomCode: vi.fn(), isValidUuid: () => true,
}));

import { AuthUnavailableError } from '../platform/auth/authTypes';
import { isGuestBearerToken, verifyBearerToken } from '../platform/auth/supabaseAuth';
import { requireAuthUserId } from '../scheduledTournament/tournamentAuth';
import { requireAuth } from '../social/socialAuth';
import { errorHandler } from './errors';

function fakeRes() {
  const res = {
    headers: {} as Record<string, string>, code: 0, body: undefined as unknown, headersSent: false, locals: { requestId: 'req-12345678' },
    setHeader(k: string, v: string) { res.headers[k] = v; return res; },
    status(c: number) { res.code = c; return res; },
    json(b: unknown) { res.body = b; return res; },
  };
  return res;
}
const req = { headers: { authorization: 'Bearer tok' } } as never;

describe('auth_unavailable at HTTP boundaries', () => {
  it('errorHandler maps AuthUnavailableError to 503 + Retry-After (ceil seconds) + retryable body', () => {
    const res = fakeRes();
    errorHandler(new AuthUnavailableError(1_200, 'rate_limited'), req, res as never, vi.fn());
    expect(res.code).toBe(503);
    expect(res.headers['Retry-After']).toBe('2');
    expect(res.body).toMatchObject({ error: 'auth_unavailable', retryable: true, requestId: 'req-12345678' });
  });

  it('requireAuthUserId answers 503, never 401, when verification is unavailable (even with allowAnonymous)', async () => {
    for (const opts of [{}, { allowAnonymous: true }, { rejectGuests: true }]) {
      vi.mocked(verifyBearerToken).mockRejectedValueOnce(new AuthUnavailableError(500, 'upstream_error'));
      const res = fakeRes();
      expect(await requireAuthUserId(req, res as never, opts)).toBeNull();
      expect(res.code).toBe(503);
      expect(res.headers['Retry-After']).toBe('1');
    }
  });

  it('requireAuthUserId: guest check unavailable is 503 too; true rejection stays 401', async () => {
    vi.mocked(verifyBearerToken).mockResolvedValueOnce('11111111-1111-4111-8111-111111111111');
    vi.mocked(isGuestBearerToken).mockRejectedValueOnce(new AuthUnavailableError(500, 'timeout'));
    const res = fakeRes();
    expect(await requireAuthUserId(req, res as never, { rejectGuests: true })).toBeNull();
    expect(res.code).toBe(503);

    vi.mocked(verifyBearerToken).mockResolvedValueOnce(null);
    const res2 = fakeRes();
    await requireAuthUserId(req, res2 as never);
    expect(res2.code).toBe(401);
  });

  it('socialAuth.requireAuth answers 503 on unavailable and 401 on rejection', async () => {
    vi.mocked(verifyBearerToken).mockRejectedValueOnce(new AuthUnavailableError(500, 'network'));
    const res = fakeRes();
    expect(await requireAuth(req, res as never)).toBeNull();
    expect(res.code).toBe(503);
    expect(res.body).toMatchObject({ error: 'auth_unavailable', retryable: true });

    vi.mocked(verifyBearerToken).mockResolvedValueOnce(null);
    const res2 = fakeRes();
    await requireAuth(req, res2 as never);
    expect(res2.code).toBe(401);
  });
});
