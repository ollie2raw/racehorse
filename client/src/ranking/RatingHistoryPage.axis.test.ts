import { describe, expect, it } from 'vitest';
import { markAnchor, ratingAxisDomain } from './RatingHistoryPage';

describe('ratingAxisDomain', () => {
  it('spans the confidence band, not zero', () => {
    // rating 1500 ± 80, rating 1620 ± 60
    expect(ratingAxisDomain([{ lower: 1420, band: 160 }, { lower: 1560, band: 120 }])).toEqual([1400, 1700]);
  });

  it('is a flat placeholder with no games', () => {
    expect(ratingAxisDomain([])).toEqual([0, 0]);
  });
});

describe('markAnchor', () => {
  it.each([2, 3, 6, 7, 15, 200])('the latest of %i games is labelled inwards, so its text is not cut at the right edge', (count) => {
    expect(markAnchor(count - 1, count)).toBe('end');
  });

  it('labels the first game rightwards and a middle one centred', () => {
    expect(markAnchor(0, 1)).toBe('start');
    expect(markAnchor(0, 6)).toBe('start');
    expect(markAnchor(3, 7)).toBe('middle');
  });
});
