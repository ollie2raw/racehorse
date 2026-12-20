import { describe, expect, it } from 'vitest';
import { FRITZ_OFFER_DEFAULT_MS, FRITZ_OFFER_EARLY_MS, isFritzOfferDue, nobodyElseSearching } from './fritzOfferTiming';

describe('Quick Match Fritz offer timing (owner decision: 8 s when nobody else is searching, else 20 s)', () => {
  it('uses 8 s and 20 s', () => {
    expect([FRITZ_OFFER_EARLY_MS, FRITZ_OFFER_DEFAULT_MS]).toEqual([8000, 20000]);
  });

  it('"nobody else searching" is queued <= 1 (the count includes this player) and needs a received count', () => {
    expect(nobodyElseSearching({ countsKnown: true, queued: 1 })).toBe(true);
    expect(nobodyElseSearching({ countsKnown: true, queued: 0 })).toBe(true);
    expect(nobodyElseSearching({ countsKnown: true, queued: 2 })).toBe(false);
    // The hook starts at 0, which would satisfy <= 1: an unreceived count is unknown, never "nobody".
    expect(nobodyElseSearching({ countsKnown: false, queued: 0 })).toBe(false);
  });

  it('due at 8 s only when alone; due at 20 s regardless; never before 8 s', () => {
    const alone = { countsKnown: true, queued: 1 };
    const crowd = { countsKnown: true, queued: 5 };
    const unknown = { countsKnown: false, queued: 0 };
    expect(isFritzOfferDue(7_999, alone)).toBe(false);
    expect(isFritzOfferDue(8_000, alone)).toBe(true);
    expect(isFritzOfferDue(8_000, crowd)).toBe(false);
    expect(isFritzOfferDue(19_999, crowd)).toBe(false);
    expect(isFritzOfferDue(20_000, crowd)).toBe(true);
    expect(isFritzOfferDue(8_000, unknown)).toBe(false);
    expect(isFritzOfferDue(20_000, unknown)).toBe(true);
  });
});
