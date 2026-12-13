import { isGuestPlayEnabled } from '../config/guestPlayFeature';
import type { DailyAttemptState, DailyFritzModel, HomeIdentity, HomeSourceStatus } from './homeTypes';

export type HomeDailyCardState = 'loading' | 'error' | 'unavailable' | 'incomplete' | 'completed';

export type HomeDailyResultKind = 'fritz' | 'puzzle';

export type HomeDailyResultCopy = {
  badge: 'Finished' | 'Solved';
  outcome: 'Win' | 'Loss' | null;
};

export function getHomeDailyResultCopy(
  kind: HomeDailyResultKind,
  outcome: 'win' | 'loss' | null = null,
): HomeDailyResultCopy {
  return {
    badge: kind === 'fritz' ? 'Finished' : 'Solved',
    outcome: kind === 'fritz' && outcome ? outcome === 'win' ? 'Win' : 'Loss' : null,
  };
}

export function getHomeDailyCardState(
  status: HomeSourceStatus,
  attemptState: DailyAttemptState | null,
): HomeDailyCardState {
  if (status === 'loading') return 'loading';
  if (status === 'error') return 'error';
  if (status === 'unavailable') return 'unavailable';
  return attemptState === 'completed' ? 'completed' : 'incomplete';
}

export { DAILY_FRITZ_UNRANKED_COPY as HOME_FRITZ_UNRANKED_COPY } from '../dailyFritz/dailyFritzCopy';

export type HomeFritzCardState =
  | { kind: 'signedOut'; ctaLabel: 'Sign in to play' | 'Play as guest' }
  | { kind: 'loading' }
  | { kind: 'unavailable' }
  | { kind: 'notStarted' }
  | { kind: 'inProgress' }
  | { kind: 'locked' }
  | { kind: 'completedVerified'; outcome: 'win' | 'loss' | null; rank: number | null; streak: number | null }
  | { kind: 'completedUnranked'; outcome: 'win' | 'loss' | null };

export type HomeFritzCardInput = {
  identity: HomeIdentity;
  status: HomeSourceStatus;
  /** True while the data shown was carried over from an earlier load (a refresh is running or failed). */
  stale: boolean;
  data: DailyFritzModel | null;
  /** Today's Pacific calendar key (YYYY-MM-DD). */
  todayPacificKey: string;
  guestPlayEnabled?: boolean;
};

/**
 * What the Home Daily Fritz card may claim. Mirrors the Fritz hub (dailyFritzHubViewModel.ts): the hub treats
 * `next_action === 'view_results'` as complete, shows a rank when there is one, calls a rankless result "Verified"
 * only when verification_status is 'verified', and otherwise says it is saved locally and not ranked.
 */
export function getHomeFritzCardState(input: HomeFritzCardInput): HomeFritzCardState {
  const { identity, status, stale, data, todayPacificKey } = input;
  if (identity.kind === 'guest') {
    return { kind: 'signedOut', ctaLabel: input.guestPlayEnabled ?? isGuestPlayEnabled() ? 'Play as guest' : 'Sign in to play' };
  }
  // Yesterday's answer is not an answer. A failed refresh keeps same-day data (the card stays truthful); an
  // old-day payload is dropped and waits for the rollover refetch (loading) or offers Retry (failed).
  const sameDay = data != null && (data.runDate == null || data.runDate === todayPacificKey);
  if (data != null && !sameDay) {
    return status === 'ready' && stale ? { kind: 'loading' } : status === 'loading' ? { kind: 'loading' } : { kind: 'unavailable' };
  }
  if (data == null) {
    if (status === 'loading') return { kind: 'loading' };
    return { kind: 'unavailable' };
  }
  // Same-day data in any status (ready, loading carry-over, error carry-over) is rendered as loaded.
  const nextAction = data.nextAction
    ?? (data.state === 'completed' ? 'view_results' : null);
  if (nextAction === 'locked') return { kind: 'locked' };
  if (nextAction === 'view_results' || data.state === 'completed') {
    if (data.rank != null || data.verificationStatus === 'verified') {
      return { kind: 'completedVerified', outcome: data.outcome, rank: data.rank, streak: data.streak };
    }
    return { kind: 'completedUnranked', outcome: data.outcome };
  }
  if (data.state === 'started') return { kind: 'inProgress' };
  return { kind: 'notStarted' };
}

/** What the Fritz card shows for a state, kept out of the component (plain function, not compiled per render). */
export function getHomeFritzCardView(card: HomeFritzCardState) {
  const completed = card.kind === 'completedVerified' || card.kind === 'completedUnranked';
  const statusRow = ({ loading: 'loading', unavailable: 'unknown', inProgress: 'started', locked: 'locked' } as const)[card.kind as 'loading'] ?? 'none';
  const ctaLabel = card.kind === 'signedOut' ? card.ctaLabel
    : ({ unavailable: 'Open Daily Fritz', locked: 'View Daily Fritz', inProgress: 'Continue' } as Record<string, string>)[card.kind]
      ?? (completed ? 'View Results' : 'Play');
  return {
    completed,
    statusRow,
    ctaLabel,
    resultCopy: getHomeDailyResultCopy('fritz', completed ? card.outcome : null),
  };
}
