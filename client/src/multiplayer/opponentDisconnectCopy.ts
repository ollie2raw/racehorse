/**
 * What the player sees when their opponent's connection drops. Ordinary rooms
 * wait a reconnect grace (`graceMs`). Tournament rooms have no grace: the
 * server's turn clock keeps running (`policy: 'turn_clock'`), so there is no
 * reconnect deadline to show — and a disconnect alone never forfeits.
 */
export function opponentDisconnectCopy(payload: { graceMs?: number | null; policy?: string }): string {
  if (payload.policy === 'turn_clock' || payload.graceMs === null) {
    return 'Opponent disconnected. The match continues on the turn clock.';
  }
  const seconds = Math.max(1, Math.round((payload.graceMs ?? 30_000) / 1000));
  return `Opponent disconnected. Waiting up to ${seconds}s for them to return.`;
}

/**
 * The first reconnect-grace expiry is NOT a forfeit: the server auto-plays the
 * absent seat's turn (pass/draw). A forfeit arrives separately as match_abandoned.
 */
export const OPPONENT_RECONNECT_TIMEOUT_MESSAGE = "Opponent didn't return in time. Their turn was played for them.";
export const OPPONENT_RECONNECT_TIMEOUT_TOAST = "Opponent didn't return. Their turn was played.";
