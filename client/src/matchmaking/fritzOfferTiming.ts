/**
 * When Quick Match offers "Play Fritz instead" (owner decision, docs/quick-match-fritz-backfill-design.md section 11):
 *   - after 8 s when the latest `queue:online` shows nobody else searching (`queued <= 1`; `queued` is the pairing-queue size, which already
 *     includes this player once queued);
 *   - otherwise after 20 s.
 * The decision is made at those two moments only, from the most recent counts. A count that has not been received (a hook starts at 0, which would
 * satisfy `queued <= 1`) is unknown and never allows the early offer.
 */
export const FRITZ_OFFER_EARLY_MS = 8_000;
export const FRITZ_OFFER_DEFAULT_MS = 20_000;

export type FritzOfferCounts = { countsKnown: boolean; queued: number };

/** Whether the early (8 s) rule holds for these counts. */
export function nobodyElseSearching({ countsKnown, queued }: FritzOfferCounts): boolean {
  return countsKnown && queued <= 1;
}

/** Whether the offer is due, given how long the search has run and the counts at the moment of asking (used by tests and for the two timer callbacks). */
export function isFritzOfferDue(elapsedMs: number, counts: FritzOfferCounts): boolean {
  if (elapsedMs >= FRITZ_OFFER_DEFAULT_MS) return true;
  return elapsedMs >= FRITZ_OFFER_EARLY_MS && nobodyElseSearching(counts);
}
