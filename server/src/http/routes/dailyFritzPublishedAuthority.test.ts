import { describe, expect, it } from 'vitest';
import { buildDailyFritzPublishedChallenge } from '../../dailyFritzPublishedChallenge';
import {
  assertDailyFritzAttemptPinsPublishedChallenge,
  assertDailyFritzRunMatchesPublishedChallenge,
  resolveDailyFritzPublishedGameAuthority,
} from './dailyFritzPublishedAuthority';
import { getDailyFritzSeed } from '../../dailyFritz';

const challenge = buildDailyFritzPublishedChallenge({
  runDate: '2026-08-01',
  fritzTier: 'elite',
  dealSize: 7,
  winningScore: 60,
  publishedAt: '2026-08-01T07:00:00.000Z',
});

function attempt() {
  return {
    id: 'attempt-1', runDate: challenge.runDate, userId: 'user-1', status: 'started' as const,
    currentHandIndex: 0, currentGameNumber: 1 as const, revision: 1,
    challengeId: challenge.challengeId, challengeContractVersion: challenge.contractVersion,
    generationVersion: challenge.generationVersion, gameRulesVersion: challenge.gameRulesVersion,
    transcriptProtocolVersion: challenge.transcriptProtocolVersion,
    fritzPolicyVersion: challenge.fritzPolicyVersion, rankingVersion: challenge.rankingVersion,
    authoritySchemaVersion: 1, startedAt: challenge.publishedAt, completedAt: null,
    verifiedMatchId: null, completionHash: null, result: null, finalScore: null,
    opponentScore: null, pointDiff: null, won: null, movesUsed: null, handsPlayed: null,
  };
}

describe('Daily Fritz published authority resolver', () => {
  it('uses the exact published hand and draw package', () => {
    const resolved = resolveDailyFritzPublishedGameAuthority({ challenge, gameNumber: 2, handIndex: 3 });
    expect(resolved.deal).toEqual(challenge.games[1].hands[3]);
    expect(resolved.drawWinner).toBe(challenge.games[1].drawWinner);
    expect(resolved.drawTiles).toEqual(challenge.games[1].drawTiles);
  });

  it('retains the pinned v1 generator for deterministic overflow hands', () => {
    const first = resolveDailyFritzPublishedGameAuthority({ challenge, gameNumber: 3, handIndex: 20 });
    const second = resolveDailyFritzPublishedGameAuthority({ challenge, gameNumber: 3, handIndex: 20 });
    expect(second.deal).toEqual(first.deal);
  });

  it('rejects any attempt version drift', () => {
    expect(() => assertDailyFritzAttemptPinsPublishedChallenge({
      ...attempt(), fritzPolicyVersion: challenge.fritzPolicyVersion + 1,
    }, challenge)).toThrow('daily_fritz_attempt_challenge_version_mismatch');
  });
});

describe('Daily Fritz run vs published challenge: the newcomer variant', () => {
  const run = {
    runDate: challenge.runDate, seed: getDailyFritzSeed(challenge.runDate), fritzTier: 'elite' as const, dealSize: 7 as const,
    winningScore: 60, status: 'live' as const, handDeals: [], generatedAt: challenge.publishedAt, invalidatedAt: null, metadata: {},
  };
  const variant = buildDailyFritzPublishedChallenge({
    runDate: challenge.runDate, fritzTier: 'standard', variant: 'newcomer', dealSize: 7, winningScore: 60, publishedAt: challenge.publishedAt,
  });

  it('lets the variant differ from an elite run by tier only', () => {
    expect(() => assertDailyFritzRunMatchesPublishedChallenge(run, variant)).not.toThrow();
  });
  it('still requires a base challenge to match the run tier exactly (unchanged)', () => {
    expect(() => assertDailyFritzRunMatchesPublishedChallenge(run, challenge)).not.toThrow();
    expect(() => assertDailyFritzRunMatchesPublishedChallenge({ ...run, fritzTier: 'master' }, challenge)).toThrow('daily_fritz_legacy_run_publication_mismatch');
  });
  it('rejects a variant whose seed, deal size or score differs from the run', () => {
    expect(() => assertDailyFritzRunMatchesPublishedChallenge({ ...run, winningScore: 90 }, variant)).toThrow('daily_fritz_legacy_run_publication_mismatch');
    expect(() => assertDailyFritzRunMatchesPublishedChallenge({ ...run, seed: 'other' }, variant)).toThrow('daily_fritz_legacy_run_publication_mismatch');
  });
  it('rejects a variant pinned for an attempt whose challenge id is the day\'s id', () => {
    expect(() => assertDailyFritzAttemptPinsPublishedChallenge({ ...attempt(), challengeId: challenge.challengeId }, variant)).toThrow('daily_fritz_attempt_challenge_version_mismatch');
  });
});
