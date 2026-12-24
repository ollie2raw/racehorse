import { createHash, createHmac } from 'crypto';
import { shiftDateKey, getPacificDateKey } from './shared/pacificDate';

/**
 * Daily Fritz seed source (design: docs/design/daily-seed-commitment.md).
 *
 * Before the cutover date, and for every date while the switch is off, the seed is the legacy `daily-fritz-<date>`. From the cutover date
 * it is derived from a server-only secret, so the day's deals cannot be computed in advance. A commitment to each day's seed is published
 * ahead of time and the seed itself is revealed only after that Pacific day has ended.
 */

export class DailySeedConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DailySeedConfigError';
  }
}

export type DailySeedConfig =
  | { mode: 'legacy' }
  | {
      mode: 'hmac';
      fromDate: string;
      secret: string;
      previous: { secret: string; beforeDate: string } | null;
    };

/** Fixed, public, non-secret. Used only by development and tests so local runs and CI derive the same seeds. */
const DEV_TEST_SECRET = 'racehorse-dev-and-test-daily-seed-secret-not-for-production';
const MIN_SECRET_LENGTH = 32;
const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * THE grace window, defined once. A secret-derived day D stays open for play until the end of its Pacific day plus this long, and its seed is
 * revealed only after that same moment. Nothing else in the feature compares instants.
 */
export const DAILY_SEED_GRACE_MS = 2 * 60 * 60 * 1000;

/** True once the day's Pacific end plus the grace window has passed: the seed may be revealed and play on that day's attempts is closed. */
export function hasDailyDayClosed(runDate: string, now: Date): boolean {
  return runDate < getPacificDateKey(new Date(now.getTime() - DAILY_SEED_GRACE_MS));
}

/**
 * Whether an attempt for `runDate` may no longer advance because its day closed. Only secret-derived days are gated; with the switch off, or
 * for a date before the cutover, behaviour is unchanged. Throws DailySeedConfigError if the switch is set and the configuration is unusable.
 */
export function isDailyAttemptWindowClosed(runDate: string, now: Date = new Date(), config: DailySeedConfig = getDailySeedConfig()): boolean {
  if (config.mode === 'legacy' || runDate < config.fromDate) return false;
  return hasDailyDayClosed(runDate, now);
}

const COMMITMENT_BACK_DAYS = 14;
const COMMITMENT_AHEAD_DAYS = 3;

type Env = Record<string, string | undefined>;

function clean(value: string | undefined): string {
  return (value ?? '').trim();
}

