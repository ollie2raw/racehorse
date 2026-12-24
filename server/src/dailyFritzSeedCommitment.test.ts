import { createHash } from 'crypto';
import { describe, expect, it } from 'vitest';
import {
  DAILY_SEED_GRACE_MS,
  DailySeedConfigError,
  hasDailyDayClosed,
  isDailyAttemptWindowClosed,
  assertDailySeedBootConfig,
  findDailySeedMismatches,
  getDailySeedKeyId,
  computeSeedCommitment,
  deriveDailyFritzSeed,
  listSeedCommitments,
  readDailySeedConfig,
} from './dailyFritzSeedCommitment';

// Far-future dates only: nothing here reads the wall clock or the machine timezone.
const SECRET = 'unit-test-secret-0123456789-abcdefghijklmnop';
const OTHER_SECRET = 'other-unit-test-secret-9876543210-qrstuvwxyz';
const FROM = '2098-03-10';
const baseEnv = { DAILY_FRITZ_HMAC_SEED_FROM: FROM, DAILY_FRITZ_SEED_SECRET: SECRET, NODE_ENV: 'production' };

describe('daily seed config', () => {
  it('is legacy when the cutover date is unset (the kill switch)', () => {
    expect(readDailySeedConfig({ NODE_ENV: 'production' })).toEqual({ mode: 'legacy' });
    expect(readDailySeedConfig({ DAILY_FRITZ_HMAC_SEED_FROM: '  ', NODE_ENV: 'production' })).toEqual({ mode: 'legacy' });
  });

  it('fails closed in production when the secret is missing, blank or short', () => {
    for (const secret of [undefined, '', '   ', 'short']) {
      expect(() => readDailySeedConfig({ DAILY_FRITZ_HMAC_SEED_FROM: FROM, DAILY_FRITZ_SEED_SECRET: secret, NODE_ENV: 'production' }))
        .toThrow(DailySeedConfigError);
    }
  });

  it('uses the public test secret only for an explicit test or development environment; NODE_ENV unset fails closed', () => {
    expect(() => readDailySeedConfig({ DAILY_FRITZ_HMAC_SEED_FROM: FROM })).toThrow(DailySeedConfigError);
    expect(() => readDailySeedConfig({ DAILY_FRITZ_HMAC_SEED_FROM: FROM, RENDER_GIT_COMMIT: 'abc' })).toThrow(DailySeedConfigError);
    expect(() => readDailySeedConfig({ DAILY_FRITZ_HMAC_SEED_FROM: FROM, NODE_ENV: 'staging' })).toThrow(DailySeedConfigError);
    expect(readDailySeedConfig({ DAILY_FRITZ_HMAC_SEED_FROM: FROM, NODE_ENV: 'test' }).mode).toBe('hmac');
    expect(readDailySeedConfig({ DAILY_FRITZ_HMAC_SEED_FROM: FROM, VITEST: 'true' }).mode).toBe('hmac');
  });

  it('refuses a date that has the right shape but is not a calendar day', () => {
    for (const bad of ['2098-99-99', '2098-02-30', '2098-00-10']) {
      expect(() => readDailySeedConfig({ ...baseEnv, DAILY_FRITZ_HMAC_SEED_FROM: bad })).toThrow(DailySeedConfigError);
    }
  });

  it('the boot assertion throws for an unusable secret and is silent when the switch is off', () => {
    expect(() => assertDailySeedBootConfig({ DAILY_FRITZ_HMAC_SEED_FROM: FROM })).toThrow(DailySeedConfigError);
    expect(() => assertDailySeedBootConfig({})).not.toThrow();
    expect(() => assertDailySeedBootConfig(baseEnv)).not.toThrow();
  });

  it('gives development and tests one deterministic secret so local runs agree', () => {
    const a = readDailySeedConfig({ DAILY_FRITZ_HMAC_SEED_FROM: FROM, NODE_ENV: 'test' });
    const b = readDailySeedConfig({ DAILY_FRITZ_HMAC_SEED_FROM: FROM, NODE_ENV: 'development' });
    expect(deriveDailyFritzSeed('2098-03-12', a)).toBe(deriveDailyFritzSeed('2098-03-12', b));
  });

  it('rejects a malformed cutover date and a half-configured rotation', () => {
    expect(() => readDailySeedConfig({ ...baseEnv, DAILY_FRITZ_HMAC_SEED_FROM: '2098-3-1' })).toThrow(DailySeedConfigError);
    expect(() => readDailySeedConfig({ ...baseEnv, DAILY_FRITZ_SEED_SECRET_PREVIOUS: OTHER_SECRET })).toThrow(DailySeedConfigError);
    expect(() => readDailySeedConfig({ ...baseEnv, DAILY_FRITZ_SEED_ROTATED_FROM: '2098-04-01' })).toThrow(DailySeedConfigError);
  });
});

