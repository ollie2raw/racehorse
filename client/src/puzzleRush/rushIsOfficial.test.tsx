// @vitest-environment jsdom
// The invalidated-practice sentence depends on run.isOfficial and run.runDate
// surviving the client hops: HTTP body -> completePuzzleRush ->
// submitPendingCompletion (confirmed) -> RushResultsView. Replays take the
// same path, so a replayed body must render the same sentence.
import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getLocalDateKey } from '../dailyPuzzle/date';

const transport = vi.hoisted(() => ({ apiPost: vi.fn(), apiGet: vi.fn() }));
vi.mock('../api/client', () => ({
  apiPost: (...a: unknown[]) => transport.apiPost(...a),
  apiGet: (...a: unknown[]) => transport.apiGet(...a),
}));
vi.mock('../lib/analytics', () => ({ track: vi.fn() }));

import {
  resetCompletionDurabilityForTests,
  savePendingCompletion,
  submitPendingCompletion,
} from './completionDurability';
import { RushResultsView } from './RushResultsView';
import type { PuzzleRushCompleteResponse } from './types';

const body = (replayed: boolean, runDate: string) => ({
  ok: true, replayed, invalidated: true, invalidatedReason: 'client_score_mismatch',
  run: {
    id: 'run-1', userId: 'u1', username: 'P', status: 'invalidated', startedAt: '2026-08-20T10:00:00.000Z',
    endedAt: '2026-08-20T10:02:00.000Z', totalScore: 0, puzzlesSolved: 0, clientReportedScore: 500,
    invalidatedReason: 'client_score_mismatch', configVersion: 1, runDate, isOfficial: true,
  },
});

const renderResults = (completion: PuzzleRushCompleteResponse) =>
  render(
    <RushResultsView completion={completion} completeError={null} clientTally={500} results={[]} stages={[]}
      reportFailures={0} onPlayAgain={() => {}} onBack={() => {}} onRetryComplete={() => {}} />,
  );

describe('isOfficial / runDate survive the confirmed-completion path', () => {
  beforeEach(() => { resetCompletionDurabilityForTests(); localStorage.clear(); transport.apiPost.mockReset(); });
  afterEach(() => localStorage.clear());

  for (const replayed of [false, true]) {
    it(`renders the practice sentence from a confirmed ${replayed ? 'replayed' : 'fresh'} completion`, async () => {
      const today = getLocalDateKey();
      transport.apiPost.mockResolvedValue({ data: body(replayed, today), error: null, status: 200 });
      const record = savePendingCompletion({ userId: 'u1', runId: 'run-1', clientReportedScore: 500 });
      const outcome = await submitPendingCompletion(record);
      expect(outcome.kind).toBe('confirmed');
      if (outcome.kind !== 'confirmed') return;
      expect(outcome.response.run).toMatchObject({ isOfficial: true, runDate: today });
      renderResults(outcome.response);
      expect(screen.getByRole('alert').textContent).toMatch(/next run today is practice/i);
    });
  }

  it('omits the sentence when the official run belongs to another day', () => {
    renderResults(body(true, '2020-01-01') as unknown as PuzzleRushCompleteResponse);
    expect(screen.getByRole('alert').textContent).not.toMatch(/practice/i);
  });
});
