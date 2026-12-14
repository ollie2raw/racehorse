// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BotGameOverModal, type BotGameOverModalProps } from '../bot/BotGameOverModal';
import { BotPostGameCard, type BotPostGameCardProps } from '../bot/BotPostGameCard';
import { BotMatchFirstGameHintsGate } from '../bot/view/hud/BotMatchFirstGameHintsGate';
import { pickFirstGameCard } from './firstGameCardPolicy';
import {
  FIRST_REGULAR_GAME_KEY,
  getFirstRegularGameState,
  isFirstRegularGamePending,
  markFirstRegularGameNew,
} from './firstRegularGamePolicy';

vi.mock('../learn/guidedMatch/GuidedMatchFinalDebriefPanel', () => ({ GuidedMatchFinalDebriefPanel: () => null }));

const seed = (s: string) => window.localStorage.setItem(FIRST_REGULAR_GAME_KEY, s);

function guidedVictory(): BotGameOverModalProps {
  const noop = vi.fn();
  return {
    showPostGameOverlays: true, isPlayVsFritzGameOver: false, isDailyFritzMode: false, onDailyFritzGameComplete: null,
    opponentLabel: 'Fritz', isGuidedMatchVictoryResult: true, winnerId: 'you', dealSize: 7, youScore: 60, botScore: 40,
    isGhostMode: false, ghostSubLabel: null, guidedMatchFinalDebrief: null, enableGuidedMatchCandidateCapture: false,
    isJourneyTrial: false, guidedMatchCaptureStatus: { eventCount: 0, candidateStatus: 'off' } as never,
    guidedMatchCandidateSaveStatus: null, ghostResultLoading: false, ghostResultError: null, dailyFritzRank: null,
    dailyFritzLeaderboard: [], ghostRatingDeltaLabel: null, ghostResultMessage: '', canSaveGuidedMatchCandidate: false,
    isGuidedMode: true, ghostResult: null, onExitMatch: noop, onGoHome: noop, onReturnToFritzSetup: noop,
    onStartFreshMatch: noop, onReturnToLearn: noop, onStartFirstRegularGame: noop, onCopyGuidedMatchCandidate: noop,
    onSaveGuidedMatchCandidate: noop, onRetryDailyFritzCompletion: noop, onNavigate: null,
  };
}

function postGame() {
  const props: BotPostGameCardProps = {
    showPlayVsFritzResultOverlay: true, winnerId: 'you', opponentLabel: 'Fritz', youScore: 60, botScore: 40,
    isJourneyTrial: false, hasConfirmedFritzRatingUpdate: false, fritzNewGlickoRating: null, fritzGlickoDelta: null,
    ghostResult: null, onNavigate: null, botPostGameReviewEligible: true, postGameAnalysisPending: false,
    postGameAnalysis: null, accuracyModelPending: false, onRematch: vi.fn(), onChangeSetup: vi.fn(),
    exitJourneyTrial: vi.fn(), onReviewGame: vi.fn(),
  };
  return render(<BotPostGameCard {...props} />);
}

const FIRST_EYEBROW = 'Your first game vs Fritz';
const hintsGate = () =>
  render(<BotMatchFirstGameHintsGate {...(({ match: {}, layout: {}, hud: {}, board: {}, hand: {}, coach: {} }) as unknown as React.ComponentProps<typeof BotMatchFirstGameHintsGate>)} />);

beforeEach(() => window.localStorage.clear());
afterEach(cleanup);

describe('first-game eligibility (positive evidence only)', () => {
  it('(a) a veteran replaying Guided Match stays none; the next regular result is normal, hints and Home card absent', () => {
    render(<StrictMode><BotGameOverModal {...guidedVictory()} /></StrictMode>);
    expect(getFirstRegularGameState()).toBe('none');
    cleanup();

    postGame();
    expect(screen.queryByText(FIRST_EYEBROW)).toBeNull();
    expect(screen.getByRole('button', { name: 'Review game' }).className).toContain('dfd__btn--primary');
    cleanup();

    const { container } = hintsGate();
    expect(container.innerHTML).toBe('');
    expect(pickFirstGameCard({} as never, { regularState: getFirstRegularGameState(), guidedCardFinished: true, regularDismissed: false })).not.toBe('regular');
  });

  it('(b) an established player with a missing flag, or blocked storage, is never pending nor offered', () => {
    expect(isFirstRegularGamePending()).toBe(false);
    render(<BotGameOverModal {...guidedVictory()} />);
    expect(getFirstRegularGameState()).toBe('none');
    cleanup();
    const original = Object.getOwnPropertyDescriptor(window, 'localStorage');
    Object.defineProperty(window, 'localStorage', { configurable: true, get: () => { throw new Error('blocked'); } });
    try {
      expect(isFirstRegularGamePending()).toBe(false);
      render(<BotGameOverModal {...guidedVictory()} />);
      expect(getFirstRegularGameState()).toBe('done');
    } finally {
      if (original) Object.defineProperty(window, 'localStorage', original);
    }
  });

  it('(c) genuinely new: armed new -> guided victory offers -> first result variant once -> done -> second result normal', () => {
    markFirstRegularGameNew(); // what Home's first-game card Start does for an accepted new player
    render(<StrictMode><BotGameOverModal {...guidedVictory()} /></StrictMode>);
    expect(getFirstRegularGameState()).toBe('offered');
    cleanup();
    postGame();
    expect(screen.getByText(FIRST_EYEBROW)).toBeTruthy();
    expect(getFirstRegularGameState()).toBe('done');
    cleanup();
    postGame();
    expect(screen.queryByText(FIRST_EYEBROW)).toBeNull();
  });

  it('(d) a new player who skips straight to a regular game (abandons guided) still gets the first-result variant once', () => {
    markFirstRegularGameNew();
    expect(isFirstRegularGamePending()).toBe(true);
    postGame();
    expect(screen.getByText(FIRST_EYEBROW)).toBeTruthy();
    expect(getFirstRegularGameState()).toBe('done');
  });

  it('(e) a veteran who replays Guided Match after done stays done', () => {
    seed('done');
    render(<StrictMode><BotGameOverModal {...guidedVictory()} /></StrictMode>);
    expect(getFirstRegularGameState()).toBe('done');
  });
});
