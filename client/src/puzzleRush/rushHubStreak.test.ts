import { describe, expect, it } from 'vitest';
import { resolveHubStreak } from './rushHubStreak';

const summary = (currentStreakCount: number) => ({ currentStreakCount });

describe('resolveHubStreak', () => {
  it('uses the Home daily summary streak so the hub and Home always agree', () => {
    // Home counts Daily Fritz days too; a Rush-only streak of 1 must not win.
    expect(resolveHubStreak(summary(5), 1)).toBe(5);
  });

  it('trusts a Home streak of zero over the Rush-only number', () => {
    expect(resolveHubStreak(summary(0), 3)).toBe(0);
  });

  it('falls back to the /today streak only when the summary could not be read', () => {
    expect(resolveHubStreak(undefined, 3)).toBe(3);
  });

  it('is zero when neither source has loaded', () => {
    expect(resolveHubStreak(undefined, undefined)).toBe(0);
  });

  it('treats a summary flagged completion_history_unavailable as unavailable', () => {
    expect(
      resolveHubStreak({ currentStreakCount: 0, warning: 'completion_history_unavailable' }, 4),
    ).toBe(4);
  });
});
