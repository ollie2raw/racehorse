import { describe, expect, it, vi } from 'vitest';
import { computeGhostUnlockProgress, ghostUnlockDailyFritzEnabled } from './unlockProgress';

const base = { userId: 'u1', readRankedGames: async () => 0, readDailySetDays: async () => 0 };

describe('computeGhostUnlockProgress', () => {
  it('five Daily days and no ranked games counts 5', async () => {
    const r = await computeGhostUnlockProgress({ ...base, dailyEnabled: true, readDailySetDays: async () => 5 });
    expect(r).toEqual({ counted: 5, threshold: 5, dailyCounted: true, sources: { ranked: 0, daily: 5 } });
  });

  it('ranked 3 plus Daily 2 is 5', async () => {
    const r = await computeGhostUnlockProgress({ ...base, dailyEnabled: true, readRankedGames: async () => 3, readDailySetDays: async () => 2 });
    expect(r.counted).toBe(5);
  });

  it('ranked 5 plus Daily 5 caps at 5, and sources never exceed the threshold', async () => {
    const r = await computeGhostUnlockProgress({ ...base, dailyEnabled: true, readRankedGames: async () => 40, readDailySetDays: async () => 5 });
    expect(r.counted).toBe(5);
    expect(r.sources.ranked).toBeLessThanOrEqual(5);
    expect(r.sources.daily).toBeLessThanOrEqual(5);
  });

  it('flag off: daily is null, the Daily store is never read, counted equals the ranked count', async () => {
    const readDaily = vi.fn(async () => 5);
    const r = await computeGhostUnlockProgress({ ...base, dailyEnabled: false, readRankedGames: async () => 2, readDailySetDays: readDaily });
    expect(r).toEqual({ counted: 2, threshold: 5, dailyCounted: false, sources: { ranked: 2, daily: null } });
    expect(readDaily).not.toHaveBeenCalled();
  });

  it('flag on and the Daily read fails: ranked count only, dailyCounted false, never a false unlock', async () => {
    const r = await computeGhostUnlockProgress({
      ...base, dailyEnabled: true, readRankedGames: async () => 1,
      readDailySetDays: async () => { throw new Error('db down'); },
    });
    expect(r.counted).toBe(1);
    expect(r.dailyCounted).toBe(false);
    expect(r.sources.daily).toBe(0);
  });

  it('a ranked read failure propagates (the caller answers an error, the client falls back)', async () => {
    await expect(computeGhostUnlockProgress({ ...base, dailyEnabled: true, readRankedGames: async () => { throw new Error('x'); } })).rejects.toThrow();
  });

  it('garbage counts are treated as 0', async () => {
    const r = await computeGhostUnlockProgress({ ...base, dailyEnabled: true, readRankedGames: async () => Number.NaN, readDailySetDays: async () => -3 });
    expect(r.counted).toBe(0);
  });
});

describe('ghostUnlockDailyFritzEnabled', () => {
  it('is on only for exactly "true"', () => {
    expect(ghostUnlockDailyFritzEnabled('true')).toBe(true);
    for (const v of [undefined, '', '1', 'TRUE', 'yes', 'false']) expect(ghostUnlockDailyFritzEnabled(v)).toBe(false);
  });
});