describe('deriveDailyFritzSeed', () => {
  const config = readDailySeedConfig(baseEnv);

  it('keeps the legacy derivation for every date before the cutover', () => {
    expect(deriveDailyFritzSeed('2098-03-09', config)).toBe('daily-fritz-2098-03-09');
    expect(deriveDailyFritzSeed('2026-12-23', config)).toBe('daily-fritz-2026-12-23');
  });

  it('switches exactly at the cutover date and not a day earlier', () => {
    expect(deriveDailyFritzSeed('2098-03-09', config)).toMatch(/^daily-fritz-2098/);
    expect(deriveDailyFritzSeed('2098-03-10', config)).toMatch(/^daily-fritz-v2-[0-9a-f]{64}$/);
    expect(deriveDailyFritzSeed('2098-03-11', config)).toMatch(/^daily-fritz-v2-[0-9a-f]{64}$/);
  });

  it('is deterministic for one secret and date, and differs by date and by secret', () => {
    const a = deriveDailyFritzSeed('2098-03-12', config);
    expect(deriveDailyFritzSeed('2098-03-12', readDailySeedConfig(baseEnv))).toBe(a);
    expect(deriveDailyFritzSeed('2098-03-13', config)).not.toBe(a);
    expect(deriveDailyFritzSeed('2098-03-12', readDailySeedConfig({ ...baseEnv, DAILY_FRITZ_SEED_SECRET: OTHER_SECRET }))).not.toBe(a);
  });

  it('never contains or is computable from the date alone', () => {
    const seed = deriveDailyFritzSeed('2098-03-12', config);
    expect(seed).not.toContain('2098');
    expect(seed).not.toContain(SECRET);
  });

  it('refuses a malformed date', () => {
    expect(() => deriveDailyFritzSeed('2098-3-12', config)).toThrow(DailySeedConfigError);
    expect(() => deriveDailyFritzSeed('', config)).toThrow(DailySeedConfigError);
  });

  it('uses the previous secret only for dates before the rotation date', () => {
    const rotated = readDailySeedConfig({
      ...baseEnv,
      DAILY_FRITZ_SEED_SECRET: OTHER_SECRET,
      DAILY_FRITZ_SEED_SECRET_PREVIOUS: SECRET,
      DAILY_FRITZ_SEED_ROTATED_FROM: '2098-03-20',
    });
    expect(deriveDailyFritzSeed('2098-03-19', rotated)).toBe(deriveDailyFritzSeed('2098-03-19', config));
    expect(deriveDailyFritzSeed('2098-03-20', rotated)).not.toBe(deriveDailyFritzSeed('2098-03-20', config));
    expect(deriveDailyFritzSeed('2098-03-09', rotated)).toBe('daily-fritz-2098-03-09');
  });
});

describe('old days are immutable under rotation', () => {
  const keyA = readDailySeedConfig(baseEnv);
  const rotated = readDailySeedConfig({
    ...baseEnv,
    DAILY_FRITZ_SEED_SECRET: OTHER_SECRET,
    DAILY_FRITZ_SEED_SECRET_PREVIOUS: SECRET,
    DAILY_FRITZ_SEED_ROTATED_FROM: '2098-03-20',
  });

  it('a day derived under key A derives identically, with the same key id, after rotating to key B', () => {
    for (const day of ['2098-03-10', '2098-03-15', '2098-03-19']) {
      expect(deriveDailyFritzSeed(day, rotated)).toBe(deriveDailyFritzSeed(day, keyA));
      expect(getDailySeedKeyId(day, rotated)).toBe(getDailySeedKeyId(day, keyA));
    }
    expect(getDailySeedKeyId('2098-03-20', rotated)).not.toBe(getDailySeedKeyId('2098-03-19', rotated));
    expect(getDailySeedKeyId('2098-03-09', rotated)).toBeNull();
    expect(getDailySeedKeyId('2098-03-12', keyA)).toMatch(/^[0-9a-f]{8}$/);
    expect(getDailySeedKeyId('2098-03-12', keyA)).not.toContain(SECRET.slice(0, 8));
  });

  it('the stored-seed check passes for old days, and flags a dropped previous secret, a moved rotation and a cutover set too close', () => {
    const stored = ['2098-03-10', '2098-03-15', '2098-03-19', '2098-03-21'].map((runDate) => ({ runDate, seed: deriveDailyFritzSeed(runDate, rotated) }));
    expect(findDailySeedMismatches(rotated, stored)).toEqual([]);
    const dropped = readDailySeedConfig({ ...baseEnv, DAILY_FRITZ_SEED_SECRET: OTHER_SECRET });
    expect(findDailySeedMismatches(dropped, stored)).toEqual(['2098-03-10', '2098-03-15', '2098-03-19']);
    const moved = readDailySeedConfig({ ...baseEnv, DAILY_FRITZ_SEED_SECRET: OTHER_SECRET, DAILY_FRITZ_SEED_SECRET_PREVIOUS: SECRET, DAILY_FRITZ_SEED_ROTATED_FROM: '2098-03-16' });
    expect(findDailySeedMismatches(moved, stored).length).toBeGreaterThan(0);
    const legacyRows = [{ runDate: '2098-03-11', seed: 'daily-fritz-2098-03-11' }];
    expect(findDailySeedMismatches(keyA, legacyRows)).toEqual(['2098-03-11']);
  });
});

