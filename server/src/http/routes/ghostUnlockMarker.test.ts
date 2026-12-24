import { afterEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  process.env.SUPABASE_URL ||= 'https://stub.supabase.co';
  process.env.SUPABASE_SERVICE_KEY ||= 'stub-service-key';
});

import { registerGhostRoutes } from './ghost';
import { createGhostUnlockMarkerStore } from '../../ghost/unlockMarkerStore';

type Handler = (req: any, res: any) => unknown | Promise<unknown>;
const ME = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';

type Row = { ranked_games_played: number; ghost_unlocked_at: string | null };

/** In-memory profiles table that honours the `ghost_unlocked_at=is.null` PATCH filter, like PostgREST. No real Supabase. */
function harness(opts: { rows?: Record<string, Row>; columnExists?: boolean; patchFails?: boolean; daily?: number }) {
  const rows: Record<string, Row> = opts.rows ?? { [ME]: { ranked_games_played: 0, ghost_unlocked_at: null }, [OTHER]: { ranked_games_played: 0, ghost_unlocked_at: null } };
  const columnExists = opts.columnExists ?? true;
  const calls: string[] = [];
  const supabaseFetch = vi.fn(async (rawPath: string, init?: RequestInit) => {
    const path = decodeURIComponent(rawPath);
    const method = init?.method ?? 'GET';
    calls.push(`${method} ${path}`);
    const id = /id=eq\.([0-9a-f-]+)/.exec(path)?.[1] as string;
    const touchesMarker = path.includes('ghost_unlocked_at') || (method === 'PATCH');
    if (touchesMarker && !columnExists) {
      throw new Error(method === 'GET'
        ? 'Supabase request failed: 400 {"code":"42703","message":"column profiles.ghost_unlocked_at does not exist"}'
        : 'Supabase request failed: 400 {"code":"PGRST204","message":"Could not find the \'ghost_unlocked_at\' column of \'profiles\' in the schema cache"}');
    }
    if (method === 'PATCH') {
      if (opts.patchFails) throw new Error('Supabase request failed: 503 down');
      const row = rows[id];
      if (row && path.includes('ghost_unlocked_at=is.null') && row.ghost_unlocked_at === null) {
        row.ghost_unlocked_at = (JSON.parse(String(init?.body)) as { ghost_unlocked_at: string }).ghost_unlocked_at;
      }
      return [];
    }
    const row = rows[id];
    if (path.includes('select=ghost_unlocked_at')) return [{ ghost_unlocked_at: row?.ghost_unlocked_at ?? null }];
    return [{ ranked_games_played: row?.ranked_games_played ?? 0 }];
  });
  const routes = new Map<string, Handler>();
  const app = { get: (p: string, h: Handler) => routes.set(`GET ${p}`, h), post: (p: string, h: Handler) => routes.set(`POST ${p}`, h) };
  registerGhostRoutes(app as never, {
    getAuthenticatedUserId: async () => ME,
    supabaseFetch,
    countVerifiedDailyFritzSetDays: vi.fn(async () => opts.daily ?? 0),
  } as never);
  const call = async () => {
    let status = 200;
    let body: any;
    const res = { status(c: number) { status = c; return res; }, json(v: unknown) { body = v; return res; }, setHeader() { return res; }, set() { return res; } };
    await routes.get('GET /api/ghost/unlock-progress')!({ params: {}, headers: {}, query: {}, body: {} }, res);
    return { status, body };
  };
  return { call, rows, calls };
}

