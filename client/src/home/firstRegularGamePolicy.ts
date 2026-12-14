/**
 * Has this device finished its first REGULAR Play vs Fritz game?
 *
 * Device-local on purpose (the same pattern as firstGameCardPolicy): it needs no account, works for guests, and a
 * player on a second device simply sees the first-game framing once. Three states:
 *   - 'none'    nothing recorded (every existing player; not pending).
 *   - 'offered' the player finished Guided Match and was invited to a first real game.
 *   - 'done'    the first regular result has been shown; first-time framing never appears again.
 * Blocked storage is treated as 'done' so a returning player is never shown first-time onboarding.
 */
export const FIRST_REGULAR_GAME_KEY = 'rh_first_regular_game_v1';

export type FirstRegularGameState = 'none' | 'offered' | 'done';

export function getFirstRegularGameState(): FirstRegularGameState {
  try {
    const raw = window.localStorage.getItem(FIRST_REGULAR_GAME_KEY);
    if (raw === 'offered' || raw === 'done') return raw;
    return 'none';
  } catch {
    return 'done';
  }
}

/** Guided Match was completed: invite the player to a first real game. Never downgrades 'done'. */
export function markFirstRegularGameOffered(): void {
  try {
    if (window.localStorage.getItem(FIRST_REGULAR_GAME_KEY) === 'done') return;
    window.localStorage.setItem(FIRST_REGULAR_GAME_KEY, 'offered');
  } catch {
    /* nothing to remember it with */
  }
}

/** The first regular result has been shown. Sticky. */
export function markFirstRegularGameDone(): void {
  try {
    window.localStorage.setItem(FIRST_REGULAR_GAME_KEY, 'done');
  } catch {
    /* the framing just shows again next time */
  }
}

/**
 * True only for a player who finished Guided Match ('offered') and has not yet been shown a first regular result.
 * A missing flag is deliberately NOT pending: every existing player has none, and a veteran must never be told
 * 'your first game'. First-game framing is the continuation of Guided Match, so it starts at 'offered'.
 */
export function isFirstRegularGamePending(): boolean {
  return getFirstRegularGameState() === 'offered';
}
