/**
 * GET /api/home/daily-summary must never hand a signed-in player the empty signed-out summary: Home would show it as a real streak of 0.
 *   - a request that carries credentials which do not verify is refused (401), so the client refreshes the session and retries;
 *   - the signed-out reply varies on Authorization, so a browser cannot reuse it for the request made right after sign-in.
 */
import express from 'express';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildHomeDailySummary, createHomeDailyCompletionMap } from '../../homeDailySummary';
import { registerStatsRoutes, type StatsRouteDeps } from './stats';

const TODAY = '2099-06-03';
let server: Server;
let url = '';

beforeAll(async () => {
  const app = express();
  registerStatsRoutes(app, {
    io: {}, getRoomRuntimeStats: () => ({ roomCount: 0, gamesInProgress: 0 }), ROOM_CLEANUP_GRACE_MS: 0, getPacificDateKey: () => TODAY,
    getAuthenticatedUserId: async (req: express.Request) => (req.headers.authorization === 'Bearer good' ? 'player' : null),
    buildHomeDailySummary, createHomeDailyCompletionMap,
    listDailyFritzHomeDatesForUser: async () => ({ played: [TODAY, '2099-06-02'], streakEligible: [TODAY, '2099-06-02'] }),
    listCompletedDailyPuzzleLadderDatesForUser: async () => [],
    listCompletedLegacyDailyPuzzleDatesForUser: async () => [],
    listCompletedPuzzleRushDatesForUser: async () => [],
  } as unknown as StatsRouteDeps);
  server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/home/daily-summary`;
});
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

describe('GET /api/home/daily-summary, who is asking', () => {
  it('refuses credentials that do not verify instead of answering with an empty streak', async () => {
    const res = await fetch(url, { headers: { Authorization: 'Bearer expired' } });
    expect(res.status).toBe(401);
    expect(await res.json()).not.toHaveProperty('currentStreakCount');
  });

  it('varies the signed-out reply on Authorization', async () => {
    const res = await fetch(url);
    expect(res.status).toBe(200);
    expect((res.headers.get('vary') ?? '').toLowerCase()).toContain('authorization');
  });

  it('answers a signed-in player with their own streak', async () => {
    const body = await (await fetch(url, { headers: { Authorization: 'Bearer good' } })).json() as { currentStreakCount: number; todayComplete: boolean };
    expect(body).toMatchObject({ currentStreakCount: 2, todayComplete: true });
  });
});
