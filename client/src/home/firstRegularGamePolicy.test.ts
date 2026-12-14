// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import {
  FIRST_REGULAR_GAME_KEY,
  getFirstRegularGameState,
  isFirstRegularGamePending,
  markFirstRegularGameDone,
  markFirstRegularGameNew,
  markFirstRegularGameOffered,
  type FirstRegularGameState,
} from './firstRegularGamePolicy';

beforeEach(() => window.localStorage.clear());
const seed = (s: FirstRegularGameState) => window.localStorage.setItem(FIRST_REGULAR_GAME_KEY, s);
const stored = () => window.localStorage.getItem(FIRST_REGULAR_GAME_KEY);

describe('firstRegularGamePolicy state machine', () => {
  it('no flag is none and NOT pending (every existing player)', () => {
    expect(getFirstRegularGameState()).toBe('none');
    expect(isFirstRegularGamePending()).toBe(false);
  });

  it('markNew: none -> new only; pending', () => {
    markFirstRegularGameNew();
    expect(getFirstRegularGameState()).toBe('new');
    expect(isFirstRegularGamePending()).toBe(true);
  });

  it.each(['new', 'offered', 'done'] as const)('markNew is a no-op from %s', (s) => {
    seed(s);
    markFirstRegularGameNew();
    expect(stored()).toBe(s);
  });

  it('markOffered: new -> offered only; pending', () => {
    seed('new');
    markFirstRegularGameOffered();
    expect(getFirstRegularGameState()).toBe('offered');
    expect(isFirstRegularGamePending()).toBe(true);
  });

  it('markOffered is a no-op from none (no key written), offered and done', () => {
    markFirstRegularGameOffered();
    expect(stored()).toBeNull();
    seed('offered');
    markFirstRegularGameOffered();
    expect(stored()).toBe('offered');
    seed('done');
    markFirstRegularGameOffered();
    expect(stored()).toBe('done');
  });

  it('done is sticky from any state and not pending', () => {
    for (const s of ['none', 'new', 'offered'] as const) {
      window.localStorage.clear();
      if (s !== 'none') seed(s);
      markFirstRegularGameDone();
      expect(getFirstRegularGameState()).toBe('done');
      expect(isFirstRegularGamePending()).toBe(false);
    }
    markFirstRegularGameNew();
    markFirstRegularGameOffered();
    expect(getFirstRegularGameState()).toBe('done');
  });

  it('unknown stored values read as none', () => {
    window.localStorage.setItem(FIRST_REGULAR_GAME_KEY, 'banana');
    expect(getFirstRegularGameState()).toBe('none');
    expect(isFirstRegularGamePending()).toBe(false);
  });

  it('blocked storage reads as done (never pending) and never throws on write', () => {
    const original = Object.getOwnPropertyDescriptor(window, 'localStorage');
    Object.defineProperty(window, 'localStorage', { configurable: true, get: () => { throw new Error('blocked'); } });
    try {
      expect(getFirstRegularGameState()).toBe('done');
      expect(isFirstRegularGamePending()).toBe(false);
      expect(() => markFirstRegularGameNew()).not.toThrow();
      expect(() => markFirstRegularGameOffered()).not.toThrow();
      expect(() => markFirstRegularGameDone()).not.toThrow();
    } finally {
      if (original) Object.defineProperty(window, 'localStorage', original);
    }
  });
});
