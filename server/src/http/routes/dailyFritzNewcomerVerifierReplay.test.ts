/**
 * The newcomer ramp changes only WHICH published challenge an attempt is pinned to (same seed, draws and hands; Fritz tier
 * standard instead of the day's). The verifier is not modified: it must keep taking the tier only from the pinned inputs.
 * These tests build real transcripts with the repository's own driver and replay them through the real verifier entry points.
 */
import { describe, expect, it, vi } from 'vitest';
import { FRITZ_POLICY_VERSION } from '@racehorse/game-core';
import { getDailyFritzSeed } from '../../dailyFritz';
import { buildDailyFritzChallengeId } from '../../dailyFritzIdentity';
import { buildDailyFritzPublishedChallenge } from '../../dailyFritzPublishedChallenge';
import { DailyFritzVerificationError } from '../../dailyFritzVerifier';
import { buildHonestDailyFritzHandTranscript } from '../../testing/dailyFritzTranscriptDriver';
import type { DailyFritzAttemptRecord, DailyFritzRunRecord } from '../stores/dailyFritzStore';
import { buildHandVerificationInput, verifyAttemptHand } from './dailyFritzVerificationGlue';
import { verifyDailyFritzHand } from '../../dailyFritzVerifier';

vi.mock('@sentry/node', () => ({
  captureMessage: vi.fn(),
  captureException: vi.fn(),
  startSpan: vi.fn((_opts: unknown, cb: () => unknown) => cb()),
}));
vi.mock('../stores/dailyFritzEventStore', () => ({
  recordDailyFritzEvent: vi.fn().mockResolvedValue(undefined),
  countRecentDailyFritzVerificationFailures: vi.fn().mockResolvedValue(0),
}));

const RUN_DATE = '2026-12-22';
const USER_ID = 'user-newcomer';
const ATTEMPT_ID = 'attempt-newcomer';
const POLICY = FRITZ_POLICY_VERSION as 1 | 2;

const eliteChallenge = buildDailyFritzPublishedChallenge({ runDate: RUN_DATE, fritzTier: 'elite', publishedAt: '2026-12-22T07:00:00.000Z' });
const standardChallenge = buildDailyFritzPublishedChallenge({
  runDate: RUN_DATE, fritzTier: 'standard', variant: 'newcomer', publishedAt: '2026-12-22T07:00:00.000Z',
});

const run: DailyFritzRunRecord = {
  runDate: RUN_DATE,
  seed: getDailyFritzSeed(RUN_DATE),
  fritzTier: 'elite',
  dealSize: 7,
  winningScore: 60,
  status: 'live',
  handDeals: eliteChallenge.games[0].hands,
  generatedAt: '2026-12-22T07:00:00.000Z',
  invalidatedAt: null,
  metadata: {},
};

function attemptPinnedTo(challengeId: string): DailyFritzAttemptRecord {
  return {
    id: ATTEMPT_ID, userId: USER_ID, runDate: RUN_DATE, status: 'started', revision: 1, currentGameNumber: 1, currentHandIndex: 0,
    verifiedMatchId: 'vm', challengeId, challengeContractVersion: 1, generationVersion: 1, gameRulesVersion: 1,
    transcriptProtocolVersion: 2, fritzPolicyVersion: POLICY, rankingVersion: 2, authoritySchemaVersion: 1,
    startedAt: '2026-12-22T18:00:00.000Z', completedAt: null, completionHash: null, result: { verification_status: 'in_progress' },
    finalScore: null, opponentScore: null, pointDiff: null, won: null, movesUsed: null, handsPlayed: null,
  } as unknown as DailyFritzAttemptRecord;
}

function transcriptFor(tier: 'standard' | 'elite', challenge: typeof standardChallenge, handIndex: number) {
  return buildHonestDailyFritzHandTranscript({
    challengeId: challenge.challengeId,
    attemptId: ATTEMPT_ID,
    gameNumber: 1,
    handIndex,
    deal: challenge.games[0].hands[handIndex]!,
    drawWinner: challenge.games[0].drawWinner,
    winningScore: challenge.winningScore,
    dealSize: challenge.dealSize,
    playerScore: 0,
    fritzScore: 0,
    fritzTier: tier,
    fritzPolicyVersion: POLICY,
  }).transcript;
}

