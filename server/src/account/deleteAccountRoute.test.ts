import { beforeEach, describe, expect, it, vi } from 'vitest';

const { supabaseFetchMock, requireAuthMock } = vi.hoisted(() => ({
  supabaseFetchMock: vi.fn(),
  requireAuthMock: vi.fn(),
}));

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

function makeHarness() {
  const routes = new Map<string, Handler>();
  const router = {
    get(path: string, handler: Handler) { routes.set(`GET ${path}`, handler); },
    post(path: string, handler: Handler) { routes.set(`POST ${path}`, handler); },
    delete(path: string, handler: Handler) { routes.set(`DELETE ${path}`, handler); },
  };
  registerAccountRoutes(router as unknown as Router);

  return async function request(method: 'DELETE', path: string, body: unknown = {}) {
    const handler = routes.get(`${method} ${path}`);
    if (!handler) throw new Error(`Missing route ${method} ${path}`);
    let status = 200;
    let payload: unknown;
    const res = {
      status(code: number) { status = code; return res; },
      json(value: unknown) { payload = value; return res; },
    };
    await handler({ headers: {}, params: {}, query: {}, body, method, path }, res);
    return { status, body: payload as Record<string, unknown> };
  };
}

const USER_ID = '11111111-1111-1111-1111-111111111111';

/** Lets the fire-and-forget second pass (which runs after the response) settle. */
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

/** The profile lookup the route does before it will accept the confirmation. */
const profileRow = [{ username: 'oliver' }];

