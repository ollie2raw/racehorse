import type { HomeCommandCenterModel } from './homeTypes';
import type { FirstRegularGameState } from './firstRegularGamePolicy';

/** Set once a player has acted on, or waved away, the first-game card. Never cleared. */
export const FIRST_GAME_CARD_KEY = 'rh_first_game_card_done_v1';

export function hasFinishedWithFirstGameCard(): boolean {
  try {
    return window.localStorage.getItem(FIRST_GAME_CARD_KEY) === '1';
  } catch {
    // Storage blocked (private window, etc.): treat as done so a returning player is never nagged.
    return true;
  }
}

export function markFirstGameCardDone(): void {
  try {
    window.localStorage.setItem(FIRST_GAME_CARD_KEY, '1');
  } catch {
    /* nothing to remember it with; the card just shows again next visit */
  }
}

type Signals = Pick<HomeCommandCenterModel, 'daily' | 'journey' | 'stats' | 'sourceStatus'>;

/**
 * True only for someone who looks brand new: nothing played in any daily mode, no streak, no
 * Journey progress, no ranked games. Held back until every Home source has settled so an existing
 * player never sees the card flash in while their data loads. Pure, so it can be tested directly.
 */
export function isNewPlayer(model: Signals): boolean {
  if (Object.values(model.sourceStatus).some((status) => status === 'loading')) return false;
  const fritz = model.daily.fritz.data?.state ?? 'unstarted';
  const puzzle = model.daily.puzzle.data?.state ?? 'unstarted';
  if (fritz !== 'unstarted' || puzzle !== 'unstarted') return false;
  const summary = model.daily.summary.data;
  if (summary?.belowFritzStreak) return false; // They have a Fritz streak; the empty week is not real.
  if ((summary?.currentStreakCount ?? 0) > 0 || (summary?.weeklyCompletedCount ?? 0) > 0) return false;
  // Activity is not streak qualification: a day that was played but not counted (e.g. a rejected Fritz run) still means
  // the player has played, even when the Fritz fetch failed and the card state above is unreliable.
  if (summary?.week?.some((day) => day.fritzCompleted || day.puzzleCompleted)) return false;
  if (model.journey.data?.hasAnyProgress) return false;
  if ((model.stats.data?.rankedGamesPlayed ?? 0) > 0) return false;
  return true;
}

export function shouldShowFirstGameCard(model: Signals, finished: boolean): boolean {
  return !finished && isNewPlayer(model);
}

/**
 * The follow-up card after Guided Match ('offered'): a first real game vs Fritz. Independent of the guided card's own
 * done flag, but never for an established player (same signals as isNewPlayer, which also waits for Home data to settle).
 * 'done' shows nothing of either kind.
 */
export function shouldShowRegularGameCard(
  model: Signals,
  state: FirstRegularGameState,
  dismissedThisVisit: boolean,
): boolean {
  return state === 'offered' && !dismissedThisVisit && isNewPlayer(model);
}

/** Which first-game card (if any) Home shows. The offered follow-up replaces the guided invite; 'done' suppresses both. */
export function pickFirstGameCard(
  model: Signals,
  opts: { regularState: FirstRegularGameState; guidedCardFinished: boolean; regularDismissed: boolean },
): 'guided' | 'regular' | null {
  if (opts.regularState === 'done') return null;
  if (opts.regularState === 'offered') return shouldShowRegularGameCard(model, 'offered', opts.regularDismissed) ? 'regular' : null;
  return shouldShowFirstGameCard(model, opts.guidedCardFinished) ? 'guided' : null;
}
