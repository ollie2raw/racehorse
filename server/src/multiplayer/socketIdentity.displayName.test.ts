import { describe, expect, it } from 'vitest';
import { resolveSocketIdentityFromConfig } from './socketIdentity';

const helpers = {
  normalizeUsername: (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : 'Guest'),
  normalizeUserId: (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null),
  normalizeAuthToken: (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null),
  isUuidLike: (v: string | null | undefined) => Boolean(v && /^[0-9a-f-]{36}$/i.test(v)),
};

describe('socket display name', () => {
  it('caps the length of a client-supplied display name', async () => {
    const identity = await resolveSocketIdentityFromConfig({ username: 'a'.repeat(5000) }, helpers);
    expect(identity.username.length).toBeLessThanOrEqual(32);
  });

  it('strips control characters from a client-supplied display name', async () => {
    const identity = await resolveSocketIdentityFromConfig({ username: 'ab\u0000\u001b[31mcd\n' }, helpers);
    // eslint-disable-next-line no-control-regex
    expect(identity.username).not.toMatch(/[\u0000-\u001f\u007f]/);
  });

  it('keeps an ordinary name unchanged', async () => {
    const identity = await resolveSocketIdentityFromConfig({ username: 'Player_One' }, helpers);
    expect(identity.username).toBe('Player_One');
  });
});
