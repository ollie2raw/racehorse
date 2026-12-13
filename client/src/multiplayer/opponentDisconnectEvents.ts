import { OPPONENT_RECONNECT_TIMEOUT_MESSAGE, OPPONENT_RECONNECT_TIMEOUT_TOAST } from './opponentDisconnectCopy';

interface OpponentDisconnectUi {
  setOpponentDisconnected: (value: boolean) => void;
  setOpponentDisconnectMessage: (value: string) => void;
  showToast: (message: string, ms: number) => void;
}

/** Events that name my own seat are about me, not the opponent. Missing playerId is still handled. */
function isAboutMe(payload: { playerId?: string } | undefined, youId: string | null | undefined): boolean {
  return Boolean(payload?.playerId) && payload?.playerId === youId;
}

export function handleOpponentReconnected(
  payload: { playerId?: string } | undefined,
  youId: string | null | undefined,
  ui: OpponentDisconnectUi,
): void {
  if (isAboutMe(payload, youId)) return;
  ui.setOpponentDisconnected(false);
  ui.setOpponentDisconnectMessage('');
  ui.showToast('Opponent reconnected.', 2500);
}

/** First grace expiry is not a forfeit: the server played the absent seat's turn. */
export function handleOpponentReconnectTimeout(
  payload: { playerId?: string } | undefined,
  youId: string | null | undefined,
  ui: OpponentDisconnectUi,
): void {
  if (isAboutMe(payload, youId)) return;
  ui.setOpponentDisconnectMessage(OPPONENT_RECONNECT_TIMEOUT_MESSAGE);
  ui.showToast(OPPONENT_RECONNECT_TIMEOUT_TOAST, 3000);
}
