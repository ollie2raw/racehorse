// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import {
  clearGuestTrial,
  FUNNEL_TTL_MS,
  hasGuestTrial,
  rememberFunnelReturn,
  rememberGuestTrial,
  takeFunnelReturn,
} from './guestFunnelStorage';

beforeEach(() => {
  localStorage.clear();
});

describe('guest trial marker', () => {
  it('is absent until a practice game is started from the funnel, then expires', () => {
    expect(hasGuestTrial(1000)).toBe(false);
    rememberGuestTrial(1000);
    expect(hasGuestTrial(1000 + 5)).toBe(true);
    expect(hasGuestTrial(1000 + FUNNEL_TTL_MS + 1)).toBe(false);
  });

  it('can be cleared', () => {
    rememberGuestTrial(1000);
    clearGuestTrial();
    expect(hasGuestTrial(1001)).toBe(false);
  });

  it('treats tampered or unreadable values as absent', () => {
    localStorage.setItem('rh.guestFunnel.trial.v1', '{"at":"x"}');
    expect(hasGuestTrial(1)).toBe(false);
    localStorage.setItem('rh.guestFunnel.trial.v1', 'not json');
    expect(hasGuestTrial(1)).toBe(false);
  });
});

describe('funnel return', () => {
  it('returns the remembered mode once, then nothing', () => {
    rememberFunnelReturn('dailyFritz', 1000);
    expect(takeFunnelReturn(2000)).toBe('dailyFritz');
    expect(takeFunnelReturn(2001)).toBeNull();
  });

  it('accepts only the two funnel modes', () => {
    rememberFunnelReturn('admin' as never, 1000);
    expect(takeFunnelReturn(1001)).toBeNull();
    localStorage.setItem('rh.guestFunnel.return.v1', JSON.stringify({ mode: 'puzzleRush', at: 1000 }));
    expect(takeFunnelReturn(1001)).toBe('puzzleRush');
    localStorage.setItem('rh.guestFunnel.return.v1', JSON.stringify({ mode: '/players/x', at: 1000 }));
    expect(takeFunnelReturn(1001)).toBeNull();
  });

  it('drops an expired or future-dated entry and still removes it', () => {
    rememberFunnelReturn('dailyFritz', 1000);
    expect(takeFunnelReturn(1000 + FUNNEL_TTL_MS + 1)).toBeNull();
    expect(localStorage.getItem('rh.guestFunnel.return.v1')).toBeNull();
    rememberFunnelReturn('dailyFritz', 1_000_000);
    expect(takeFunnelReturn(1000)).toBeNull();
  });

  it('never throws when storage is unavailable', () => {
    const real = Storage.prototype.setItem;
    Storage.prototype.setItem = () => { throw new Error('denied'); };
    try {
      expect(() => rememberFunnelReturn('dailyFritz')).not.toThrow();
      expect(() => rememberGuestTrial()).not.toThrow();
    } finally {
      Storage.prototype.setItem = real;
    }
  });

  it('does not touch the player-profile return path', () => {
    rememberFunnelReturn('dailyFritz', 1000);
    expect(localStorage.getItem('rh.returnPath.v1')).toBeNull();
  });
});
