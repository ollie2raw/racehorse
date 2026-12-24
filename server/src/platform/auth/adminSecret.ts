import { createHash, timingSafeEqual } from 'crypto';

const digest = (value: string): Buffer => createHash('sha256').update(value.trim()).digest();

/**
 * Constant-time secret comparison. Both sides are hashed first so the comparison always runs over 32 bytes and a wrong length
 * is not distinguishable from a wrong value by timing.
 */
export function constantTimeEqualSecret(provided: unknown, expected: string | undefined): boolean {
  if (typeof provided !== 'string' || !expected) return false;
  if (expected.trim().length === 0) return false;
  return timingSafeEqual(digest(provided), digest(expected));
}

export function isAdminSecret(value: unknown): boolean {
  return constantTimeEqualSecret(value, process.env.ADMIN_SECRET);
}
