// @vitest-environment jsdom
import { StrictMode } from 'react';
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { __setAnalyticsTransport } from '../../../lib/analytics';
import { gameAnalyticsMode, useGameAnalytics, type GameAnalyticsFlags } from './useGameAnalytics.ts';

const FRITZ: GameAnalyticsFlags = {
  mode: 'bot', isJourneyTrial: false, isGuidedMode: false, isGuidedV2Mode: false, isAuthoringMode: false, isAuthoringV2Mode: false,
};
const capture = vi.fn();
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const sent = async () => {
  await settle();
  return capture.mock.calls.map(([event, props]) => `${event}:${props?.mode}`);
};
type Props = { flags: GameAnalyticsFlags; gameOver: boolean };
const mount = (flags: GameAnalyticsFlags = FRITZ, gameOver = false) =>
  renderHook((p: Props) => useGameAnalytics(p.flags, p.gameOver), { initialProps: { flags, gameOver }, wrapper: StrictMode });

beforeEach(() => {
  capture.mockReset();
  __setAnalyticsTransport({ capture, identify: vi.fn(), reset: vi.fn() });
});

describe('gameAnalyticsMode', () => {
  it.each([
    ['a game against Fritz', {}, 'vs_fritz'],
    ['the guided match', { isGuidedMode: true }, 'guided'],
    ['the second guided format', { isGuidedV2Mode: true }, 'guided'],
    ['a ghost race', { mode: 'ghost' }, 'ghost'],
    ['Daily Fritz, which its own API already counts', { mode: 'daily-fritz' }, null],
    ['a Journey stage', { isJourneyTrial: true }, null],
    ['lesson authoring', { isGuidedMode: true, isAuthoringMode: true }, null],
    ['lesson authoring, second format', { isAuthoringV2Mode: true }, null],
  ] as const)('%s', (_name, over, expected) => {
    expect(gameAnalyticsMode({ ...FRITZ, ...over })).toBe(expected);
  });
});

describe('useGameAnalytics', () => {
  it('counts one start, under StrictMode and across redraws', async () => {
    const { rerender } = mount();
    rerender({ flags: { ...FRITZ }, gameOver: false });
    expect(await sent()).toEqual(['game_opened:vs_fritz']);
  });

  it('counts one finish, however often the result redraws', async () => {
    const { rerender } = mount();
    for (let i = 0; i < 3; i += 1) rerender({ flags: { ...FRITZ }, gameOver: true });
    expect(await sent()).toEqual(['game_opened:vs_fritz', 'game_completed:vs_fritz']);
  });

  it('counts a rematch as a second game', async () => {
    const { rerender } = mount();
    for (const gameOver of [true, false, true]) rerender({ flags: FRITZ, gameOver });
    expect(await sent()).toEqual([
      'game_opened:vs_fritz', 'game_completed:vs_fritz', 'game_opened:vs_fritz', 'game_completed:vs_fritz',
    ]);
  });

  it('does not count a finish for a game left early', async () => {
    mount().unmount();
    expect(await sent()).toEqual(['game_opened:vs_fritz']);
  });

  it('sends only the mode', async () => {
    mount({ ...FRITZ, isGuidedMode: true });
    await settle();
    expect(capture.mock.calls).toEqual([['game_opened', { mode: 'guided' }]]);
  });

  it('sends nothing for a mode counted elsewhere', async () => {
    mount({ ...FRITZ, mode: 'daily-fritz' }).rerender({ flags: { ...FRITZ, mode: 'daily-fritz' }, gameOver: true });
    expect(await sent()).toEqual([]);
  });

  it.each(['guided', 'vs_fritz', 'ghost'] as const)('counts %s once each way', async (name) => {
    const flags: GameAnalyticsFlags = { guided: { ...FRITZ, isGuidedMode: true }, vs_fritz: FRITZ, ghost: { ...FRITZ, mode: 'ghost' as const } }[name];
    mount(flags).rerender({ flags, gameOver: true });
    expect(await sent()).toEqual([`game_opened:${name}`, `game_completed:${name}`]);
  });

  it('counts a refresh or a new game from the menu as a new start, and never as a finish', async () => {
    mount().unmount(); // A refresh loses the local game and deals another; leaving and starting again does the same.
    mount();
    expect(await sent()).toEqual(['game_opened:vs_fritz', 'game_opened:vs_fritz']);
  });

  it('sends nothing when it mounts on a game that is already over', async () => {
    mount(FRITZ, true);
    expect(await sent()).toEqual([]);
  });

  it('counts the real game after the guided one under its own mode, even without a remount', async () => {
    const guided = { ...FRITZ, isGuidedMode: true };
    const { rerender } = mount(guided);
    rerender({ flags: FRITZ, gameOver: false }); // Left the lesson early: a start, no finish.
    rerender({ flags: FRITZ, gameOver: true });
    expect(await sent()).toEqual(['game_opened:guided', 'game_opened:vs_fritz', 'game_completed:vs_fritz']);
  });
});
