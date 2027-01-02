import { useEffect, useRef } from 'react';
import { track, type AnalyticsMode } from '../../../lib/analytics';
import type { UseGuidedLessonBootResult } from '../../guided/index.ts';
import type { UseBotMatchBootstrapResult } from './useBotMatchBootstrap.ts';

export type GameAnalyticsFlags =
  & Pick<UseBotMatchBootstrapResult, 'mode' | 'isJourneyTrial'>
  & Pick<UseGuidedLessonBootResult, 'isGuidedMode' | 'isGuidedV2Mode' | 'isAuthoringMode' | 'isAuthoringV2Mode'>;

/** The mode a local match is counted under, or null when it is not counted here (Daily Fritz is counted by its own API). */
export function gameAnalyticsMode(flags: GameAnalyticsFlags): AnalyticsMode | null {
  if (flags.isAuthoringMode || flags.isAuthoringV2Mode || flags.isJourneyTrial) return null;
  if (flags.isGuidedMode || flags.isGuidedV2Mode) return 'guided';
  if (flags.mode === 'ghost') return 'ghost';
  return flags.mode === 'bot' ? 'vs_fritz' : null;
}

/**
 * Counts games that never reach the server: one `game_opened` when a match is on the table, one `game_completed` when it ends.
 * A rematch clears `gameOver` in place, so it is the next game. The ref survives StrictMode's second effect pass.
 */
export function useGameAnalytics(flags: GameAnalyticsFlags, gameOver: boolean): void {
  const mode = gameAnalyticsMode(flags);
  const openRef = useRef<AnalyticsMode | null>(null);
  useEffect(() => {
    const next = gameOver ? null : mode;
    if (!mode || openRef.current === next) return;
    openRef.current = next;
    track(gameOver ? 'game_completed' : 'game_opened', { mode });
  }, [mode, gameOver]);
}
