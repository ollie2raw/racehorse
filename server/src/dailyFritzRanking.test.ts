import { describe, expect, it } from 'vitest';
/**
 * Daily Fritz ranking versions. One golden case per rule in docs/daily-fritz-skunk-source-of-truth.md, ranked under version 1 (skunk first, the
 * ordering every day before the change keeps) and version 2 (fewest games lost, then skunk tier, then total point margin).
 *
 * Sets are built through the same functions production uses (appendDailyFritzGameToSet, the published-score and skunk-rank helpers), so a golden
 * case fails if the set rules or the rank helpers drift, not only the comparator.
 */
import {
  appendDailyFritzGameToSet,
  getDailyFritzPublishedSetScore,
  getDailyFritzSkunkLossRank,
  getDailyFritzSkunkWinRank,
} from './dailyFritzSkunk';
import {
  DAILY_FRITZ_RANKING_V2_FIRST_RUN_DATE,
  isSupportedDailyFritzRankingVersion,
  resolveDailyFritzLeaderboardRankingVersion,
  sortDailyFritzLeaderboard,
  type DailyFritzLeaderboardEntry,
  type DailyFritzRankingVersion,
  type DailyFritzSetResult,
} from './dailyFritz';
import {
  assertValidDailyFritzPublishedChallenge,
  buildDailyFritzPublishedChallenge,
  DAILY_FRITZ_RANKING_VERSION,
  digestDailyFritzChallengeContent,
  getDailyFritzPublishedChallengeContent,
} from './dailyFritzPublishedChallenge';

type Entry = DailyFritzLeaderboardEntry & { userId: string };

function set(games: Array<[number, number]>): DailyFritzSetResult {
  let current: DailyFritzSetResult = { version: 2, format: 'best_of_3', playerGamesWon: 0, fritzGamesWon: 0, totalPointDiff: 0, games: [] };
  games.forEach(([playerScore, fritzScore], index) => {
    current = appendDailyFritzGameToSet(current, {
      gameNumber: (index + 1) as 1 | 2 | 3,
      seed: `seed-${index + 1}`,
      playerWon: playerScore > fritzScore,
      playerScore,
      fritzScore,
      pointDiff: playerScore - fritzScore,
      completedAt: '2026-12-20T18:00:00.000Z',
    });
  });
  return current;
}

let tick = 0;
function entry(name: string, games: Array<[number, number]>, completedAt?: string): Entry {
  const result = set(games);
  const published = getDailyFritzPublishedSetScore(result);
  tick += 1;
  return {
    userId: `u-${name}`,
    username: name,
    won: result.setWinner === 'player',
    finalScore: published.finalScore,
    opponentScore: published.opponentScore,
    pointDiff: result.totalPointDiff,
    movesUsed: 0,
    completedAt: completedAt ?? new Date(Date.UTC(2026, 11, 20, 18, 0, tick)).toISOString(),
    skunkWinRank: getDailyFritzSkunkWinRank(result),
    skunkLossRank: getDailyFritzSkunkLossRank(result),
  };
}

const order = (rows: Entry[], version: DailyFritzRankingVersion) => sortDailyFritzLeaderboard(rows, version).map((r) => r.username);

// A plain 2-0 (+60, no skunk: the loser has 30 in both games) and a plain 2-1 (+10, no skunk) as fixed references.
const plain20 = () => entry('plain-2-0', [[60, 30], [60, 30]]);
const plain21 = () => entry('plain-2-1', [[60, 40], [40, 60], [60, 50]]);

