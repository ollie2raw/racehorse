import { describe, expect, it } from 'vitest';
import { computeStreak, streakWindowStartKey, STREAK_LOOKBACK_DAYS } from './dailyStreak';
import { shiftDateKey } from './shared/pacificDate';

const TODAY = '2026-09-10';
const back = (n: number) => shiftDateKey(TODAY, -n);

describe('computeStreak', () => {
  it('today done: counts today and the run behind it', () => {
    expect(computeStreak([TODAY, back(1), back(2)], TODAY)).toEqual({ current: 3, best: 3 });
  });
  it('today open, yesterday done: anchors on yesterday', () => {
    expect(computeStreak([back(1), back(2)], TODAY).current).toBe(2);
  });
  it('yesterday missed and today open: 0 (best still kept)', () => {
    expect(computeStreak([back(2), back(3), back(4)], TODAY)).toEqual({ current: 0, best: 3 });
  });
  it('today done after a missed yesterday: 1', () => {
    expect(computeStreak([TODAY, back(2), back(3)], TODAY)).toEqual({ current: 1, best: 2 });
  });
  it('gaps split runs; best is the longest', () => {
    const days = [TODAY, back(1), back(3), back(4), back(5), back(6), back(8)];
    expect(computeStreak(days, TODAY)).toEqual({ current: 2, best: 4 });
  });
  it('empty input', () => {
    expect(computeStreak([], TODAY)).toEqual({ current: 0, best: 0 });
  });
  it('a 400-day run is not truncated', () => {
    const days = Array.from({ length: 400 }, (_, i) => back(i));
    expect(computeStreak(days, TODAY)).toEqual({ current: 400, best: 400 });
  });
  it('unsorted and duplicate input', () => {
    const days = [back(2), TODAY, back(1), back(1), TODAY, back(2)];
    expect(computeStreak(days, TODAY)).toEqual({ current: 3, best: 3 });
  });
  it('ignores malformed keys', () => {
    expect(computeStreak(['', 'nope', TODAY], TODAY).current).toBe(1);
  });
  it('walks across the spring-forward date in America/Los_Angeles (2026-03-08)', () => {
    const days = ['2026-03-10', '2026-03-09', '2026-03-08', '2026-03-07', '2026-03-06'];
    expect(computeStreak(days, '2026-03-10')).toEqual({ current: 5, best: 5 });
  });
  it('walks across the fall-back date in America/Los_Angeles (2026-11-01)', () => {
    const days = ['2026-11-02', '2026-11-01', '2026-10-31', '2026-10-30'];
    expect(computeStreak(days, '2026-11-02')).toEqual({ current: 4, best: 4 });
    expect(computeStreak(days.slice(1), '2026-11-02').current).toBe(3);
  });
  it('walks across leap day', () => {
    const days = ['2028-03-01', '2028-02-29', '2028-02-28'];
    expect(computeStreak(days, '2028-03-01')).toEqual({ current: 3, best: 3 });
    expect(computeStreak(['2027-03-01', '2027-02-28'], '2027-03-01').current).toBe(2);
  });
  it('is independent of the process timezone offset (no fixed -08:00)', () => {
    // Pacific is -07:00 in summer; a fixed -08:00 cursor would drift a day.
    expect(computeStreak(['2026-07-05', '2026-07-04', '2026-07-03'], '2026-07-05').current).toBe(3);
  });
});

describe('streak window', () => {
  it('spans STREAK_LOOKBACK_DAYS calendar days, today included', () => {
    expect(STREAK_LOOKBACK_DAYS).toBe(366);
    expect(streakWindowStartKey('2026-09-02')).toBe('2025-09-02');
  });
});