describe('commitment and reveal', () => {
  const config = readDailySeedConfig(baseEnv);

  it('commits to the seed and the date, and verifies after the reveal', () => {
    const seed = deriveDailyFritzSeed('2098-03-12', config);
    const commitment = computeSeedCommitment('2098-03-12', seed);
    expect(commitment).toMatch(/^[0-9a-f]{64}$/);
    // An outside verifier recomputes it from the revealed seed alone, with the documented framing.
    expect(createHash('sha256').update(`rh-daily-fritz-commit-v1|2098-03-12|${seed}`).digest('hex')).toBe(commitment);
    expect(computeSeedCommitment('2098-03-13', seed)).not.toBe(commitment);
  });

  it('lists only post-cutover dates and never reveals a seed on or before the end of its Pacific day', () => {
    // 2098-03-12 08:00Z is midnight at the start of 2098-03-12 Pacific if PDT began on 2098-03-09 (second Sunday of March 2098).
    // To stay independent of that rule use mid-day instants far from any boundary.
    const noonPacificOn12th = new Date('2098-03-12T20:00:00Z');
    const list = listSeedCommitments(config, noonPacificOn12th);
    const byDate = new Map(list.map((entry) => [entry.date, entry]));
    expect(byDate.get('2098-03-09')).toBeUndefined();
    expect(byDate.get('2098-03-10')?.seed).toBe(deriveDailyFritzSeed('2098-03-10', config));
    expect(byDate.get('2098-03-11')?.seed).toBe(deriveDailyFritzSeed('2098-03-11', config));
    // Today and the days ahead are committed but not revealed.
    expect(byDate.get('2098-03-12')?.seed).toBeNull();
    expect(byDate.get('2098-03-12')?.commitment).toBe(computeSeedCommitment('2098-03-12', deriveDailyFritzSeed('2098-03-12', config)));
    expect(byDate.get('2098-03-14')?.seed).toBeNull();
    for (const entry of list) {
      if (entry.seed) expect(computeSeedCommitment(entry.date, entry.seed)).toBe(entry.commitment);
    }
  });

  it('does not reveal a day until its Pacific end plus the grace window, at the exact boundary', () => {
    // January: Pacific is UTC-8 with no DST ambiguity, so the day 2098-01-14 ends at 2098-01-15T08:00:00Z and the grace window ends 2 hours later.
    expect(DAILY_SEED_GRACE_MS).toBe(2 * 60 * 60 * 1000);
    const jan = readDailySeedConfig({ ...baseEnv, DAILY_FRITZ_HMAC_SEED_FROM: '2098-01-01' });
    const revealed = (iso: string) => listSeedCommitments(jan, new Date(iso)).find((e) => e.date === '2098-01-14')?.seed;
    expect(revealed('2098-01-15T08:00:00Z')).toBeNull();
    expect(revealed('2098-01-15T09:59:59Z')).toBeNull();
    expect(revealed('2098-01-15T10:00:00Z')).toBe(deriveDailyFritzSeed('2098-01-14', jan));
  });

  it('closes play on a secret-derived day at the same moment, and leaves legacy and pre-cutover days alone', () => {
    const jan = readDailySeedConfig({ ...baseEnv, DAILY_FRITZ_HMAC_SEED_FROM: '2098-01-10' });
    expect(isDailyAttemptWindowClosed('2098-01-14', new Date('2098-01-15T09:59:59Z'), jan)).toBe(false);
    expect(isDailyAttemptWindowClosed('2098-01-14', new Date('2098-01-15T10:00:00Z'), jan)).toBe(true);
    expect(isDailyAttemptWindowClosed('2098-01-09', new Date('2098-01-15T10:00:00Z'), jan)).toBe(false);
    expect(isDailyAttemptWindowClosed('2098-01-14', new Date('2098-01-20T10:00:00Z'), { mode: 'legacy' })).toBe(false);
    expect(hasDailyDayClosed('2098-01-14', new Date('2098-01-15T10:00:00Z'))).toBe(true);
  });

  it('answers nothing in legacy mode', () => {
    expect(listSeedCommitments({ mode: 'legacy' }, new Date('2098-03-12T20:00:00Z'))).toEqual([]);
  });

  it('bounds the list', () => {
    const list = listSeedCommitments(readDailySeedConfig({ ...baseEnv, DAILY_FRITZ_HMAC_SEED_FROM: '2090-01-01' }), new Date('2098-03-12T20:00:00Z'));
    expect(list.length).toBeLessThanOrEqual(20);
    expect(list[list.length - 1]?.date).toBe('2098-03-15');
  });
});
