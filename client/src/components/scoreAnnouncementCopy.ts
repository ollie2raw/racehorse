/** Screen-reader copy for score changes. One sentence for the totals, then who scored, so a listener can stop early. */
export interface ScoreChange {
  you: number;
  opponent: number;
  youDelta: number;
  opponentDelta: number;
}

export function buildScoreAnnouncement(change: ScoreChange, opponentLabel: string): string {
  const parts = [`Score update: You ${change.you}, ${opponentLabel} ${change.opponent}.`];
  if (change.youDelta > 0) parts.push(`You scored ${change.youDelta}.`);
  if (change.opponentDelta > 0) parts.push(`${opponentLabel} scored ${change.opponentDelta}.`);
  return parts.join(' ');
}
