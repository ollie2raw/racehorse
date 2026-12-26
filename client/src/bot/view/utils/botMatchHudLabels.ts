import type { BotMatchState } from '../../botEngine.ts';
import type { BotMatchViewPreGameDraw } from '../../view-model/botMatchViewModelTypes.ts';
import type { FritzPresentationState } from '../../../modules/bot-turn/fritzPresentation.ts';
import type { FritzTier } from '../../../modules/fritz/fritzConfig.ts';
import { buildFritzTurnLabel } from '../../../modules/bot-turn/fritzPresentation.ts';

/** Chip for the opponent pill: the Fritz tier in Play vs Fritz, the neutral mark on Daily Fritz, none for a ghost or any other mode. */
export function resolveOpponentChip(
  mode: 'bot' | 'ghost' | 'daily-fritz',
  fritzTier: FritzTier,
): FritzTier | 'human' | null {
  return mode === 'bot' ? fritzTier : mode === 'daily-fritz' ? 'human' : null;
}

export function selectTurnLabel(
  match: BotMatchState,
  opponentLabel: string,
  botTurn: boolean,
  presentation?: FritzPresentationState | null,
): string {
  return buildFritzTurnLabel({
    opponentLabel,
    botTurn,
    presentation,
    handOver: match.handOver,
    gameOver: match.gameOver,
    winnerId: match.winnerId,
  });
}

export type PreGameDrawHudContent = {
  label: string;
  tone: 'your-turn' | 'opp-turn';
};

export function buildPreGameDrawHudContent(
  preGameDraw: BotMatchViewPreGameDraw,
  opponentLabel: string,
): PreGameDrawHudContent | null {
  if (!preGameDraw.drawState) return null;

  if (preGameDraw.resultMessage) {
    return {
      label: preGameDraw.resultMessage,
      tone: preGameDraw.drawState.winner === 'bot' ? 'opp-turn' : 'your-turn',
    };
  }
  if (preGameDraw.isOpponentThinking) {
    return {
      label: `${opponentLabel} is thinking…`,
      tone: 'opp-turn',
    };
  }
  if (preGameDraw.isPlayerPickEnabled) {
    return {
      label: 'Tap a tile to draw',
      tone: 'your-turn',
    };
  }
  return null;
}
