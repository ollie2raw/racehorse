import { afterEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  process.env.SUPABASE_URL ||= 'https://stub.supabase.co';
  process.env.SUPABASE_SERVICE_KEY ||= 'stub-service-key';
});

import { registerGhostRoutes } from './ghost';

type Handler = (req: any, res: any) => unknown | Promise<unknown>;
const ME = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';

function harness(opts: { authUser: string | null; ranked?: number | Error; daily?: number | Error }) {
  const routes = new Map<string, Handler>();
  const app = { get: (p: string, h: Handler) => routes.set(`GET ${p}`, h), post: (p: string, h: Handler) => routes.set(`POST ${p}`, h) };
  const supabaseCalls: string[] = [];
  const supabaseFetch = vi.fn(async (path: string, init?: RequestInit) => {
    supabaseCalls.push(`${init?.method ?? 'GET'} ${decodeURIComponent(path)}`);
    if (opts.ranked instanceof Error) throw opts.ranked;
    return [{ ranked_games_played: opts.ranked ?? 0 }];
  });
  const countVerifiedDailyFritzSetDays = vi.fn(async (_u: string, _l?: number) => {
    if (opts.daily instanceof Error) throw opts.daily;
    return opts.daily ?? 0;
  });
  registerGhostRoutes(app as never, {
    getAuthenticatedUserId: async () => opts.authUser,
    supabaseFetch,
    countVerifiedDailyFritzSetDays,
  } as never);
  const call = async (query: Record<string, string> = {}, params: Record<string, string> = {}) => {
    let status = 200;
    let body: any;
    const headers: Record<string, string> = {};
    const res = { status(c: number) { status = c; return res; }, json(v: unknown) { body = v; return res; }, setHeader(k: string, v: string) { headers[k] = v; return res; }, set(k: string, v: string) { headers[k] = v; return res; } };
    await routes.get('GET /api/ghost/unlock-progress')!({ params, headers: {}, query, body: {} }, res);
    return { status, body, headers };
  };
  return { call, supabaseCalls, countVerifiedDailyFritzSetDays };
}

describe('GET /api/ghost/unlock-progress', () => {
  afterEach(() => { delete process.env.GHOST_UNLOCK_DAILY_FRITZ; });

  it('requires sign-in', async () => {
    const h = harness({ authUser: null });
    expect((await h.call()).status).toBe(401);
    expect(h.supabaseCalls).toEqual([]);
  });

  it('flag off (default): same count as today, daily null, Daily store untouched', async () => {
    const h = harness({ authUser: ME, ranked: 2, daily: 5 });
    const { status, body } = await h.call();
    expect(status).toBe(200);
    expect(body).toEqual({ ok: true, counted: 2, threshold: 5, dailyCounted: false, sources: { ranked: 2, daily: null } });
    expect(h.countVerifiedDailyFritzSetDays).not.toHaveBeenCalled();
  });

  it('flag on: ranked 3 plus Daily 2 is 5', async () => {
    process.env.GHOST_UNLOCK_DAILY_FRITZ = 'true';
    const h = harness({ authUser: ME, ranked: 3, daily: 2 });
    const { body } = await h.call();
    expect(body).toMatchObject({ counted: 5, sources: { ranked: 3, daily: 2 }, dailyCounted: true });
  });

  it('flag on and the Daily read fails: ranked count and dailyCounted false', async () => {
    process.env.GHOST_UNLOCK_DAILY_FRITZ = 'true';
    const h = harness({ authUser: ME, ranked: 1, daily: new Error('boom') });
    const { status, body } = await h.call();
    expect(status).toBe(200);
    expect(body).toMatchObject({ counted: 1, dailyCounted: false });
  });

  it('never returns another user\'s data: a userId in the query or params is ignored and no user id is in the response', async () => {
    process.env.GHOST_UNLOCK_DAILY_FRITZ = 'true';
    const h = harness({ authUser: ME, ranked: 1, daily: 1 });
    const { body } = await h.call({ userId: OTHER, user_id: OTHER }, { userId: OTHER });
    expect(h.countVerifiedDailyFritzSetDays).toHaveBeenCalledWith(ME, expect.any(Number));
    expect(h.supabaseCalls.every((c) => c.includes(ME) && !c.includes(OTHER))).toBe(true);
    expect(JSON.stringify(body)).not.toMatch(new RegExp(`${ME}|${OTHER}`));
  });

  it('is a pure read and is not publicly cacheable', async () => {
    const h = harness({ authUser: ME, ranked: 1 });
    const { headers } = await h.call();
    expect(h.supabaseCalls.every((c) => c.startsWith('GET '))).toBe(true);
    expect(JSON.stringify(headers).toLowerCase()).toMatch(/no-store|private/);
    expect(JSON.stringify(headers).toLowerCase()).not.toMatch(/public/);
  });

  it('a ranked read failure answers an error, not a count', async () => {
    const h = harness({ authUser: ME, ranked: new Error('down') });
    expect((await h.call()).status).toBeGreaterThanOrEqual(500);
  });
});
