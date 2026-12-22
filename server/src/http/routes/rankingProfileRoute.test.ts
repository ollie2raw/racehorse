import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Application } from 'express';
import { registerRankingRoutes, type RankingRouteDeps } from './ranking';

type Handler = (req: unknown, res: unknown) => unknown | Promise<unknown>;

const USER_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_ID = '22222222-2222-4222-8222-222222222222';

function makeHarness(overrides: Partial<RankingRouteDeps> = {}) {
  const routes = new Map<string, Handler>();
  const app = {
    get(path: string, handler: Handler) { routes.set(`GET ${path}`, handler); },
    post(path: string, handler: Handler) { routes.set(`POST ${path}`, handler); },
  };
  const supabaseFetch = vi.fn();
  const getAuthenticatedUserId = vi.fn().mockResolvedValue(USER_ID);
  const deps: RankingRouteDeps = {
    supabaseFetch: supabaseFetch as unknown as RankingRouteDeps['supabaseFetch'],
    getAuthenticatedUserId,
    isAdminSecret: () => false,
    getLeaderboard: async () => [],
    processRatingPeriod: async () => null,
    computeOnlineCurrentWinStreak: () => 3,
    isFritzId: () => false,
    DEFAULT_RATING: 1500,
    DEFAULT_RD: 350,
    ...overrides,
  };
  registerRankingRoutes(app as unknown as Application, deps);

  async function request(route: string, userId: string, extra: Record<string, unknown> = {}) {
    const handler = routes.get(`GET ${route}`);
    if (!handler) throw new Error(`Missing route GET ${route}`);
    let status = 200;
    let payload: unknown;
    const res = {
      status(code: number) { status = code; return res; },
      json(value: unknown) { payload = value; return res; },
      setHeader() { return res; },
      set() { return res; },
    };
    await handler({ headers: {}, params: { userId }, query: {}, body: {}, ...extra }, res);
    return { status, body: payload as Record<string, unknown> };
  }

  return { request, supabaseFetch, getAuthenticatedUserId };
}

describe('GET /api/ranking/profile/:userId', () => {
  const route = '/api/ranking/profile/:userId';

  let harness: ReturnType<typeof makeHarness>;
  beforeEach(() => {
    harness = makeHarness();
  });

  it('rejects a guest seat id with 400 and never queries Supabase', async () => {
    const response = await harness.request(route, 'guest_mabc123_x7y8z9q0');

    expect(response.status).toBe(400);
    expect(response.body).not.toHaveProperty('glicko_rating');
    expect(harness.supabaseFetch).not.toHaveBeenCalled();
  });

  it.each(['fritz', 'not-a-uuid', `${USER_ID}&select=*`, `${USER_ID},id.neq.x`])(
    'rejects non-uuid id %j with 400 without querying',
    async (id) => {
      const response = await harness.request(route, id);
      expect(response.status).toBe(400);
      expect(harness.supabaseFetch).not.toHaveBeenCalled();
    },
  );

  it('returns 404 for a well-formed id with no profile row', async () => {
    harness.supabaseFetch.mockResolvedValueOnce([]);

    const response = await harness.request(route, USER_ID);

    expect(response.status).toBe(404);
    expect(harness.supabaseFetch).toHaveBeenCalledTimes(1);
  });

  it('returns the public ranked summary for a registered player', async () => {
    harness.supabaseFetch
      .mockResolvedValueOnce([
        { id: USER_ID, glicko_rating: 1620, glicko_rd: 80, provisional: false, ranked_games_played: 12, peak_rating: 1650 },
      ])
      .mockResolvedValueOnce([{ id: OTHER_ID }, { id: USER_ID }])
      .mockResolvedValueOnce([]);

    const response = await harness.request(route, USER_ID);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      ok: true,
      glicko_rating: 1620,
      glicko_rd: 80,
      provisional: false,
      ranked_games_played: 12,
      peak_rating: 1650,
      rank: 2,
      currentWinStreak: 3,
    });
  });

  it('still reports a genuine upstream failure as 500', async () => {
    harness.supabaseFetch.mockRejectedValueOnce(new Error('upstream down'));

    const response = await harness.request(route, USER_ID);

    expect(response.status).toBe(500);
  });
});

