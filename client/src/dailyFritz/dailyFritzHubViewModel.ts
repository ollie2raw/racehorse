import {
  classifyFinishedFritzSet,
  DAILY_FRITZ_GUEST_HUB_COPY, DAILY_FRITZ_NOT_ON_LEADERBOARD_COPY,
  DAILY_FRITZ_UNRANKED_COPY,
  type DailyFritzLeaderboardStanding,
  type DailyFritzStreakCredit,
} from './dailyFritzCopy';
import type { DailyFritzSetResult, DailyFritzTodayResponse } from './api';
import { formatOrdinalPlace } from './format';
import {
  formatCountdownHms,
  formatDateLabel,
  formatDateShortLabel,
  pacificDateText,
  resolveTodayNextAction,
  secondsUntilNextPacificMidnight,
} from './dailyFritzScreenHelpers';
import type { DailyFritzGameCardState } from './dailyFritzScreenTypes';

export type DailyFritzHubGameCard = {
  n: number;
  statusSub: string;
  unlockHint: string | null;
  showPlay: boolean;
  scoreLine: string | null;
  gameState: DailyFritzGameCardState;
  isLocked: boolean;
  isDone: boolean;
  isActive: boolean;
  isNotNeeded: boolean;
};

export type DailyFritzHubViewModel = {
  dateLabel: string;
  /** "Sep 28" — the native app's compact stat tile. */
  dateShortLabel: string;
  /** What every player shares today ("Same for all"); the hub states no Fritz strength. */
  dealLabel: string;
  /** The same fact for the native app's compact stat tile. */
  dealShortLabel: string;
  formatLabel: string;
  streakLabel: string;
  winTarget: number;
  isComplete: boolean;
  isStarted: boolean;
  primaryCtaLabel: string;
  games: DailyFritzHubGameCard[];
  leaderboardRankLabel: string | null;
  leaderboardSupportLine: string;
  /** Null until a set is finished. Separate from streak credit: pending/legacy runs are unranked but still count. */
  leaderboardStanding: DailyFritzLeaderboardStanding | null;
  streakCredit: DailyFritzStreakCredit | null;
  setStatusLabel: string;
  setStakesLabel: string;
  opponentBadgeLabel: string;
  resetCountdownLabel: string;
  isAuthenticated: boolean;
  /** Signed out, and the build lets a visitor play on a guest session: the main button starts one instead of opening sign-in. */
  guestPlayAvailable: boolean;
};

export function buildDailyFritzHubGameCards(
  todaySetResult: DailyFritzSetResult | null,
  options: {
    isComplete: boolean;
    isStarted: boolean;
    startActionPending: boolean;
    winTarget: number;
    /** Signed out with no guest play: nothing can start before signing in, so the first card says so. */
    needsSignIn?: boolean;
  },
): DailyFritzHubGameCard[] {
  const { isComplete, isStarted, startActionPending, winTarget, needsSignIn = false } = options;
  const matchClinched =
    todaySetResult != null &&
    (todaySetResult.setWinner != null ||
      todaySetResult.playerGamesWon >= 2 ||
      todaySetResult.fritzGamesWon >= 2);
  const skunkGameNumber =
    todaySetResult?.skunkGameNumber ?? todaySetResult?.games.find((game) => game.skunk)?.gameNumber ?? null;

  return [1, 2, 3].map((n) => {
    const res = todaySetResult?.games.find((g) => g.gameNumber === n);
    const isNext = todaySetResult ? todaySetResult.games.length + 1 === n && !todaySetResult.setWinner : n === 1;
    const skippedAfterSkunk = !res && skunkGameNumber != null && n > skunkGameNumber;
    const gameNotRequired = !res && (skippedAfterSkunk || (n === 3 && matchClinched));
    const gameState: DailyFritzGameCardState = res
      ? res.playerWon
        ? 'won'
        : 'lost'
      : gameNotRequired
        ? 'not-needed'
        : isNext
          ? 'active'
          : 'locked';
    const isDone = gameState === 'won' || gameState === 'lost';
    const isLocked = gameState === 'locked';
    const isNotNeeded = gameState === 'not-needed';
    const isActive = gameState === 'active';

    let statusSub: string;
    let unlockHint: string | null = null;
    let showPlay = false;
    if (res) {
      statusSub = res.playerWon ? 'Won' : 'Lost';
    } else if (isActive) {
      statusSub = n === 3 ? 'Decider' : needsSignIn ? 'Sign in to start' : 'Your move';
      showPlay = !isComplete && !startActionPending;
      unlockHint = isStarted ? 'Resume now' : `First to ${winTarget}`;
    } else if (isNotNeeded) {
      statusSub = 'Not needed';
      unlockHint = skippedAfterSkunk && skunkGameNumber != null ? `Skunk ended set in G${skunkGameNumber}` : 'Game 3 not required';
    } else {
      statusSub = n === 3 ? 'Decider' : 'Locked';
      unlockHint =
        n === 2 ? 'After Game 1' : n === 3 ? 'Only if needed' : null;
    }

    const scoreLine = res ? `${res.playerScore}–${res.fritzScore}` : null;

    return {
      n,
      statusSub,
      unlockHint,
      showPlay,
      scoreLine,
      gameState,
      isLocked,
      isDone,
      isActive,
      isNotNeeded,
    };
  });
}

