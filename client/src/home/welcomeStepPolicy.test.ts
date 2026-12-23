// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  WELCOME_STEP_KEY_PREFIX,
  hasFinishedWelcomeStep,
  markWelcomeStepDone,
  pickWelcomeStep,
  shouldShowWelcomeCard,
  type WelcomeStepState,
} from './welcomeStepPolicy';

const all: WelcomeStepState = {
  guided: true,
  guidedDone: false,
  daily: true,
  dailyDone: false,
  fritz: true,
};

const realStorage = Object.getOwnPropertyDescriptor(window, 'localStorage');
function blockStorage() {
  Object.defineProperty(window, 'localStorage', { configurable: true, get: () => { throw new Error('blocked'); } });
}

afterEach(() => {
  if (realStorage) Object.defineProperty(window, 'localStorage', realStorage);
  vi.restoreAllMocks();
  window.localStorage.clear();
});

describe('pickWelcomeStep decision table', () => {
  it('a: guided first when available and not completed', () => {
    expect(pickWelcomeStep(all)).toBe('guided');
  });
  it('b: daily warm-up when guided is completed', () => {
    expect(pickWelcomeStep({ ...all, guidedDone: true })).toBe('daily');
  });
  it('b: daily warm-up when guided is unavailable', () => {
    expect(pickWelcomeStep({ ...all, guided: false })).toBe('daily');
  });
  it('c: Play Fritz when daily is completed or unavailable', () => {
    expect(pickWelcomeStep({ ...all, guidedDone: true, dailyDone: true })).toBe('fritz');
    expect(pickWelcomeStep({ ...all, guidedDone: true, daily: false })).toBe('fritz');
  });
  it('never offers an unavailable destination', () => {
    expect(pickWelcomeStep({ ...all, guidedDone: true, daily: false, fritz: false })).toBeNull();
    expect(pickWelcomeStep({ guided: false, guidedDone: false, daily: false, dailyDone: false, fritz: false })).toBeNull();
  });
  it('a returning player who finished everything gets Play Fritz, never guided or daily', () => {
    expect(pickWelcomeStep({ ...all, guidedDone: true, dailyDone: true })).toBe('fritz');
  });
});

describe('welcome persistence (once per account)', () => {
  it('is per user id: two accounts on one device are independent', () => {
    expect(hasFinishedWelcomeStep('u1')).toBe(false);
    markWelcomeStepDone('u1');
    expect(hasFinishedWelcomeStep('u1')).toBe(true);
    expect(hasFinishedWelcomeStep('u2')).toBe(false);
    expect(window.localStorage.getItem(`${WELCOME_STEP_KEY_PREFIX}u1`)).toBe('1');
  });
  it('survives sign-out and sign-in (nothing clears it)', () => {
    markWelcomeStepDone('u1');
    expect(hasFinishedWelcomeStep('u1')).toBe(true);
  });
  it('reads as finished when storage throws, so nothing shows', () => {
    blockStorage();
    expect(hasFinishedWelcomeStep('u1')).toBe(true);
  });
  it('does not throw when writing fails', () => {
    blockStorage();
    expect(() => markWelcomeStepDone('u1')).not.toThrow();
  });
});

describe('shouldShowWelcomeCard', () => {
  it('shows for a user id that has not finished, when ok', () => {
    expect(shouldShowWelcomeCard('u1', true)).toBe(true);
  });
  it('not for guests (no id), when not ok, or after it was finished for that account', () => {
    expect(shouldShowWelcomeCard(null, true)).toBe(false);
    expect(shouldShowWelcomeCard('u1', false)).toBe(false);
    markWelcomeStepDone('u1');
    expect(shouldShowWelcomeCard('u1', true)).toBe(false);
    expect(shouldShowWelcomeCard('u2', true)).toBe(true);
  });
});
