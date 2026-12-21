import { useEffect, useRef, useState } from 'react';
import { FRITZ_OFFER_DEFAULT_MS, FRITZ_OFFER_EARLY_MS, nobodyElseSearching, type FritzOfferCounts } from './fritzOfferTiming';

/**
 * True when the "Play Fritz instead" offer should be showing. Evaluated at 8 s and 20 s of one search only; once showing it stays until the search ends
 * (no flicker if someone joins the queue later). The clock is the search's own start, so re-renders do not restart it.
 */
export function useQuickMatchFritzOffer(args: {
  enabled: boolean;
  searching: boolean;
  searchStartedAtMs: number | null;
  counts: FritzOfferCounts;
}): boolean {
  const { enabled, searching, searchStartedAtMs, counts } = args;
  const [visible, setVisible] = useState(false);
  const countsRef = useRef(counts);
  useEffect(() => { countsRef.current = counts; }, [counts]);

  useEffect(() => {
    if (!enabled || !searching || searchStartedAtMs == null) return undefined;
    const sinceStart = () => Date.now() - searchStartedAtMs;
    const early = window.setTimeout(() => {
      if (nobodyElseSearching(countsRef.current)) setVisible(true);
    }, Math.max(0, FRITZ_OFFER_EARLY_MS - sinceStart()));
    const standard = window.setTimeout(() => setVisible(true), Math.max(0, FRITZ_OFFER_DEFAULT_MS - sinceStart()));
    return () => {
      window.clearTimeout(early);
      window.clearTimeout(standard);
      setVisible(false);
    };
  }, [enabled, searching, searchStartedAtMs]);

  return visible;
}
