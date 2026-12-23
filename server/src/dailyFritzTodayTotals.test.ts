import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import type { Application } from 'express';
import { DAILY_FRITZ_NEWCOMER_VARIANT } from './dailyFritzIdentity';

const listMock = vi.fn();
vi.mock('./http/stores/dailyFritzStore', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  listDailyFritzAttemptsForDate: (...a: unknown[]) => listMock(...a),
}));

import {
  computeDailyFritzTodayTotals,
  getDailyFritzTodayTotals,
  resetDailyFritzTodayTotalsCacheForTests,
} from './dailyFritzTodayTotals';
import { registerDailyFritzTodayTotalsRoute } from './http/routes/dailyFritzTodayTotalsRoute';

type Opts = { won?: boolean; warmUp?: boolean; status?: string; verification?: string; skunkBy?: 'player' | 'fritz' | null; unverifiedHands?: unknown[] };
let n = 0;
function attempt(o: Opts = {}) {
  n += 1;
  const won = o.won ?? true;
  return {
    id: `attempt-${n}`,
    userId: `user-${n}`,
    runDate: '2026-12-22',
    status: o.status ?? 'completed',
    challengeId: o.warmUp ? `c:${DAILY_FRITZ_NEWCOMER_VARIANT}` : 'c:day',
    won,
    result: {
      verification_status: o.verification ?? 'verified',
      verification_protocol_version: 2,
      ...(o.unverifiedHands ? { unverified_hands: o.unverifiedHands } : {}),
      version: 2,
      format: 'best_of_3',
      games: [
        {
          gameNumber: 1, seed: 's', playerWon: won, playerScore: won ? 60 : 20, fritzScore: won ? 20 : 60, pointDiff: won ? 40 : -40,
          completedAt: '2026-12-22T10:00:00Z',
          ...(o.skunkBy ? { skunk: true, skunkBy: o.skunkBy } : {}),
        },
      ],
    },
  } as never;
}
const many = (count: number, o: Opts = {}) => Array.from({ length: count }, () => attempt(o));

describe('computeDailyFritzTodayTotals', () => {
  it('an empty day is all zeros with no percent', () => {
    expect(computeDailyFritzTodayTotals('2026-12-22', [])).toEqual({
      run_date: '2026-12-22', sets_finished: 0, scored_sets: 0, beat_fritz_percent: null, skunks: null,
    });
  });

  it('hides the percent below 10 scored sets and shows it at 10', () => {
    expect(computeDailyFritzTodayTotals('d', many(9)).beat_fritz_percent).toBeNull();
    const ten = computeDailyFritzTodayTotals('d', [...many(6), ...many(4, { won: false })]);
    expect(ten.scored_sets).toBe(10);
    expect(ten.beat_fritz_percent).toBe(60);
  });

  it('rounds the percent to an integer', () => {
    const t = computeDailyFritzTodayTotals('d', [...many(2), ...many(1, { won: false }), ...many(9, { won: false })]);
    expect(t.beat_fritz_percent).toBe(17);
  });

  it('warm-up sets count as finished but not in the percent or skunks', () => {
    const t = computeDailyFritzTodayTotals('d', [
      ...many(10, { won: false }), ...many(5, { warmUp: true }), ...many(2, { warmUp: true, skunkBy: 'player' }),
    ]);
    expect(t.sets_finished).toBe(17);
    expect(t.scored_sets).toBe(10);
    expect(t.beat_fritz_percent).toBe(0);
    expect(t.skunks).toBe(0);
  });

  it('abandoned, in-progress, legacy, rejected and unverified-hand sets are not counted at all', () => {
    const t = computeDailyFritzTodayTotals('d', [
      attempt({ status: 'abandoned' }), attempt({ status: 'in_progress' }),
      attempt({ verification: 'legacy_unverified' }), attempt({ verification: 'rejected' }),
      attempt({ verification: 'pending_verification' }), attempt({ unverifiedHands: [{}] }), attempt(),
    ]);
    expect(t.sets_finished).toBe(1);
    expect(t.scored_sets).toBe(1);
  });

  it('counts a skunk only when the player skunked Fritz, once per set', () => {
    const t = computeDailyFritzTodayTotals('d', [attempt({ skunkBy: 'player' }), attempt({ skunkBy: 'fritz', won: false }), attempt(), ...many(7)]);
    expect(t.skunks).toBe(1);
  });

  it('hides the skunk count below 10 scored sets (a lone skunk on a tiny day could be attributed to one player)', () => {
    const small = computeDailyFritzTodayTotals('d', [attempt({ skunkBy: 'player' }), attempt(), attempt()]);
    expect(small.skunks).toBeNull();
    expect(small.beat_fritz_percent).toBeNull();
    expect(computeDailyFritzTodayTotals('d', many(10, { skunkBy: 'player' })).skunks).toBe(10);
  });

  it('contains only integers, a date and null: no ids or names', () => {
    const t = computeDailyFritzTodayTotals('2026-12-22', many(12, { skunkBy: 'player' }));
    expect(Object.keys(t).sort()).toEqual(['beat_fritz_percent', 'run_date', 'scored_sets', 'sets_finished', 'skunks']);
    expect(JSON.stringify(t)).not.toMatch(/attempt-|user-/);
  });
});

