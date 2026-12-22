import { describe, expect, it } from 'vitest';
import { identitySkeleton, parseCanonicalId, sameOrConfusableIdentity } from './reviewerIdentity.ts';
import { isRegisteredReviewer, registeredReviewerCount } from './reviewerRegistry.ts';
import { sha256Hex } from './sha256.ts';

describe('canonical identifiers (F2)', () => {
  it.each(['rev-1', 'a', 'jane.doe_2', 'x'.repeat(64)])('accepts %s', (id) => expect(parseCanonicalId(id)).toEqual({ ok: true, id }));

  it.each([
    ['empty', '', 'empty'],
    ['zero-width space', 'rev\u200b-1', 'whitespace_or_control'],
    ['zero-width joiner', 'rev\u200d1', 'whitespace_or_control'],
    ['BOM', '\ufeffrev-1', 'whitespace_or_control'],
    ['trailing space', 'rev-1 ', 'whitespace_or_control'],
    ['inner space', 'rev 1', 'whitespace_or_control'],
    ['tab / newline', 'rev\t1', 'whitespace_or_control'],
    ['NBSP', 'rev\u00a01', 'whitespace_or_control'],
    ['uppercase (rejected, not lowercased)', 'Rev-1', 'unsupported_characters'],
    ['Cyrillic \u0430 confusable', 'rev-\u0430', 'not_ascii'],
    ['fullwidth compatibility form', '\uff52\uff45\uff56', 'not_ascii'],
    ['ligature \ufb01 (changes under NFKC)', '\ufb01le', 'not_ascii'],
    ['combining accent', 'e\u0301', 'not_ascii'],
    ['unsupported punctuation', 'rev@1', 'unsupported_characters'],
    ['slash', 'rev/1', 'unsupported_characters'],
    ['too long', 'x'.repeat(65), 'too_long'],
  ])('rejects %s', (_label, raw, reason) => {
    expect(parseCanonicalId(raw)).toEqual({ ok: false, reason });
  });

  it.each([[42], [null], [undefined], [{}], [['a']], [true]])('rejects a non-string (%j)', (raw) => expect(parseCanonicalId(raw)).toEqual({ ok: false, reason: 'not_a_string' }));

  it('treats separators and ASCII look-alikes as the same person, and different people as different', () => {
    expect(sameOrConfusableIdentity('jane.doe', 'jane-doe')).toBe(true);
    expect(sameOrConfusableIdentity('jane.doe', 'janedoe')).toBe(true);
    expect(sameOrConfusableIdentity('rev-1', 'rev-l')).toBe(true);
    expect(sameOrConfusableIdentity('tom', 'torn')).toBe(true);
    expect(sameOrConfusableIdentity('alice', 'bob')).toBe(false);
    expect(identitySkeleton('r0b')).toBe(identitySkeleton('rob'));
  });
});

describe('reviewer registry (F5)', () => {
  it('is empty and registers nobody', () => {
    expect(registeredReviewerCount()).toBe(0);
    expect(isRegisteredReviewer('rev-1')).toBe(false);
    expect(isRegisteredReviewer('')).toBe(false);
  });
});

describe('sha256', () => {
  // vectors computed with an independent implementation (Python hashlib) and pinned here
  it.each<[string, string]>([
    ['', 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'],
    ['abc', 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'],
    ['abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq', '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1'],
    ['\u00e9\u20ac\u{1d11e} mixed unicode', '8f3e5c22ffd8de6410e5dde903a03fe09bfeaae45f2f57d2355aef85f2769cef'],
    ['a'.repeat(1000), '41edece42d63e8d9bf515a9ba6932e1c20cbc9f5a5d134645adb5db1b9737ea3'],
  ])('matches the pinned digest for input %#', (input, digest) => {
    expect(sha256Hex(input)).toBe(digest);
  });
});
