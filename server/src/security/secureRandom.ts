import { randomBytes, randomInt } from 'node:crypto';

/**
 * The one place the server draws unpredictable values: room, matchmaking and tournament codes, ids that act as capabilities, and live
 * deals. Backed by the operating system's CSPRNG. Seeded, reproducible randomness (stored deal seeds, replays, tests) must NOT come from
 * here: it keeps using its own seeded generator.
 */

/** A uniform integer in [0, maxExclusive). Bias-free (rejection sampling inside node's randomInt). */
export function secureInt(maxExclusive: number): number {
  if (!Number.isSafeInteger(maxExclusive) || maxExclusive < 1) throw new RangeError('secureInt needs a positive safe integer');
  return randomInt(maxExclusive);
}

/** A uniform float in [0, 1) with 53 bits of randomness; a drop-in for the rng argument of a shuffle. */
export function secureFloat(): number {
  const bytes = randomBytes(7);
  // 53 bits: the top 5 bits of the first byte's low part plus six full bytes.
  const high = bytes[0] & 0x1f;
  let value = high;
  for (let i = 1; i < 7; i += 1) value = value * 256 + bytes[i];
  return value / 2 ** 53;
}

/** A code of `length` characters drawn uniformly from `alphabet` (each pick bias-free). */
export function secureCode(alphabet: string, length: number): string {
  if (alphabet.length < 2) throw new RangeError('secureCode needs an alphabet of at least 2 characters');
  let out = '';
  for (let i = 0; i < length; i += 1) out += alphabet[secureInt(alphabet.length)];
  return out;
}

/** Lowercase hex of `bytes` random bytes. */
export function secureToken(bytes = 16): string {
  return randomBytes(bytes).toString('hex');
}
