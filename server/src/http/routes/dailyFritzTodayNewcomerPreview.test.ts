import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Application } from 'express';
import type { DailyFritzRunRecord } from '../stores/dailyFritzStore';

// Before starting, the hub must show the tier the account will ACTUALLY get: a newcomer (fewer than 3 completed sets) is shown the warm-up
// (Standard) tier, not the day's Elite. Same decision as the start route (decideDailyFritzNewcomerRamp), same flag.

const { previousTx, authUserMock, getAttemptMock, getRunMock, getRunSummaryMock, countMock, getPublishedMock } = vi.hoisted(() => {
  const previousTx = process.env.DAILY_FRITZ_TRANSACTIONAL_COMMANDS;
  process.env.DAILY_FRITZ_TRANSACTIONAL_COMMANDS = 'true'; // production runs the transactional path; the route reads it once at import
  return {
  previousTx,
  authUserMock: vi.fn(),
  getAttemptMock: vi.fn(),
  getRunMock: vi.fn(),
  getRunSummaryMock: vi.fn(),
  countMock: vi.fn(),
  getPublishedMock: vi.fn(),
  };
});

vi.mock('../../platform/auth/supabaseAuth', () => ({ getAuthenticatedUserId: authUserMock }));
vi.mock('../stores/dailyFritzPublishedChallengeStore', async () => {
  const actual = await vi.importActual<typeof import('../stores/dailyFritzPublishedChallengeStore')>('../stores/dailyFritzPublishedChallengeStore');
  return { ...actual, getDailyFritzPublishedChallenge: getPublishedMock };
});
vi.mock('../stores/dailyFritzStore', async () => {
  const actual = await vi.importActual<typeof import('../stores/dailyFritzStore')>('../stores/dailyFritzStore');
  return {
    ...actual,
    getDailyFritzAttempt: getAttemptMock,
    ensureDailyFritzRunForDate: getRunMock,
    getDailyFritzRunSummary: getRunSummaryMock,
    buildDailyFritzLeaderboard: vi.fn().mockResolvedValue([]),
    getDailyFritzStreak: vi.fn().mockResolvedValue(0),
    listDailyFritzAttemptsForUser: vi.fn().mockResolvedValue([]),
    countCompletedDailyFritzSetsForUser: countMock,
  };
});

import { registerDailyFritzRoutes } from './dailyFritz';

type Handler = (req: any, res: any) => unknown | Promise<unknown>;

function makeRequest() {
  const routes = new Map<string, Handler>();
  registerDailyFritzRoutes({
    get(path: string, handler: Handler) { routes.set(`GET ${path}`, handler); },
    post(path: string, handler: Handler) { routes.set(`POST ${path}`, handler); },
  } as unknown as Application);
  return async (query: Record<string, string>) => {
    const handler = routes.get('GET /api/daily-fritz/today')!;
    let status = 200;
    let body: any;
    const res = { status(c: number) { status = c; return res; }, json(v: unknown) { body = v; return res; }, setHeader() { return res; }, set() { return res; }, vary() { return res; }, once() { return res; } };
    await handler({ headers: {}, params: {}, query, body: {}, method: 'GET', path: '/api/daily-fritz/today', get() { return undefined; } }, res);
    return { status, body };
  };
}

const RUN_DATE = '2026-08-10';
const run: DailyFritzRunRecord = {
  runDate: RUN_DATE, seed: 'seed-x', fritzTier: 'elite', dealSize: 7, winningScore: 60, status: 'live', handDeals: [],
  generatedAt: '2026-08-10T00:00:00.000Z', invalidatedAt: null, metadata: {},
};

afterAll(() => { if (previousTx === undefined) delete process.env.DAILY_FRITZ_TRANSACTIONAL_COMMANDS; else process.env.DAILY_FRITZ_TRANSACTIONAL_COMMANDS = previousTx; });

