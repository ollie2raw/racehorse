// @vitest-environment jsdom
/** Default build (the flag unset): the costliest-move card renders nothing, however complete the Daily Fritz review. */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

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

describe('CostliestMoveExtra with the flag off (the default)', () => {
  it('renders nothing, and never reaches for the card', () => {
    const { container } = render(<CostliestMoveExtra record={dfz} review={review()} />);
    expect(container).toBeEmptyDOMElement();
  });
});
