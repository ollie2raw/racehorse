import { afterEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  process.env.SUPABASE_URL ||= 'https://stub.supabase.co';
  process.env.SUPABASE_SERVICE_KEY ||= 'stub-service-key';
});

import { registerGhostRoutes } from './ghost';

type Handler = (req: any, res: any) => unknown | Promise<unknown>;

const USER_ID = '11111111-1111-4111-8111-111111111111';

function harness() {
  const routes = new Map<string, Handler>();
  const app = { get: (p: string, h: Handler) => routes.set(`GET ${p}`, h), post: (p: string, h: Handler) => routes.set(`POST ${p}`, h) };
  registerGhostRoutes(app as never, { supabaseFetch: vi.fn() } as never);
  return async (path: string, params: Record<string, string>) => {
    let status = 200;
    let body: unknown;
    const res = { status(c: number) { status = c; return res; }, json(v: unknown) { body = v; return res; }, setHeader() { return res; }, set() { return res; } };
    await routes.get(`GET ${path}`)!({ params, headers: {}, query: {}, body: {} }, res);
    return { status, body };
  };
}

/** A database with no ghost profile row and no games for anyone; records every call. */
function stubEmptyDatabase() {
  const calls: Array<{ method: string; path: string }> = [];
  vi.stubGlobal('fetch', vi.fn(async (url: URL | string, init?: RequestInit) => {
    calls.push({ method: String(init?.method ?? 'GET').toUpperCase(), path: decodeURIComponent(String(url)) });
    return { ok: true, status: 200, json: async () => [], text: async () => '[]' } as unknown as Response;
  }));
  return calls;
}

describe('GET /api/ghost/profile/:userId', () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each(['not-a-uuid', 'guest_mabc123_x7y8z9q0', `${USER_ID}&select=*`])('answers 400 for %j without touching the database', async (id) => {
    const calls = stubEmptyDatabase();
    const { status } = await harness()('/api/ghost/profile/:userId', { userId: id });
    expect(status).toBe(400);
    expect(calls).toEqual([]);
  });

  it('is a pure read: a valid id with no stored profile creates nothing', async () => {
    const calls = stubEmptyDatabase();
    const { status, body } = await harness()('/api/ghost/profile/:userId', { userId: USER_ID });
    expect(status).toBe(200);
    expect((body as { summary: { gamesPlayed: number } }).summary.gamesPlayed).toBe(0);
    expect(calls.filter((c) => c.method !== 'GET')).toEqual([]);
  });

  it('answers 404, not 500, for a username that does not exist', async () => {
    stubEmptyDatabase();
    const { status } = await harness()('/api/ghost/profile-by-username/:username', { username: 'nobody_here' });
    expect(status).toBe(404);
  });
});
