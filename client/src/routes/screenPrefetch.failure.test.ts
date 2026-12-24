// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';

const recovery = vi.hoisted(() => ({ recoverFromChunkLoadFailure: vi.fn(), reloadApp: vi.fn() }));
vi.mock('../debug/moduleImportRecovery', async (importOriginal) => ({ ...(await importOriginal<object>()), ...recovery }));
vi.mock('./lazyScreen', () => ({
  lazyScreen: () => ({ preload: () => Promise.reject(new Error('Failed to fetch dynamically imported module')), isLoaded: () => false }),
}));

import { prefetchScreen } from './screenPrefetch';

afterEach(() => vi.clearAllMocks());

describe('a failed prefetch', () => {
  // Stale-chunk recovery (a page reload) runs only from the ErrorBoundary, where a chunk failure has broken something on screen.
  // A prefetch is a bet on a screen the player has not opened: its failure must be swallowed, never reload a working page, and the
  // real navigation retries the load.
  it('is swallowed (vitest fails the run on an unhandled rejection): no stale-chunk recovery', async () => {
    expect(() => prefetchScreen('botMatch')).not.toThrow();
    await new Promise((r) => setTimeout(r, 20));
    expect(recovery.recoverFromChunkLoadFailure).not.toHaveBeenCalled();
    expect(recovery.reloadApp).not.toHaveBeenCalled();
  });
});
