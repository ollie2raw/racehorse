import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  bustedHref,
  recoverFromChunkLoadFailure,
  reloadApp,
  stripCacheBustParam,
} from './moduleImportRecovery';

const CHUNK = new Error('Failed to fetch dynamically imported module: https://x/a.js');

function blockedSessionStorage() {
  const original = Object.getOwnPropertyDescriptor(window, 'sessionStorage');
  Object.defineProperty(window, 'sessionStorage', {
    configurable: true,
    get() {
      throw new DOMException('denied', 'SecurityError');
    },
  });
  return () => {
    if (original) Object.defineProperty(window, 'sessionStorage', original);
  };
}

describe('moduleImportRecovery adversarial', () => {
  let restore: (() => void) | null = null;
  afterEach(() => {
    restore?.();
    restore = null;
  });

  it('does not throw (and does not reload) when window.sessionStorage access itself throws', () => {
    restore = blockedSessionStorage();
    // Runs inside componentDidCatch: a throw here would take the whole app down.
    expect(() => recoverFromChunkLoadFailure(CHUNK)).not.toThrow();
    expect(recoverFromChunkLoadFailure(CHUNK)).not.toBe('reloaded');
  });

  it('reloadApp does not throw when window.sessionStorage access throws', () => {
    restore = blockedSessionStorage();
    expect(() => reloadApp()).not.toThrow();
  });

  it('keeps the whole hash even when it contains a second #', () => {
    expect(bustedHref('/a?room=ABC#x#y', 1)).toBe('/a?room=ABC&rh_reload=1#x#y');
  });

  it('preserves existing query params and replaces a stale rh_reload', () => {
    expect(bustedHref('/play?room=AB12&rh_reload=5&x=1', 9)).toBe('/play?room=AB12&x=1&rh_reload=9');
  });

  it('reloadApp (default deps) still reloads when sessionStorage is blocked: it never needs the guard', () => {
    restore = blockedSessionStorage();
    const reload = vi.fn();
    reloadApp({ reload, href: '/a?x=1' });
    expect(reload).toHaveBeenCalledTimes(1);
    expect(reload.mock.calls[0]![0]).toMatch(/^\/a\?x=1&rh_reload=\d+$/);
  });

  describe('storage failure modes (injected deps)', () => {
    const base = { href: '/', now: () => 1000, version: 'v1' };
    const mk = (over: Partial<Storage>) => ({
      getItem: () => null,
      setItem: () => undefined,
      removeItem: () => undefined,
      ...over,
    });

    it('getItem throws: no reload', () => {
      const reload = vi.fn();
      const storage = mk({ getItem: () => { throw new DOMException('denied', 'SecurityError'); } });
      expect(recoverFromChunkLoadFailure(CHUNK, { ...base, storage, reload })).toBe('already-attempted');
      expect(reload).not.toHaveBeenCalled();
    });

    it('setItem throws: no reload (cannot stamp, so cannot bound)', () => {
      const reload = vi.fn();
      const storage = mk({ setItem: () => { throw new Error('boom'); } });
      expect(recoverFromChunkLoadFailure(CHUNK, { ...base, storage, reload })).toBe('already-attempted');
      expect(reload).not.toHaveBeenCalled();
    });

    it('quota exceeded on setItem: no reload', () => {
      const reload = vi.fn();
      const storage = mk({ setItem: () => { throw new DOMException('full', 'QuotaExceededError'); } });
      expect(recoverFromChunkLoadFailure(CHUNK, { ...base, storage, reload })).toBe('already-attempted');
      expect(reload).not.toHaveBeenCalled();
    });

    it('reload itself throwing is contained', () => {
      const reload = vi.fn(() => { throw new Error('nav blocked'); });
      expect(recoverFromChunkLoadFailure(CHUNK, { ...base, storage: mk({}), reload })).toBe('already-attempted');
    });
  });

  describe('stripCacheBustParam', () => {
    it('removes only rh_reload, keeping other params and the hash', () => {
      const replace = vi.fn();
      expect(stripCacheBustParam({ pathname: '/play', search: '?room=AB&rh_reload=9&x=1', hash: '#h' }, replace)).toBe(true);
      expect(replace).toHaveBeenCalledWith('/play?room=AB&x=1#h');
    });
    it('drops the ? when it was the only param', () => {
      const replace = vi.fn();
      stripCacheBustParam({ pathname: '/', search: '?rh_reload=9', hash: '' }, replace);
      expect(replace).toHaveBeenCalledWith('/');
    });
    it('is a no-op without the param, and never throws', () => {
      const replace = vi.fn();
      expect(stripCacheBustParam({ pathname: '/', search: '?a=1', hash: '' }, replace)).toBe(false);
      expect(replace).not.toHaveBeenCalled();
      expect(stripCacheBustParam({ pathname: '/', search: '?rh_reload=1', hash: '' }, () => { throw new Error('x'); })).toBe(false);
    });
    it('cannot defeat the loop guard: a stamped tab still refuses after the param is gone', () => {
      const store = new Map<string, string>();
      const storage = {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, v),
        removeItem: (k: string) => void store.delete(k),
      };
      const reload = vi.fn();
      const deps = { storage, reload, href: '/', now: () => 5, version: 'v' };
      expect(recoverFromChunkLoadFailure(CHUNK, deps)).toBe('reloaded');
      stripCacheBustParam({ pathname: '/', search: '?rh_reload=5', hash: '' }, () => undefined);
      expect(recoverFromChunkLoadFailure(CHUNK, deps)).toBe('already-attempted');
      expect(reload).toHaveBeenCalledTimes(1);
    });
  });
});
