/**
 * Is this device's player on their FIRST regular Play vs Fritz game, coming from Guided Match?
 *
 * Device-local on purpose (the same pattern as firstGameCardPolicy): it needs no account and works for guests. A missing flag
 * can never prove newness (every existing player has none), so the state only moves forward on POSITIVE evidence:
 *   - 'none'    no evidence. Every existing player. Not pending.
 *   - 'new'     the player tapped Start on Home's first-game card, which is shown only to a player Home's own new-player check
 *               accepted (no ranked games, no daily/journey progress, no streak). Pending.
 *   - 'offered' a player armed as 'new' finished Guided Match and was invited to a first real game. Pending.
 *   - 'done'    the first regular result has been shown; first-time framing never appears again. Sticky.
 * Blocked storage reads as 'done' and unknown stored values as 'none', so a returning player is never shown first-time onboarding.
 *
 * Replaying Guided Match from Learn therefore never arms anything: 'none' stays 'none'. A new player who finds Guided Match
 * through Learn (no Home card) simply gets no first-game framing; that is the accepted cost of never guessing.
 */
export const FIRST_REGULAR_GAME_KEY = 'rh_first_regular_game_v1';

export type FirstRegularGameState = 'none' | 'new' | 'offered' | 'done';

export function getFirstRegularGameState(): FirstRegularGameState {
  try {
    const raw = window.localStorage.getItem(FIRST_REGULAR_GAME_KEY);
    if (raw === 'new' || raw === 'offered' || raw === 'done') return raw;
    return 'none';
  } catch {
    return 'done';
  }
}

/** Moves the state to `next`, only from `from` when given (unreadable or blocked storage never writes). */
function transition(next: FirstRegularGameState, from?: FirstRegularGameState): void {
  try {
    if (from && getFirstRegularGameState() !== from) return;
    window.localStorage.setItem(FIRST_REGULAR_GAME_KEY, next);
  } catch {
    /* nothing to remember it with: the framing simply never starts, or shows again next time */
  }
}

/** Home's first-game card Start was tapped by an accepted new player: 'none' -> 'new' only. */
export const markFirstRegularGameNew = (): void => transition('new', 'none');

/** Guided Match was completed by a player armed as 'new': 'new' -> 'offered' only. A no-op from every other state. */
export const markFirstRegularGameOffered = (): void => transition('offered', 'new');

/** The first regular result has been shown. Sticky. */
export const markFirstRegularGameDone = (): void => transition('done');

/** True for a player armed as new who has not yet been shown a first regular result. */
export const isFirstRegularGamePending = (): boolean => /^(new|offered)$/.test(getFirstRegularGameState());
