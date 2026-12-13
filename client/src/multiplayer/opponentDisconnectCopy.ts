/**
 * What the player sees when their opponent's connection drops. Ordinary rooms
 * wait for the opponent to return (`graceMs` is accepted but not shown). Tournament rooms have no grace: the
 * server's turn clock keeps running (`policy: 'turn_clock'`), so there is no
 * reconnect deadline to show — and a disconnect alone never forfeits.
 */
export function opponentDisconnectCopy(payload: { graceMs?: number | null; policy?: string }): string {
  if (payload.policy === 'turn_clock' || payload.graceMs === null) {
    return 'Opponent disconnected. The match continues on the turn clock.';
  }
  // Deliberately no seconds and no promised action: what the server does at
  // the end of the grace depends on whose turn it is (and may change), so only
  // state what is true on every path.
  return 'Opponent disconnected. Waiting for them to return.';
}

/**
 * The first reconnect-grace expiry is NOT a forfeit: the server auto-plays the
 * absent seat's turn (pass/draw). A forfeit arrives separately as match_abandoned.
 */
export const OPPONENT_RECONNECT_TIMEOUT_MESSAGE = "Opponent didn't return in time. Their turn was played for them.";
export const OPPONENT_RECONNECT_TIMEOUT_TOAST = "Opponent didn't return. Their turn was played.";
