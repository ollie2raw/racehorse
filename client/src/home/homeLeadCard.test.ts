import { describe, expect, it } from 'vitest';
import { getHomeFritzResultParts, getHomeLeadCard, type HomeFritzCardState } from './homeDailyCardPresentation';

const lead = (fritz: HomeFritzCardState['kind'], puzzle: 'loading' | 'error' | 'incomplete' | 'completed' = 'incomplete', otherEntryLeads = false) =>
  getHomeLeadCard({ otherEntryLeads, fritz, puzzle });

describe('getHomeLeadCard: one solid button, always the next daily to play', () => {
  it('Daily Fritz leads while it is open', () => {
    expect(lead('notStarted')).toBe('fritz');
    expect(lead('inProgress')).toBe('fritz');
    expect(lead('notStarted', 'completed')).toBe('fritz');
  });

  it.each(['completedVerified', 'completedUnranked', 'locked', 'unavailable'] as const)('Puzzle Rush leads once Fritz is %s', (kind) => {
    expect(lead(kind)).toBe('puzzle');
  });

  it('nothing leads when both are done, while Fritz is loading, or when the puzzle answer is missing', () => {
    expect(lead('completedVerified', 'completed')).toBeNull();
    expect(lead('loading')).toBeNull();
    expect(lead('completedVerified', 'loading')).toBeNull();
    expect(lead('completedVerified', 'error')).toBeNull();
  });

  it('a guided or first-game entry takes the lead instead', () => {
    expect(lead('signedOut', 'incomplete', true)).toBeNull();
    expect(lead('notStarted', 'incomplete', true)).toBeNull();
  });
});

describe('getHomeFritzResultParts', () => {
  const base = { outcome: 'win', streak: 3, streakCredit: 'earned' } as const;
  it('names the outcome and the placement, and never claims a rank it does not have', () => {
    expect(getHomeFritzResultParts({ kind: 'completedVerified', ...base, rank: 2, leaderboard: 'ranked' })).toEqual(['Win', '#2 today']);
    expect(getHomeFritzResultParts({ kind: 'completedUnranked', ...base, outcome: 'loss', leaderboard: 'not_on_leaderboard' })).toEqual(['Loss', 'Not on leaderboard']);
    expect(getHomeFritzResultParts({ kind: 'completedUnranked', ...base, outcome: null, leaderboard: 'not_ranked_rejected' })).toEqual(['Finished', 'Not ranked']);
    expect(getHomeFritzResultParts({ kind: 'notStarted' })).toEqual([]);
  });
});