describe("today's board (2026-12-20): the exact set scores and margins from the owner's example", () => {
  // The published set scores and total margins are the real ones; the individual game scores are reconstructed to match them
  // (nonniee +17 with a G2 skunk, hafnerjan +51 with a G3 skunk, oliver +69 with no skunk).
  const nonniee = () => entry('nonniee', [[19, 60], [60, 2]]);
  const hafnerjan = () => entry('hafnerjan', [[60, 40], [32, 60], [60, 1]]);
  const oliver = () => entry('oliver', [[75, 32], [61, 35]]);

  it('is what the board really holds', () => {
    const [n, h, o] = [nonniee(), hafnerjan(), oliver()];
    expect([n.finalScore, n.opponentScore, n.pointDiff, n.skunkWinRank]).toEqual([1, 1, 17, 2]);
    expect([h.finalScore, h.opponentScore, h.pointDiff, h.skunkWinRank]).toEqual([2, 1, 51, 1]);
    expect([o.finalScore, o.opponentScore, o.pointDiff, o.skunkWinRank]).toEqual([2, 0, 69, 0]);
    expect([n.won, h.won, o.won]).toEqual([true, true, true]);
  });

  it('version 1: nonniee, hafnerjan, oliver (skunks first, earliest skunk first)', () => {
    expect(order([oliver(), hafnerjan(), nonniee()], 1)).toEqual(['nonniee', 'hafnerjan', 'oliver']);
  });

  it('version 2: oliver, nonniee, hafnerjan (fewest games lost, then the earlier skunk)', () => {
    expect(order([hafnerjan(), nonniee(), oliver()], 2)).toEqual(['oliver', 'nonniee', 'hafnerjan']);
  });

  it('the default is version 1, so a caller that does not say keeps the old order', () => {
    expect(sortDailyFritzLeaderboard([oliver(), hafnerjan(), nonniee()]).map((r) => r.username)).toEqual(['nonniee', 'hafnerjan', 'oliver']);
  });
});

describe('one golden case per rule in docs/daily-fritz-skunk-source-of-truth.md', () => {
  it('G1 player skunk: the set is over at 2-0 after one game, skunk tier 3', () => {
    const e = entry('g1-skunk', [[60, 10]]);
    expect([e.won, e.finalScore, e.opponentScore, e.skunkWinRank]).toEqual([true, 2, 0, 3]);
    // v1: a skunk beats any plain set win. v2: both lost 0 games, so the skunk tier decides, ahead of the bigger margin.
    expect(order([plain20(), e], 1)).toEqual(['g1-skunk', 'plain-2-0']);
    expect(order([plain20(), e], 2)).toEqual(['g1-skunk', 'plain-2-0']);
  });

  it('G1 Fritz skunk: the set is lost 0-2 after one game, no win rank, loss rank 0', () => {
    const e = entry('g1-fritz-skunk', [[10, 60]]);
    expect([e.won, e.finalScore, e.opponentScore, e.skunkWinRank, e.skunkLossRank]).toEqual([false, 0, 2, 0, 0]);
    // Losses sort after every win and the same way in both versions.
    expect(order([e, plain21()], 1)).toEqual(['plain-2-1', 'g1-fritz-skunk']);
    expect(order([e, plain21()], 2)).toEqual(['plain-2-1', 'g1-fritz-skunk']);
  });

  it('G1 player win, G2 Fritz skunk: Fritz wins the set immediately (a loss at 1-1, loss rank 8)', () => {
    const e = entry('g2-fritz-skunk', [[60, 40], [10, 60]]);
    expect([e.won, e.finalScore, e.opponentScore, e.skunkWinRank, e.skunkLossRank]).toEqual([false, 1, 1, 0, 8]);
    expect(order([e, plain21()], 1)).toEqual(['plain-2-1', 'g2-fritz-skunk']);
    expect(order([e, plain21()], 2)).toEqual(['plain-2-1', 'g2-fritz-skunk']);
  });

  it('G1 Fritz win, G2 player skunk: the player wins at 1-1, skunk tier 2', () => {
    const e = entry('g2-skunk-from-behind', [[40, 60], [60, 10]]);
    expect([e.won, e.finalScore, e.opponentScore, e.skunkWinRank]).toEqual([true, 1, 1, 2]);
    // v1: skunk first, so above both plain wins. v2: one game lost, so below the plain 2-0 and above the plain 2-1 (skunk tier breaks that tie).
    expect(order([plain20(), plain21(), e], 1)).toEqual(['g2-skunk-from-behind', 'plain-2-0', 'plain-2-1']);
    expect(order([plain21(), e, plain20()], 2)).toEqual(['plain-2-0', 'g2-skunk-from-behind', 'plain-2-1']);
  });

  it('G1 player win, G2 player skunk: 2-0 over two games, skunk tier 2', () => {
    const e = entry('g2-skunk-2-0', [[60, 40], [60, 10]]);
    expect([e.won, e.finalScore, e.opponentScore, e.skunkWinRank]).toEqual([true, 2, 0, 2]);
    expect(order([plain20(), e], 1)).toEqual(['g2-skunk-2-0', 'plain-2-0']);
    expect(order([plain20(), e], 2)).toEqual(['g2-skunk-2-0', 'plain-2-0']);
  });

  it('a loser at 30 or more is never a skunk; at 29 it is', () => {
    expect(entry('thirty', [[60, 30], [60, 30]]).skunkWinRank).toBe(0);
    expect(entry('twenty-nine', [[60, 29]]).skunkWinRank).toBe(3);
  });

  it('G3 decider skunk: the set ends 2-1, tier 1, not an instant skunk', () => {
    const e = entry('g3-skunk', [[60, 40], [40, 60], [60, 5]]);
    expect([e.won, e.finalScore, e.opponentScore, e.skunkWinRank]).toEqual([true, 2, 1, 1]);
    // v1: a G3 skunk still beats a plain 2-0. v2: it lost a game, so the plain 2-0 is ahead; it still beats a plain 2-1.
    expect(order([plain20(), e], 1)).toEqual(['g3-skunk', 'plain-2-0']);
    expect(order([e, plain20()], 2)).toEqual(['plain-2-0', 'g3-skunk']);
    expect(order([plain21(), e], 2)).toEqual(['g3-skunk', 'plain-2-1']);
  });

  it('non-skunk wins count as one game each: 2-0 beats 2-1 in version 2 even with a smaller margin', () => {
    const narrow20 = entry('narrow-2-0', [[60, 55], [60, 55]]); // +10
    const wide21 = entry('wide-2-1', [[60, 30], [30, 60], [60, 30]]); // +60
    expect(order([wide21, narrow20], 2)).toEqual(['narrow-2-0', 'wide-2-1']);
    // v1 has no skunk here, so the old order (games won, then games lost, then margin) puts them the same way
    expect(order([wide21, narrow20], 1)).toEqual(['narrow-2-0', 'wide-2-1']);
  });
});

