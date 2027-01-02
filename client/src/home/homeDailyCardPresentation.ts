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

import { classifyFinishedFritzSet, type DailyFritzStreakCredit } from '../dailyFritz/dailyFritzCopy';

export {
  DAILY_FRITZ_UNRANKED_COPY as HOME_FRITZ_UNRANKED_COPY,
  DAILY_FRITZ_NOT_ON_LEADERBOARD_COPY as HOME_FRITZ_NOT_ON_LEADERBOARD_COPY,
} from '../dailyFritz/dailyFritzCopy';

export type HomeFritzCardState =
  | { kind: 'signedOut'; ctaLabel: 'Play' | 'Play as guest' }
  | { kind: 'loading' }
  | { kind: 'unavailable' }
  | { kind: 'notStarted' }
  | { kind: 'inProgress' }
  | { kind: 'locked' }
  | { kind: 'completedVerified'; outcome: 'win' | 'loss' | null; rank: number | null; streak: number | null; leaderboard: 'ranked'; streakCredit: DailyFritzStreakCredit }
  | {
      kind: 'completedUnranked';
      outcome: 'win' | 'loss' | null;
      streak: number | null;
      /** 'not_ranked_rejected' => "Saved locally — not ranked", no streak; 'not_on_leaderboard' => "Not on leaderboard", streak shown. */
      leaderboard: 'not_ranked_rejected' | 'not_on_leaderboard';
      streakCredit: DailyFritzStreakCredit;
    };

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
    return { kind: 'signedOut', ctaLabel: input.guestPlayEnabled ?? isGuestPlayEnabled() ? 'Play as guest' : 'Play' };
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
    const { leaderboard, rejected } = classifyFinishedFritzSet({ rank: data.rank, verificationStatus: data.verificationStatus });
    // The streak NUMBER is the server's /today value, so showing it is truthful; a rejected day earns no credit.
    const streakCredit: DailyFritzStreakCredit = rejected ? 'none' : data.streak != null ? 'earned' : 'unknown';
    if (leaderboard === 'ranked') {
      return { kind: 'completedVerified', outcome: data.outcome, rank: data.rank, streak: data.streak, leaderboard, streakCredit };
    }
    return { kind: 'completedUnranked', outcome: data.outcome, streak: rejected ? null : data.streak, leaderboard, streakCredit };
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

/**
 * The one daily card that leads on desktop Home (solid button): the next thing to play. None while a guided or first-game entry is
 * on screen (that row leads), until the Fritz answer is in, or when both are done.
 */
export function getHomeLeadCard(input: {
  otherEntryLeads: boolean;
  fritz: HomeFritzCardState['kind'];
  puzzle: HomeDailyCardState;
}): HomeDailyResultKind | null {
  if (input.otherEntryLeads || input.fritz === 'loading' || input.fritz === 'signedOut') return null;
  if (input.fritz === 'notStarted' || input.fritz === 'inProgress') return 'fritz';
  return input.puzzle === 'incomplete' ? 'puzzle' : null;
}

/** The one-line result desktop Home shows on a finished card, e.g. ['Win', '#2 today']. */
export function getHomeFritzResultParts(card: HomeFritzCardState): string[] {
  if (card.kind !== 'completedVerified' && card.kind !== 'completedUnranked') return [];
  const outcome = getHomeDailyResultCopy('fritz', card.outcome).outcome ?? 'Finished';
  if (card.kind === 'completedVerified') return card.rank == null ? [outcome] : [outcome, `#${card.rank} today`];
  return [outcome, card.leaderboard === 'not_ranked_rejected' ? 'Not ranked' : 'Not on leaderboard'];
}
