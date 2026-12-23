import { describe, expect, it } from 'vitest';
import { isDailyFritzCostliestMoveEnabled } from './dailyFritzCostliestMove';

describe('VITE_DAILY_FRITZ_COSTLIEST_MOVE', () => {
  it('is off unless it is exactly "true"', () => {
    for (const value of [undefined, '', 'false', '0', '1', 'TRUE', 'yes', true, 1]) expect(isDailyFritzCostliestMoveEnabled(value)).toBe(false);
    expect(isDailyFritzCostliestMoveEnabled('true')).toBe(true);
  });
  it('defaults to off in the test build (the flag is not set)', () => {
    expect(isDailyFritzCostliestMoveEnabled()).toBe(false);
  });
});
