/**
 * Daily Fritz "costliest move" card on the review of a finished game.
 *
 * OFF by default. The build-time flag VITE_DAILY_FRITZ_COSTLIEST_MOVE turns it on only when it is exactly "true"; anything else, or unset,
 * renders nothing and loads nothing (the card is a lazy chunk). Client presentation only: no server call, no persistence, no rules or rating
 * change (docs/daily-fritz-costliest-move.md).
 */
export function isDailyFritzCostliestMoveEnabled(
  value: unknown = import.meta.env.VITE_DAILY_FRITZ_COSTLIEST_MOVE,
): boolean {
  return value === 'true';
}
