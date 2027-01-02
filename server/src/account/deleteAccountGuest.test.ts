// A guest's handle is a machine-made placeholder the app never shows, so a guest confirms with a short word instead. The server decides who is a guest
// from the verified token, never from the request body; registered accounts still have to type their username.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Router } from 'express';

const { supabaseFetchMock, isGuestMock } = vi.hoisted(() => ({ supabaseFetchMock: vi.fn(), isGuestMock: vi.fn() }));
vi.mock('../logger', () => ({ childLogger: () => ({ warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() }) }));
vi.mock('../supabaseUtils', async () => ({ ...(await vi.importActual<typeof import('../supabaseUtils')>('../supabaseUtils')), supabaseFetch: supabaseFetchMock }));
vi.mock('../social/socialAuth', async () => ({
  ...(await vi.importActual<typeof import('../social/socialAuth')>('../social/socialAuth')),
  requireAuth: vi.fn(async () => '22222222-2222-2222-2222-222222222222'),
}));
vi.mock('../platform/auth/supabaseAuth', async () => ({
  ...(await vi.importActual<typeof import('../platform/auth/supabaseAuth')>('../platform/auth/supabaseAuth')),
  isGuestBearerToken: isGuestMock,
}));

import { registerAccountRoutes } from './routes';
import { resetAccountDeleteGuardsForTests } from './deleteGuards';

async function del(body: unknown) {
  let handler: (req: unknown, res: unknown) => Promise<void> = async () => {};
  registerAccountRoutes({ delete: (_path: string, h: typeof handler) => { handler = h; } } as unknown as Router);
  let status = 200;
  let payload: { ok?: boolean; error?: string } = {};
  const res = { status(code: number) { status = code; return res; }, json(value: typeof payload) { payload = value; return res; }, setHeader() {} };
  await handler({ headers: { authorization: 'Bearer token' }, body }, res);
  return { status, body: payload };
}

const deletedAuthUser = () => supabaseFetchMock.mock.calls.some(([path]) => String(path).includes('/auth/v1/admin/users/'));

describe('DELETE /api/account as a guest', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetAccountDeleteGuardsForTests();
    process.env.ACCOUNT_DELETE_REAUTH_MODE = 'off';
    supabaseFetchMock.mockImplementation(async (path: string) => (path.includes('/rest/v1/profiles') ? [{ username: 'user_1a2b3c4d' }] : undefined));
  });

  it('deletes a guest who types DELETE', async () => {
    isGuestMock.mockResolvedValue(true);
    expect((await del({ confirm: ' delete ' })).status).toBe(200);
    expect(deletedAuthUser()).toBe(true);
  });

  it.each([{}, { confirm: '' }, { confirm: 'del' }, { confirm: 'yes' }])('still refuses a guest who sends %j', async (body) => {
    isGuestMock.mockResolvedValue(true);
    const response = await del(body);
    expect(response.status).toBe(400);
    expect(deletedAuthUser()).toBe(false);
  });

  it('does not accept the short word from a registered account, whatever the body claims', async () => {
    isGuestMock.mockResolvedValue(false);
    const response = await del({ confirm: 'delete', guest: true, is_anonymous: true });
    expect(response.status).toBe(400);
    expect(response.body.error).toBe('Type your username exactly to confirm deletion.');
    expect(deletedAuthUser()).toBe(false);
  });

  it('deletes nothing when the guest check cannot be made', async () => {
    isGuestMock.mockRejectedValue(new Error('auth unavailable'));
    expect((await del({ confirm: 'delete' })).status).toBeGreaterThanOrEqual(500);
    expect(deletedAuthUser()).toBe(false);
  });
});