describe('getDailyFritzTodayTotals cache', () => {
  beforeEach(() => { listMock.mockReset().mockResolvedValue(many(3)); resetDailyFritzTodayTotalsCacheForTests(); });

  it('reads the store once per run date within 60 seconds, then again', async () => {
    let now = 1_000_000;
    await getDailyFritzTodayTotals('2026-12-22', () => now);
    now += 59_000;
    await getDailyFritzTodayTotals('2026-12-22', () => now);
    expect(listMock).toHaveBeenCalledTimes(1);
    now += 2_000;
    await getDailyFritzTodayTotals('2026-12-22', () => now);
    expect(listMock).toHaveBeenCalledTimes(2);
    await getDailyFritzTodayTotals('2026-12-23', () => now);
    expect(listMock).toHaveBeenCalledTimes(3);
  });

  it('shares one read between concurrent callers and does not cache a failure', async () => {
    listMock.mockReset().mockRejectedValueOnce(new Error('boom')).mockResolvedValue(many(1));
    await expect(getDailyFritzTodayTotals('2026-12-22')).rejects.toThrow('boom');
    const [a, b] = await Promise.all([getDailyFritzTodayTotals('2026-12-22'), getDailyFritzTodayTotals('2026-12-22')]);
    expect(a).toEqual(b);
    expect(listMock).toHaveBeenCalledTimes(2);
  });
});

describe('GET /api/daily-fritz/today-totals', () => {
  type Handler = (req: any, res: any) => Promise<void>;
  const routes = new Map<string, Handler>();
  registerDailyFritzTodayTotalsRoute({ get: (p: string, h: Handler) => routes.set(p, h) } as unknown as Application);
  async function call() {
    let status = 200; let body: any; const headers: Record<string, string> = {};
    const res = { status(c: number) { status = c; return res; }, json(v: unknown) { body = v; return res; }, set(k: string, v: string) { headers[k] = v; return res; } };
    await routes.get('/api/daily-fritz/today-totals')!({ headers: {}, query: {}, params: {} }, res);
    return { status, body, headers };
  }
  beforeEach(() => { listMock.mockReset().mockResolvedValue(many(11)); resetDailyFritzTodayTotalsCacheForTests(); delete process.env.DAILY_FRITZ_TODAY_TOTALS_ENABLED; });
  afterEach(() => { delete process.env.DAILY_FRITZ_TODAY_TOTALS_ENABLED; });

  it('is public (no auth) and cacheable for 60 s', async () => {
    const r = await call();
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ ok: true, sets_finished: 11, scored_sets: 11, beat_fritz_percent: 100, skunks: 0 });
    expect(r.headers['Cache-Control']).toBe('public, max-age=60');
    expect(JSON.stringify(r.body)).not.toMatch(/attempt-|user-/);
  });

  it('reads the Pacific run date of today', async () => {
    const r = await call();
    expect(r.body.run_date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(listMock).toHaveBeenCalledWith(r.body.run_date);
  });

  it('is a 404 and reads nothing when the kill switch is exactly "false"', async () => {
    process.env.DAILY_FRITZ_TODAY_TOTALS_ENABLED = 'false';
    const r = await call();
    expect(r.status).toBe(404);
    expect(listMock).not.toHaveBeenCalled();
    process.env.DAILY_FRITZ_TODAY_TOTALS_ENABLED = '0';
    expect((await call()).status).toBe(200);
  });

  it('answers a store failure with a short error body and no-store', async () => {
    listMock.mockReset().mockRejectedValue(new Error('db down: secret detail'));
    const r = await call();
    expect(r.status).toBe(500);
    expect(Object.keys(r.body)).toEqual(['error']);
    expect(JSON.stringify(r.body)).not.toContain('secret detail');
    expect(r.headers['Cache-Control']).toBe('no-store');
  });
});
