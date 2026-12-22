// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { apiDelete } = vi.hoisted(() => ({ apiDelete: vi.fn() }));
vi.mock('../api/client', () => ({ apiDelete }));
const { deleteAccount } = await import('./deleteAccount');

describe('deleteAccount: every failure says what happened and what to do', () => {
  beforeEach(() => { apiDelete.mockReset(); window.localStorage.clear(); });

  it('a network failure says nothing was deleted and to try again', async () => {
    apiDelete.mockResolvedValue({ data: null, error: 'Failed to fetch' });
    const r = await deleteAccount('oliver');
    expect(r.error).toMatch(/couldn.t reach the server/i);
    expect(r.error).toMatch(/nothing was deleted/i);
    expect(r.error).toMatch(/try again/i);
  });

  it('an expired sign-in says to sign in again', async () => {
    apiDelete.mockResolvedValue({ data: null, error: 'Unauthorized', status: 401 });
    expect((await deleteAccount('oliver')).error).toMatch(/sign in again/i);
  });

  it('too many attempts says to wait', async () => {
    apiDelete.mockResolvedValue({ data: null, error: 'Too many requests', status: 429 });
    expect((await deleteAccount('oliver')).error).toMatch(/too many attempts.*wait/i);
  });

  it('a server error says the account is unchanged and offers retry', async () => {
    apiDelete.mockResolvedValue({ data: null, error: 'Unable to delete your account.', status: 500 });
    const r = await deleteAccount('oliver');
    expect(r.error).toMatch(/nothing was (deleted|changed)/i);
    expect(r.error).toMatch(/try again/i);
  });

  it('a wrong typed confirmation keeps the server wording', async () => {
    apiDelete.mockResolvedValue({ data: null, error: 'Type your username exactly to confirm deletion.', status: 400 });
    expect((await deleteAccount('olivia')).error).toBe('Type your username exactly to confirm deletion.');
  });

  it('"Account not found" on a retry means the first attempt worked: it counts as deleted', async () => {
    // The first request deleted the account but its answer was lost; the retry finds no profile. Showing an error here left the player stuck signed in to a dead account.
    apiDelete.mockResolvedValue({ data: null, error: 'Account not found.', status: 404 });
    expect(await deleteAccount('oliver')).toEqual({ error: null });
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
});
