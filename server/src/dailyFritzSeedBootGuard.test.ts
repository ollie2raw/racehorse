import { describe, expect, it } from 'vitest';
import { assertStoredDailySeedsConsistent, DailySeedConsistencyError } from './dailyFritzSeedBootGuard';
import { deriveDailyFritzSeed, readDailySeedConfig } from './dailyFritzSeedCommitment';
import { runBootEnvCheck } from './envBootCheck';

const env = { DAILY_FRITZ_HMAC_SEED_FROM: '2098-03-10', DAILY_FRITZ_SEED_SECRET: 'boot-guard-test-secret-0123456789-abcdefghij', NODE_ENV: 'production' };

describe('boot guard for the Daily secret seed', () => {
  it('does nothing while the switch is off', async () => {
    await expect(assertStoredDailySeedsConsistent(async () => [{ runDate: '2098-03-11', seed: 'x' }], { NODE_ENV: 'production' })).resolves.toBeUndefined();
  });

  it('passes when every stored run derives to its own seed', async () => {
    const cfg = readDailySeedConfig(env);
    const rows = ['2098-03-09', '2098-03-10', '2098-03-11'].map((runDate) => ({ runDate, seed: deriveDailyFritzSeed(runDate, cfg) }));
    await expect(assertStoredDailySeedsConsistent(async () => rows, env)).resolves.toBeUndefined();
  });

  it('refuses to arm when a run at or after the cutover holds a legacy seed', async () => {
    await expect(assertStoredDailySeedsConsistent(async () => [{ runDate: '2098-03-11', seed: 'daily-fritz-2098-03-11' }], env))
      .rejects.toBeInstanceOf(DailySeedConsistencyError);
  });

  it('runBootEnvCheck throws for an unusable secret even when validation is off or only warning', () => {
    for (const ENV_VALIDATION_MODE of ['off', 'warn', undefined]) {
      expect(() => runBootEnvCheck({ DAILY_FRITZ_HMAC_SEED_FROM: '2098-03-10', NODE_ENV: 'production', ENV_VALIDATION_MODE })).toThrow();
      expect(() => runBootEnvCheck({ DAILY_FRITZ_HMAC_SEED_FROM: '2098-03-10', ENV_VALIDATION_MODE })).toThrow();
    }
  });
});
