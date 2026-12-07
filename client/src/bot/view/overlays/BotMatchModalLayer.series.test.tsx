// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BotMatchState } from '../../botEngine.ts';
import type { ModalOverlayViewModel } from '../../view-model/botMatchViewModelTypes.ts';

// Everything but the result card is irrelevant to the series; the card and the layer's own hook are real.
vi.mock('../../../components', () => ({ ScoreTrackOverlay: () => null }));
vi.mock('../../../modules/match/index.ts', () => ({ autoAdvanceMs: 0 }));
vi.mock('../../BotDailyFritzSetOverlay.tsx', () => ({ BotDailyFritzSetOverlay: () => null }));
vi.mock('../../BotHandOverModal.tsx', () => ({ BotHandOverModal: () => null }));
vi.mock('../../BotPivotalReviewPortal.tsx', () => ({ BotPivotalReviewPortal: () => null }));
vi.mock('../../BotReviewSummaryPortal.tsx', () => ({ BotReviewSummaryPortal: () => null }));
vi.mock('../../BotGameOverModal.tsx', () => ({ BotGameOverModal: () => null }));

const { BotMatchModalLayer } = await import('./BotMatchModalLayer.tsx');

afterEach(cleanup);

const modals = {
  opponentLabel: 'Fritz',
  winningScore: 100,
  scoreTrackOpen: false,
  setScoreTrackOpen: () => undefined,
  showPlayVsFritzResultOverlay: true,
  isJourneyTrial: false,
  hasConfirmedFritzRatingUpdate: false,
  fritzNewGlickoRating: null,
  fritzGlickoDelta: null,
  ghostResult: null,
  botPostGameReviewEligible: false,
  postGameAnalysisPending: false,
  postGameAnalysis: null,
  accuracyModelPending: false,
  navigation: {
    onNavigate: null,
    startFreshMatch: () => undefined,
    returnToFritzSetup: () => undefined,
    exitJourneyTrial: () => undefined,
    goHome: () => undefined,
  },
} as unknown as ModalOverlayViewModel;

const matchOf = (gameOver: boolean, winnerId: 'you' | 'bot' | null) =>
  ({ gameOver, winnerId, handNumber: 1, players: { you: { score: 0 }, bot: { score: 0 } } }) as unknown as BotMatchState;

const layer = (match: BotMatchState) => <BotMatchModalLayer modals={modals} match={match} />;

describe('BotMatchModalLayer: the series carries across in-place rematches', () => {
  it('shows nothing until a game has finished, then counts each finished game once', () => {
    const { rerender } = render(layer(matchOf(false, null)));
    expect(screen.queryByText('Series')).toBeNull();

    rerender(layer(matchOf(true, 'you')));
    expect(screen.getByText('You lead 1–0. Rematch to extend it.')).toBeTruthy();

    rerender(layer(matchOf(true, 'you'))); // same finished game re-rendered: still one game
    expect(screen.getByText('You lead 1–0. Rematch to extend it.')).toBeTruthy();
  });

  it('keeps the record through Rematch (the match resets in place) and adds the next result', () => {
    const { rerender } = render(layer(matchOf(false, null)));
    rerender(layer(matchOf(true, 'you')));
    rerender(layer(matchOf(false, null))); // Rematch
    rerender(layer(matchOf(true, 'bot')));
    expect(screen.getByRole('status', { name: 'Series against Fritz: you 1, Fritz 1' })).toBeTruthy();
    expect(screen.getByText('All square at 1–1. The next game takes the lead.')).toBeTruthy();

    rerender(layer(matchOf(false, null)));
    rerender(layer(matchOf(true, 'bot')));
    expect(screen.getByText('Fritz leads 2–1. Rematch to level it.')).toBeTruthy();
  });

  it('starts over when the player leaves and comes back (the layer unmounts with the match)', () => {
    const first = render(layer(matchOf(false, null)));
    first.rerender(layer(matchOf(true, 'you')));
    expect(screen.getByText('You lead 1–0. Rematch to extend it.')).toBeTruthy();
    first.unmount();

    render(layer(matchOf(false, null)));
    expect(screen.queryByText('Series')).toBeNull();
  });
});