describe('DELETE /api/account', () => {
  beforeEach(() => {
    supabaseFetchMock.mockReset();
    requireAuthMock.mockReset();
    requireAuthMock.mockResolvedValue(USER_ID);
    delete process.env.ANONYMISE_ON_ACCOUNT_DELETE;
    logWarnMock.mockReset();
    logInfoMock.mockReset();
    logErrorMock.mockReset();
    resetAnonymiseUnavailableWarningForTests();
    resetAccountDeleteGuardsForTests();
    process.env.ACCOUNT_DELETE_REAUTH_MODE = 'off';
  });

  it('refuses an unauthenticated caller and deletes nothing', async () => {
    // requireAuth has already written 401 to the response by the time it
    // resolves null; the route's job is to stop.
    requireAuthMock.mockResolvedValue(null);
    const request = makeHarness();

    await request('DELETE', '/', { confirm: 'oliver' });

    expect(supabaseFetchMock).not.toHaveBeenCalled();
  });

  it('deletes the auth user when the typed handle matches', async () => {
    supabaseFetchMock.mockResolvedValueOnce(profileRow).mockResolvedValueOnce({}).mockResolvedValueOnce(undefined);
    const request = makeHarness();

    const response = await request('DELETE', '/', { confirm: 'oliver' });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ ok: true });
    // Deleting the auth user is what cascades; deleting the profile row alone
    // would leave a sign-in-able account with no profile.
    expect(supabaseFetchMock).toHaveBeenCalledWith(
      `/auth/v1/admin/users/${USER_ID}`,
      expect.objectContaining({ method: 'DELETE' }),
    );
  });

  it('accepts the handle however the user cased or padded it', async () => {
    supabaseFetchMock.mockResolvedValueOnce(profileRow).mockResolvedValueOnce({}).mockResolvedValueOnce(undefined);
    const request = makeHarness();

    const response = await request('DELETE', '/', { confirm: '  OLIVER ' });

    expect(response.status).toBe(200);
  });

  it('refuses a confirmation that does not match, and deletes nothing', async () => {
    supabaseFetchMock.mockResolvedValueOnce(profileRow);
    const request = makeHarness();

    const response = await request('DELETE', '/', { confirm: 'olivia' });

    expect(response.status).toBe(400);
    expect(supabaseFetchMock).toHaveBeenCalledTimes(1);
    expect(supabaseFetchMock).not.toHaveBeenCalledWith(
      expect.stringContaining('/auth/v1/admin/users/'),
      expect.anything(),
    );
  });

  it('refuses a missing confirmation', async () => {
    supabaseFetchMock.mockResolvedValueOnce(profileRow);
    const request = makeHarness();

    const response = await request('DELETE', '/', {});

    expect(response.status).toBe(400);
    expect(supabaseFetchMock).toHaveBeenCalledTimes(1);
  });

  it('reports a failed delete rather than telling the user it worked', async () => {
    supabaseFetchMock
      .mockResolvedValueOnce(profileRow)
      .mockResolvedValueOnce({})
      .mockRejectedValueOnce(new Error('supabase unavailable'));
    const request = makeHarness();

    const response = await request('DELETE', '/', { confirm: 'oliver' });

    expect(response.status).toBe(500);
    expect(response.body.ok).toBeUndefined();
  });

  it('404s when the account has no profile row to confirm against', async () => {
    supabaseFetchMock.mockResolvedValueOnce([]);
    const request = makeHarness();

    const response = await request('DELETE', '/', { confirm: 'oliver' });

    expect(response.status).toBe(404);
    expect(supabaseFetchMock).toHaveBeenCalledTimes(1);
  });

  describe('anonymising old match logs (ANONYMISE_ON_ACCOUNT_DELETE)', () => {
    const rpcCalls = () => supabaseFetchMock.mock.calls.filter(([path]) => String(path).includes('/rpc/anonymise_deleted_user'));
    const authDeleteIndex = () => supabaseFetchMock.mock.calls.findIndex(([path]) => String(path).includes('/auth/v1/admin/users/'));
    const rpcIndex = () => supabaseFetchMock.mock.calls.findIndex(([path]) => String(path).includes('/rpc/anonymise_deleted_user'));

    /** Answers by path, so the order of the calls is what the test asserts, not the order of queued answers. */
    function answer(rpc: () => Promise<unknown>) {
      supabaseFetchMock.mockImplementation(async (path: string) => {
        if (path.includes('/rest/v1/profiles')) return profileRow;
        if (path.includes('/rpc/anonymise_deleted_user')) return rpc();
        return undefined;
      });
    }

    it('calls the function with the account id BEFORE deleting the auth user', async () => {
      answer(async () => ({ room_match_logs: 1, mp_authority_events: 0 }));
      const request = makeHarness();

      const response = await request('DELETE', '/', { confirm: 'oliver' });

      expect(response.status).toBe(200);
      expect(rpcCalls()).toHaveLength(2); // before and after the auth delete
      const [path, init] = rpcCalls()[0]!;
      expect(path).toBe('/rest/v1/rpc/anonymise_deleted_user');
      expect(init).toMatchObject({ method: 'POST' });
      expect(JSON.parse((init as { body: string }).body)).toEqual({ p_user_id: USER_ID });
      expect(rpcIndex()).toBeGreaterThan(-1);
      expect(rpcIndex()).toBeLessThan(authDeleteIndex());
    });

    it('still deletes the account when the function is missing or fails, and does not log the id', async () => {
      answer(async () => { throw new Error(`Could not find the function public.anonymise_deleted_user for ${USER_ID} (PGRST202)`); });
      const request = makeHarness();

      const response = await request('DELETE', '/', { confirm: 'oliver' });

      expect(response.status).toBe(200);
      expect(response.body).toEqual({ ok: true });
      await flush();
      expect(authDeleteIndex()).toBeGreaterThan(-1);
      // the failure is logged without the id, the username or the error text (which can echo either)
      expect(logWarnMock).toHaveBeenCalledTimes(3); // first and second pass both failed, plus the one-off "unavailable" hint
      const logged = JSON.stringify(logWarnMock.mock.calls);
      expect(logged).not.toContain(USER_ID);
      expect(logged).not.toContain('oliver');
    });

    it('does not call the function when ANONYMISE_ON_ACCOUNT_DELETE is exactly "false" (behaviour is exactly the old one)', async () => {
      process.env.ANONYMISE_ON_ACCOUNT_DELETE = 'false';
      answer(async () => ({}));
      const request = makeHarness();

      const response = await request('DELETE', '/', { confirm: 'oliver' });

      expect(response.status).toBe(200);
      expect(rpcCalls()).toHaveLength(0);
      expect(supabaseFetchMock).toHaveBeenCalledTimes(2); // profile lookup, auth delete
    });

    it.each(['0', 'FALSE', 'off', '', 'true'])('stays on for %j (only the exact text "false" turns it off)', async (value) => {
      process.env.ANONYMISE_ON_ACCOUNT_DELETE = value;
      answer(async () => ({}));
      const request = makeHarness();

      await request('DELETE', '/', { confirm: 'oliver' });

      expect(rpcCalls()).toHaveLength(2);
    });

    it('does not call the function for a refused confirmation or an unknown account', async () => {
      answer(async () => ({}));
      const request = makeHarness();
      await request('DELETE', '/', { confirm: 'olivia' });
      expect(rpcCalls()).toHaveLength(0);

      supabaseFetchMock.mockReset();
      supabaseFetchMock.mockResolvedValueOnce([]);
      await request('DELETE', '/', { confirm: 'oliver' });
      expect(rpcCalls()).toHaveLength(0);
    });

    it('calls the function twice, in order: anonymise, auth delete, anonymise', async () => {
      answer(async () => ({}));
      const request = makeHarness();

      await request('DELETE', '/', { confirm: 'oliver' });

      const kinds = supabaseFetchMock.mock.calls
        .map(([path]) => String(path))
        .filter((path) => path.includes('/rpc/anonymise_deleted_user') || path.includes('/auth/v1/admin/users/'))
        .map((path) => (path.includes('/rpc/') ? 'anonymise' : 'authDelete'));
      expect(kinds).toEqual(['anonymise', 'authDelete', 'anonymise']);
    });

    it('a save that lands between the first call and the delete is cleaned by the second call, which gets the same id after the delete', async () => {
      answer(async () => ({}));
      const request = makeHarness();

      await request('DELETE', '/', { confirm: 'oliver' });

      const calls = supabaseFetchMock.mock.calls;
      const del = authDeleteIndex();
      const second = calls.findIndex(([path], i) => i > del && String(path).includes('/rpc/anonymise_deleted_user'));
      expect(second).toBeGreaterThan(del);
      expect(JSON.parse((calls[second]![1] as { body: string }).body)).toEqual({ p_user_id: USER_ID });
    });

    it('a failing second call does not change the 200 answer, and nothing it logs names the id', async () => {
      let n = 0;
      answer(async () => { n += 1; if (n === 2) throw new Error(`boom for ${USER_ID} oliver`); return {}; });
      const request = makeHarness();

      const response = await request('DELETE', '/', { confirm: 'oliver' });

      expect(response.status).toBe(200);
      expect(response.body).toEqual({ ok: true });
      await flush();
      expect(logWarnMock).toHaveBeenCalledTimes(1);
      const logged = JSON.stringify(logWarnMock.mock.calls);
      expect(logged).not.toContain(USER_ID);
      expect(logged).not.toContain('oliver');
      expect(logged).not.toContain('boom');
    });

    it('uses a short 3 s timeout for the call before the delete and 10 s for the one after (nobody waits for it)', async () => {
      answer(async () => ({}));
      const request = makeHarness();

      await request('DELETE', '/', { confirm: 'oliver' });

      const [first, second] = rpcCalls();
      expect((first![1] as { timeoutMs: number }).timeoutMs).toBe(3_000);
      expect((second![1] as { timeoutMs: number }).timeoutMs).toBe(10_000);
    });

    it('sends the response BEFORE the second call resolves (the user never waits for it)', async () => {
      let n = 0;
      let release!: () => void;
      const gate = new Promise<void>((resolve) => { release = resolve; });
      answer(async () => { n += 1; if (n === 2) await gate; return {}; });
      const request = makeHarness();

      const response = await request('DELETE', '/', { confirm: 'oliver' }); // would hang if the handler awaited the second call

      expect(response.status).toBe(200);
      expect(response.body).toEqual({ ok: true });
      expect(rpcCalls()).toHaveLength(2); // the second call has started but is still pending
      release();
      await flush();
      expect(logWarnMock).not.toHaveBeenCalled();
    });

    it('a second call that fails after the response was sent is harmless, caught and logged without the id', async () => {
      let n = 0;
      let fail!: (e: Error) => void;
      const gate = new Promise<void>((_, reject) => { fail = reject; });
      answer(async () => { n += 1; if (n === 2) await gate; return {}; });
      const request = makeHarness();

      const response = await request('DELETE', '/', { confirm: 'oliver' });
      expect(response.status).toBe(200);
      fail(new Error(`late failure for ${USER_ID}`));
      await flush();

      expect(logWarnMock).toHaveBeenCalledTimes(1);
      expect(JSON.stringify(logWarnMock.mock.calls)).not.toContain(USER_ID);
      expect(JSON.stringify(logWarnMock.mock.calls)).not.toContain('late failure');
    });

    it('says once per process that the function looks unavailable (404 / unknown function), without any id', async () => {
      answer(async () => { throw new Error(`Supabase request failed: 404 {"message":"Could not find the function public.anonymise_deleted_user"}`); });
      const request = makeHarness();

      await request('DELETE', '/', { confirm: 'oliver' });
      await request('DELETE', '/', { confirm: 'oliver' });
      await flush();

      const hints = logWarnMock.mock.calls.filter(([, msg]) => String(msg).includes('anonymise_deleted_user unavailable (is the migration applied?)'));
      expect(hints).toHaveLength(1);
      expect(JSON.stringify(logWarnMock.mock.calls)).not.toContain(USER_ID);
    });

    it('does not say "unavailable" for an ordinary failure such as a timeout', async () => {
      answer(async () => { throw new Error('Supabase request timed out after 3000ms: /rest/v1/rpc/anonymise_deleted_user'); });
      const request = makeHarness();

      await request('DELETE', '/', { confirm: 'oliver' });
      await flush();

      expect(logWarnMock.mock.calls.some(([, msg]) => String(msg).includes('unavailable'))).toBe(false);
    });

    it('still tries the second call when the first one failed', async () => {
      let n = 0;
      answer(async () => { n += 1; if (n === 1) throw new Error('down'); return {}; });
      const request = makeHarness();

      const response = await request('DELETE', '/', { confirm: 'oliver' });

      expect(response.status).toBe(200);
      expect(rpcCalls()).toHaveLength(2);
    });

    it('makes no second call when the auth delete fails', async () => {
      supabaseFetchMock.mockImplementation(async (path: string) => {
        if (path.includes('/rest/v1/profiles')) return profileRow;
        if (path.includes('/auth/v1/admin/users/')) throw new Error('supabase unavailable');
        return {};
      });
      const request = makeHarness();

      await request('DELETE', '/', { confirm: 'oliver' });

      expect(rpcCalls()).toHaveLength(1);
    });

    it('does not turn a failed auth deletion into success', async () => {
      supabaseFetchMock.mockImplementation(async (path: string) => {
        if (path.includes('/rest/v1/profiles')) return profileRow;
        if (path.includes('/auth/v1/admin/users/')) throw new Error('supabase unavailable');
        return {};
      });
      const request = makeHarness();

      const response = await request('DELETE', '/', { confirm: 'oliver' });

      expect(response.status).toBe(500);
    });
  });
});
