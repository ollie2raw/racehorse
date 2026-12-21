/**
 * Quick Match "Play Fritz instead (unrated)" offer (docs/quick-match-fritz-backfill-design.md).
 *
 * Off until a two-device pass on a real phone (an offer must never appear while a pairing is in flight on a build nobody has tried). On only when
 * VITE_ENABLE_QUICKMATCH_FRITZ_OFFER is exactly "true" (build-time). The flag only controls whether the offer is shown: it can never turn a rated game
 * into an unrated one or the other way round.
 */
export function parseQuickMatchFritzOfferFlag(value: unknown): boolean {
  return value === 'true';
}

export function isQuickMatchFritzOfferEnabled(value: unknown = import.meta.env.VITE_ENABLE_QUICKMATCH_FRITZ_OFFER): boolean {
  return parseQuickMatchFritzOfferFlag(value);
}
