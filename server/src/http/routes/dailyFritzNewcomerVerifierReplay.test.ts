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
import { createOfficialDailyFritzHandState, DailyFritzVerificationError } from '../../dailyFritzVerifier';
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

const USER_ID = 'user-newcomer';
const ATTEMPT_ID = 'attempt-newcomer';
const POLICY = FRITZ_POLICY_VERSION as 1 | 2;
const DATES = ['2026-12-22', '2026-12-23', '2026-12-24', '2026-12-25', '2026-12-26', '2026-12-27', '2026-12-28', '2026-12-29'];

type Challenge = ReturnType<typeof buildDailyFritzPublishedChallenge>;
function dayFixture(runDate: string) {
  const elite = buildDailyFritzPublishedChallenge({ runDate, fritzTier: 'elite', publishedAt: '2026-12-22T07:00:00.000Z' });
  const standard = buildDailyFritzPublishedChallenge({ runDate, fritzTier: 'standard', variant: 'newcomer', publishedAt: '2026-12-22T07:00:00.000Z' });
  const run: DailyFritzRunRecord = {
    runDate, seed: getDailyFritzSeed(runDate), fritzTier: 'elite', dealSize: 7, winningScore: 60, status: 'live',
    handDeals: elite.games[0].hands, generatedAt: '2026-12-22T07:00:00.000Z', invalidatedAt: null, metadata: {},
  };
  return { elite, standard, run };
}

function attemptPinnedTo(runDate: string, challengeId: string, gameNumber: 1 | 2 | 3): DailyFritzAttemptRecord {
  return {
    id: ATTEMPT_ID, userId: USER_ID, runDate, status: 'started', revision: 1, currentGameNumber: gameNumber, currentHandIndex: 0,
    verifiedMatchId: 'vm', challengeId, challengeContractVersion: 1, generationVersion: 1, gameRulesVersion: 1,
    transcriptProtocolVersion: 2, fritzPolicyVersion: POLICY, rankingVersion: 2, authoritySchemaVersion: 1,
    startedAt: '2026-12-22T18:00:00.000Z', completedAt: null, completionHash: null, result: { verification_status: 'in_progress' },
    finalScore: null, opponentScore: null, pointDiff: null, won: null, movesUsed: null, handsPlayed: null,
  } as unknown as DailyFritzAttemptRecord;
}

function transcriptFor(tier: 'standard' | 'elite', challenge: Challenge, gameNumber: 1 | 2 | 3) {
  return buildHonestDailyFritzHandTranscript({
    challengeId: challenge.challengeId, attemptId: ATTEMPT_ID, gameNumber, handIndex: 0,
    deal: challenge.games[gameNumber - 1]!.hands[0]!, drawWinner: challenge.games[gameNumber - 1]!.drawWinner,
    winningScore: challenge.winningScore, dealSize: challenge.dealSize, playerScore: 0, fritzScore: 0,
    fritzTier: tier, fritzPolicyVersion: POLICY,
  }).transcript;
}

