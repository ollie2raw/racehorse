import { act, render, screen, fireEvent } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BotMatchFirstGameHints, FIRST_GAME_HINT_VISIBLE_MS } from './BotMatchFirstGameHints';
import { FIRST_GAME_HINTS_KEY } from '../utils/firstGameHints';
import { FIRST_REGULAR_GAME_KEY } from '../../../home/firstRegularGamePolicy';

type Props = Parameters<typeof BotMatchFirstGameHints>[0];

function props(over: { drawEnabled?: boolean; standalone?: boolean } = {}): Record<string, unknown> {
  const { drawEnabled = true, standalone = true } = over;
  return {
    match: { handNumber: 1, currentPlayer: 'you', handOver: false, gameOver: false, board: null, boneyard: [], winningScore: 60,
      players: { you: { score: 0, hand: [] }, bot: { score: 0, hand: [] } } },
    layout: { isPlayVsFritzGameOver: standalone, isGuidedMode: false, isGuidedV2Mode: false, isAuthoringMode: false,
      isAuthoringV2Mode: false, isDailyFritzMode: false, isJourneyTrial: false, isGhostMode: false },
    hud: { preGameDraw: { drawState: { phase: 'pick-player' }, isPlayerPickEnabled: drawEnabled }, handReveal: null },
    board: { scoreToast: null, openEndsSum: 0, viewingHistory: false },
    hand: { playableTileKeys: new Set<string>() },
    coach: { isGuidedMode: false, isAuthoringMode: false, isAuthoringV2Mode: false },
  };
}

describe('BotMatchFirstGameHints', () => {
  beforeEach(() => { window.localStorage.clear(); window.localStorage.setItem(FIRST_REGULAR_GAME_KEY, 'offered'); vi.useFakeTimers(); });
  afterEach(() => vi.useRealTimers());

  it('shows the opening hint once, auto-dismisses, never again', () => {
    const view = render(<BotMatchFirstGameHints {...(props() as Props)} />);
    expect(screen.getByText(/the bigger one plays first/)).toBeTruthy();
    expect(screen.getByRole('status')).toBeTruthy();
    expect(JSON.parse(window.localStorage.getItem(FIRST_GAME_HINTS_KEY)!)).toEqual({ seen: ['opening'] });
    act(() => { vi.advanceTimersByTime(FIRST_GAME_HINT_VISIBLE_MS + 10); });
    expect(screen.queryByText(/bigger one/)).toBeNull();
    view.rerender(<BotMatchFirstGameHints {...(props() as Props)} />);
    expect(screen.queryByText(/bigger one/)).toBeNull();
    view.unmount();
    render(<BotMatchFirstGameHints {...(props() as Props)} />); // a second game
    expect(screen.queryByText(/bigger one/)).toBeNull();
  });

  it('the close button dismisses', () => {
    render(<BotMatchFirstGameHints {...(props() as Props)} />);
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss hint' }));
    expect(screen.queryByText(/bigger one/)).toBeNull();
  });

  it('a tap anywhere outside the strip dismisses it without being stopped', () => {
    render(<BotMatchFirstGameHints {...(props() as Props)} />);
    expect(screen.getByText(/bigger one/)).toBeTruthy();
    const seen: boolean[] = [];
    const listener = (e: Event) => seen.push(e.defaultPrevented);
    document.body.addEventListener('pointerdown', listener);
    act(() => { document.body.dispatchEvent(new Event('pointerdown', { bubbles: true, cancelable: true })); });
    document.body.removeEventListener('pointerdown', listener);
    expect(seen).toEqual([false]); // reached the target, not prevented
    expect(screen.queryByText(/bigger one/)).toBeNull();
  });

  it('a tap on the strip itself does not dismiss it', () => {
    render(<BotMatchFirstGameHints {...(props() as Props)} />);
    act(() => { screen.getByText(/bigger one/).dispatchEvent(new Event('pointerdown', { bubbles: true })); });
    expect(screen.getByText(/bigger one/)).toBeTruthy();
  });

  it('shows nothing with no flag (veteran), or after done', () => {
    for (const state of [null, 'done']) {
      window.localStorage.clear();
      if (state) window.localStorage.setItem(FIRST_REGULAR_GAME_KEY, state);
      const view = render(<BotMatchFirstGameHints {...(props() as Props)} />);
      expect(view.container.querySelector('[data-ui="first-game-hint"]')).toBeNull();
      view.unmount();
    }
  });

  it('shows nothing after the first regular game is done, outside standalone play, or with blocked storage', () => {
    window.localStorage.setItem(FIRST_REGULAR_GAME_KEY, 'done');
    const done = render(<BotMatchFirstGameHints {...(props() as Props)} />);
    expect(done.container.querySelector('[data-ui="first-game-hint"]')).toBeNull();
    done.unmount();
    window.localStorage.clear();
    window.localStorage.setItem(FIRST_REGULAR_GAME_KEY, 'offered');
    const other = render(<BotMatchFirstGameHints {...(props({ standalone: false }) as Props)} />);
    expect(other.container.querySelector('[data-ui="first-game-hint"]')).toBeNull();
    other.unmount();
    const original = Object.getOwnPropertyDescriptor(window, 'localStorage')!;
    Object.defineProperty(window, 'localStorage', { configurable: true, get() { throw new Error('blocked'); } });
    try {
      const blocked = render(<BotMatchFirstGameHints {...(props() as Props)} />);
      expect(blocked.container.querySelector('[data-ui="first-game-hint"]')).toBeNull();
    } finally {
      Object.defineProperty(window, 'localStorage', original);
    }
  });
});
