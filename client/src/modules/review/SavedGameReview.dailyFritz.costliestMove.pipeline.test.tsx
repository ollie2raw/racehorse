// @vitest-environment jsdom
/**
 * The Daily Fritz counterpart of SavedGameReview.pipeline.test.tsx (docs/daily-fritz-review-design.md, DF-4): a REAL Daily Fritz game, derived by the server's
 * own code (fixtures/dailyFritzSavedGame.json) -> parsed and rebuilt with the real engine and recorder -> the real review hook -> the real analyzer and accuracy
 * model -> the summary prompt -> the finished review saved. Only the network is stubbed. If a Daily Fritz game did not satisfy the review pipeline, this is where
 * it would show.
 *
 * This file runs it with VITE_DAILY_FRITZ_COSTLIEST_MOVE on (the pipeline test next to it covers the default, flag off).
 */
import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReviewEvaluationV1 } from '@racehorse/game-core/review';
import { isForcedDecision } from '@racehorse/game-core/review';
import { completeReviewEvaluations, evaluateReviewPosition } from '@racehorse/review-engine';
import { parseSavedDailyFritzGame, rebuildMultiplayerGameFromRecord } from './rebuildMultiplayerGameFromRecord';
import dfFixture from './fixtures/dailyFritzSavedGame.json';

const { enqueue, poll, writeReview, loadSavedGame } = vi.hoisted(() => {
  // The flag is a build-time constant folded at import, so it is set before anything is imported.
  vi.stubEnv('VITE_DAILY_FRITZ_COSTLIEST_MOVE', 'true');
  return { enqueue: vi.fn(), poll: vi.fn(), writeReview: vi.fn(), loadSavedGame: vi.fn() };
});
vi.mock('./reviewCompletionClient.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./reviewCompletionClient.ts')>()),
  enqueueServerReviewCompletion: enqueue,
  pollServerReviewCompletion: poll,
}));
vi.mock('./postGameReviewWrite.ts', () => ({ postGameReviewWrite: writeReview }));
vi.mock('./reviewFunnelClient.ts', () => ({ sendReviewFunnelEvent: vi.fn() }));
vi.mock('./reviewSnapshotStorage.ts', () => ({ saveReviewSnapshots: vi.fn() }));
vi.mock('../../lib/gameServerUrl.ts', () => ({ resolveGameServerUrl: () => 'https://server.test' }));
vi.mock('./savedGames', () => ({ loadSavedGame }));
vi.mock('../../auth/useAuth', () => ({
  useAuth: () => ({ user: { id: 'user-1', email: 'player@example.com' }, accessToken: 'token-1' }),
}));
vi.mock('../../analyzer/GameReviewer', () => ({
  default: ({ open, analysis }: { open: boolean; analysis: { analyzedMoves: unknown[] } }) =>
    open ? <div role="dialog" aria-label="reviewer">{analysis.analyzedMoves.length} moves reviewed</div> : null,
}));

import SavedGameReview from './SavedGameReview';

const BUDGET = { maxNodes: 20_000, maxHiddenStateSamples: 6, maxPlyDepth: 2, seed: 'daily-fritz-pipeline', maxWallClockMs: 60_000 } as const;
const ID = dfFixture.sourceMatchId;

beforeEach(() => {
  const saved = parseSavedDailyFritzGame(structuredClone(dfFixture));
  if (!saved) throw new Error('the fixture did not parse');
  const rebuilt = rebuildMultiplayerGameFromRecord(saved);
  if (!rebuilt.ok) throw new Error(rebuilt.detail);
  loadSavedGame.mockResolvedValue({ ok: true, record: saved, game: rebuilt.game });

  // The server's job, stood in for by the real engine over exactly the snapshots the client sent (see the Play vs Fritz pipeline test).
  enqueue.mockImplementation(async (request: { snapshots: Parameters<typeof evaluateReviewPosition>[0][] }) => {
    const live = new Map(request.snapshots.map((snapshot) => [snapshot.identifiers.decisionId, evaluateReviewPosition(snapshot, BUDGET, 0.02, () => 0)]));
    const done = completeReviewEvaluations({ snapshots: request.snapshots, liveResultsByDecisionId: live, startTier: 2, maxTier: 4 });
    expect(done.complete).toBe(true);
    const evaluations = new Map<string, ReviewEvaluationV1>(done.resultsByDecisionId);
    poll.mockResolvedValue({
      complete: true,
      status: 'complete',
      unavailable: false,
      progress: { total: evaluations.size, forced: 0, scored: evaluations.size, remaining: 0 },
      evaluations: [...evaluations.values()],
      decisions: [...evaluations.entries()].map(([decisionId, evaluation]) => ({
        decisionId,
        lifecycle: isForcedDecision(evaluation.candidates) ? 'FORCED' : 'SCORED',
        positionHash: decisionId,
      })),
    });
    return { jobId: 'job-1', status: 'pending', progress: { total: evaluations.size, forced: 0, scored: 0, remaining: evaluations.size } };
  });
});
afterEach(() => vi.clearAllMocks());

describe('a saved Daily Fritz game, costliest move flag on', () => {
  it('names the costliest move once the review is fully resolved', async () => {
    render(<SavedGameReview sourceMatchId={ID} onClose={vi.fn()} />);
    await waitFor(() => {
      const accuracy = screen.getByText('Accuracy').closest('.dfd__stat');
      expect(accuracy?.textContent).toMatch(/\d+(\.\d)?%/);
    }, { timeout: 120_000 });
    const heading = await screen.findByRole('heading', { name: /Your costliest move/ }, { timeout: 30_000 });
    // Pinned from this fixture's real review run (deterministic: seeded search). A flipped loss sign would name a different move or none, and a
    // numbering change (what "move M" counts: the player's own logged actions in the hand, draws and passes included, never Fritz's) would change M.
    expect(heading.textContent).toBe('Your costliest move: hand 2, move 2');
    const card = heading.closest('section')!;
    expect(card.textContent).toContain('3-6, right end');
    expect(card.textContent).toContain('3-4, left end');
    expect(card.textContent).toContain('About 5 points');
  }, 240_000);
});
