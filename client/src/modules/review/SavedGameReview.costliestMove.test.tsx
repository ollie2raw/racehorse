// @vitest-environment jsdom
/** The costliest-move card's gate: flag, Daily Fritz only, and only for a fully resolved review. The lazy card itself is stubbed here (CostliestMoveCard.test.tsx covers it). */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

// The flag is a build-time constant folded at import, so it is set before anything is imported.
vi.hoisted(() => { vi.stubEnv('VITE_DAILY_FRITZ_COSTLIEST_MOVE', 'true'); });

vi.mock('../../dailyFritz/CostliestMoveCard', () => ({ default: () => <div data-testid="card" /> }));
vi.mock('../../auth/useAuth', () => ({ useAuth: () => ({ user: null, accessToken: null }) }));

import { CostliestMoveExtra } from './SavedGameReview';

const analysis = { accuracyModel: { status: 'complete', heuristicMoveCount: 0, unavailableMoveCount: 0, coverageFraction: 1, accuracy: 70, grade: 'B' } };
const review = (over: Record<string, unknown> = {}, pending = 0) => ({
  postGameAnalysis: analysis,
  accuracyModelPending: false,
  reviewUnavailable: false,
  reviewWait: null,
  decisionLedger: { scoredCount: 10 - pending, estimateCount: 0, forcedCount: 2, unavailableCount: 0, pendingCount: pending, totalDecisions: 12, entries: [] },
  ...over,
}) as never;
const dfz = { mode: 'dfz' } as never;

afterEach(cleanup);

describe('CostliestMoveExtra with the flag on', () => {
  it('shows the card for a fully resolved Daily Fritz review', async () => {
    render(<CostliestMoveExtra record={dfz} review={review()} />);
    expect(await screen.findByTestId('card')).toBeInTheDocument();
  });

  it('shows nothing for a Play vs Fritz or multiplayer game', () => {
    for (const mode of ['pvf', 'mp']) {
      const { container } = render(<CostliestMoveExtra record={{ mode } as never} review={review()} />);
      expect(container).toBeEmptyDOMElement();
    }
  });

  it('shows nothing while decisions are pending, when the review is unavailable, while the model is pending, or with no analysis yet', () => {
    for (const r of [review({}, 3), review({ reviewUnavailable: true }), review({ accuracyModelPending: true }), review({ postGameAnalysis: null })]) {
      const { container } = render(<CostliestMoveExtra record={dfz} review={r} />);
      expect(container).toBeEmptyDOMElement();
      cleanup();
    }
  });
});
