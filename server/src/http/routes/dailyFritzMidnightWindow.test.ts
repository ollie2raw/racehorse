import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Application } from 'express';
import type { DailyFritzAttemptRecord } from '../stores/dailyFritzStore';

const { authUserMock, getAttemptByIdMock, getRunMock } = vi.hoisted(() => ({
  authUserMock: vi.fn(),
  getAttemptByIdMock: vi.fn(),
  getRunMock: vi.fn(),
}));

vi.mock('../../platform/auth/supabaseAuth', () => ({ getAuthenticatedUserId: authUserMock }));
vi.mock('../stores/dailyFritzStore', async () => {
  const actual = await vi.importActual<typeof import('../stores/dailyFritzStore')>('../stores/dailyFritzStore');
  return { ...actual, getDailyFritzAttemptById: getAttemptByIdMock, getDailyFritzRun: getRunMock, ensureDailyFritzRunForDate: getRunMock };
});

import { registerDailyFritzRoutes } from './dailyFritz';

type Handler = (req: unknown, res: unknown) => unknown | Promise<unknown>;

function request(method: 'POST', path: string, body: Record<string, unknown>) {
  const routes = new Map<string, Handler>();
  const app = {
    get(p: string, h: Handler) { routes.set(`GET ${p}`, h); },
    post(p: string, h: Handler) { routes.set(`POST ${p}`, h); },
  };
  registerDailyFritzRoutes(app as unknown as Application);
  const handler = routes.get(`${method} ${path}`)!;
  let status = 200;
  let json: Record<string, unknown> = {};
  const res = {
    status(code: number) { status = code; return res; },
    json(value: Record<string, unknown>) { json = value; return res; },
    setHeader() { return res; },
    once() { return res; },
  };
  return handler({ headers: {}, params: {}, query: {}, body, method, path, get() { return undefined; } }, res).then?.(() => ({ status, json }))
    ?? Promise.resolve({ status, json });
}

// January in Pacific is UTC-8 with no DST ambiguity: day 2098-01-14 ends at 2098-01-15T08:00:00Z; the 2 hour grace window ends at 10:00:00Z.
const RUN_DATE = '2098-01-14';
const ENV_KEYS = ['DAILY_FRITZ_HMAC_SEED_FROM', 'DAILY_FRITZ_SEED_SECRET', 'NODE_ENV'] as const;
const saved: Record<string, string | undefined> = {};

function attempt(): DailyFritzAttemptRecord {
  return { id: 'a1', runDate: RUN_DATE, userId: 'u1', status: 'started', currentHandIndex: 1, currentGameNumber: 1, revision: 1, verifiedMatchId: 'm1', result: null } as unknown as DailyFritzAttemptRecord;
}

beforeEach(() => {
  for (const k of ENV_KEYS) saved[k] = process.env[k];
  process.env.NODE_ENV = 'test';
  process.env.DAILY_FRITZ_HMAC_SEED_FROM = '2098-01-10';
  authUserMock.mockResolvedValue('u1');
  getAttemptByIdMock.mockResolvedValue(attempt());
  getRunMock.mockResolvedValue(null);
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  for (const k of ENV_KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  vi.clearAllMocks();
});

const nextHand = { attempt_id: 'a1', verified_match_id: 'm1', completed_hand_index: 1, completed_hand_scores: { you: 10, fritz: 5 } };
const recordGame = { attempt_id: 'a1', verified_match_id: 'm1', game_number: 1, player_score: 60, fritz_score: 20, moves_used: 10, hands_played: 3 };

describe('an attempt belongs to its start date', () => {
  it('started before midnight, still counts for that date after midnight inside the grace window (the run of the START date is loaded)', async () => {
    vi.setSystemTime(new Date('2098-01-15T09:30:00Z'));
    for (const [path, body] of [['/api/daily-fritz/next-hand', nextHand], ['/api/daily-fritz/record-game', recordGame]] as const) {
      getRunMock.mockClear();
      const out = await request('POST', path, body);
      expect(out.json.code).not.toBe('daily_window_closed');
      expect(getRunMock).toHaveBeenCalledWith(RUN_DATE);
    }
  });

  it('is closed, not advanced, once the grace window has passed', async () => {
    vi.setSystemTime(new Date('2098-01-15T10:00:00Z'));
    for (const [path, body] of [['/api/daily-fritz/next-hand', nextHand], ['/api/daily-fritz/record-game', recordGame]] as const) {
      const out = await request('POST', path, body);
      expect(out.status).toBe(409);
      expect(out.json.code).toBe('daily_window_closed');
    }
    expect(getRunMock).not.toHaveBeenCalled();
  });

  it('changes nothing while the switch is off', async () => {
    delete process.env.DAILY_FRITZ_HMAC_SEED_FROM;
    vi.setSystemTime(new Date('2098-01-20T10:00:00Z'));
    const out = await request('POST', '/api/daily-fritz/next-hand', nextHand);
    expect(out.json.code).not.toBe('daily_window_closed');
  });
});