export function buildDailyFritzHubViewModel(
  today: DailyFritzTodayResponse | null,
  todaySetResult: DailyFritzSetResult | null,
  countdownTick: number,
  startActionPending: boolean,
  isAuthenticated: boolean,
  guestPlayEnabled = false,
  isGuest = false,
): DailyFritzHubViewModel {
  void countdownTick;

  // A signed-out visitor has no set loaded, but most of it is knowable: the date is today's Pacific date, the format is
  // always best of 3, and the deal is the same for everyone. Dashes read as a broken screen, so only a signed-in player
  // whose set has not loaded yet still sees them.
  const guestPreview = !today && !isAuthenticated;
  const previewDate = guestPreview ? pacificDateText(new Date()) : null;
  const dateText = today?.run_date ?? previewDate;
  const dateLabel = dateText ? formatDateLabel(dateText) : '—';
  const dateShortLabel = dateText ? formatDateShortLabel(dateText) : '—';
  const dealLabel = today || guestPreview ? 'Same for all' : '—';
  const dealShortLabel = dealLabel;
  const formatLabel = 'Best of 3';
  const streakLabel = today ? `${today.streak} day${today.streak === 1 ? '' : 's'}` : '0 days';
  const winTarget = today?.winning_score ?? 60;

  const nextAction = resolveTodayNextAction(today);
  const isComplete = nextAction === 'view_results';
  const isStarted = today?.attempt_status === 'started';

  const guestPlayAvailable = !isAuthenticated && guestPlayEnabled;
  const primaryCtaLabel = !isAuthenticated
    ? guestPlayAvailable
      ? 'Play as guest'
      : 'Sign in to play'
    : nextAction === 'view_results'
      ? "Today's Leaderboard →"
      : nextAction === 'locked'
        ? 'Locked'
        : isStarted
          ? "Resume Today's Set"
          : "Play Today's Set";

  const games = buildDailyFritzHubGameCards(todaySetResult, {
    isComplete,
    isStarted,
    startActionPending,
    winTarget,
    needsSignIn: !isAuthenticated && !guestPlayAvailable,
  });

  const leaderboardRankLabel =
    isComplete && today?.rank != null ? formatOrdinalPlace(today.rank) : null;
  const standing = isComplete
    ? classifyFinishedFritzSet({ rank: today?.rank ?? null, verificationStatus: today?.verification_status })
    : null;
  const streakCredit: DailyFritzStreakCredit | null = standing ? (standing.rejected ? 'none' : today ? 'earned' : 'unknown') : null;
  const isWarmUp = today?.newcomer_ramp === true;
  const guestResult = isGuest || guestPlayAvailable || today?.guest_origin === true;
  const leaderboardSupportLine = guestResult
    ? DAILY_FRITZ_GUEST_HUB_COPY
    : isWarmUp
    ? 'Warm-up set: counts toward your streak, not the board'
    : leaderboardRankLabel
    ? `${leaderboardRankLabel} today`
    : isComplete
      ? standing?.leaderboard === 'ranked'
        ? 'Verified result recorded'
        : standing?.leaderboard === 'not_ranked_rejected'
          ? DAILY_FRITZ_UNRANKED_COPY
          : DAILY_FRITZ_NOT_ON_LEADERBOARD_COPY
      : today?.competitive_verification_available === false
        ? 'Competitive verification temporarily unavailable'
        : 'Play today to appear on the leaderboard';
  const setStatusLabel = nextAction === 'locked'
    ? 'Locked'
    : isComplete
      ? 'Complete'
      : isStarted ? 'In Progress' : 'Ready';
  const setStakesLabel = isComplete
    ? 'Return tomorrow for a new set'
    : isWarmUp
      ? 'Warm-up set'
    : today?.competitive_verification_available === false
      ? 'Daily challenge — unranked'
      : 'Verified Daily Challenge';
  const opponentBadgeLabel = isComplete ? 'Set Complete' : isStarted ? 'Resume Available' : 'Bot Opponent';
  const resetCountdownLabel = formatCountdownHms(secondsUntilNextPacificMidnight(new Date()));

  return {
    dateLabel,
    dateShortLabel,
    dealLabel,
    dealShortLabel,
    formatLabel,
    streakLabel,
    winTarget,
    isComplete,
    isStarted,
    primaryCtaLabel,
    games,
    leaderboardRankLabel,
    leaderboardSupportLine,
    leaderboardStanding: standing?.leaderboard ?? null,
    streakCredit,
    setStatusLabel,
    setStakesLabel,
    opponentBadgeLabel,
    resetCountdownLabel,
    isAuthenticated,
    guestPlayAvailable,
  };
}
