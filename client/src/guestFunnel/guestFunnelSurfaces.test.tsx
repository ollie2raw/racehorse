// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DailyFritzHubView, type DailyFritzHubViewProps } from '../dailyFritz/DailyFritzHubView';
import { buildDailyFritzHubViewModel } from '../dailyFritz/dailyFritzHubViewModel';
import { PuzzleRushHubView, type PuzzleRushHubViewModel } from '../puzzleRush/PuzzleRushHubView';
import { BotPostGameCard, type BotPostGameCardProps } from '../bot/BotPostGameCard';
import { GUEST_FUNNEL_COPY } from './guestFunnelCopy';

vi.mock('../components', () => ({ GlobalNav: () => null, BoneyardStackIcon: () => null }));
vi.mock('../components/GlobalNav', () => ({ GlobalNav: () => null }));
afterEach(cleanup);

function dailyProps(over: Partial<DailyFritzHubViewProps> = {}, signedIn = false): DailyFritzHubViewProps {
  return {
    hub: buildDailyFritzHubViewModel(null, null, 0, false, signedIn),
    heroSrc: null,
    hubError: null,
    startActionPending: false,
    onBack: vi.fn(),
    onOpenAuth: vi.fn(),
    onSetAction: vi.fn(),
    onOpenLeaderboard: vi.fn(),
    ...over,
  };
}

describe('Daily Fritz hub: guest funnel', () => {
  it('flag off (no funnel prop): the hub is exactly what it was', () => {
    const { container } = render(<DailyFritzHubView {...dailyProps()} />);
    expect(container.innerHTML).not.toContain('guest-funnel');
    expect(screen.queryByText(GUEST_FUNNEL_COPY.dailyTryButton)).toBeNull();
    expect(screen.queryByText(GUEST_FUNNEL_COPY.dailyTryNote)).toBeNull();
    expect(screen.getByRole('button', { name: /Sign in to play/ })).toBeTruthy();
  });

  it('flag on, signed out: adds the practice entry, keeps Sign in to play as the primary button', () => {
    const onTryPractice = vi.fn();
    render(<DailyFritzHubView {...dailyProps({ guestFunnel: { onTryPractice, buttonLabel: GUEST_FUNNEL_COPY.dailyTryButton, note: GUEST_FUNNEL_COPY.dailyTryNote } })} />);
    expect(screen.getByRole('button', { name: /Sign in to play/ })).toBeTruthy();
    expect(screen.getByText(GUEST_FUNNEL_COPY.dailyTryNote)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: GUEST_FUNNEL_COPY.dailyTryButton }));
    expect(onTryPractice).toHaveBeenCalledTimes(1);
  });

  it('never shows the practice entry to a signed-in player', () => {
    render(<DailyFritzHubView {...dailyProps({ guestFunnel: { onTryPractice: vi.fn(), buttonLabel: GUEST_FUNNEL_COPY.dailyTryButton, note: GUEST_FUNNEL_COPY.dailyTryNote } }, true)} />);
    expect(screen.queryByText(GUEST_FUNNEL_COPY.dailyTryButton)).toBeNull();
  });
});

const rushModel = (over: Partial<PuzzleRushHubViewModel> = {}): PuzzleRushHubViewModel => ({
  runDate: '2026-12-10', personalBest: null, streakDays: 0, playedToday: false, stages: [], baseSeconds: 120,
  startPending: false, error: null, showNav: false, ...over,
});
const rushActions = { onBack: () => {}, onStart: () => {}, onOpenAuth: () => {} };

describe('Puzzle Rush hub: guest funnel note', () => {
  it('absent unless the funnel asks for it', () => {
    const { container } = render(<PuzzleRushHubView viewModel={rushModel({ signedOut: true })} actions={rushActions} />);
    expect(container.innerHTML).not.toContain('guest-funnel');
    expect(screen.queryByText(GUEST_FUNNEL_COPY.rushNote)).toBeNull();
  });

  it('shown to a signed-out visitor when asked, and never to a signed-in one', () => {
    render(<PuzzleRushHubView viewModel={rushModel({ signedOut: true, guestFunnelNote: GUEST_FUNNEL_COPY.rushNote })} actions={rushActions} />);
    expect(screen.getByText(GUEST_FUNNEL_COPY.rushNote)).toBeTruthy();
    cleanup();
    render(<PuzzleRushHubView viewModel={rushModel({ signedOut: false, guestFunnelNote: GUEST_FUNNEL_COPY.rushNote })} actions={rushActions} />);
    expect(screen.queryByText(GUEST_FUNNEL_COPY.rushNote)).toBeNull();
  });
});

function card(over: Partial<BotPostGameCardProps> = {}) {
  const props: BotPostGameCardProps = {
    showPlayVsFritzResultOverlay: true, winnerId: 'you', opponentLabel: 'Fritz', youScore: 60, botScore: 40,
    isJourneyTrial: false, hasConfirmedFritzRatingUpdate: false, fritzNewGlickoRating: null, fritzGlickoDelta: null,
    ghostResult: null, onNavigate: null, botPostGameReviewEligible: false, postGameAnalysisPending: false,
    postGameAnalysis: null, accuracyModelPending: false, onRematch: vi.fn(), onChangeSetup: vi.fn(),
    exitJourneyTrial: vi.fn(), onReviewGame: vi.fn(), ...over,
  };
  render(<BotPostGameCard {...props} />);
  return props;
}

describe('Play vs Fritz result card: practice invitation', () => {
  it('shows nothing extra without an invitation', () => {
    card();
    expect(screen.queryByText(GUEST_FUNNEL_COPY.inviteText)).toBeNull();
  });

  it('shows the honest invitation, and Create account leaves the card for setup before opening sign-up', () => {
    const order: string[] = [];
    card({ onChangeSetup: () => order.push('setup'), signUpInvite: { text: GUEST_FUNNEL_COPY.inviteText, actionLabel: GUEST_FUNNEL_COPY.inviteAction, onAction: () => order.push('auth') } });
    expect(screen.getByText(GUEST_FUNNEL_COPY.inviteText)).toBeTruthy();
    expect(screen.queryByText(/Keep this game and your history/)).toBeNull();
    screen.getByRole('button', { name: new RegExp(GUEST_FUNNEL_COPY.inviteAction) }).click();
    expect(order).toEqual(['setup', 'auth']);
  });

  it('a real guest session keeps its own save prompt, not the practice invitation', () => {
    card({ onSaveGuestGame: vi.fn(), signUpInvite: { text: GUEST_FUNNEL_COPY.inviteText, actionLabel: GUEST_FUNNEL_COPY.inviteAction, onAction: vi.fn() } });
    expect(screen.getByText(/Keep this game and your history/)).toBeTruthy();
    expect(screen.queryByText(GUEST_FUNNEL_COPY.inviteText)).toBeNull();
  });
});
