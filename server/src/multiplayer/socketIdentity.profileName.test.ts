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
import { NEUTRAL_PLAYER_LABEL, createProfileUsernameLookup } from './profileDisplayName';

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

  it('gives identical output when the client name equals the profile name, and consults the profile', async () => {
    const lookup = vi.fn(async () => 'RealName');
    const withFlag = await resolveSocketIdentityFromConfig(
      { username: 'RealName', authToken: 'good-token' },
      helpers({ lookupProfileUsername: lookup }),
    );
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(lookup).toHaveBeenCalledWith(USER);
    const flagOff = await resolveSocketIdentityFromConfig(
      { username: 'RealName', authToken: 'good-token' },
      helpers({ displayNameFromProfile: false, lookupProfileUsername: lookup }),
    );
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(withFlag).toEqual(flagOff);
  });

  it('shows a neutral label, never the client name, when the lookup throws, times out or finds no username', async () => {
    const thrown = await resolveSocketIdentityFromConfig(
      { username: 'Spoofed Admin', authToken: 'good-token' },
      helpers({ lookupProfileUsername: async () => { throw new Error('db down'); } }),
    );
    expect(thrown.username).toBe('Unknown player');
    const none = await resolveSocketIdentityFromConfig(
      { username: 'Spoofed Admin', authToken: 'good-token' },
      helpers({ lookupProfileUsername: async () => null }),
    );
    expect(none.username).toBe('Unknown player');
    const slow = await resolveSocketIdentityFromConfig(
      { username: 'Spoofed Admin', authToken: 'good-token' },
      helpers({ lookupProfileUsername: () => new Promise<string | null>(() => {}), lookupTimeoutMs: 20 }),
    );
    expect(slow.username).toBe('Unknown player');
  });

  it('with the flag off, behaves as before plus the cap (client name wins)', async () => {
    const id = await resolveSocketIdentityFromConfig(
      { username: 'Spoof', authToken: 'good-token' },
      helpers({ displayNameFromProfile: false }),
    );
    expect(id.username).toBe('Spoof');
  });

  it('derives a guest label from the guest id only, ignoring any client-supplied name', async () => {
    const free = await resolveSocketIdentityFromConfig({ username: 'Totally Official', userId: 'guest_abc_123' }, helpers());
    expect(free.username).toMatch(/^Guest \d{4}$/);
    const again = await resolveSocketIdentityFromConfig({ username: 'Other Text', userId: 'guest_abc_123' }, helpers());
    expect(again.username).toBe(free.username);
    const forged = await resolveSocketIdentityFromConfig({ username: 'Guest 1234', userId: 'guest_abc_123' }, helpers());
    expect(forged.username).toBe(free.username);
    const bare = await resolveSocketIdentityFromConfig({ username: 'Guest', userId: 'guest_abc_123' }, helpers());
    expect(bare.username).toBe(free.username);
    const noId = await resolveSocketIdentityFromConfig({ username: 'Anything' }, helpers());
    expect(noId.username).toBe('Guest');
    const noIdForged = await resolveSocketIdentityFromConfig({ username: 'Guest 9999' }, helpers());
    expect(noIdForged.username).toBe('Guest');
  });

  it('treats a rejected token as an unverified guest', async () => {
    const id = await resolveSocketIdentityFromConfig({ username: 'Spoof', authToken: 'bad' }, helpers());
    expect(id.userId).toBeNull();
    expect(id.username).toBe('Guest');
  });
});

describe('neutral label and lookup timeout', () => {
  it('uses a label that the username policy rejects, so no real account can carry it', () => {
    expect(NEUTRAL_PLAYER_LABEL).not.toMatch(/^[a-z0-9_]{3,}$/i);
  });

  it('gives up on a hung profile read after about one second by default', async () => {
    vi.useFakeTimers();
    try {
      const p = resolveSocketIdentityFromConfig(
        { username: 'x', authToken: 'good-token' },
        helpers({ lookupProfileUsername: () => new Promise<string | null>(() => {}) }),
      );
      await vi.advanceTimersByTimeAsync(1100);
      expect((await p).username).toBe(NEUTRAL_PLAYER_LABEL);
    } finally {
      vi.useRealTimers();
    }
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

  it('serves the last known name when a later lookup fails, and still throws if none was ever known', async () => {
    const fetchRows = vi.fn().mockResolvedValueOnce([{ username: 'Known' }]).mockRejectedValue(new Error('boom'));
    let now = 1000;
    const lookup = createProfileUsernameLookup({ fetchRows, now: () => now, ttlMs: 10 });
    expect(await lookup(USER)).toBe('Known');
    now += 100;
    expect(await lookup(USER)).toBe('Known');
    await expect(createProfileUsernameLookup({ fetchRows })('22222222-2222-4222-8222-222222222222')).rejects.toThrow();
  });

  it('does not cache a failure', async () => {
    const fetchRows = vi.fn().mockRejectedValueOnce(new Error('boom')).mockResolvedValueOnce([{ username: 'Back' }]);
    const lookup = createProfileUsernameLookup({ fetchRows });
    await expect(lookup(USER)).rejects.toThrow();
    expect(await lookup(USER)).toBe('Back');
  });
});
