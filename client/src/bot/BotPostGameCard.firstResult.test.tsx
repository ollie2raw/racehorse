// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BotPostGameCard, type BotPostGameCardProps } from './BotPostGameCard';
import { FIRST_REGULAR_GAME_KEY } from '../home/firstRegularGamePolicy';

const seedOffered = () => window.localStorage.setItem(FIRST_REGULAR_GAME_KEY, 'offered');

beforeEach(() => {
  window.localStorage.clear();
  seedOffered();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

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
    botPostGameReviewEligible: true,
    postGameAnalysisPending: false,
    postGameAnalysis: null,
    accuracyModelPending: false,
    onRematch: vi.fn(),
    onChangeSetup: vi.fn(),
    exitJourneyTrial: vi.fn(),
    onReviewGame: vi.fn(),
    ...overrides,
  };
  return { props, ...render(<BotPostGameCard {...props} />) };
}

const stored = () => window.localStorage.getItem(FIRST_REGULAR_GAME_KEY);

describe('first regular Play vs Fritz result', () => {
  it('shows the first-game variant, then marks the flag done', () => {
    card({ series: { wins: 1, losses: 0, games: 1 } });
    expect(screen.getByText('Your first game vs Fritz')).toBeTruthy();
    expect(screen.getByText('You lead 1–0. Rematch to extend it.')).toBeTruthy();
    expect(stored()).toBe('done');
  });

  it('puts Rematch first and primary, Review secondary', () => {
    card({ series: { wins: 1, losses: 0, games: 1 } });
    const buttons = screen.getAllByRole('button').map((b) => b.textContent);
    expect(buttons.indexOf('Rematch')).toBeLessThan(buttons.indexOf('Review game'));
    expect(screen.getByRole('button', { name: 'Rematch' }).className).toContain('dfd__btn--primary');
    expect(screen.getByRole('button', { name: 'Review game' }).className).not.toContain('dfd__btn--primary');
  });

  it('shows the series strip above the review', () => {
    card({ series: { wins: 1, losses: 0, games: 1 } });
    const strip = screen.getByRole('status', { name: /Series against Fritz/ });
    const review = screen.getByLabelText('Game review');
    expect(strip.compareDocumentPosition(review) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('falls back to a static line when there is no series (win and loss)', () => {
    card();
    expect(screen.getByText('Nice first win. Play again to see if you can repeat it.')).toBeTruthy();
    cleanup();
    seedOffered();
    card({ winnerId: 'bot' });
    expect(screen.getByText('That was a tough one to start with. Play again to level it.')).toBeTruthy();
  });

  it('does not show the fallback line when the series strip is present', () => {
    card({ series: { wins: 0, losses: 1, games: 1 }, winnerId: 'bot' });
    expect(screen.queryByText(/tough one to start with/)).toBeNull();
    expect(screen.getByText('Fritz leads 1–0. Rematch to level it.')).toBeTruthy();
  });

  it('a second mount is the normal card: Review primary, plain eyebrow', () => {
    card();
    cleanup();
    card();
    expect(screen.getByText('Play vs Fritz')).toBeTruthy();
    expect(screen.queryByText('Your first game vs Fritz')).toBeNull();
    expect(screen.getByRole('button', { name: 'Review game' }).className).toContain('dfd__btn--primary');
  });

  it('does not flip the variant mid-card when the flag is marked after first render', () => {
    const { rerender, props } = card();
    rerender(<BotPostGameCard {...props} youScore={61} />);
    expect(screen.getByText('Your first game vs Fritz')).toBeTruthy();
  });

  it('a Journey trial is never the variant and never marks', () => {
    card({ isJourneyTrial: true });
    expect(screen.queryByText('Your first game vs Fritz')).toBeNull();
    expect(screen.getByRole('button', { name: 'Continue Trail' })).toBeTruthy();
    expect(stored()).toBe('offered');
  });

  it('does not mark when the card is not shown', () => {
    card({ showPlayVsFritzResultOverlay: false });
    expect(stored()).toBe('offered');
  });

  it('an existing player with no flag gets the normal card and nothing is marked', () => {
    window.localStorage.clear();
    card();
    expect(screen.getByText('Play vs Fritz')).toBeTruthy();
    expect(screen.queryByText(/Your first game/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Review game' }).className).toContain('dfd__btn--primary');
    expect(stored()).toBeNull();
  });

  it('an already-done device gets the normal card', () => {
    window.localStorage.setItem(FIRST_REGULAR_GAME_KEY, 'done');
    card();
    expect(screen.queryByText('Your first game vs Fritz')).toBeNull();
  });

  it('an offered device (after Guided Match) gets the variant', () => {
    card();
    expect(screen.getByText('Your first game vs Fritz')).toBeTruthy();
    expect(stored()).toBe('done');
  });

  it('blocked storage is the normal card', () => {
    vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
      throw new Error('blocked');
    });
    card();
    expect(screen.queryByText('Your first game vs Fritz')).toBeNull();
  });

  it('Rematch in place: the second result on the same card instance is the normal one and the flag is done', () => {
    const { rerender, props } = card();
    expect(screen.getByText('Your first game vs Fritz')).toBeTruthy();
    expect(stored()).toBe('done');
    rerender(<BotPostGameCard {...props} showPlayVsFritzResultOverlay={false} />);
    expect(screen.queryByRole('dialog')).toBeNull();
    rerender(<BotPostGameCard {...props} showPlayVsFritzResultOverlay series={{ wins: 2, losses: 0, games: 2 }} />);
    expect(screen.queryByText(/Your first game/)).toBeNull();
    expect(screen.getByText('Play vs Fritz')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Review game' }).className).toContain('dfd__btn--primary');
    expect(stored()).toBe('done');
  });

  it('a mid-card rerender with the overlay still shown keeps the variant', () => {
    const { rerender, props } = card({ series: { wins: 1, losses: 0, games: 1 } });
    rerender(<BotPostGameCard {...props} series={{ wins: 1, losses: 0, games: 1 }} youScore={62} postGameAnalysisPending />);
    expect(screen.getByText('Your first game vs Fritz')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Rematch' }).className).toContain('dfd__btn--primary');
  });
});
