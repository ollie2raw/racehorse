// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MODULE_IMPORT_RECOVERY_KEY,
  isChunkLoadFailure,
  RECOVERY_WINDOW_MS,
  recoverFromChunkLoadFailure,
  reloadApp,
} from './moduleImportRecovery';

function makeStorage(initial: Record<string, string> = {}) {
  const store = { ...initial };
  return {
    getItem: (k: string) => store[k] ?? null,
    setItem: (k: string, v: string) => {
      store[k] = v;
    },
    removeItem: (k: string) => {
      delete store[k];
    },
    _store: store,
  };
}

function makeDeps(initial: Record<string, string> = {}) {
  const storage = makeStorage(initial);
  const reload = vi.fn();
  const clock = { t: 1_000_000 };
  const deps = {
    storage,
    reload,
    href: '/solo?tier=elite#top',
    now: () => clock.t,
    version: 'v1',
  };
  return { storage, reload, clock, href: deps.href, deps };
}

describe('isChunkLoadFailure', () => {
  it.each([
    // Safari / WebKit — the wording in the production report.
    'Importing a module script failed.',
    // Chromium.
    'Failed to fetch dynamically imported module: https://x/assets/a.js',
    // Firefox.
    'error loading dynamically imported module',
    // Vite's preload helper.
    'Unable to preload CSS for /assets/a.css',
  ])('recognises %s', (message) => {
    expect(isChunkLoadFailure(new Error(message))).toBe(true);
  });

  it.each([
    'Cannot read properties of undefined',
    'NetworkError when attempting to fetch resource.',
    'It is not your turn.',
  ])('does not claim %s', (message) => {
    expect(isChunkLoadFailure(new Error(message))).toBe(false);
  });

  it('handles a non-Error without throwing', () => {
    expect(isChunkLoadFailure('Importing a module script failed.')).toBe(true);
    expect(isChunkLoadFailure(undefined)).toBe(false);
    expect(isChunkLoadFailure({ nope: true })).toBe(false);
  });
});

describe('recoverFromChunkLoadFailure', () => {
  let ctx: ReturnType<typeof makeDeps>;
  beforeEach(() => {
    ctx = makeDeps();
  });

  it('ignores anything that is not a chunk failure', () => {
    const outcome = recoverFromChunkLoadFailure(new Error('It is not your turn.'), ctx.deps);

    expect(outcome).toBe('ignored');
    expect(ctx.reload).not.toHaveBeenCalled();
  });

  it('reloads once, busting the cached entry HTML', () => {
    const outcome = recoverFromChunkLoadFailure(
      new Error('Importing a module script failed.'),
      ctx.deps,
    );

    expect(outcome).toBe('reloaded');
    expect(ctx.reload).toHaveBeenCalledTimes(1);
    const target = ctx.reload.mock.calls[0]![0] as string;
    expect(target).toContain('/solo');
    expect(target).toMatch(/rh_reload=\d+/);
    // Query and hash survive: the reload must land the user where they were.
    expect(target).toContain('tier=elite');
    expect(target).toContain('#top');
  });

  it('refuses a second reload in the same tab, so a broken deploy cannot loop', () => {
    recoverFromChunkLoadFailure(new Error('Importing a module script failed.'), ctx.deps);
    ctx.reload.mockClear();

    const outcome = recoverFromChunkLoadFailure(
      new Error('Importing a module script failed.'),
      ctx.deps,
    );

    expect(outcome).toBe('already-attempted');
    expect(ctx.reload).not.toHaveBeenCalled();
  });

  it('does not clear the guard just because the app loaded (a persistent failure cannot loop)', () => {
    recoverFromChunkLoadFailure(new Error('Importing a module script failed.'), ctx.deps);
    ctx.reload.mockClear();
    // A fresh page load a minute later hits the same broken chunk.
    ctx.clock.t += 60_000;

    for (let i = 0; i < 5; i++) {
      expect(
        recoverFromChunkLoadFailure(new Error('Importing a module script failed.'), ctx.deps),
      ).toBe('already-attempted');
    }
    expect(ctx.reload).not.toHaveBeenCalled();
  });

  it('allows one more reload once the window has expired', () => {
    recoverFromChunkLoadFailure(new Error('Importing a module script failed.'), ctx.deps);
    ctx.reload.mockClear();
    ctx.clock.t += RECOVERY_WINDOW_MS + 1;

    expect(
      recoverFromChunkLoadFailure(new Error('Importing a module script failed.'), ctx.deps),
    ).toBe('reloaded');
    expect(ctx.reload).toHaveBeenCalledTimes(1);
    // And is bounded again straight after.
    expect(
      recoverFromChunkLoadFailure(new Error('Importing a module script failed.'), ctx.deps),
    ).toBe('already-attempted');
  });

  it('recovers after a new deployment: a different app version is not blocked by the old stamp', () => {
    recoverFromChunkLoadFailure(new Error('Importing a module script failed.'), ctx.deps);
    ctx.reload.mockClear();

    const outcome = recoverFromChunkLoadFailure(new Error('Importing a module script failed.'), {
      ...ctx.deps,
      version: 'v2',
    });

    expect(outcome).toBe('reloaded');
    expect(ctx.reload).toHaveBeenCalledTimes(1);
  });

  it('stores a timestamped record', () => {
    recoverFromChunkLoadFailure(new Error('Importing a module script failed.'), ctx.deps);
    expect(JSON.parse(ctx.storage.getItem(MODULE_IMPORT_RECOVERY_KEY)!)).toEqual({
      t: 1_000_000,
      v: 'v1',
    });
  });

  it('reloadApp is an unguarded, cache-busted reload', () => {
    reloadApp(ctx.deps);
    reloadApp(ctx.deps);
    expect(ctx.reload).toHaveBeenCalledTimes(2);
    expect(ctx.reload.mock.calls[0]![0]).toMatch(/rh_reload=\d+/);
  });

  it('does not throw when storage is unavailable', () => {
    const hostile = {
      getItem: () => {
        throw new Error('storage disabled');
      },
      setItem: () => {
        throw new Error('storage disabled');
      },
      removeItem: () => {
        throw new Error('storage disabled');
      },
    };
    const reload = vi.fn();

    expect(() =>
      recoverFromChunkLoadFailure(new Error('Importing a module script failed.'), {
        storage: hostile,
        reload,
        href: '/',
      }),
    ).not.toThrow();
    expect(reload).not.toHaveBeenCalled();
  });

  it('does not stack cache-busting params across reloads', () => {
    const deps = { ...ctx.deps, href: '/solo?rh_reload=111' };

    recoverFromChunkLoadFailure(new Error('Importing a module script failed.'), deps);

    const target = ctx.reload.mock.calls[0]![0] as string;
    expect(target.match(/rh_reload=/g)).toHaveLength(1);
  });
});
