// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import {
  FIRST_REGULAR_GAME_KEY,
  getFirstRegularGameState,
  isFirstRegularGamePending,
  markFirstRegularGameDone,
  markFirstRegularGameOffered,
} from './firstRegularGamePolicy';

beforeEach(() => window.localStorage.clear());

describe('firstRegularGamePolicy', () => {
  it('starts as none and NOT pending (an existing player with no flag is never shown first-game framing)', () => {
    expect(getFirstRegularGameState()).toBe('none');
    expect(isFirstRegularGamePending()).toBe(false);
  });

  it('offered after guided completion, still pending', () => {
    markFirstRegularGameOffered();
    expect(getFirstRegularGameState()).toBe('offered');
    expect(isFirstRegularGamePending()).toBe(true);
  });

  it('done is sticky and never downgraded by a later offer', () => {
    markFirstRegularGameOffered();
    markFirstRegularGameDone();
    expect(getFirstRegularGameState()).toBe('done');
    markFirstRegularGameOffered();
    expect(getFirstRegularGameState()).toBe('done');
    expect(isFirstRegularGamePending()).toBe(false);
  });

  it('ignores unknown stored values', () => {
    window.localStorage.setItem(FIRST_REGULAR_GAME_KEY, 'banana');
    expect(getFirstRegularGameState()).toBe('none');
  });

  it('treats blocked storage as done so a returning player is never nagged, and never throws on write', () => {
    const original = Object.getOwnPropertyDescriptor(window, 'localStorage');
    Object.defineProperty(window, 'localStorage', { configurable: true, get: () => { throw new Error('blocked'); } });
    try {
      expect(getFirstRegularGameState()).toBe('done');
      expect(isFirstRegularGamePending()).toBe(false);
      expect(() => markFirstRegularGameOffered()).not.toThrow();
      expect(() => markFirstRegularGameDone()).not.toThrow();
    } finally {
      if (original) Object.defineProperty(window, 'localStorage', original);
    }
  });
});
