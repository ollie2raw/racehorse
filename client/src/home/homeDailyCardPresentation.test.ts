// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { getHomeDailyCardState, getHomeDailyResultCopy, getHomeFritzCardState } from './homeDailyCardPresentation';
import type { DailyFritzModel, HomeIdentity, HomeSourceStatus } from './homeTypes';

describe('getHomeDailyCardState', () => {
  it.each([
    ['authenticated incomplete Daily Fritz', 'ready', 'started', 'incomplete'],
    ['authenticated completed Daily Fritz', 'ready', 'completed', 'completed'],
    ['guest unavailable Daily Fritz', 'unavailable', 'unstarted', 'unavailable'],
    ['loading Puzzle Rush', 'loading', 'unstarted', 'loading'],
    ['failed Puzzle Rush', 'error', 'completed', 'error'],
    ['ready unknown Puzzle Rush', 'ready', 'unknown', 'incomplete'],
  ] as const)('%s', (_name, status, attemptState, expected) => {
    expect(getHomeDailyCardState(status, attemptState)).toBe(expected);
  });

  it('does not treat missing optional result data as a different completed state', () => {
    expect(getHomeDailyCardState('ready', 'completed')).toBe('completed');
    expect(getHomeDailyCardState('ready', null)).toBe('incomplete');
  });

  it('uses one completion label and one Fritz outcome label', () => {
    expect(getHomeDailyResultCopy('fritz', 'loss')).toEqual({ badge: 'Finished', outcome: 'Loss' });
    expect(getHomeDailyResultCopy('fritz', null)).toEqual({ badge: 'Finished', outcome: null });
    expect(getHomeDailyResultCopy('puzzle')).toEqual({ badge: 'Solved', outcome: null });
  });
});