describe('GET /api/daily-fritz/today before the set is started: the tier the account will get', () => {
  const previous = { fixtures: process.env.DAILY_FRITZ_TEST_FIXTURES_ENABLED, ramp: process.env.DAILY_FRITZ_NEWCOMER_RAMP, tx: process.env.DAILY_FRITZ_TRANSACTIONAL_COMMANDS };
  beforeEach(() => {
    process.env.DAILY_FRITZ_TEST_FIXTURES_ENABLED = 'true';
    delete process.env.DAILY_FRITZ_NEWCOMER_RAMP;
    authUserMock.mockResolvedValue('user-1');
    getAttemptMock.mockResolvedValue(null);
    getPublishedMock.mockResolvedValue({ status: 'live' }); // the newcomer variant challenge exists and is live
    getRunMock.mockResolvedValue(run);
    getRunSummaryMock.mockResolvedValue({ runDate: run.runDate, fritzTier: run.fritzTier, dealSize: run.dealSize, winningScore: run.winningScore, status: run.status });
  });
  afterEach(() => {
    for (const m of [authUserMock, getAttemptMock, getRunMock, getRunSummaryMock, countMock, getPublishedMock]) m.mockReset();
    if (previous.fixtures === undefined) delete process.env.DAILY_FRITZ_TEST_FIXTURES_ENABLED; else process.env.DAILY_FRITZ_TEST_FIXTURES_ENABLED = previous.fixtures;
    if (previous.ramp === undefined) delete process.env.DAILY_FRITZ_NEWCOMER_RAMP; else process.env.DAILY_FRITZ_NEWCOMER_RAMP = previous.ramp;
  });

  it('a newcomer with no attempt yet sees Standard and the warm-up flag, not the day\'s Elite', async () => {
    countMock.mockResolvedValue(0);
    const { body } = await makeRequest()({ debugDate: RUN_DATE });
    expect(body.attempt_status).toBe('none');
    expect(body.newcomer_ramp).toBe(true);
    expect(body.fritz_tier).toBe('standard');
  });

  it('a veteran (3 or more completed sets) still sees the day\'s tier and no warm-up flag', async () => {
    countMock.mockResolvedValue(3);
    const { body } = await makeRequest()({ debugDate: RUN_DATE });
    expect(body.newcomer_ramp).toBe(false);
    expect(body.fritz_tier).toBe('elite');
  });

  it('with the kill switch off nobody is previewed as a newcomer, and the count is not even read', async () => {
    process.env.DAILY_FRITZ_NEWCOMER_RAMP = 'false';
    countMock.mockResolvedValue(0);
    const { body } = await makeRequest()({ debugDate: RUN_DATE });
    expect(body.newcomer_ramp).toBe(false);
    expect(body.fritz_tier).toBe('elite');
    expect(countMock).not.toHaveBeenCalled();
  });

  it('a failure to count never breaks the hub: it shows the day\'s tier', async () => {
    countMock.mockRejectedValue(new Error('db down'));
    const { status, body } = await makeRequest()({ debugDate: RUN_DATE });
    expect(status).toBe(200);
    expect(body.fritz_tier).toBe('elite');
    expect(body.newcomer_ramp).toBe(false);
  });

  it('a rookie day stays rookie for a newcomer (the ramp never makes it harder)', async () => {
    getRunMock.mockResolvedValue({ ...run, fritzTier: 'rookie' });
    getRunSummaryMock.mockResolvedValue({ runDate: run.runDate, fritzTier: 'rookie', dealSize: 7, winningScore: 60, status: 'live' });
    countMock.mockResolvedValue(1);
    const { body } = await makeRequest()({ debugDate: RUN_DATE });
    expect(body.fritz_tier).toBe('rookie');
  });

  it('start would fall back to the day\'s challenge when the variant is not live, so the preview must not promise a warm-up', async () => {
    countMock.mockResolvedValue(0);
    getPublishedMock.mockResolvedValue({ status: 'retired' });
    const { body } = await makeRequest()({ debugDate: RUN_DATE });
    expect(body.newcomer_ramp).toBe(false);
    expect(body.fritz_tier).toBe('elite');
  });

  it('and when the variant cannot be read at all (migration missing)', async () => {
    countMock.mockResolvedValue(0);
    getPublishedMock.mockRejectedValue(new Error('relation missing'));
    const { body } = await makeRequest()({ debugDate: RUN_DATE });
    expect(body.newcomer_ramp).toBe(false);
    expect(body.fritz_tier).toBe('elite');
  });
});
