// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getFirstRegularGameState } from '../home/firstRegularGamePolicy';

vi.mock('../learn/guidedMatch/GuidedMatchFinalDebriefPanel', () => ({ GuidedMatchFinalDebriefPanel: () => null }));

import { BotGameOverModal, type BotGameOverModalProps } from './BotGameOverModal';

function props(over: Partial<BotGameOverModalProps> = {}): BotGameOverModalProps {
  const noop = vi.fn();
  return {
    showPostGameOverlays: true,
    isPlayVsFritzGameOver: false,
    isDailyFritzMode: false,
    onDailyFritzGameComplete: null,
    opponentLabel: 'Fritz',
    isGuidedMatchVictoryResult: true,
    winnerId: 'you',
    dealSize: 7,
    youScore: 60,
    botScore: 40,
    isGhostMode: false,
    ghostSubLabel: null,
    guidedMatchFinalDebrief: null,
    enableGuidedMatchCandidateCapture: false,
    isJourneyTrial: false,
    guidedMatchCaptureStatus: { eventCount: 0, candidateStatus: 'idle' } as never,
    guidedMatchCandidateSaveStatus: null,
    ghostResultLoading: false,
    ghostResultError: null,
    dailyFritzRank: null,
    dailyFritzLeaderboard: [],
    ghostRatingDeltaLabel: null,
    ghostResultMessage: '',
    canSaveGuidedMatchCandidate: false,
    isGuidedMode: true,
    ghostResult: null,
    onExitMatch: noop,
    onGoHome: noop,
    onReturnToFritzSetup: noop,
    onStartFreshMatch: noop,
    onReturnToLearn: noop,
    onCopyGuidedMatchCandidate: noop,
    onSaveGuidedMatchCandidate: noop,
    onRetryDailyFritzCompletion: noop,
    onNavigate: null,
    ...over,
  };
}

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

describe('BotGameOverModal first regular game', () => {
  it('guided victory shows both CTAs, marks offered on show, and the new CTA calls the callback', () => {
    const start = vi.fn();
    const learn = vi.fn();
    window.localStorage.setItem('rh_first_regular_game_v1', 'new');
    render(<BotGameOverModal {...props({ onStartFirstRegularGame: start, onReturnToLearn: learn })} />);
    expect(getFirstRegularGameState()).toBe('offered');
    expect(screen.getByRole('button', { name: 'Finish Lesson' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Play a real game vs Fritz' }));
    expect(start).toHaveBeenCalledTimes(1);
    expect(learn).not.toHaveBeenCalled();
  });

  it('Finish Lesson still returns to Learn', () => {
    const learn = vi.fn();
    render(<BotGameOverModal {...props({ onStartFirstRegularGame: vi.fn(), onReturnToLearn: learn })} />);
    fireEvent.click(screen.getByRole('button', { name: 'Finish Lesson' }));
    expect(learn).toHaveBeenCalledTimes(1);
  });

  it('never downgrades done', () => {
    window.localStorage.setItem('rh_first_regular_game_v1', 'done');
    render(<BotGameOverModal {...props({ onStartFirstRegularGame: vi.fn() })} />);
    expect(getFirstRegularGameState()).toBe('done');
  });

  it('a veteran replaying Guided Match (no flag) is never armed', () => {
    render(<BotGameOverModal {...props({ onStartFirstRegularGame: vi.fn() })} />);
    fireEvent.click(screen.getByRole('button', { name: 'Play a real game vs Fritz' }));
    expect(getFirstRegularGameState()).toBe('none');
  });

  it('a non-guided result never shows it nor marks offered', () => {
    render(
      <BotGameOverModal
        {...props({ isGuidedMatchVictoryResult: false, isGuidedMode: false, onStartFirstRegularGame: vi.fn() })}
      />,
    );
    expect(screen.queryByRole('button', { name: 'Play a real game vs Fritz' })).toBeNull();
    expect(getFirstRegularGameState()).toBe('none');
  });
});
