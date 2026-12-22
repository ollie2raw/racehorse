import { describe, expect, it } from 'vitest';
import { exactIlikeValue } from './likePattern';

describe('exactIlikeValue', () => {
  it('leaves an ordinary name alone', () => {
    expect(exactIlikeValue('Alice99')).toBe('Alice99');
  });
  it('escapes the characters a pattern match would treat as wildcards', () => {
    expect(exactIlikeValue('a_b')).toBe('a\\_b');
    expect(exactIlikeValue('100%')).toBe('100\\%');
    expect(exactIlikeValue('a\\b')).toBe('a\\\\b');
  });
  it('refuses a name PostgREST would turn into a wildcard', () => {
    expect(exactIlikeValue('a*')).toBeNull();
  });
});
