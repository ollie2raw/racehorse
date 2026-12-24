// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const preloads = vi.hoisted(() => ({ calls: [] as string[] }));
vi.mock('./lazyScreen', () => ({
  lazyScreen: (loader: unknown) => {
    const id = String(loader).match(/(BotMatchScreen|PlayVsFritz|DailyFritzScreen|SinglePlayerHubScreen)/)?.[1] ?? 'unknown';
    return { preload: () => { preloads.calls.push(id); return Promise.resolve(); }, isLoaded: () => false };
  },
}));

import { useScreenPrefetch } from './screenPrefetch';

describe('useScreenPrefetch on Home', () => {
  beforeEach(() => {
    preloads.calls.length = 0;
    vi.stubGlobal('requestIdleCallback', (run: () => void) => { run(); return 1; });
    vi.stubGlobal('cancelIdleCallback', () => undefined);
  });
  afterEach(() => vi.unstubAllGlobals());

  // The bot engine, guided lessons and review code left the entry bundle (they were fetched on every cold load). Players who tap
  // Single Player -> Play vs Fritz straight after Home must not wait for them, so Home warms the match screen while idle.
  it('warms the hub, Play vs Fritz and Daily Fritz when idle, and the match screen a few seconds later (not inside the LCP window)', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { unmount } = renderHook(() => useScreenPrefetch('home'));
    expect([...preloads.calls].sort()).toEqual(['DailyFritzScreen', 'PlayVsFritz', 'SinglePlayerHubScreen']);
    vi.advanceTimersByTime(3000);
    expect([...preloads.calls].sort()).toEqual(['BotMatchScreen', 'DailyFritzScreen', 'PlayVsFritz', 'SinglePlayerHubScreen']);
    unmount();
    vi.useRealTimers();
  });

  it('does not warm the match screen if the player leaves Home first', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { unmount } = renderHook(() => useScreenPrefetch('home'));
    unmount();
    vi.advanceTimersByTime(10_000);
    expect(preloads.calls).not.toContain('BotMatchScreen');
    vi.useRealTimers();
  });
});
