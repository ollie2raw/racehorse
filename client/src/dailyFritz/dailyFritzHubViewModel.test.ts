// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildDailyFritzHubGameCards, buildDailyFritzHubViewModel } from './dailyFritzHubViewModel';
import { formatDateLabel, formatDateShortLabel } from './dailyFritzScreenHelpers';
import type { DailyFritzSetResult, DailyFritzTodayResponse } from './api';

function makeToday(
  attemptStatus: DailyFritzTodayResponse['attempt_status'],
  nextAction: DailyFritzTodayResponse['next_action'] = 'play_hand',
): DailyFritzTodayResponse {
  return {
    ok: true,
    run_date: '2026-07-05',
    fritz_tier: 'elite',
    deal_size: 7,
    winning_score: 60,
    attempt_status: attemptStatus,
    next_action: nextAction,
    current_game_number: null,
    streak: attemptStatus === 'none' ? 3 : 1,
    result: null,
    set_result: null,
    rank: null,
    leaderboard_preview: [],
  };
}

const emptySetResult: DailyFritzSetResult = {
  version: 2,
  format: 'best_of_3',
  playerGamesWon: 0,
  fritzGamesWon: 0,
  totalPointDiff: 0,
  games: [],
};

describe('buildDailyFritzHubGameCards', () => {
  it('marks game 1 active when no games played', () => {
    const cards = buildDailyFritzHubGameCards(null, {
      isComplete: false,
      isStarted: false,
      startActionPending: false,
      winTarget: 60,
    });
    expect(cards[0]?.gameState).toBe('active');
    expect(cards[1]?.gameState).toBe('locked');
    expect(cards[2]?.gameState).toBe('locked');
  });

  it('marks game 2 active after player wins game 1', () => {
    const setResult: DailyFritzSetResult = {
      ...emptySetResult,
      playerGamesWon: 1,
      games: [
        {
          gameNumber: 1,
          seed: 'seed-1',
          playerWon: true,
          playerScore: 60,
          fritzScore: 40,
          pointDiff: 20,
          completedAt: '2026-01-01T00:00:00.000Z',
        },
      ],
    };
    const cards = buildDailyFritzHubGameCards(setResult, {
      isComplete: false,
      isStarted: true,
      startActionPending: false,
      winTarget: 60,
    });
    expect(cards[0]?.gameState).toBe('won');
    expect(cards[1]?.gameState).toBe('active');
    expect(cards[2]?.gameState).toBe('locked');
  });
});

describe('buildDailyFritzHubViewModel', () => {
  it('maps play_hand to play CTA for a fresh start', () => {
    const vm = buildDailyFritzHubViewModel(makeToday('none', 'play_hand'), null, 0, false, true);
    expect(vm.primaryCtaLabel).toBe("Play Today's Set");
    expect(vm.isComplete).toBe(false);
    expect(vm.isStarted).toBe(false);
  });

  it('maps between_games to resume CTA', () => {
    const vm = buildDailyFritzHubViewModel(makeToday('started', 'between_games'), emptySetResult, 0, false, true);
    expect(vm.primaryCtaLabel).toBe("Resume Today's Set");
    expect(vm.isStarted).toBe(true);
  });

  it('maps finalize_set to resume CTA', () => {
    const vm = buildDailyFritzHubViewModel(makeToday('started', 'finalize_set'), emptySetResult, 0, false, true);
    expect(vm.primaryCtaLabel).toBe("Resume Today's Set");
  });

  it('maps view_results to completed render', () => {
    const vm = buildDailyFritzHubViewModel(makeToday('completed', 'view_results'), emptySetResult, 0, false, true);
    expect(vm.primaryCtaLabel).toBe("Today's Leaderboard →");
    expect(vm.setStatusLabel).toBe('Complete');
    expect(vm.isComplete).toBe(true);
  });

  it('maps locked to locked render', () => {
    const vm = buildDailyFritzHubViewModel(makeToday('abandoned', 'locked'), emptySetResult, 0, false, true);
    expect(vm.primaryCtaLabel).toBe('Locked');
    expect(vm.setStatusLabel).toBe('Locked');
  });
});