describe('newcomer ramp: the verifier reads the Fritz tier only from the pinned challenge', () => {
  it('the variant keeps the day\'s deals and draws; only the tier (and id) differ', () => {
    const { elite, standard } = dayFixture(DATES[0]!);
    expect(standard.games.map((g) => g.hands)).toEqual(elite.games.map((g) => g.hands));
    expect(standard.games.map((g) => g.drawWinner)).toEqual(elite.games.map((g) => g.drawWinner));
    expect(standard.fritzTier).toBe('standard');
    expect(elite.fritzTier).toBe('elite');
    expect(standard.challengeId).toBe(buildDailyFritzChallengeId(DATES[0]!, 'newcomer'));
  });

  it('accepts a Standard-tier transcript for the attempt pinned to the standard variant, taking the tier from the pin and not from the run row', () => {
    for (const runDate of DATES.slice(0, 3)) {
      const { standard, run } = dayFixture(runDate);
      for (const gameNumber of [1, 2, 3] as const) {
        const attempt = attemptPinnedTo(runDate, standard.challengeId, gameNumber);
        const transcript = transcriptFor('standard', standard, gameNumber);
        const input = buildHandVerificationInput({ transcript, attempt, run, userId: USER_ID, gameNumber, handIndex: 0, publishedChallenge: standard });
        expect(run.fritzTier).toBe('elite');
        expect(input.fritzTier).toBe('standard');
        expect(input.expectedChallengeId).toBe(standard.challengeId);
        const verified = verifyAttemptHand({ transcript, attempt, run, userId: USER_ID, gameNumber, handIndex: 0, publishedChallenge: standard });
        expect(verified.result.challengeId).toBe(standard.challengeId);
      }
    }
  });

  it('rejects a Standard-tier transcript replayed against the Elite-pinned contract, and the reverse, exactly when Fritz played differently', () => {
    // The tiers differ only in how Fritz weighs mobility, so on a single hand they usually choose identically. Sweep many
    // days, games and hands (each hand from a fresh 0-0 start, the verifier's own entry point) until they genuinely diverge.
    const days = Array.from({ length: 24 }, (_, i) => `2027-01-${String(i + 1).padStart(2, '0')}`);
    let checked = 0;
    let diverged = 0;
    for (const runDate of days) {
      const { standard, elite, run } = dayFixture(runDate);
      for (const gameNumber of [1, 2, 3] as const) {
        const template = buildHandVerificationInput({
          transcript: transcriptFor('standard', standard, gameNumber), attempt: attemptPinnedTo(runDate, standard.challengeId, gameNumber), run,
          userId: USER_ID, gameNumber, handIndex: 0, publishedChallenge: standard,
        });
        for (let handIndex = 0; handIndex < 12; handIndex += 1) {
          for (const playerPolicy of ['first_legal', 'last_legal'] as const) {
            const make = (tier: 'standard' | 'elite', challenge: Challenge) => {
              const transcript = buildHonestDailyFritzHandTranscript({
                challengeId: challenge.challengeId, attemptId: ATTEMPT_ID, gameNumber, handIndex,
                deal: challenge.games[gameNumber - 1]!.hands[handIndex]!, drawWinner: challenge.games[gameNumber - 1]!.drawWinner,
                winningScore: challenge.winningScore, dealSize: challenge.dealSize, playerScore: 0, fritzScore: 0,
                fritzTier: tier, fritzPolicyVersion: POLICY, playerPolicy,
              }).transcript;
              const input = {
                ...template,
                transcript,
                expectedChallengeId: challenge.challengeId,
                expectedHandIndex: handIndex,
                initialState: createOfficialDailyFritzHandState({
                  deal: challenge.games[gameNumber - 1]!.hands[handIndex]!, handIndex,
                  drawWinner: challenge.games[gameNumber - 1]!.drawWinner,
                  winningScore: challenge.winningScore, dealSize: challenge.dealSize, playerScore: 0, fritzScore: 0,
                }),
                fritzTier: challenge.fritzTier,
              };
              return { transcript, input };
            };
            const s = make('standard', standard);
            const e = make('elite', elite);
            expect(s.input.fritzTier).toBe('standard');
            expect(e.input.fritzTier).toBe('elite');
            // Each is accepted by its own pin.
            expect(() => verifyDailyFritzHand(s.input)).not.toThrow();
            expect(() => verifyDailyFritzHand(e.input)).not.toThrow();
            // Cross replay: the same evidence under the same challenge id, the other tier pinned.
            const fritzMoves = (t: typeof s.transcript) => JSON.stringify(t.actions.filter((a) => a.actor === 'fritz'));
            const crossStandardAsElite = () => verifyDailyFritzHand({ ...s.input, fritzTier: 'elite' });
            const crossEliteAsStandard = () => verifyDailyFritzHand({ ...e.input, fritzTier: 'standard' });
            checked += 1;
            if (fritzMoves(s.transcript) !== fritzMoves(e.transcript)) {
              diverged += 1;
              expect(crossStandardAsElite).toThrow(DailyFritzVerificationError);
              expect(crossStandardAsElite).toThrow(/official policy/);
              expect(crossEliteAsStandard).toThrow(DailyFritzVerificationError);
            } else {
              expect(crossStandardAsElite).not.toThrow();
              expect(crossEliteAsStandard).not.toThrow();
            }
          }
        }
      }
    }
    expect(checked).toBe(24 * 3 * 12 * 2);
    // The proof means nothing unless the two tiers really did play differently somewhere in the sweep.
    expect(diverged).toBeGreaterThan(0);
  }, 180_000); // a 24-day x 3-game x 12-hand sweep: seconds locally, over the 5 s default on a loaded CI runner
});