/** A real calendar day, not just the right shape ("2098-99-99" is refused). */
function isRealDateKey(value: string): boolean {
  if (!DATE_KEY.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const probe = new Date(Date.UTC(y, m - 1, d));
  return probe.getUTCFullYear() === y && probe.getUTCMonth() === m - 1 && probe.getUTCDate() === d;
}

function assertDateKey(value: string, what: string): void {
  if (!isRealDateKey(value)) throw new DailySeedConfigError(`${what} must be a real YYYY-MM-DD calendar date.`);
}

/** The public test secret is allowed only where the environment says so explicitly; anything else, including NODE_ENV unset, fails closed. */
export function mayUseDevSeedSecret(env: Env): boolean {
  if (env.NODE_ENV === 'test' || env.NODE_ENV === 'development') return true;
  return clean(env.VITEST) !== '' && env.NODE_ENV !== 'production';
}

function assertSecret(value: string, what: string): void {
  if (value.length < MIN_SECRET_LENGTH) throw new DailySeedConfigError(`${what} is missing or shorter than ${MIN_SECRET_LENGTH} characters.`);
}

/** Never includes a secret value in an error. Throws DailySeedConfigError; there is no silent fallback to the legacy seed once the switch is set. */
export function readDailySeedConfig(env: Env): DailySeedConfig {
  const fromDate = clean(env.DAILY_FRITZ_HMAC_SEED_FROM);
  if (fromDate === '') return { mode: 'legacy' };
  assertDateKey(fromDate, 'DAILY_FRITZ_HMAC_SEED_FROM');

  let secret = clean(env.DAILY_FRITZ_SEED_SECRET);
  if (secret === '' && mayUseDevSeedSecret(env)) secret = DEV_TEST_SECRET;
  assertSecret(secret, 'DAILY_FRITZ_SEED_SECRET');

  const previousSecret = clean(env.DAILY_FRITZ_SEED_SECRET_PREVIOUS);
  const rotatedFrom = clean(env.DAILY_FRITZ_SEED_ROTATED_FROM);
  if ((previousSecret === '') !== (rotatedFrom === '')) {
    throw new DailySeedConfigError('DAILY_FRITZ_SEED_SECRET_PREVIOUS and DAILY_FRITZ_SEED_ROTATED_FROM must be set together.');
  }
  let previous: { secret: string; beforeDate: string } | null = null;
  if (previousSecret !== '') {
    assertSecret(previousSecret, 'DAILY_FRITZ_SEED_SECRET_PREVIOUS');
    assertDateKey(rotatedFrom, 'DAILY_FRITZ_SEED_ROTATED_FROM');
    previous = { secret: previousSecret, beforeDate: rotatedFrom };
  }
  return { mode: 'hmac', fromDate, secret, previous };
}

export function deriveDailyFritzSeed(runDate: string, config: DailySeedConfig): string {
  assertDateKey(runDate, 'The Daily Fritz date');
  if (config.mode === 'legacy' || runDate < config.fromDate) return `daily-fritz-${runDate}`;
  const secret = config.previous && runDate < config.previous.beforeDate ? config.previous.secret : config.secret;
  const hex = createHmac('sha256', secret).update(`rh-daily-fritz-seed-v2|${runDate}`).digest('hex');
  return `daily-fritz-v2-${hex}`;
}

/** Identifies WHICH secret produced a day's seed, without revealing it (first 8 hex of a hash of the secret). Null for a legacy day. */
export function getDailySeedKeyId(runDate: string, config: DailySeedConfig): string | null {
  assertDateKey(runDate, 'The Daily Fritz date');
  if (config.mode === 'legacy' || runDate < config.fromDate) return null;
  const secret = config.previous && runDate < config.previous.beforeDate ? config.previous.secret : config.secret;
  return createHash('sha256').update(`rh-daily-fritz-key-id|${secret}`).digest('hex').slice(0, 8);
}

/** Boot assertion: with the switch set the configuration must be usable, whatever ENV_VALIDATION_MODE says. Throws DailySeedConfigError. */
export function assertDailySeedBootConfig(env: Env): void {
  readDailySeedConfig(env);
}

/**
 * Stored run seeds that the current configuration would not derive again (a cutover set too close, a rotation moved or a previous secret dropped).
 * Pure: the caller supplies recent rows.
 */
export function findDailySeedMismatches(config: DailySeedConfig, rows: ReadonlyArray<{ runDate: string; seed: string }>): string[] {
  return rows.filter((row) => deriveDailyFritzSeed(row.runDate, config) !== row.seed).map((row) => row.runDate);
}

export function computeSeedCommitment(runDate: string, seed: string): string {
  return createHash('sha256').update(`rh-daily-fritz-commit-v1|${runDate}|${seed}`).digest('hex');
}

export type SeedCommitmentEntry = { date: string; commitment: string; seed: string | null };

/**
 * Commitments for the dates from the cutover onward inside a bounded window. A seed is included only once the Pacific day of that date has
 * ended; the day boundary is `getPacificDateKey(now)` and nothing else.
 */
export function listSeedCommitments(config: DailySeedConfig, now: Date): SeedCommitmentEntry[] {
  if (config.mode === 'legacy') return [];
  const today = getPacificDateKey(now);
  const entries: SeedCommitmentEntry[] = [];
  for (let offset = -COMMITMENT_BACK_DAYS; offset <= COMMITMENT_AHEAD_DAYS; offset += 1) {
    const date = shiftDateKey(today, offset);
    if (date < config.fromDate) continue;
    const seed = deriveDailyFritzSeed(date, config);
    entries.push({ date, commitment: computeSeedCommitment(date, seed), seed: hasDailyDayClosed(date, now) ? seed : null });
  }
  return entries;
}

let memo: { key: string; config: DailySeedConfig } | null = null;

/** The configuration of this process, re-read from the environment so a changed setting applies on the next call. */
export function getDailySeedConfig(env: Env = process.env): DailySeedConfig {
  const key = [
    env.DAILY_FRITZ_HMAC_SEED_FROM, env.DAILY_FRITZ_SEED_SECRET, env.DAILY_FRITZ_SEED_SECRET_PREVIOUS,
    env.DAILY_FRITZ_SEED_ROTATED_FROM, env.NODE_ENV, env.RENDER_GIT_COMMIT,
  ].join('\u0000');
  if (memo?.key === key) return memo.config;
  const config = readDailySeedConfig(env);
  memo = { key, config };
  return config;
}
