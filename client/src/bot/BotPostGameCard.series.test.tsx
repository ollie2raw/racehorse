// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BotPostGameCard, type BotPostGameCardProps } from './BotPostGameCard';

afterEach(cleanup);

function card(overrides: Partial<BotPostGameCardProps> = {}) {
  const props: BotPostGameCardProps = {
    showPlayVsFritzResultOverlay: true,
    winnerId: 'you',
    opponentLabel: 'Fritz',
    youScore: 60,
    botScore: 40,
    isJourneyTrial: false,
    hasConfirmedFritzRatingUpdate: false,
    fritzNewGlickoRating: null,
    fritzGlickoDelta: null,
    ghostResult: null,
    onNavigate: null,
    botPostGameReviewEligible: false,
    postGameAnalysisPending: false,
    postGameAnalysis: null,
    accuracyModelPending: false,
    onRematch: vi.fn(),
    onChangeSetup: vi.fn(),
    exitJourneyTrial: vi.fn(),
    onReviewGame: vi.fn(),
    ...overrides,
  };
  render(<BotPostGameCard {...props} />);
  return props;
}

describe('Play vs Fritz result: the series against Fritz', () => {
  it('shows the running record and what the rematch is for', () => {
    card({ series: { wins: 1, losses: 1, games: 2 }, winnerId: 'you' });
    expect(screen.getByRole('status', { name: 'Series against Fritz: you 1, Fritz 1' })).toBeTruthy();
    expect(screen.getByText('All square at 1–1. The next game takes the lead.')).toBeTruthy();
  });

  it('is shown after a defeat too, framed around winning it back', () => {
    card({ series: { wins: 0, losses: 1, games: 1 }, winnerId: 'bot' });
    expect(screen.getByText('Fritz leads 1–0. Rematch to level it.')).toBeTruthy();
  });

  it('keeps Rematch, Change setup and Home exactly as they were', () => {
    const props = card({ series: { wins: 1, losses: 0, games: 1 }, onNavigate: () => undefined, onHome: vi.fn() });
    expect(screen.getByRole('button', { name: 'Rematch' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Change setup' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Home' })).toBeTruthy();
    expect(props.onRematch).not.toHaveBeenCalled();
  });

  it('shows nothing when no series is passed', () => {
    card();
    expect(screen.queryByText('Series')).toBeNull();
  });

  it('does not show a series for a Journey trial, which has its own retry flow', () => {
    card({ isJourneyTrial: true, series: { wins: 1, losses: 0, games: 1 } });
    expect(screen.queryByText('Series')).toBeNull();
    expect(screen.getByRole('button', { name: 'Continue Trail' })).toBeTruthy();
  });
});
