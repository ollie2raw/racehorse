import type { RoomPlayer } from '../multiplayer/protocol/roomProtocol';

export const OPPONENT_LEFT_TEXT = 'Your opponent has left the room.';

type Input = {
  /** Rematch is structurally allowed (finished, non-tournament, seated player). */
  canUseRematch: boolean;
  rematchRequested: boolean;
  rematchWaitingText: string | undefined;
  /** Live room roster. The server drops a seat from it when that player leaves. */
  players: readonly RoomPlayer[];
  myId: string;
};

export type PostGameRematchView = {
  /** True when the primary button should send a rematch request. */
  useRematch: boolean;
  primaryLabel: string;
  secondaryLabel: string;
  waitingText: string | undefined;
};

/**
 * Post-game button/label policy for a live multiplayer match.
 *
 * A rematch needs both seats. Once the opponent has left the room nothing can
 * ever accept it, so the Rematch button (and any pending "Waiting for
 * opponent...") is replaced by an honest message and the normal exit. An empty
 * roster means "not known yet" (e.g. mid-resync), not "opponent left".
 */
export function resolvePostGameRematch(input: Input): PostGameRematchView {
  const { canUseRematch, rematchRequested, rematchWaitingText, players, myId } = input;
  if (!canUseRematch) {
    return { useRematch: false, primaryLabel: 'New Game', secondaryLabel: 'Back', waitingText: undefined };
  }
  const opponentLeft = players.length > 0 && !players.some((p) => p.id !== myId);
  if (opponentLeft) {
    return { useRematch: false, primaryLabel: 'New Game', secondaryLabel: 'Home', waitingText: OPPONENT_LEFT_TEXT };
  }
  return {
    useRematch: true,
    primaryLabel: rematchRequested ? 'Rematch Requested' : 'Rematch',
    secondaryLabel: 'Home',
    waitingText: rematchWaitingText,
  };
}
