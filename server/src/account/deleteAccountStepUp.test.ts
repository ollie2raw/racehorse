import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { supabaseFetchMock, requireAuthMock } = vi.hoisted(() => ({ supabaseFetchMock: vi.fn(), requireAuthMock: vi.fn() }));
const { logWarnMock, logInfoMock, logErrorMock } = vi.hoisted(() => ({ logWarnMock: vi.fn(), logInfoMock: vi.fn(), logErrorMock: vi.fn() }));

vi.mock('../logger', () => ({
  childLogger: () => ({ warn: logWarnMock, info: logInfoMock, error: logErrorMock, debug: vi.fn() }),
}));
vi.mock('../supabaseUtils', async () => {
  const actual = await vi.importActual<typeof import('../supabaseUtils')>('../supabaseUtils');
  return { ...actual, supabaseFetch: supabaseFetchMock };
});
vi.mock('../social/socialAuth', async () => {
  const actual = await vi.importActual<typeof import('../social/socialAuth')>('../social/socialAuth');
  return { ...actual, requireAuth: requireAuthMock };
});

import { registerAccountRoutes, resetAnonymiseUnavailableWarningForTests } from './routes';
import { resetAccountDeleteGuardsForTests } from './deleteGuards';
import type { Router } from 'express';

type Handler = (req: unknown, res: unknown) => unknown | Promise<unknown>;

const USER_ID = '11111111-1111-1111-1111-111111111111';
const USERNAME = 'oliver';
const profileRow = [{ username: USERNAME }];
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