describe('GET /api/ranking/history/:userId', () => {
  const route = '/api/ranking/history/:userId';

  it('rejects a guest seat id with 400 and never queries Supabase', async () => {
    const harness = makeHarness();

    const response = await harness.request(route, 'guest_mabc123_x7y8z9q0');

    expect(response.status).toBe(400);
    expect(harness.supabaseFetch).not.toHaveBeenCalled();
  });

  it('still requires authentication for a registered player id', async () => {
    const harness = makeHarness();
    harness.getAuthenticatedUserId.mockResolvedValueOnce(null);

    const response = await harness.request(route, USER_ID);

    expect(response.status).toBe(401);
    expect(harness.supabaseFetch).not.toHaveBeenCalled();
  });

  it("forbids reading another registered player's ranked history (IDOR) without touching the database", async () => {
    const harness = makeHarness();

    const response = await harness.request(route, OTHER_ID);

    expect(response.status).toBe(403);
    expect(harness.supabaseFetch).not.toHaveBeenCalled();
  });

  it("serves the caller's own history", async () => {
    const harness = makeHarness();
    harness.supabaseFetch.mockResolvedValueOnce([{ id: USER_ID, glicko_rating: 1600 }]).mockResolvedValueOnce([]);

    const response = await harness.request(route, USER_ID);

    expect(response.status).toBe(200);
    expect(response.body.currentRating).toBe(1600);
  });

  it('A reads A, B reads B, A cannot read B and B cannot read A (token identity decides, path id must match)', async () => {
    for (const [self, other] of [[USER_ID, OTHER_ID], [OTHER_ID, USER_ID]]) {
      const own = makeHarness();
      own.getAuthenticatedUserId.mockResolvedValue(self);
      own.supabaseFetch.mockResolvedValueOnce([{ id: self, glicko_rating: 1500 }]).mockResolvedValueOnce([]);
      expect((await own.request(route, self)).status).toBe(200);

      const cross = makeHarness();
      cross.getAuthenticatedUserId.mockResolvedValue(self);
      const denied = await cross.request(route, other);
      expect(denied.status).toBe(403);
      expect(cross.supabaseFetch).not.toHaveBeenCalled();
      // non-leaky: identical shape whether or not the other player exists, and no data fields
      expect(denied.body).toEqual({ error: 'Forbidden' });
    }
  });

  it('anonymous callers get 401 with no data for any registered id', async () => {
    for (const id of [USER_ID, OTHER_ID]) {
      const harness = makeHarness();
      harness.getAuthenticatedUserId.mockResolvedValue(null);
      const response = await harness.request(route, id);
      expect(response.status).toBe(401);
      expect(response.body).toEqual({ error: 'Unauthorized' });
      expect(harness.supabaseFetch).not.toHaveBeenCalled();
    }
  });

  it('a userId supplied in the query or body cannot override the token identity', async () => {
    const harness = makeHarness();
    harness.getAuthenticatedUserId.mockResolvedValue(USER_ID);
    const response = await harness.request(route, OTHER_ID, { query: { userId: USER_ID }, body: { userId: USER_ID, user_id: USER_ID } });
    expect(response.status).toBe(403);
    expect(harness.supabaseFetch).not.toHaveBeenCalled();
  });
});

describe('GET /api/ranking/profile/:userId: bounded reads', () => {
  const route = '/api/ranking/profile/:userId';
  const row = { id: USER_ID, glicko_rating: 1620, glicko_rd: 80, provisional: false, ranked_games_played: 12, peak_rating: 1650 };

  function wire(harness: ReturnType<typeof makeHarness>) {
    harness.supabaseFetch.mockImplementation(async (path: string) => {
      if (path.startsWith('/rest/v1/profiles?id=eq.')) return [row];
      if (path.startsWith('/rest/v1/profiles?')) return [{ id: OTHER_ID }, { id: USER_ID }];
      return [];
    });
  }

  it('asks only for ids when it ranks the player, and for a bounded match list', async () => {
    const harness = makeHarness();
    wire(harness);
    await harness.request(route, USER_ID);
    const paths = harness.supabaseFetch.mock.calls.map(([p]) => String(p));
    expect(paths.find((p) => p.includes('provisional=eq.false'))).toContain('select=id');
    expect(paths.find((p) => p.startsWith('/rest/v1/matches?'))).toMatch(/limit=\d+/);
  });

  it('reuses one ranking read between callers within the cache window, and reads every time when switched off', async () => {
    const harness = makeHarness();
    wire(harness);
    await harness.request(route, USER_ID);
    await harness.request(route, USER_ID);
    const rankReads = () => harness.supabaseFetch.mock.calls.filter(([p]) => String(p).includes('provisional=eq.false')).length;
    expect(rankReads()).toBe(1);

    process.env.RANKING_PROFILE_RANK_CACHE = 'false';
    try {
      const off = makeHarness();
      wire(off);
      await off.request(route, USER_ID);
      await off.request(route, USER_ID);
      expect(off.supabaseFetch.mock.calls.filter(([p]) => String(p).includes('provisional=eq.false')).length).toBe(2);
    } finally {
      delete process.env.RANKING_PROFILE_RANK_CACHE;
    }
  });
});
