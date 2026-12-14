import { useCallback, useEffect, useState } from 'react';
import { Button } from '../../../components/primitives';
import { isFirstRegularGamePending } from '../../../home/firstRegularGamePolicy';
import type { BotMatchScreenViewProps } from '../../botMatchScreenViewTypes';
import {
  loadSeenHints,
  markHintSeen,
  resolveHint,
  type FirstGameHintInput,
  type ResolvedHint,
} from '../utils/firstGameHints';
import './botMatchFirstGameHints.css';

export const FIRST_GAME_HINT_VISIBLE_MS = 6000;

type Props = Pick<BotMatchScreenViewProps, 'match' | 'layout' | 'hud' | 'board' | 'hand' | 'coach'>;

/** Read-only selector from the view-model slice to the resolver input (seen/pending are added by the component). */
export function selectFirstGameHintInput(
  { match, layout, hud, board, hand, coach }: Props,
): Omit<FirstGameHintInput, 'pending' | 'seen'> {
  const toast = board.scoreToast;
  return {
    playVsFritz: layout.isPlayVsFritzGameOver,
    isGuided: layout.isGuidedMode || coach.isGuidedMode,
    isGuidedV2: layout.isGuidedV2Mode,
    isAuthoring: layout.isAuthoringMode || coach.isAuthoringMode,
    isAuthoringV2: layout.isAuthoringV2Mode || coach.isAuthoringV2Mode,
    isDailyFritz: layout.isDailyFritzMode,
    isJourneyTrial: layout.isJourneyTrial,
    isGhost: layout.isGhostMode,
    viewingHistory: board.viewingHistory,
    preGame: {
      phase: hud.preGameDraw.drawState?.phase ?? null,
      isPlayerPickEnabled: hud.preGameDraw.isPlayerPickEnabled,
    },
    handNumber: match.handNumber,
    currentPlayer: match.currentPlayer,
    handOver: match.handOver,
    gameOver: match.gameOver,
    hasBoard: match.board != null,
    handRevealActive: hud.handReveal != null,
    playableCount: hand.playableTileKeys.size,
    boneyardCount: match.boneyard.length,
    scoreToast: toast
      ? { kind: toast.kind, tone: toast.tone, visible: toast.visible, points: toast.points }
      : null,
    openEndsSum: board.openEndsSum,
    youScore: match.players.you.score,
    botScore: match.players.bot.score,
    winningScore: match.winningScore,
  };
}

export function BotMatchFirstGameHints(props: Props) {
  const [seen, setSeen] = useState<string[] | null>(() => loadSeenHints());
  const [active, setActive] = useState<ResolvedHint | null>(null);

  const candidate = seen == null || active
    ? null
    : resolveHint({ ...selectFirstGameHintInput(props), pending: isFirstRegularGamePending(), seen });
  // Latch the hint during render (React's derived-state pattern); the storage write happens in the effect below.
  // The in-memory `seen` already includes it, so a failed write can never repeat a hint in this session.
  if (candidate) {
    setSeen([...(seen ?? []), candidate.id]);
    setActive(candidate);
  }

  const activeId = active?.id ?? null;
  useEffect(() => {
    if (!activeId) return undefined;
    markHintSeen(activeId);
    const timer = window.setTimeout(() => setActive(null), FIRST_GAME_HINT_VISIBLE_MS);
    return () => window.clearTimeout(timer);
  }, [activeId]);

  // Any tap outside the strip dismisses it (capture + passive: the tap still lands untouched).
  useEffect(() => {
    if (!activeId) return undefined;
    const onDown = (event: PointerEvent) => {
      if (event.target instanceof Element && event.target.closest('.rh-first-hints')) return;
      setActive(null);
    };
    document.addEventListener('pointerdown', onDown, { capture: true, passive: true });
    return () => document.removeEventListener('pointerdown', onDown, { capture: true });
  }, [activeId]);

  const dismiss = useCallback(() => setActive(null), []);

  return (
    <div className="rh-first-hints-live" role="status" aria-live="polite">
      {active ? (
        <div className="rh-first-hints" data-ui="first-game-hint" data-hint-id={active.id}>
          <p className="rh-first-hints__text">{active.text}</p>
          <Button
            variant="ghost"
            size="sm"
            className="rh-first-hints__close"
            aria-label="Dismiss hint"
            onClick={dismiss}
          >
            ×
          </Button>
        </div>
      ) : null}
    </div>
  );
}

export default BotMatchFirstGameHints;
