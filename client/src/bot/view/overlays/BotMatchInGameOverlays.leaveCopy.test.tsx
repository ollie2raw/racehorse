// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BotMatchInGameOverlays } from './BotMatchInGameOverlays';

vi.mock('../../../components/GameOverlayPortal.tsx', () => ({
  GameOverlayPortal: ({ children }: { children: unknown }) => children,
}));
vi.mock('../../../analyzer/GameReviewer.tsx', () => ({ default: () => null }));

type Flags = {
  isJourneyTrial?: boolean;
  isDailyFritzMode?: boolean;
  isGuidedMode?: boolean;
  isGuidedV2Mode?: boolean;
  isAuthoringMode?: boolean;
  isAuthoringV2Mode?: boolean;
  isStandaloneFritzMatch?: boolean;
};

function renderLeave(flags: Flags) {
  const props = {
    flyingTiles: [],
    isLessonLayoutMode: false,
    showFullCoachTip: false,
    showPlayerCoaching: false,
    lessonCoachVm: null,
    lessonCoachContent: { title: '', bodyParagraphs: [] },
    setShowFullCoachTip: vi.fn(),
    analyzerOpen: false,
    closeAnalyzer: vi.fn(),
    currentAnalysis: null,
    opponentLabel: 'Fritz',
    showDebug: false,
    botHand: '',
    openEnds: [],
    lastBotChoice: null,
    showLeaveConfirm: true,
    setShowLeaveConfirm: vi.fn(),
    isJourneyTrial: false,
    isStandaloneFritzMatch: false,
    matchGameOver: false,
    navigation: { exitJourneyTrial: vi.fn(), exitMatch: vi.fn(), onProfileRefresh: vi.fn() },
    abandonStandaloneFritzMatch: vi.fn(),
    isDailyFritzMode: false,
    isGuidedMode: false,
    isGuidedV2Mode: false,
    isAuthoringMode: false,
    isAuthoringV2Mode: false,
    ...flags,
  };
  render(<BotMatchInGameOverlays {...(props as unknown as ComponentProps<typeof BotMatchInGameOverlays>)} />);
  return screen.getByRole('dialog', { name: 'Leave game confirmation' }).textContent ?? '';
}

afterEach(cleanup);

describe('the Leave confirmation says only what leaving does in each mode', () => {
  it('Daily Fritz: the set stays in progress and can be resumed; never "abandoned" or "lost"', () => {
    const text = renderLeave({ isDailyFritzMode: true });
    expect(text).toMatch(/set stays in progress/i);
    expect(text).toMatch(/resume today's set from Daily Fritz/i);
    expect(text).not.toMatch(/abandon|will be lost/i);
  });

  it('Guided Match (both versions): not saved, starts again; never claims it can be resumed', () => {
    for (const flags of [{ isGuidedMode: true }, { isGuidedV2Mode: true }]) {
      cleanup();
      const text = renderLeave(flags);
      expect(text).toMatch(/isn't saved/i);
      expect(text).toMatch(/start again from the beginning/i);
      expect(text).not.toMatch(/abandon|resume today/i);
    }
  });

  it('Play vs Fritz (signed in or guest account): abandoned, cannot resume, rating unchanged, no streak claim', () => {
    const text = renderLeave({ isStandaloneFritzMatch: true });
    expect(text).toMatch(/can't be resumed/i);
    expect(text).toMatch(/marked as abandoned/i);
    expect(text).toMatch(/rating won't change/i);
    expect(text).not.toMatch(/streak/i);
  });

  it('Journey stage match: attempt abandoned, stage not completed, can try again', () => {
    const text = renderLeave({ isJourneyTrial: true });
    expect(text).toMatch(/attempt will be marked as abandoned/i);
    expect(text).toMatch(/new attempt from the Journey/i);
    expect(text).not.toMatch(/streak/i);
  });

  it('a game with nothing recorded (practice, ghost, no session): does not say "abandoned"', () => {
    const text = renderLeave({});
    expect(text).toMatch(/can't be resumed/i);
    expect(text).toMatch(/won't count as a result/i);
    expect(text).not.toMatch(/abandon|streak/i);
  });
});
