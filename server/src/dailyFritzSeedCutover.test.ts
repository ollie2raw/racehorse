import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  generateDailyFritzRun,
  getDailyFritzGameSeed,
  getDailyFritzSeed,
} from './dailyFritz';

// The seed source is the only thing that moves: the same seed string must produce the same deals, and every date before the cutover
// (and every date when the switch is off) must keep today's exact derivation. Far-future dates, no wall clock.
const KEYS = ['DAILY_FRITZ_HMAC_SEED_FROM', 'DAILY_FRITZ_SEED_SECRET', 'DAILY_FRITZ_SEED_SECRET_PREVIOUS', 'DAILY_FRITZ_SEED_ROTATED_FROM'] as const;
const saved: Record<string, string | undefined> = {};

beforeEach(() => { for (const k of KEYS) { saved[k] = process.env[k]; delete process.env[k]; } });
afterEach(() => { for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } });

describe('Daily Fritz seed source behind DAILY_FRITZ_HMAC_SEED_FROM', () => {
  it('is the legacy derivation, byte for byte, while the switch is off', () => {
    expect(getDailyFritzSeed('2098-03-12')).toBe('daily-fritz-2098-03-12');
    expect(getDailyFritzGameSeed('2098-03-12', 2)).toBe('daily-fritz-2098-03-12:game:2');
  });

  it('keeps the legacy seed before the cutover and uses a secret-derived seed from it', () => {
    process.env.DAILY_FRITZ_HMAC_SEED_FROM = '2098-03-10';
    process.env.DAILY_FRITZ_SEED_SECRET = 'cutover-test-secret-0123456789-abcdefghijklmnop';
    expect(getDailyFritzSeed('2098-03-09')).toBe('daily-fritz-2098-03-09');
    expect(getDailyFritzSeed('2098-03-10')).toMatch(/^daily-fritz-v2-[0-9a-f]{64}$/);
    expect(getDailyFritzGameSeed('2098-03-10', 3)).toBe(`${getDailyFritzSeed('2098-03-10')}:game:3`);
  });

  it('changes the deals only because the seed changed, and the pre-cutover day keeps its exact deals', () => {
    const legacyDay = generateDailyFritzRun('2098-03-09', 'elite', 7, 60);
    const legacyCutoverDay = generateDailyFritzRun('2098-03-10', 'elite', 7, 60);
    process.env.DAILY_FRITZ_HMAC_SEED_FROM = '2098-03-10';
    process.env.DAILY_FRITZ_SEED_SECRET = 'cutover-test-secret-0123456789-abcdefghijklmnop';
    expect(generateDailyFritzRun('2098-03-09', 'elite', 7, 60).handDeals).toEqual(legacyDay.handDeals);
    const hmacDay = generateDailyFritzRun('2098-03-10', 'elite', 7, 60);
    expect(hmacDay.seed).toBe(getDailyFritzSeed('2098-03-10'));
    expect(hmacDay.handDeals).not.toEqual(legacyCutoverDay.handDeals);
  });

  it('fails closed for a post-cutover date when the secret is missing, and never falls back to the legacy seed', () => {
    process.env.NODE_ENV = process.env.NODE_ENV ?? 'test';
    const before = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      process.env.DAILY_FRITZ_HMAC_SEED_FROM = '2098-03-10';
      expect(() => getDailyFritzSeed('2098-03-10')).toThrow();
      expect(() => getDailyFritzSeed('2098-03-11')).toThrow();
    } finally {
      process.env.NODE_ENV = before;
    }
  });
});