describe('buildDailyFritzHubViewModel for a signed-out visitor', () => {
  afterEach(() => vi.useRealTimers());

  it('offers sign-in as the call to action, whatever the (absent) set says', () => {
    const vm = buildDailyFritzHubViewModel(null, null, 0, false, false);
    expect(vm.primaryCtaLabel).toBe('Sign in to play');
    expect(vm.isAuthenticated).toBe(false);
  });

  it('Game 1 asks for sign-in too; with guest play on it is their move', () => {
    const first = (guestPlay: boolean) => buildDailyFritzHubViewModel(null, null, 0, false, false, guestPlay).games[0].statusSub;
    expect(first(false)).toBe('Sign in to start');
    expect(first(true)).toBe('Your move');
  });

  it('previews the set with real values instead of dashes: today in Pacific time, best of 3, the same-deal line', () => {
    vi.useFakeTimers();
    // 01:30 PDT on 2026-11-01, the hour before clocks fall back; Pacific is still on the 1st.
    vi.setSystemTime(new Date('2026-11-01T08:30:00.000Z'));
    const vm = buildDailyFritzHubViewModel(null, null, 0, false, false);
    expect(vm.dateLabel).toBe(formatDateLabel('2026-11-01'));
    expect(vm.dateShortLabel).toBe(formatDateShortLabel('2026-11-01'));
    expect(vm.formatLabel).toBe('Best of 3');
    expect(vm.dealLabel).toBe('Same for all');
    expect(vm.dealShortLabel).toBe('Same for all');
    expect([vm.dateLabel, vm.dealLabel, vm.formatLabel]).not.toContain('—');
  });

  it('keeps the dashes for a signed-in player whose set has not loaded yet, but never for the fixed format', () => {
    const vm = buildDailyFritzHubViewModel(null, null, 0, false, true);
    expect(vm.dateLabel).toBe('—');
    expect(vm.dealLabel).toBe('—');
    expect(vm.formatLabel).toBe('Best of 3');
    expect(vm.primaryCtaLabel).toBe("Play Today's Set");
  });

  it('uses the loaded set for a signed-in player, as before', () => {
    const vm = buildDailyFritzHubViewModel(makeToday('none'), null, 0, false, true);
    expect(vm.dateLabel).toBe(formatDateLabel('2026-07-05'));
    expect(vm.dealLabel).toBe('Same for all');
  });
});

describe('buildDailyFritzHubViewModel leaderboard line vs streak credit', () => {
  const finished = (verification_status: DailyFritzTodayResponse['verification_status'], rank: number | null = null) => ({
    ...makeToday('completed', 'view_results'),
    verification_status,
    rank,
  });
  const build = (today: DailyFritzTodayResponse) => buildDailyFritzHubViewModel(today, null, 0, false, true);

  it.each([
    ['verified', 'Verified result recorded', 'ranked', 'earned'],
    ['rejected', 'Saved locally — not ranked', 'not_ranked_rejected', 'none'],
    ['pending_verification', 'Not on leaderboard', 'not_on_leaderboard', 'earned'],
    ['legacy_unverified', 'Not on leaderboard', 'not_on_leaderboard', 'earned'],
    [undefined, 'Not on leaderboard', 'not_on_leaderboard', 'earned'],
  ] as const)('verification %s', (status, line, standing, credit) => {
    const vm = build(finished(status));
    expect(vm.leaderboardSupportLine).toBe(line);
    expect(vm.leaderboardStanding).toBe(standing);
    expect(vm.streakCredit).toBe(credit);
  });

  it('a rank wins: shows the placement and counts as ranked', () => {
    const vm = build(finished('verified', 3));
    expect(vm.leaderboardSupportLine).toBe('3rd Place today');
    expect(vm.leaderboardStanding).toBe('ranked');
  });

  it('before the set is finished there is no standing or credit claim', () => {
    const vm = build(makeToday('started'));
    expect(vm.leaderboardStanding).toBeNull();
    expect(vm.streakCredit).toBeNull();
  });
});

describe('hub before the set starts: the warm-up stakes (newcomer ramp)', () => {
  const warmUpToday = { ...makeToday('none', 'play_hand'), fritz_tier: 'standard' as const, newcomer_ramp: true };

  it('shows the warm-up line, no strength label, and does not promise a leaderboard place', () => {
    const vm = buildDailyFritzHubViewModel(warmUpToday, null, 0, false, true);
    expect(vm.dealLabel).toBe('Same for all');
    expect(vm.leaderboardSupportLine).toBe('Warm-up set: counts toward your streak, not the board');
    expect(vm.leaderboardSupportLine).not.toMatch(/appear on the leaderboard/i);
    expect(vm.setStakesLabel).toBe('Warm-up set');
  });

  it('a finished warm-up set keeps the warm-up line (it is not ranked, and that is not a fault)', () => {
    const vm = buildDailyFritzHubViewModel({ ...warmUpToday, attempt_status: 'completed', next_action: 'view_results' }, emptySetResult, 0, false, true);
    expect(vm.leaderboardSupportLine).toBe('Warm-up set: counts toward your streak, not the board');
  });

  it('a veteran sees the normal leaderboard line', () => {
    const vm = buildDailyFritzHubViewModel(makeToday('none', 'play_hand'), null, 0, false, true);
    expect(vm.leaderboardSupportLine).toBe('Play today to appear on the leaderboard');
  });
});

