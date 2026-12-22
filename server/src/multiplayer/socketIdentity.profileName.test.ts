import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../platform/auth/authResolution', async () => {
  const actual = await vi.importActual<typeof import('../platform/auth/authResolution')>('../platform/auth/authResolution');
  return {
    ...actual,
    resolveAccessToken: vi.fn(async (token: string) =>
      token === 'good-token'
        ? { kind: 'authenticated', userId: '11111111-1111-4111-8111-111111111111' }
        : { kind: 'auth_rejected', reason: 'invalid' },
    ),
  };
});

import { resolveSocketIdentityFromConfig, type SocketIdentityHelpers } from './socketIdentity';
import { createProfileUsernameLookup } from './profileDisplayName';

const USER = '11111111-1111-4111-8111-111111111111';

function helpers(over: Partial<SocketIdentityHelpers> = {}): SocketIdentityHelpers {
  return {
    normalizeUsername: (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : 'Guest'),
    normalizeUserId: (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null),
    normalizeAuthToken: (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null),
    isUuidLike: (v: string | null | undefined) => Boolean(v && /^[0-9a-f-]{36}$/i.test(v)),
    displayNameFromProfile: true,
    lookupProfileUsername: async () => 'RealName',
    ...over,
  };
}

describe('display name from the verified profile', () => {
  it('ignores a spoofed client name on an authenticated socket', async () => {
    const id = await resolveSocketIdentityFromConfig({ username: 'ADMIN (staff)', authToken: 'good-token' }, helpers());
    expect(id).toEqual({ username: 'RealName', userId: USER });
  });

  it('gives identical output when the client name equals the profile name', async () => {
    const withFlag = await resolveSocketIdentityFromConfig({ username: 'RealName', authToken: 'good-token' }, helpers());
    const flagOff = await resolveSocketIdentityFromConfig(
      { username: 'RealName', authToken: 'good-token' },
      helpers({ displayNameFromProfile: false, lookupProfileUsername: undefined }),
    );
    expect(withFlag).toEqual(flagOff);
  });

  it('fails closed to the bounded client name when the lookup throws or finds nothing', async () => {
    const thrown = await resolveSocketIdentityFromConfig(
      { username: 'x'.repeat(100), authToken: 'good-token' },
      helpers({ lookupProfileUsername: async () => { throw new Error('db down'); } }),
    );
    expect(thrown.username).toBe('x'.repeat(32));
    const none = await resolveSocketIdentityFromConfig(
      { username: 'Fallback', authToken: 'good-token' },
      helpers({ lookupProfileUsername: async () => null }),
    );
    expect(none.username).toBe('Fallback');
  });

  it('with the flag off, behaves as before plus the cap (client name wins)', async () => {
    const id = await resolveSocketIdentityFromConfig(
      { username: 'Spoof', authToken: 'good-token' },
      helpers({ displayNameFromProfile: false }),
    );
    expect(id.username).toBe('Spoof');
  });

  it('gives a guest a server-generated label, never free text', async () => {
    const free = await resolveSocketIdentityFromConfig({ username: 'Totally Official', userId: 'guest_abc_123' }, helpers());
    expect(free.username).toMatch(/^Guest \d{4}$/);
    const again = await resolveSocketIdentityFromConfig({ username: 'Other Text', userId: 'guest_abc_123' }, helpers());
    expect(again.username).toBe(free.username);
    const noId = await resolveSocketIdentityFromConfig({ username: 'Anything' }, helpers());
    expect(noId.username).toBe('Guest');
  });

  it('keeps an existing guest name of the Guest NNNN form unchanged', async () => {
    const id = await resolveSocketIdentityFromConfig({ username: 'Guest 1234', userId: 'guest_zzz' }, helpers());
    expect(id.username).toBe('Guest 1234');
  });

  it('treats a rejected token as an unverified guest', async () => {
    const id = await resolveSocketIdentityFromConfig({ username: 'Spoof', authToken: 'bad' }, helpers());
    expect(id.userId).toBeNull();
    expect(id.username).toBe('Guest');
  });
});

describe('createProfileUsernameLookup', () => {
  beforeEach(() => vi.useRealTimers());

  it('caches a hit for the TTL so repeated events cost one database call', async () => {
    const fetchRows = vi.fn(async () => [{ username: 'RealName' }]);
    let now = 1000;
    const lookup = createProfileUsernameLookup({ fetchRows, now: () => now, ttlMs: 60_000 });
    expect(await lookup(USER)).toBe('RealName');
    expect(await lookup(USER)).toBe('RealName');
    expect(fetchRows).toHaveBeenCalledTimes(1);
    now += 60_001;
    await lookup(USER);
    expect(fetchRows).toHaveBeenCalledTimes(2);
  });

  it('does not cache a failure', async () => {
    const fetchRows = vi.fn().mockRejectedValueOnce(new Error('boom')).mockResolvedValueOnce([{ username: 'Back' }]);
    const lookup = createProfileUsernameLookup({ fetchRows });
    await expect(lookup(USER)).rejects.toThrow();
    expect(await lookup(USER)).toBe('Back');
  });
});
