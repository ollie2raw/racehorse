import { useCallback, useEffect, useRef, useState } from 'react';
import type { BoardHandle } from '../../../components/index.ts';
import type { MoveEntry } from '../../../game/moveLogger.ts';
import type { AuthoredStep } from '../../../learn/guidedAuthoring.ts';
import type { BotMatchState, BotPlayerId } from '../runtime/botEngine.ts';

/** Longer than any draw animation (the slowest pace is well under this), so it only ever clears a tile that is stuck. */
export const FLYING_TILE_REAP_MS = 3000;

export type UseBotMatchRefsArgs = {
  initialMoveLog?: MoveEntry[];
};

export function useBotMatchRefs({ initialMoveLog = [] }: UseBotMatchRefsArgs = {}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const boardStageRef = useRef<HTMLDivElement>(null);
  const boardRef = useRef<BoardHandle>(null);
  const handAreaRef = useRef<HTMLDivElement>(null);
  const boneyardRef = useRef<HTMLDivElement>(null);
  const opponentPillRef = useRef<HTMLButtonElement>(null);
  const guidedBoneyardAnchorRef = useRef<HTMLDivElement>(null);
  const guidedFritzAnchorRef = useRef<HTMLButtonElement>(null);

  const [drawPulseIndex, setDrawPulseIndex] = useState<number | null>(null);
  const [drawSequenceActive, setDrawSequenceActive] = useState(false);
  const drawSequenceActiveRef = useRef(false);
  const [drawStepBotHandCount, setDrawStepBotHandCount] = useState<number | null>(null);
  const [boneyardDisplayCount, setBoneyardDisplayCount] = useState<number | null>(null);
  const setDrawSequenceActiveBoth = useCallback((val: boolean) => {
    drawSequenceActiveRef.current = val;
    setDrawSequenceActive(val);
    if (!val) {
      setDrawStepBotHandCount(null);
      setBoneyardDisplayCount(null);
    }
  }, []);

  const onDrawVisualStep = useCallback((player: BotPlayerId, state: BotMatchState) => {
    setBoneyardDisplayCount(state.boneyard.length);
    if (player === 'bot') {
      setDrawStepBotHandCount(state.players.bot.hand.length);
    }
  }, []);

  const [flyingTiles, setFlyingTiles] = useState<
    { x: number; y: number; toX: number; toY: number; id: number }[]
  >([]);
  const flyingTileIdRef = useRef(0);
  // Each flying tile removes itself on its own timer. If that timer never runs (a throttled or suspended tab, a remount), a face-down tile would sit over the hand into the next move. This backstop clears whatever is left well after the slowest animation.
  useEffect(() => {
    if (flyingTiles.length === 0) return;
    const reaper = setTimeout(() => setFlyingTiles([]), FLYING_TILE_REAP_MS);
    return () => clearTimeout(reaper);
  }, [flyingTiles]);

  const moveCounterRef = useRef(
    initialMoveLog.reduce(
      (max, entry) => Math.max(max, entry.moveNumber),
      0,
    ) + 1,
  );

  const dailyResultSyncKeyRef = useRef('');
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scoreToastHideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scoreToastClearTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const lastPlayedTileTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const gameWinConfettiKeyRef = useRef('');
  const gameOverSoundKeyRef = useRef('');
  const lastDailyFlowLabelRef = useRef('init');
  const prevTurnRef = useRef<import('../runtime/botEngine.ts').BotPlayerId>('you');
  const localPendingRegisteredRef = useRef(false);
  const localPendingResolvedRef = useRef(false);
  const accessTokenRef = useRef<string | null>(null);
  const fritzSessionReplyRef = useRef<Required<AuthoredStep>['fritzReplyEvents']>([]);
  const isTransitioningRef = useRef(false);

  return {
    rootRef,
    boardStageRef,
    boardRef,
    handAreaRef,
    boneyardRef,
    opponentPillRef,
    guidedBoneyardAnchorRef,
    guidedFritzAnchorRef,
    drawPulseIndex,
    setDrawPulseIndex,
    drawSequenceActive,
    drawSequenceActiveRef,
    setDrawSequenceActiveBoth,
    drawStepBotHandCount,
    boneyardDisplayCount,
    onDrawVisualStep,
    flyingTiles,
    setFlyingTiles,
    flyingTileIdRef,
    moveCounterRef,
    dailyResultSyncKeyRef,
    toastTimerRef,
    scoreToastHideTimerRef,
    scoreToastClearTimerRef,
    lastPlayedTileTimerRef,
    gameWinConfettiKeyRef,
    gameOverSoundKeyRef,
    lastDailyFlowLabelRef,
    prevTurnRef,
    localPendingRegisteredRef,
    localPendingResolvedRef,
    accessTokenRef,
    fritzSessionReplyRef,
    isTransitioningRef,
  };
}

export type UseBotMatchRefsResult = ReturnType<typeof useBotMatchRefs>;