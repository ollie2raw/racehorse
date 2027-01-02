/** Guest sessions are unranked everywhere. HTTP side: the real routes and auth helpers run; token verification and writes are faked. */
import express from 'express';
import { createServer, type Server } from 'node:http';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const U = '11111111-1111-4111-8111-111111111111';
vi.mock('../../platform/auth/authResolution', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../platform/auth/authResolution')>()),
  resolveAccessToken: async (token: string | null) => {
    if (token === 'down') return { kind: 'auth_unavailable', retryAfterMs: 1500, reason: 'rate_limited' };
    if (token === 'guest' || token === 'account') return { kind: 'authenticated', userId: U, isAnonymous: token === 'guest' };
    return { kind: 'anonymous' };
  },
}));

import { getAuthenticatedUserId, getAuthenticatedUserIdFromToken } from '../../platform/auth/supabaseAuth';
import { errorHandler } from '../errors';
import { registerBotMatchesRoutes, type BotMatchesRouteDeps } from './botMatches';
import { registerGhostRoutes } from './ghost';
import { registerStatsRoutes, type StatsRouteDeps } from './stats';

const writes = {
  startMatch: vi.fn(),
  abandonMatch: vi.fn(),
  forfeit: vi.fn(),
  supabaseFetch: vi.fn(),
  recordUserMatch: vi.fn(),
  readMatch: vi.fn(),
};

describe('guest sessions are unranked everywhere (HTTP)', () => {
  let server: Server;
  let base: string;

  beforeAll(async () => {
    const app = express();
    app.use(express.json());
    const shared = { getAuthenticatedUserId, getAuthenticatedUserIdFromToken, supabaseFetch: writes.supabaseFetch };
    registerBotMatchesRoutes(app, {
      ...shared,
      isAdminSecret: () => false,
      startVerifiedSinglePlayerMatch: writes.startMatch,
      abandonVerifiedSinglePlayerMatch: writes.abandonMatch,
      getFritzIdentityForTier: () => ({ fritzId: 'fritz', gameType: 'fritz' }),
      finalizeFritzForfeit: writes.forfeit,
      parseOptionalActivityScore: () => null,
    } as unknown as BotMatchesRouteDeps);
    registerGhostRoutes(app, {
      ...shared,
      isFritzId: () => true,
      startVerifiedSinglePlayerMatch: writes.startMatch,
      getVerifiedSinglePlayerMatch: writes.readMatch,
      isSafeGhostMoveLog: () => true,
    } as unknown as Parameters<typeof registerGhostRoutes>[1]);
    registerStatsRoutes(app, { ...shared, io: {}, recordUserMatch: writes.recordUserMatch } as unknown as StatsRouteDeps);
    app.use(errorHandler);
    server = createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('no port');
    base = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
  });

  beforeEach(() => {
    for (const fn of Object.values(writes)) fn.mockReset();
    writes.startMatch.mockResolvedValue({ matchId: 'm1', dealSnapshot: null });
    writes.supabaseFetch.mockResolvedValue([]);
    writes.recordUserMatch.mockResolvedValue({ ok: true });
    writes.readMatch.mockResolvedValue(null);
  });

  const post = async (path: string, token: string | null, body: Record<string, unknown>) => {
    const res = await fetch(`${base}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };
  const start = { userId: U, localMatchId: 'local-1', dealSize: 7, winningScore: 60, matchStarter: 'you' };
  const result = { mode: 'online', opponentType: 'online', winnerUserId: U, winnerScore: 61, loserScore: 10 };
  const complete = { userId: U, matchId: 'm1', opponentUserId: 'fritz', finalScore: 61, opponentScore: 10, playerMoveLog: [{}] };
  const expectNoWrites = () => {
    for (const fn of Object.values(writes)) expect(fn).not.toHaveBeenCalled();
  };

  it.each([
    ['/api/ghost/start', start],
    ['/api/ghost/complete', complete],
    ['/api/stats/record-match', result],
  ])('holds for %s', async (path, body) => {
    const res = await post(path, 'guest', body);
    expect(res).toMatchObject({ status: 403, body: { error: 'account_required' } });
    expectNoWrites();
  });

  it('a guest can still play vs Fritz', async () => {
    const res = await post('/api/bot-matches/local/start', 'guest', start);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ ok: true, dealSize: 7, winningScore: 60, matchStarter: 'you' });
    expect(res.body.seed).toEqual(expect.any(String));
    expect(res.body.matchId).toBeUndefined();
    expectNoWrites();
  });

  it.each([
    ['in the header', 'guest', {}],
    ['in the body (unload beacon)', null, { accessToken: 'guest' }],
  ])('holds when a match is left, token %s', async (_label, token, extra) => {
    const res = await post('/api/bot-matches/local/abandon', token, { userId: U, localMatchId: 'local-1', ...extra });
    expect(res).toMatchObject({ status: 200, body: { ok: true, processed: false } });
    expectNoWrites();
  });

  it('accounts are unaffected when leaving a match with a stale body token', async () => {
    const res = await post('/api/bot-matches/local/abandon', 'account', { userId: U, localMatchId: 'local-1', accessToken: 'down' });
    expect(res.status).toBe(200);
    expect(writes.abandonMatch).toHaveBeenCalledTimes(1);
  });

  it('accounts are unaffected', async () => {
    const fritz = await post('/api/bot-matches/local/start', 'account', start);
    expect(fritz).toMatchObject({ status: 200, body: { matchId: 'm1' } });
    expect((await post('/api/ghost/start', 'account', start)).status).toBe(200);
    expect(writes.startMatch).toHaveBeenCalledTimes(2);
    expect((await post('/api/stats/record-match', 'account', result)).status).toBe(200);
    expect(writes.recordUserMatch).toHaveBeenCalledTimes(1);
  });

  it('signed-out requests are unaffected', async () => {
    expect((await post('/api/bot-matches/local/start', null, start)).status).toBe(401);
    expect((await post('/api/ghost/start', null, start)).status).toBe(401);
    expect((await post('/api/stats/record-match', null, result)).status).toBe(401);
    expectNoWrites();
  });

  it('unavailable verification is still a retryable failure', async () => {
    for (const path of ['/api/bot-matches/local/start', '/api/ghost/start', '/api/stats/record-match']) {
      const res = await post(path, 'down', path.includes('stats') ? result : start);
      // The routes' existing failure answer: an error the caller can retry, not a verdict about who they are.
      expect(res.status).toBeGreaterThanOrEqual(500);
    }
    expectNoWrites();
  });
});
