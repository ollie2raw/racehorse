// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { apiDelete } = vi.hoisted(() => ({ apiDelete: vi.fn() }));
vi.mock('../api/client', () => ({ apiDelete }));
const { deleteAccount } = await import('./deleteAccount');

describe('deleteAccount: every failure says what happened and what to do', () => {
  beforeEach(() => { apiDelete.mockReset(); window.localStorage.clear(); });

  it('a network failure says we cannot confirm, and to try again', async () => {
    apiDelete.mockResolvedValue({ data: null, error: 'Failed to fetch' });
    const r = await deleteAccount('oliver');
    expect(r.error).toMatch(/couldn.t reach the server/i);
    expect(r.error).toMatch(/can.t confirm whether your account was deleted/i);
    expect(r.error).not.toMatch(/nothing was deleted/i);
    expect(r.error).toMatch(/try again/i);
  });

  it('a server error also says we cannot confirm (it may have happened after the deletion)', async () => {
    apiDelete.mockResolvedValue({ data: null, error: 'Unable to delete your account.', status: 500 });
    const r = await deleteAccount('oliver');
    expect(r.error).toMatch(/can.t confirm whether your account was deleted/i);
    expect(r.error).not.toMatch(/nothing was deleted/i);
    expect(r.error).toMatch(/try again/i);
  });

  it('an invalid sign-in explains how to find out whether the account is gone', async () => {
    apiDelete.mockResolvedValue({ data: null, error: 'Unauthorized', status: 401 });
    const r = await deleteAccount('oliver');
    expect(r.error).toMatch(/no longer valid/i);
    expect(r.error).toMatch(/sign in fails, the account is gone|if sign-in fails/i);
    expect(r.error).not.toMatch(/nothing was deleted/i);
  });

  it('too many attempts says to wait, and that nothing was deleted', async () => {
    apiDelete.mockResolvedValue({ data: null, error: 'Too many requests', status: 429 });
    expect((await deleteAccount('oliver')).error).toMatch(/too many attempts.*wait.*nothing was deleted/i);
  });

  it('a wrong typed confirmation keeps the server wording', async () => {
    apiDelete.mockResolvedValue({ data: null, error: 'Type your username exactly to confirm deletion.', status: 400 });
    expect((await deleteAccount('olivia')).error).toBe('Type your username exactly to confirm deletion.');
  });

  it('"Account not found" (a live account with no profile row) is an error: it does NOT wipe the device or count as deleted', async () => {
    // The server answers this 404 before it deletes anything, for an account that still exists.
    window.localStorage.setItem('racehorse_last_room_code', 'ABCD');
    apiDelete.mockResolvedValue({ data: null, error: 'Account not found.', status: 404 });
    const r = await deleteAccount('oliver');
    expect(r.error).toMatch(/couldn.t find your profile.*nothing was deleted/i);
    expect(window.localStorage.getItem('racehorse_last_room_code')).toBe('ABCD');
  });

  it('wipes what is stored on this device after a successful deletion, and only then', async () => {
    window.localStorage.setItem('racehorse_last_room_code', 'ABCD');
    window.localStorage.setItem('racehorse_haptics', 'on');
    apiDelete.mockResolvedValueOnce({ data: null, error: 'Unable to delete your account.', status: 500 });
    await deleteAccount('oliver');
    expect(window.localStorage.getItem('racehorse_last_room_code')).toBe('ABCD'); // a failure wipes nothing
    apiDelete.mockResolvedValueOnce({ data: { ok: true }, error: null });
    expect(await deleteAccount('oliver')).toEqual({ error: null });
    expect(window.localStorage.getItem('racehorse_last_room_code')).toBeNull();
    expect(window.localStorage.getItem('racehorse_haptics')).toBe('on');
  });

  it('a 404 or 401 never wipes the device (the account may still exist)', async () => {
    window.localStorage.setItem('racehorse_last_room_code', 'ABCD');
    apiDelete.mockResolvedValueOnce({ data: null, error: 'Account not found.', status: 404 });
    await deleteAccount('oliver');
    apiDelete.mockResolvedValueOnce({ data: null, error: 'Unauthorized', status: 401 });
    await deleteAccount('oliver');
    expect(window.localStorage.getItem('racehorse_last_room_code')).toBe('ABCD');
  });
});
