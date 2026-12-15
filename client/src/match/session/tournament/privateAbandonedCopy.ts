/** Copy for the ordinary (non-tournament) room:match_abandoned forfeit notice. */
export function buildPrivateAbandonedCopy(payload: {
  abandonedUsername?: string | null;
  message?: string;
  abandonedForfeitReason?: string | null;
  /** Seated survivor of a match that was aborted before any deal: no winner, no result. */
  neverDealt?: boolean;
}): { title: string; detail: string } {
  if (payload.abandonedForfeitReason === 'disconnect_timeout') {
    return {
      title: 'Opponent disconnected',
      detail: "They didn't come back in time, so you win by forfeit.",
    };
  }
  return {
    title: payload.neverDealt ? 'Match cancelled' : 'Opponent left the game',
    detail:
      payload.message ??
      `${payload.abandonedUsername ?? 'Your opponent'} left the game. You win by forfeit.`,
  };
}
