import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { generateDailyFritzRun, getDailyFritzGameResultSeed, getDailyFritzGameSeed, getDailyFritzSeed } from './dailyFritz';
import { warmOneDailyFritzRun } from './scheduled/dailyWarmup';

const KEYS = ['DAILY_FRITZ_HMAC_SEED_FROM', 'DAILY_FRITZ_SEED_SECRET', 'DAILY_FRITZ_MEMORY_STORE'] as const;
const saved: Record<string, string | undefined> = {};
beforeEach(() => { for (const k of KEYS) { saved[k] = process.env[k]; delete process.env[k]; } });
afterEach(() => { for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } });

describe('what a recorded game result may carry', () => {
  it('keeps the exact game seed on a legacy day', () => {
    expect(getDailyFritzGameResultSeed('2098-03-12', 2)).toBe(getDailyFritzGameSeed('2098-03-12', 2));
  });

  it('never carries the day seed on a secret-derived day', () => {
    process.env.DAILY_FRITZ_HMAC_SEED_FROM = '2098-03-10';
    process.env.DAILY_FRITZ_SEED_SECRET = 'exposure-test-secret-0123456789-abcdefghij';
    const hex = getDailyFritzSeed('2098-03-12').replace('daily-fritz-v2-', '');
    for (const n of [1, 2, 3] as const) expect(getDailyFritzGameResultSeed('2098-03-12', n)).not.toContain(hex.slice(0, 16));
  });
});

describe('key id on the run, and a visible failure when the secret is unusable', () => {
  it('records the scheme and key id (never the secret) in the run metadata', () => {
    process.env.DAILY_FRITZ_HMAC_SEED_FROM = '2098-03-10';
    process.env.DAILY_FRITZ_SEED_SECRET = 'exposure-test-secret-0123456789-abcdefghij';
    const meta = generateDailyFritzRun('2098-03-12', 'elite', 7, 60).metadata as Record<string, unknown>;
    expect(meta.seed_scheme).toBe('hmac-v2');
    expect(meta.seed_key_id).toMatch(/^[0-9a-f]{8}$/);
    expect(JSON.stringify(meta)).not.toContain('exposure-test-secret');
    expect((generateDailyFritzRun('2098-03-09', 'elite', 7, 60).metadata as Record<string, unknown>).seed_key_id).toBeUndefined();
  });

  it('the nightly warm-up rejects loudly when the switch is on and the secret is unusable', async () => {
    process.env.DAILY_FRITZ_MEMORY_STORE = '1';
    process.env.DAILY_FRITZ_HMAC_SEED_FROM = '2098-03-10';
    process.env.DAILY_FRITZ_SEED_SECRET = 'too-short';
    await expect(warmOneDailyFritzRun('2098-03-12')).rejects.toThrow();
  });
});
