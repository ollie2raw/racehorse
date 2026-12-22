/**
 * Canonical reviewer / author identifiers.
 *
 * An id is a stable machine identifier, never a display name. The format is deliberately narrow and is REJECTED, not
 * repaired, when it does not match: lowercase ASCII letters, digits, '.', '_' and '-', 1 to 64 characters. That alone
 * excludes whitespace, zero-width and control characters, every non-ASCII character (so Unicode confusables and
 * compatibility forms cannot occur), and anything that would change under Unicode normalization.
 *
 * ASCII look-alikes (rn/m, 0/o, 1/l, separator choice) cannot be removed by a format, so independence comparison uses
 * `identitySkeleton`: two ids with the same skeleton are treated as the same person. That errs toward rejecting a
 * genuinely different reviewer, which is the safe direction for an independence check.
 */
export const CANONICAL_ID_PATTERN = /^[a-z0-9._-]{1,64}$/;

export type IdentityRejection = 'not_a_string' | 'empty' | 'too_long' | 'not_ascii' | 'whitespace_or_control' | 'not_normalized' | 'unsupported_characters';

export type ParsedIdentity = { ok: true; id: string } | { ok: false; reason: IdentityRejection };

/** Whitespace, C0/C1 controls, and invisible format characters (zero-width space/joiners, bidi marks, BOM). */
function hasWhitespaceOrInvisible(raw: string): boolean {
  for (const char of raw) {
    const c = char.codePointAt(0)!;
    if (c <= 0x20 || (c >= 0x7f && c <= 0x9f) || (c >= 0x200b && c <= 0x200f) || (c >= 0x2028 && c <= 0x202f) || (c >= 0x2060 && c <= 0x206f) || c === 0xfeff || /\s/u.test(char)) return true;
  }
  return false;
}

const hasNonAscii = (raw: string): boolean => [...raw].some((char) => char.codePointAt(0)! > 0x7f);

export function parseCanonicalId(raw: unknown): ParsedIdentity {
  if (typeof raw !== 'string') return { ok: false, reason: 'not_a_string' };
  if (raw.length === 0) return { ok: false, reason: 'empty' };
  if (raw.length > 64) return { ok: false, reason: 'too_long' };
  if (hasWhitespaceOrInvisible(raw)) return { ok: false, reason: 'whitespace_or_control' };
  if (hasNonAscii(raw)) return { ok: false, reason: 'not_ascii' };
  if (raw.normalize('NFKC') !== raw) return { ok: false, reason: 'not_normalized' };
  if (!CANONICAL_ID_PATTERN.test(raw)) return { ok: false, reason: 'unsupported_characters' };
  return { ok: true, id: raw };
}

export const isCanonicalId = (raw: unknown): raw is string => parseCanonicalId(raw).ok;

/** Collapses separators and common ASCII look-alikes. Used only to decide whether two DIFFERENT ids could be one person. */
export function identitySkeleton(id: string): string {
  return id
    .replace(/[._-]/g, '')
    .replace(/rn/g, 'm')
    .replace(/vv/g, 'w')
    .replace(/[01i5]/g, (c) => ({ '0': 'o', '1': 'l', i: 'l', '5': 's' })[c] as string);
}

/** True when the two canonical ids are equal or could not be told apart by eye. */
export const sameOrConfusableIdentity = (a: string, b: string): boolean => a === b || identitySkeleton(a) === identitySkeleton(b);
