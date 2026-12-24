/**
 * L5 item A: every destructive operator route runs through the shared admin gate. With step-up enforced, the operator secret alone does
 * not reach the handler's work; a bearer token never substitutes for the secret.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Application } from 'express';
import { registerDailyFritzRoutes } from './dailyFritz';
import { registerRankingRoutes } from './ranking';
import { registerBotMatchesRoutes } from './botMatches';
import { isAdminSecret } from '../../platform/auth/adminSecret';

type Handler = (req: unknown, res: unknown) => unknown | Promise<unknown>;

function appHarness() {
  const routes = new Map<string, Handler>();
  const app = {
    get: (p: string, h: Handler) => routes.set(`GET ${p}`, h),
    post: (p: string, h: Handler) => routes.set(`POST ${p}`, h),
    delete: (p: string, h: Handler) => routes.set(`DELETE ${p}`, h),
    put: (p: string, h: Handler) => routes.set(`PUT ${p}`, h),
  } as unknown as Application;
  const call = async (key: string, headers: Record<string, string>, body: Record<string, unknown> = {}, params: Record<string, string> = {}) => {
    let status = 200;
    let payload: unknown;
    const res = {
      status(c: number) { status = c; return res; },
      json(v: unknown) { payload = v; return res; },
      setHeader() { return res; },
    };
    await routes.get(key)!({ headers, params, query: {}, body, get: (n: string) => headers[n.toLowerCase()] }, res);
    return { status, payload };
  };
  return { app, call };
}

const SECRET = 'the-admin-secret';
const deps = new Proxy({ isAdminSecret }, { get: (t, k) => (k in t ? (t as never)[k] : vi.fn()) }) as never;

describe('destructive admin routes require the step-up token when it is enforced', () => {
  beforeEach(() => {
    process.env.ADMIN_SECRET = SECRET;
    process.env.ADMIN_STEPUP_SECRET = 'step-up-secret-0123456789abcdef0123';
    process.env.ADMIN_STEPUP_MODE = 'enforce';
  });
  afterEach(() => { delete process.env.ADMIN_SECRET; delete process.env.ADMIN_STEPUP_SECRET; delete process.env.ADMIN_STEPUP_MODE; });

  it.each([
    ['POST /api/daily-fritz/generate'],
    ['POST /api/daily-fritz/invalidate'],
    ['POST /api/daily-fritz/reset-attempt'],
  ])('%s answers 403 confirmation_required to the secret alone', async (key) => {
    const { app, call } = appHarness();
    registerDailyFritzRoutes(app);
    const r = await call(key, { 'x-admin-secret': SECRET }, { run_date: '2031-01-01', user_id: 'u', fritz_tier: 'elite', deal_size: 7, winning_score: 100 });
    expect(r.status).toBe(403);
    expect(r.payload).toEqual({ error: 'confirmation_required' });
  });

  it('POST /api/ranking/process/:userId answers 403 confirmation_required to the secret alone', async () => {
    const { app, call } = appHarness();
    registerRankingRoutes(app, deps);
    const r = await call('POST /api/ranking/process/:userId', { 'x-admin-secret': SECRET }, {}, { userId: 'u1' });
    expect(r.status).toBe(403);
    expect(r.payload).toEqual({ error: 'confirmation_required' });
  });

  it('POST /bot-matches/cleanup-stale answers 403 confirmation_required to the secret alone', async () => {
    const { app, call } = appHarness();
    registerBotMatchesRoutes(app, deps);
    const r = await call('POST /bot-matches/cleanup-stale', { 'x-admin-secret': SECRET });
    expect(r.status).toBe(403);
    expect(r.payload).toEqual({ error: 'confirmation_required' });
  });

  it('a user bearer token never opens a destructive admin route', async () => {
    const { app, call } = appHarness();
    registerBotMatchesRoutes(app, deps);
    const r = await call('POST /bot-matches/cleanup-stale', { authorization: 'Bearer some.user.jwt' });
    expect(r.status).toBe(401);
  });
});
