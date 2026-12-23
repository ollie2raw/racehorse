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

/**
 * The build-time switch. A module constant on purpose: with the variable unset (every build today), the bundler folds it to `false` and drops the card's
 * lazy chunk altogether, so a default build carries no costliest-move code at all. (Tests that need it on set the variable before the module is first imported.)
 */
export const DAILY_FRITZ_COSTLIEST_MOVE_ON = import.meta.env.VITE_DAILY_FRITZ_COSTLIEST_MOVE === 'true';