describe('ghost unlock grandfather marker (profiles.ghost_unlocked_at)', () => {
  afterEach(() => { delete process.env.GHOST_UNLOCK_DAILY_FRITZ; vi.restoreAllMocks(); });

  it('flag off: never reads or writes the marker, even at 5 ranked games', async () => {
    const h = harness({ rows: { [ME]: { ranked_games_played: 5, ghost_unlocked_at: null } } });
    const { body } = await h.call();
    expect(body).toEqual({ ok: true, counted: 5, threshold: 5, dailyCounted: false, sources: { ranked: 5, daily: null } });
    expect(h.calls.some((c) => c.includes('ghost_unlocked_at') || c.startsWith('PATCH'))).toBe(false);
    expect(h.rows[ME].ghost_unlocked_at).toBeNull();
  });

  it('flag on: reaching the threshold writes the marker once, for the caller only', async () => {
    process.env.GHOST_UNLOCK_DAILY_FRITZ = 'true';
    const h = harness({ rows: { [ME]: { ranked_games_played: 3, ghost_unlocked_at: null }, [OTHER]: { ranked_games_played: 9, ghost_unlocked_at: null } }, daily: 2 });
    const { body } = await h.call();
    expect(body).toMatchObject({ counted: 5, unlocked: true });
    expect(h.rows[ME].ghost_unlocked_at).toEqual(expect.any(String));
    expect(h.rows[OTHER].ghost_unlocked_at).toBeNull();
    expect(h.calls.filter((c) => c.startsWith('PATCH'))).toHaveLength(1);
    expect(h.calls.filter((c) => c.startsWith('PATCH')).every((c) => c.includes(ME) && !c.includes(OTHER))).toBe(true);
  });

  it('flag on: below the threshold writes nothing and is not unlocked', async () => {
    process.env.GHOST_UNLOCK_DAILY_FRITZ = 'true';
    const h = harness({ rows: { [ME]: { ranked_games_played: 1, ghost_unlocked_at: null } }, daily: 2 });
    const { body } = await h.call();
    expect(body).toMatchObject({ counted: 3, unlocked: false });
    expect(h.calls.some((c) => c.startsWith('PATCH'))).toBe(false);
  });

  it('grandfathered: a set marker unlocks even when the recomputed count has dropped, and is never overwritten or cleared', async () => {
    process.env.GHOST_UNLOCK_DAILY_FRITZ = 'true';
    const stamp = '2026-12-01T00:00:00.000Z';
    const h = harness({ rows: { [ME]: { ranked_games_played: 0, ghost_unlocked_at: stamp } }, daily: 0 });
    const { body } = await h.call();
    expect(body).toMatchObject({ counted: 5, threshold: 5, unlocked: true });
    expect(h.calls.some((c) => c.startsWith('PATCH'))).toBe(false);
    expect(h.rows[ME].ghost_unlocked_at).toBe(stamp);
  });

  it('flag off after a marker was set: behaves exactly as before the marker existed (kill switch)', async () => {
    const h = harness({ rows: { [ME]: { ranked_games_played: 2, ghost_unlocked_at: '2026-12-01T00:00:00.000Z' } } });
    const { body } = await h.call();
    expect(body).toEqual({ ok: true, counted: 2, threshold: 5, dailyCounted: false, sources: { ranked: 2, daily: null } });
  });

  it('two concurrent requests: one marker value survives, the second write changes nothing', async () => {
    process.env.GHOST_UNLOCK_DAILY_FRITZ = 'true';
    const h = harness({ rows: { [ME]: { ranked_games_played: 5, ghost_unlocked_at: null } } });
    const [a, b] = await Promise.all([h.call(), h.call()]);
    expect(a.body.unlocked).toBe(true);
    expect(b.body.unlocked).toBe(true);
    const first = h.rows[ME].ghost_unlocked_at;
    await h.call();
    expect(h.rows[ME].ghost_unlocked_at).toBe(first);
    expect(h.calls.filter((c) => c.startsWith('PATCH')).every((c) => c.includes('ghost_unlocked_at=is.null'))).toBe(true);
  });

  it('column not created yet (migration unapplied): degrades to the current behaviour with no 500, no logging', async () => {
    process.env.GHOST_UNLOCK_DAILY_FRITZ = 'true';
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const h = harness({ rows: { [ME]: { ranked_games_played: 5, ghost_unlocked_at: null } }, columnExists: false });
    const { status, body } = await h.call();
    expect(status).toBe(200);
    expect(body).toMatchObject({ ok: true, counted: 5, threshold: 5, unlocked: true });
    const low = harness({ rows: { [ME]: { ranked_games_played: 2, ghost_unlocked_at: null } }, columnExists: false, daily: 1 });
    expect((await low.call()).body).toMatchObject({ counted: 3, unlocked: false });
    expect(err).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
  });

  it('a failing marker write is swallowed: the answer is still a normal 200', async () => {
    process.env.GHOST_UNLOCK_DAILY_FRITZ = 'true';
    const h = harness({ rows: { [ME]: { ranked_games_played: 5, ghost_unlocked_at: null } }, patchFails: true });
    const { status, body } = await h.call();
    expect(status).toBe(200);
    expect(body).toMatchObject({ counted: 5, unlocked: true });
  });

  it('never leaks another user\'s data or marker', async () => {
    process.env.GHOST_UNLOCK_DAILY_FRITZ = 'true';
    const h = harness({ rows: { [ME]: { ranked_games_played: 5, ghost_unlocked_at: null }, [OTHER]: { ranked_games_played: 5, ghost_unlocked_at: '2026-12-01T00:00:00.000Z' } } });
    const { body } = await h.call();
    expect(JSON.stringify(body)).not.toMatch(new RegExp(`${ME}|${OTHER}|2026-12-01`));
    expect(h.calls.every((c) => !c.includes(OTHER))).toBe(true);
  });

  it('a non-missing-column write failure warns once, at most once per 10 minutes, with no error body or user id', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2099-01-01T00:00:00Z'));
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const store = createGhostUnlockMarkerStore(async () => { throw new Error(`Supabase request failed: 503 secret-body ${ME}`); });
      await store.setOnce(ME);
      await store.setOnce(ME);
      expect(warn).toHaveBeenCalledTimes(1);
      vi.setSystemTime(new Date('2099-01-01T00:09:00Z'));
      await store.setOnce(ME);
      expect(warn).toHaveBeenCalledTimes(1);
      vi.setSystemTime(new Date('2099-01-01T00:10:01Z'));
      await store.setOnce(ME);
      expect(warn).toHaveBeenCalledTimes(2);
      const logged = JSON.stringify(warn.mock.calls);
      expect(logged).not.toMatch(new RegExp(`secret-body|${ME}|503`));
    } finally {
      vi.useRealTimers();
    }
  });
});
