import { describe, expect, it } from 'vitest';
import { clearanceMessage, rectGap, scaledBudget, stableRun } from '../e2e/helpers/rectGap';

const box = (left: number, top: number, width: number, height: number) => ({ left, top, width, height });

describe('rectGap (pure geometry behind e2e/helpers/measureClearance.ts)', () => {
  it('is the vertical distance for boxes stacked with horizontal overlap', () => {
    expect(rectGap(box(0, 0, 100, 40), box(10, 52, 100, 40))).toBe(12);
  });
  it('is the horizontal distance for boxes side by side with vertical overlap', () => {
    expect(rectGap(box(0, 0, 100, 40), box(105, 10, 50, 20))).toBe(5);
  });
  it('is the corner distance for diagonal boxes', () => {
    expect(rectGap(box(0, 0, 10, 10), box(13, 14, 10, 10))).toBe(5);
  });
  it('is negative when the boxes overlap: minus the smaller penetration', () => {
    expect(rectGap(box(0, 0, 100, 40), box(0, 30, 100, 40))).toBe(-10);
  });
  it('is 0 for touching boxes', () => {
    expect(rectGap(box(0, 0, 10, 10), box(10, 0, 10, 10))).toBe(0);
  });
});

describe('clearanceMessage', () => {
  it('names the measured value, the budget, the viewport and both selectors', () => {
    const msg = clearanceMessage({ gap: 3.5, budget: 8, viewport: { width: 844, height: 390 }, a: '.title', b: '.art' });
    expect(msg).toContain('3.5 px');
    expect(msg).toContain('8 px');
    expect(msg).toContain('844x390');
    expect(msg).toContain('.title');
    expect(msg).toContain('.art');
  });
});

describe('scaledBudget', () => {
  it('multiplies on a slow host and leaves a fast one alone', () => {
    expect(scaledBudget(10_000, { CI: 'true' })).toBe(30_000);
    expect(scaledBudget(10_000, {})).toBe(10_000);
    expect(scaledBudget(10_000, { E2E_SLOW_FACTOR: '5' })).toBe(50_000);
    expect(scaledBudget(10_000, { E2E_SLOW_FACTOR: 'nonsense' })).toBe(10_000);
  });
});

describe('stableRun', () => {
  it('counts consecutive identical samples and resets on change', () => {
    expect(stableRun(['a', 'a', 'a'])).toBe(3);
    expect(stableRun(['a', 'b', 'b'])).toBe(2);
    expect(stableRun(['a', 'a', 'b'])).toBe(1);
    expect(stableRun([])).toBe(0);
  });
});