describe('version 2 tiebreaks', () => {
  it('same games lost and same skunk tier: the larger total point margin wins', () => {
    const big = entry('big', [[60, 30], [60, 31]]); // +59
    const small = entry('small', [[60, 50], [60, 50]]); // +20
    expect(order([small, big], 2)).toEqual(['big', 'small']);
  });

  it('same games lost: an earlier skunk beats a later one regardless of margin', () => {
    const early = entry('g1-skunk-small', [[60, 29]]); // +31, tier 3, lost 0
    const late = entry('g2-skunk-big', [[75, 31], [75, 0]]); // +119, tier 2, lost 0
    expect(order([late, early], 2)).toEqual(['g1-skunk-small', 'g2-skunk-big']);
  });

  it('everything equal: the earlier finish ranks first', () => {
    const first = entry('first', [[60, 30], [60, 30]], '2026-12-20T18:00:00.000Z');
    const second = entry('second', [[60, 30], [60, 30]], '2026-12-20T19:00:00.000Z');
    expect(order([second, first], 2)).toEqual(['first', 'second']);
  });

  it('losses are ordered exactly as in version 1', () => {
    const lossA = entry('lose-1-2', [[60, 40], [40, 60], [40, 60]]);
    const lossB = entry('lose-0-2', [[40, 60], [40, 60]]);
    const lossC = entry('lose-0-2-skunked', [[10, 60]]);
    const rows = [lossC, lossB, lossA];
    expect(order(rows, 2)).toEqual(order(rows, 1));
    expect(order(rows, 1)[0]).toBe('lose-1-2');
  });
});

describe('which version a day is ranked with', () => {
  it('uses the version its attempts pinned', () => {
    expect(resolveDailyFritzLeaderboardRankingVersion([2, 2, 2])).toBe(2);
    expect(resolveDailyFritzLeaderboardRankingVersion([1, 1])).toBe(1);
  });

  it('older rows with no version, an empty day, a mixed day or an unknown version all keep version 1', () => {
    expect(resolveDailyFritzLeaderboardRankingVersion([null, null])).toBe(1);
    expect(resolveDailyFritzLeaderboardRankingVersion([])).toBe(1);
    expect(resolveDailyFritzLeaderboardRankingVersion([1, 2])).toBe(1);
    expect(resolveDailyFritzLeaderboardRankingVersion([3, 3])).toBe(1);
  });

  it('a null among version 2 attempts does not flip the day back', () => {
    expect(resolveDailyFritzLeaderboardRankingVersion([2, null, 2])).toBe(2);
  });

  it('supports exactly versions 1 and 2', () => {
    expect([0, 1, 2, 3, '2', null].map(isSupportedDailyFritzRankingVersion)).toEqual([false, true, true, false, false, false]);
  });
});

