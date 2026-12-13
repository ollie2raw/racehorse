/** Copy for the ordinary (non-tournament) room:match_abandoned forfeit notice. */
export function buildPrivateAbandonedCopy(payload: {
  abandonedUsername?: string | null;
  message?: string;
  abandonedForfeitReason?: string | null;
}): { title: string; detail: string } {
  if (payload.abandonedForfeitReason === 'disconnect_timeout') {
    return {
      title: 'Opponent disconnected',
      detail: "They didn't come back in time, so you win by forfeit.",
    };
  }
  return {
    title: 'Opponent left the game',
    detail:
      payload.message ??
      `${payload.abandonedUsername ?? 'Your opponent'} left the game. You win by forfeit.`,
  };
}