/** A token shaped like a Supabase access token; the route only reads the claims (the signature was verified by requireAuth). */
function makeToken(signedInAtSec: number | null): string {
  const payload: Record<string, unknown> = { sub: USER_ID, iat: signedInAtSec ?? 1 };
  if (signedInAtSec !== null) payload.amr = [{ method: 'password', timestamp: signedInAtSec }];
  const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64(payload)}.sig`;
}

function makeHarness() {
  const routes = new Map<string, Handler>();
  const router = { delete(path: string, handler: Handler) { routes.set(`DELETE ${path}`, handler); } };
  registerAccountRoutes(router as unknown as Router);
  return async function request(token: string | null, body: unknown = { confirm: USERNAME }) {
    const handler = routes.get('DELETE /');
    if (!handler) throw new Error('missing route');
    let status = 200;
    let payload: unknown;
    const headers: Record<string, string> = {};
    const res = {
      status(code: number) { status = code; return res; },
      json(value: unknown) { payload = value; return res; },
      setHeader(name: string, value: string) { headers[name.toLowerCase()] = value; },
    };
    const reqHeaders = token ? { authorization: `Bearer ${token}` } : {};
    await handler({ headers: reqHeaders, params: {}, query: {}, body, method: 'DELETE', path: '/' }, res);
    return { status, body: payload as Record<string, unknown>, headers };
  };
}

// Far-future fixed clock: nothing here depends on the wall clock.
const FIXED_NOW_MS = Date.UTC(2041, 5, 1, 12, 0, 0);
const nowSec = () => Math.floor(Date.now() / 1000);
const deletedViaAuthApi = () => supabaseFetchMock.mock.calls.some(([url]) => String(url).includes('/auth/v1/admin/users/'));

describe('DELETE /api/account step-up, rate limit, idempotency and audit', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(FIXED_NOW_MS);
    supabaseFetchMock.mockReset();
    requireAuthMock.mockReset();
    requireAuthMock.mockResolvedValue(USER_ID);
    supabaseFetchMock.mockImplementation(async (url: string) => (String(url).includes('/rest/v1/profiles?') ? profileRow : {}));
    delete process.env.ACCOUNT_DELETE_REAUTH_MODE;
    delete process.env.ACCOUNT_DELETE_REAUTH_MAX_AGE_MIN;
    logWarnMock.mockReset();
    logInfoMock.mockReset();
    logErrorMock.mockReset();
    resetAnonymiseUnavailableWarningForTests();
    resetAccountDeleteGuardsForTests();
  });
  afterEach(() => {
    vi.useRealTimers();
    delete process.env.ACCOUNT_DELETE_REAUTH_MODE;
    delete process.env.ACCOUNT_DELETE_REAUTH_MAX_AGE_MIN;
  });

  describe('recent sign-in (enforce)', () => {
    beforeEach(() => { process.env.ACCOUNT_DELETE_REAUTH_MODE = 'enforce'; });

    it('refuses a session whose sign-in is older than the window and deletes nothing', async () => {
      const request = makeHarness();
      const response = await request(makeToken(nowSec() - 3 * 3600));
      expect(response.status).toBe(403);
      expect(response.body).toEqual({ error: 'reauth_required' });
      expect(deletedViaAuthApi()).toBe(false);
    });

    it('refuses a token that carries no sign-in time (fails closed)', async () => {
      const request = makeHarness();
      const response = await request(makeToken(null));
      expect(response.status).toBe(403);
      expect(deletedViaAuthApi()).toBe(false);
    });

    it('accepts a session that signed in inside the window', async () => {
      const request = makeHarness();
      const response = await request(makeToken(nowSec() - 60));
      expect(response.status).toBe(200);
      expect(deletedViaAuthApi()).toBe(true);
    });

    it('honours a configured window', async () => {
      process.env.ACCOUNT_DELETE_REAUTH_MAX_AGE_MIN = '1';
      const request = makeHarness();
      const response = await request(makeToken(nowSec() - 5 * 60));
      expect(response.status).toBe(403);
    });
  });

  describe('recent sign-in (observe, the default)', () => {
    it('still deletes with a stale session, and logs that enforcement would have refused it', async () => {
      const request = makeHarness();
      const response = await request(makeToken(nowSec() - 3 * 3600));
      expect(response.status).toBe(200);
      expect(deletedViaAuthApi()).toBe(true);
      const lines = logWarnMock.mock.calls.map((c) => JSON.stringify(c));
      expect(lines.some((l) => l.includes('account_delete_reauth_would_refuse'))).toBe(true);
    });
  });

  describe('off', () => {
    it('does no sign-in check and no throttle, and logs no reauth line', async () => {
      process.env.ACCOUNT_DELETE_REAUTH_MODE = 'off';
      const request = makeHarness();
      const response = await request(makeToken(nowSec() - 3 * 3600));
      expect(response.status).toBe(200);
      expect(logWarnMock.mock.calls.map((c) => JSON.stringify(c)).some((l) => l.includes('reauth'))).toBe(false);
    });
  });

  describe('rate limit (enforce only)', () => {
    it('enforce: 429 with Retry-After after 5 attempts by one user', async () => {
      process.env.ACCOUNT_DELETE_REAUTH_MODE = 'enforce';
      const request = makeHarness();
      const token = makeToken(nowSec());
      for (let i = 0; i < 5; i += 1) expect((await request(token, { confirm: 'nope' })).status).toBe(400);
      const limited = await request(token, { confirm: 'nope' });
      expect(limited.status).toBe(429);
      expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
      expect(deletedViaAuthApi()).toBe(false);
    });

    it.each(['observe', 'off'])('%s: no throttle, the sixth wrong confirmation is still a 400', async (mode) => {
      process.env.ACCOUNT_DELETE_REAUTH_MODE = mode;
      const request = makeHarness();
      const token = makeToken(nowSec());
      for (let i = 0; i < 6; i += 1) expect((await request(token, { confirm: 'nope' })).status).toBe(400);
    });
  });

  describe('idempotency', () => {
    it('answers a repeat after a successful deletion with ok, without deleting twice', async () => {
      const request = makeHarness();
      const token = makeToken(nowSec());
      const first = await request(token);
      await flush();
      expect(first.status).toBe(200);
      const authDeletes = () => supabaseFetchMock.mock.calls.filter(([url]) => String(url).includes('/auth/v1/admin/users/')).length;
      expect(authDeletes()).toBe(1);
      // The profile is gone now, as it would be after the cascade.
      supabaseFetchMock.mockImplementation(async (url: string) => (String(url).includes('/rest/v1/profiles?') ? [] : {}));
      const second = await request(token);
      expect(second.status).toBe(200);
      expect(second.body).toEqual({ ok: true, alreadyDeleted: true });
      expect(authDeletes()).toBe(1);
    });

    it('refuses a second request that arrives while the first is still deleting', async () => {
      let release: () => void = () => undefined;
      const gate = new Promise<void>((resolve) => { release = resolve; });
      supabaseFetchMock.mockImplementation(async (url: string) => {
        if (String(url).includes('/rest/v1/profiles?')) return profileRow;
        if (String(url).includes('/auth/v1/admin/users/')) await gate;
        return {};
      });
      const request = makeHarness();
      const token = makeToken(nowSec());
      const first = request(token);
      await flush();
      const second = await request(token);
      expect(second.status).toBe(409);
      release();
      expect((await first).status).toBe(200);
    });
  });

  describe('audit line', () => {
    it('records the outcome and carries neither the user id nor the username', async () => {
      const request = makeHarness();
      await request(makeToken(nowSec()));
      await flush();
      const everything = JSON.stringify([...logInfoMock.mock.calls, ...logWarnMock.mock.calls, ...logErrorMock.mock.calls]);
      expect(everything).toContain('account_delete');
      expect(everything).toContain('deleted');
      expect(everything).not.toContain(USER_ID);
      expect(everything.toLowerCase()).not.toContain(USERNAME);
    });

    it('also records a refusal without the user id', async () => {
      process.env.ACCOUNT_DELETE_REAUTH_MODE = 'enforce';
      const request = makeHarness();
      await request(makeToken(nowSec() - 3 * 3600));
      const everything = JSON.stringify([...logInfoMock.mock.calls, ...logWarnMock.mock.calls]);
      expect(everything).toContain('reauth_required');
      expect(everything).not.toContain(USER_ID);
    });
  });
});