describe('a day with no pinned version: v2 applies from its first run date, with or without the transactional flag', () => {
  // The non-transactional path (DAILY_FRITZ_TRANSACTIONAL_COMMANDS off) publishes no challenge and does not write or read ranking_version, so its
  // attempts are unpinned. Without a rule for them every such day would silently stay on version 1.
  it('unpinned days on or after the first v2 run date are ranked with version 2; earlier ones with version 1', () => {
    expect(DAILY_FRITZ_RANKING_V2_FIRST_RUN_DATE).toBe('2026-12-22');
    expect(resolveDailyFritzLeaderboardRankingVersion([null, null], '2026-12-22')).toBe(2);
    expect(resolveDailyFritzLeaderboardRankingVersion([null, undefined], '2027-01-05')).toBe(2);
    expect(resolveDailyFritzLeaderboardRankingVersion([], '2026-12-22')).toBe(2);
    expect(resolveDailyFritzLeaderboardRankingVersion([null, null], '2026-12-21')).toBe(1);
    expect(resolveDailyFritzLeaderboardRankingVersion([null], '2026-08-24')).toBe(1);
  });

  it('a pinned version always wins over the date: a v1 day after the date stays v1, a v2 day before it stays v2', () => {
    expect(resolveDailyFritzLeaderboardRankingVersion([1, 1], '2026-12-30')).toBe(1);
    expect(resolveDailyFritzLeaderboardRankingVersion([2], '2026-12-21')).toBe(2);
  });

  it('mixed or unknown versions still fall back to 1 whatever the date', () => {
    expect(resolveDailyFritzLeaderboardRankingVersion([1, 2], '2026-12-30')).toBe(1);
    expect(resolveDailyFritzLeaderboardRankingVersion([3, 3], '2026-12-30')).toBe(1);
  });

  it('a date that is not a calendar date keeps version 1 (never guess)', () => {
    expect(resolveDailyFritzLeaderboardRankingVersion([null], 'tomorrow')).toBe(1);
    expect(resolveDailyFritzLeaderboardRankingVersion([null], '')).toBe(1);
  });

  it('called without a run date it behaves as before (unpinned means version 1)', () => {
    expect(resolveDailyFritzLeaderboardRankingVersion([null, null])).toBe(1);
  });
});

describe('publishing', () => {
  it('new challenges are published with version 2', () => {
    expect(DAILY_FRITZ_RANKING_VERSION).toBe(2);
    const challenge = buildDailyFritzPublishedChallenge({ runDate: '2026-12-21' });
    expect(challenge.rankingVersion).toBe(2);
    expect(() => assertValidDailyFritzPublishedChallenge(challenge)).not.toThrow();
  });

  it('a stored version 1 challenge stays valid, with its own digest, so earlier days keep their ordering', () => {
    const published = buildDailyFritzPublishedChallenge({ runDate: '2026-12-20' });
    const content = { ...getDailyFritzPublishedChallengeContent(published), rankingVersion: 1 as const };
    const stored = { ...published, ...content, contentDigest: digestDailyFritzChallengeContent(content) };
    expect(stored.rankingVersion).toBe(1);
    expect(stored.contentDigest).not.toBe(published.contentDigest);
    expect(() => assertValidDailyFritzPublishedChallenge(stored)).not.toThrow();
  });

  it('an unknown ranking version is still refused', () => {
    const published = buildDailyFritzPublishedChallenge({ runDate: '2026-12-21' });
    const content = { ...getDailyFritzPublishedChallengeContent(published), rankingVersion: 3 as unknown as 1 };
    const bad = { ...published, ...content, contentDigest: digestDailyFritzChallengeContent(content) };
    expect(() => assertValidDailyFritzPublishedChallenge(bad)).toThrow();
  });
});
