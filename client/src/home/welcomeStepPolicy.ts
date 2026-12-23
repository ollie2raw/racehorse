/**
 * New-account welcome: which ONE next step Home offers a player's first sign-in, and whether the card shows at all.
 * Pure and storage-light so it can be tested directly. "New" is Home's own isNewPlayer (nothing played, no streak, no
 * Journey progress, no ranked games, every source settled) plus: signed in, and no welcome flag for this user id.
 */
export type WelcomeStep = 'guided' | 'daily' | 'fritz';

export type WelcomeStepState = {
  /** The guided-match entry is wired on this Home. */
  guided: boolean;
  /** The guided match was already finished (first-regular-game state offered or done). */
  guidedDone: boolean;
  /** Daily Fritz is playable today (card is "not started"). */
  daily: boolean;
  dailyDone: boolean;
  /** Play vs Fritz entry is wired on this Home. */
  fritz: boolean;
};

/** Decision table: guided first, else Daily warm-up, else Play Fritz; null when nothing is available. */
export function pickWelcomeStep(s: WelcomeStepState): WelcomeStep | null {
  if (s.guided && !s.guidedDone) return 'guided';
  if (s.daily && !s.dailyDone) return 'daily';
  if (s.fritz) return 'fritz';
  return null;
}

/** Per account, never cleared. Written on dismiss or on tapping the step. */
export const WELCOME_STEP_KEY_PREFIX = 'rh_welcome_step_done_v1:';

export function hasFinishedWelcomeStep(userId: string): boolean {
  try {
    return window.localStorage.getItem(WELCOME_STEP_KEY_PREFIX + userId) === '1';
  } catch {
    // Storage blocked: treat as done so nothing can nag or repeat.
    return true;
  }
}

export function markWelcomeStepDone(userId: string): void {
  try {
    window.localStorage.setItem(WELCOME_STEP_KEY_PREFIX + userId, '1');
  } catch {
    /* nothing to remember it with */
  }
}

export function shouldShowWelcomeCard(userId: string | null, ok: boolean): boolean {
  return ok && !!userId && !hasFinishedWelcomeStep(userId);
}
