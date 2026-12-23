// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RETURN_PATH_TTL_MS, rememberReturnPath, safeReturnPath, takeReturnPath } from './returnPath';

describe('safeReturnPath', () => {
  const accepted: Array<[string, string]> = [
    ['/players/maya', '/players/maya'],
    ['/players/Maya_01', '/players/Maya_01'],
    ['/players/abc', '/players/abc'],
    ['/players/maya/', '/players/maya'],
    ['/players/' + 'a'.repeat(32), '/players/' + 'a'.repeat(32)],
  ];
  it.each(accepted)('accepts %s', (raw, out) => {
    expect(safeReturnPath(raw)).toBe(out);
  });

  const rejected: unknown[] = [
    '', ' ', '/', '/players', '/players/', '//players/maya', '//evil.com', '//evil.com/players/maya',
    'https://evil.com/players/maya', 'http://playracehorse.com/players/maya', 'javascript:alert(1)',
    'JaVaScRiPt:alert(1)', 'data:text/html,x', '/\\evil.com', '\\\\evil.com', '/players\\maya', '/players/maya\\x',
    '/players/%2fevil', '/players/%2Fevil', '/players/%5cevil', '/players/%5Cevil', '/players/ma%2fya',
    '/players/maya%00', '/players/%00', '/players/maya%0d%0a', '/players/maya\r\nSet-Cookie: a=b', '/players/maya\n',
    '/players/maya\t', '/players/ma ya', ' /players/maya', '/players/maya ', '/players/\u0000', '/players/ma​ya',
    '/players/..', '/players/.', '/players/../admin', '/players/maya/..', '/players/maya/extra', '/players/maya/friends',
    '/players//maya', '/players/maya?x=1', '/players/maya#x', '/players/maya?next=//evil.com', '/players/maya%3fx',
    '/players/maya%23x', '/players/%2e%2e', '/players/maya%25', '/players/maya%', '/players/ma:ya', '/players/@maya',
    '/players/ma<script>', '/players/ma"ya', "/players/ma'ya", '/players/ma.ya', '/players/maya;x', '/players/éa',
    '/PLAYERS/maya', '/player/maya', '/admin', '/settings', '/players/' + 'a'.repeat(33), '/players/' + 'a'.repeat(5000),
    'x'.repeat(100000), null, undefined, 42, {}, [], ['/players/maya'], true, Symbol('x'),
    { toString: () => '/players/maya' },
  ];
  it.each(rejected.map((v, i) => [i, v] as const))('rejects odd input #%i', (_i, raw) => {
    expect(safeReturnPath(raw)).toBeNull();
  });
});

describe('return path store', () => {
  beforeEach(() => { localStorage.clear(); });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('stores then consumes exactly once', () => {
    rememberReturnPath('/players/maya', 1000);
    expect(takeReturnPath(2000)).toBe('/players/maya');
    expect(takeReturnPath(2000)).toBeNull();
  });
  it('ignores and clears an expired entry', () => {
    rememberReturnPath('/players/maya', 1000);
    expect(takeReturnPath(1000 + RETURN_PATH_TTL_MS + 1)).toBeNull();
    expect(takeReturnPath(1500)).toBeNull();
  });
  it('does not store an unsafe path', () => {
    rememberReturnPath('//evil.com', 1000);
    expect(takeReturnPath(1500)).toBeNull();
  });
  it('re-validates a tampered stored value', () => {
    localStorage.setItem('rh.returnPath.v1', JSON.stringify({ path: '//evil.com', at: 1000 }));
    expect(takeReturnPath(1500)).toBeNull();
    localStorage.setItem('rh.returnPath.v1', 'not json');
    expect(takeReturnPath(1500)).toBeNull();
    localStorage.setItem('rh.returnPath.v1', JSON.stringify({ path: '/players/maya', at: 'x' }));
    expect(takeReturnPath(1500)).toBeNull();
  });
  it('degrades silently when storage throws', () => {
    const boom = () => { throw new Error('denied'); };
    vi.stubGlobal('localStorage', { setItem: boom, getItem: boom, removeItem: boom });
    expect(() => rememberReturnPath('/players/maya', 1)).not.toThrow();
    expect(takeReturnPath(2)).toBeNull();
  });
});
