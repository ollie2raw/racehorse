// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import mainSource from '../main.tsx?raw';
import { stripCacheBustParam } from './moduleImportRecovery';

describe('stripCacheBustParam wiring', () => {
  it('main.tsx calls it on the production path: after hash migration, before the app createRoot (not only in the dev harness)', () => {
    const src: string = mainSource;
    const call = src.indexOf('stripCacheBustParam();');
    const migrate = src.indexOf('migrateLegacyHashRoute();');
    const roots = [...src.matchAll(/createRoot\(/g)].map((m) => m.index!);
    const appRoot = roots[roots.length - 1];
    expect(call).toBeGreaterThan(migrate);
    expect(call).toBeLessThan(appRoot);
    // the dev harness branch ends with `return;` — the call must be past it
    expect(call).toBeGreaterThan(src.indexOf('PuzzleSprintDevHarness />'));
    expect(call).toBeGreaterThan(src.indexOf('    return;\n  }'));
  });

  it('with the real history API: keeps history.state, hash and other params; no-op without the param', () => {
    window.history.replaceState({ k: 1 }, '', '/play?room=AB&rh_reload=123#x');
    expect(stripCacheBustParam()).toBe(true);
    expect(window.location.pathname + window.location.search + window.location.hash).toBe('/play?room=AB#x');
    expect(window.history.state).toEqual({ k: 1 });
    expect(stripCacheBustParam()).toBe(false);
    expect(window.location.search).toBe('?room=AB');
  });
});