describe('newcomer ramp: the verifier reads the Fritz tier only from the pinned challenge', () => {
  it('the variant keeps the day\'s deals and draws; only the tier (and id) differ', () => {
    expect(standardChallenge.games.map((g) => g.hands)).toEqual(eliteChallenge.games.map((g) => g.hands));
    expect(standardChallenge.games.map((g) => g.drawWinner)).toEqual(eliteChallenge.games.map((g) => g.drawWinner));
    expect(standardChallenge.fritzTier).toBe('standard');
    expect(eliteChallenge.fritzTier).toBe('elite');
    expect(standardChallenge.challengeId).toBe(buildDailyFritzChallengeId(RUN_DATE, 'newcomer'));
  });

  it('accepts a Standard-tier transcript for the attempt pinned to the standard variant (real attempt entry point)', () => {
    const attempt = attemptPinnedTo(standardChallenge.challengeId);
    for (let handIndex = 0; handIndex < 4; handIndex += 1) {
      const verified = verifyAttemptHand({
        transcript: transcriptFor('standard', standardChallenge, handIndex),
        attempt: { ...attempt, currentHandIndex: handIndex }, run, userId: USER_ID, gameNumber: 1, handIndex,
        publishedChallenge: standardChallenge,
      });
      expect(verified.result.challengeId).toBe(standardChallenge.challengeId);
    }
  });

  it('takes the tier from the pinned challenge, not from the day\'s run row (run says elite, pin says standard)', () => {
    const input = buildHandVerificationInput({
      transcript: transcriptFor('standard', standardChallenge, 0), attempt: attemptPinnedTo(standardChallenge.challengeId), run,
      userId: USER_ID, gameNumber: 1, handIndex: 0, publishedChallenge: standardChallenge,
    });
    expect(run.fritzTier).toBe('elite');
    expect(input.fritzTier).toBe('standard');
    expect(input.expectedChallengeId).toBe(standardChallenge.challengeId);
  });

  it('rejects a Standard-tier transcript replayed against the Elite-pinned contract, and the reverse, exactly when Fritz played differently', () => {
    let divergedHands = 0;
    for (let handIndex = 0; handIndex < 12; handIndex += 1) {
      const standardTranscript = transcriptFor('standard', standardChallenge, handIndex);
      const eliteTranscript = transcriptFor('elite', eliteChallenge, handIndex);
      const standardInput = buildHandVerificationInput({
        transcript: standardTranscript, attempt: attemptPinnedTo(standardChallenge.challengeId), run,
        userId: USER_ID, gameNumber: 1, handIndex, publishedChallenge: standardChallenge,
      });
      const eliteInput = buildHandVerificationInput({
        transcript: eliteTranscript, attempt: attemptPinnedTo(eliteChallenge.challengeId), run,
        userId: USER_ID, gameNumber: 1, handIndex, publishedChallenge: eliteChallenge,
      });
      // Each is accepted by its own pin.
      expect(() => verifyDailyFritzHand(standardInput)).not.toThrow();
      expect(() => verifyDailyFritzHand(eliteInput)).not.toThrow();
      // Cross replay: same bytes of evidence and challenge id, the other tier pinned.
      const crossStandardAsElite = () => verifyDailyFritzHand({ ...standardInput, fritzTier: 'elite' });
      const crossEliteAsStandard = () => verifyDailyFritzHand({ ...eliteInput, fritzTier: 'standard' });
      const fritzMoves = (t: typeof standardTranscript) => t.actions.filter((a) => a.actor === 'fritz').map((a) => JSON.stringify(a));
      const differs = JSON.stringify(fritzMoves(standardTranscript)) !== JSON.stringify(fritzMoves(eliteTranscript));
      if (differs) {
        divergedHands += 1;
        expect(crossStandardAsElite).toThrow(DailyFritzVerificationError);
        expect(crossEliteAsStandard).toThrow(DailyFritzVerificationError);
        expect(crossStandardAsElite).toThrow(/official policy/);
      }
    }
    // The proof is meaningless unless the two tiers really play differently on these deals.
    expect(divergedHands).toBeGreaterThan(0);
  });
});