describe('getHomeFritzCardState', () => {
  const TODAY = '2026-07-10';
  const authed: HomeIdentity = { kind: 'authenticated', userId: 'u1', displayName: 'a' };
  const guest: HomeIdentity = { kind: 'guest', userId: null, displayName: null };
  const fritz = (over: Partial<DailyFritzModel> = {}): DailyFritzModel => ({
    state: 'unstarted', outcome: null, rank: null, currentGame: null, streak: 4, runDate: TODAY, nextAction: 'play_hand', verificationStatus: null, ...over,
  });
  const derive = (over: { identity?: HomeIdentity; status?: HomeSourceStatus; stale?: boolean; data?: DailyFritzModel | null; guestPlayEnabled?: boolean } = {}) =>
    getHomeFritzCardState({ identity: authed, status: 'ready', stale: false, data: fritz(), todayPacificKey: TODAY, guestPlayEnabled: false, ...over });

  it('signed out says Play (the header owns Sign In), or Play as guest when guest play is on', () => {
    expect(derive({ identity: guest, status: 'unavailable', data: null })).toEqual({ kind: 'signedOut', ctaLabel: 'Play' });
    expect(derive({ identity: guest, status: 'unavailable', data: null, guestPlayEnabled: true })).toEqual({ kind: 'signedOut', ctaLabel: 'Play as guest' });
  });

  it.each([
    ['loading, nothing yet', { status: 'loading', data: null }, 'loading'],
    ['not started', { data: fritz() }, 'notStarted'],
    ['in progress', { data: fritz({ state: 'started', currentGame: 2 }) }, 'inProgress'],
    ['needs completion (finalize)', { data: fritz({ state: 'started', nextAction: 'finalize_set' }) }, 'inProgress'],
    ['abandoned attempt (locked)', { data: fritz({ nextAction: 'locked' }) }, 'locked'],
    ['completed, verified, ranked', { data: fritz({ state: 'completed', nextAction: 'view_results', verificationStatus: 'verified', rank: 3, outcome: 'win' }) }, 'completedVerified'],
    ['completed, verified, no rank yet', { data: fritz({ state: 'completed', nextAction: 'view_results', verificationStatus: 'verified' }) }, 'completedVerified'],
    ['completed, rejected', { data: fritz({ state: 'completed', nextAction: 'view_results', verificationStatus: 'rejected' }) }, 'completedUnranked'],
    ['completed, pending_verification', { data: fritz({ state: 'completed', nextAction: 'view_results', verificationStatus: 'pending_verification' }) }, 'completedUnranked'],
    ['completed, legacy_unverified', { data: fritz({ state: 'completed', nextAction: 'view_results', verificationStatus: 'legacy_unverified' }) }, 'completedUnranked'],
    ['completed, status missing (older server)', { data: fritz({ state: 'completed', nextAction: 'view_results', verificationStatus: null }) }, 'completedUnranked'],
    ['completed, no nextAction field at all', { data: fritz({ state: 'completed', nextAction: undefined, verificationStatus: 'verified' }) }, 'completedVerified'],
    ['competitive verification unavailable changes nothing on the card', { data: fritz({ competitiveVerificationAvailable: false }) }, 'notStarted'],
    ['error with no data (401/409/5xx/network)', { status: 'error', data: null }, 'unavailable'],
    ['error with same-day stale data keeps the answer', { status: 'error', stale: true, data: fritz({ state: 'completed', nextAction: 'view_results', verificationStatus: 'verified', rank: 2 }) }, 'completedVerified'],
    ['error with same-day stale not-started keeps the answer', { status: 'error', stale: true, data: fritz() }, 'notStarted'],
    ['error with yesterday stale data is dropped', { status: 'error', stale: true, data: fritz({ runDate: '2026-07-09', state: 'completed', nextAction: 'view_results', verificationStatus: 'verified', rank: 2 }) }, 'unavailable'],
    ['refresh running over yesterday data shows loading, not yesterday', { status: 'ready', stale: true, data: fritz({ runDate: '2026-07-09', state: 'completed', nextAction: 'view_results' }) }, 'loading'],
    ['fresh ready data from another day is not trusted', { status: 'ready', stale: false, data: fritz({ runDate: '2026-07-09' }) }, 'unavailable'],
    ['refresh running over same-day data keeps it', { status: 'ready', stale: true, data: fritz({ state: 'started' }) }, 'inProgress'],
    ['payload without a run date is tolerated', { data: fritz({ runDate: null }) }, 'notStarted'],
  ] as const)('%s', (_name, over, kind) => {
    expect(derive(over as Parameters<typeof derive>[0]).kind).toBe(kind);
  });

  it('carries rank, streak and outcome only on the verified state', () => {
    expect(derive({ data: fritz({ state: 'completed', nextAction: 'view_results', verificationStatus: 'verified', rank: 3, streak: 5, outcome: 'loss' }) }))
      .toEqual({ kind: 'completedVerified', outcome: 'loss', rank: 3, streak: 5, leaderboard: 'ranked', streakCredit: 'earned' });
  });

  it.each([
    ['verified', 'completedVerified', 'ranked', 'earned', 5],
    ['rejected', 'completedUnranked', 'not_ranked_rejected', 'none', null],
    ['pending_verification', 'completedUnranked', 'not_on_leaderboard', 'earned', 5],
    ['legacy_unverified', 'completedUnranked', 'not_on_leaderboard', 'earned', 5],
    [null, 'completedUnranked', 'not_on_leaderboard', 'earned', 5],
    [undefined, 'completedUnranked', 'not_on_leaderboard', 'earned', 5],
  ] as const)('verification %s: kind, leaderboard standing and streak credit are separate', (verificationStatus, kind, leaderboard, streakCredit, streak) => {
    expect(derive({ data: fritz({ state: 'completed', nextAction: 'view_results', verificationStatus, rank: null, streak: 5, outcome: 'win' }) }))
      .toMatchObject({ kind, outcome: 'win', streak, leaderboard, streakCredit });
  });

  it('a finished day with no streak number reports unknown credit, not earned', () => {
    expect(derive({ data: fritz({ state: 'completed', nextAction: 'view_results', verificationStatus: 'legacy_unverified', streak: null }) }))
      .toMatchObject({ leaderboard: 'not_on_leaderboard', streakCredit: 'unknown', streak: null });
  });
});
