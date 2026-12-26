// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../components', () => ({
  RotateOverlay: ({ onExit }: { onExit?: () => void }) => <button type="button" onClick={onExit}>Go back</button>,
  ScoreChangeAnnouncer: () => null,
}));
// Everything else the view composes is out of scope here: stand each in as an empty component.
const { empty } = vi.hoisted(() => ({ empty: () => null }));
vi.mock('../ui/ScreenLoader', () => ({ ScreenLoader: empty }));
vi.mock('./view/board/BotMatchBoardStage.tsx', () => ({ BotMatchBoardStage: empty }));
vi.mock('./view/board/BotMatchBoardStageFrame.tsx', () => ({ BotMatchBoardStageFrame: empty }));
vi.mock('./view/hand/BotMatchHandTraySection.tsx', () => ({ BotMatchHandTraySection: empty }));
vi.mock('./view/layouts/BotMatchGuidedLayoutSection.tsx', () => ({ BotMatchGuidedLayoutSection: empty }));
vi.mock('./view/layouts/BotMatchLiveLayoutSection.tsx', () => ({ BotMatchLiveLayoutSection: empty }));
vi.mock('./view/hud/BotMatchLiveHud.tsx', () => ({ BotMatchLiveHudLeft: empty, BotMatchLiveHudRight: empty }));
vi.mock('./view/hud/BotMatchLiveTurnHud.tsx', () => ({ BotMatchLiveTurnHud: empty }));
vi.mock('./view/hud/BotMatchPreGameDrawHud.tsx', () => ({ BotMatchPreGameDrawHud: empty }));
vi.mock('./view/hud/BotMatchJourneyChip.tsx', () => ({ BotMatchJourneyChip: empty }));
vi.mock('./view/hud/BotMatchFirstGameHintsGate.tsx', () => ({ BotMatchFirstGameHintsGate: empty }));
vi.mock('./view/overlays/BotMatchInGameOverlays.tsx', () => ({ BotMatchInGameOverlays: empty }));
vi.mock('./view/overlays/BotMatchModalLayer.tsx', () => ({ BotMatchModalLayer: empty }));
vi.mock('./view/shell/BotMatchScreenShell.tsx', () => ({ BotMatchScreenShell: ({ children }: { children?: unknown }) => <div>{children as never}</div> }));
vi.mock('./view/states/BotMatchGuidedV2BootErrorView.tsx', () => ({ BotMatchGuidedV2BootErrorView: empty }));
vi.mock('./view/states/BotMatchMalformedStateView.tsx', () => ({ BotMatchMalformedStateView: empty }));
vi.mock('../match/match-live.css', () => ({}));
vi.mock('./PlayVsFritz.css', () => ({}));
vi.mock('../styles/shared-ui.css', () => ({}));
vi.mock('../learn/learn.css', () => ({}));
vi.mock('../match/preGameDraw/preGameDraw.css', () => ({}));

import { BotMatchScreenView } from './BotMatchScreenView';

/** A prop bag where every read is another bag and every call returns one: enough for the view to run without rendering anything real. */
function deep(overrides: Record<string, unknown> = {}): unknown {
  const fn = () => deep();
  return new Proxy(fn, {
    get: (_t, key) => (key in overrides ? overrides[key as string] : key === Symbol.toPrimitive ? () => 0 : deep()),
    apply: () => deep(),
  });
}

describe('BotMatchScreenView rotate screen', () => {
  it('Go back asks the player to confirm leaving instead of abandoning the match', () => {
    const setShowLeaveConfirm = vi.fn();
    const exitMatch = vi.fn();
    const props = {
      match: deep(), navigation: deep({ exitMatch }), layout: deep({ setShowLeaveConfirm, isGuidedV2Mode: false, guidedV2BootError: null }),
      hud: deep(), board: deep(), historyScrubber: deep(), hand: deep(), coach: deep(), overlays: deep(), debug: deep(),
    };
    try {
      render(<BotMatchScreenView {...(props as unknown as Parameters<typeof BotMatchScreenView>[0])} />);
    } catch {
      // The view may need more than the stand-ins provide; the wiring below is what is under test.
    }
    fireEvent.click(screen.getByRole('button', { name: 'Go back' }));
    expect(setShowLeaveConfirm).toHaveBeenCalledWith(true);
    expect(exitMatch).not.toHaveBeenCalled();
  });
});
