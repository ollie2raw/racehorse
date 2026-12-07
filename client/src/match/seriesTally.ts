/**
 * Running record against one opponent across consecutive rematches in a session. Client-side and in memory only:
 * it exists to make "Rematch" mean something, not to be a stat. Leaving the match, or a different opponent, starts over.
 */
export type SeriesTally = { wins: number; losses: number; games: number };

export const EMPTY_SERIES: SeriesTally = { wins: 0, losses: 0, games: 0 };

export type SeriesState = SeriesTally & { key: string };

export type SeriesAction = { type: 'game'; key: string; winner: 'you' | 'opponent' | null };

/** Records one finished game. A different key (a different opponent) restarts the count instead of adding to it. */
export function seriesReducer(state: SeriesState, action: SeriesAction): SeriesState {
  const base = state.key === action.key ? state : { ...EMPTY_SERIES, key: action.key };
  return {
    key: action.key,
    games: base.games + 1,
    wins: base.wins + (action.winner === 'you' ? 1 : 0),
    losses: base.losses + (action.winner === 'opponent' ? 1 : 0),
  };
}

export type SeriesLead = 'you' | 'level' | 'opponent';

export type SeriesSummary = {
  lead: SeriesLead;
  /** One line that frames the next game. */
  hint: string;
};

/** What the record means for the next game. Null until a game has been played. */
export function summariseSeries(tally: SeriesTally, opponentLabel: string): SeriesSummary | null {
  if (tally.games < 1) return null;
  const { wins, losses } = tally;
  if (wins > losses) return { lead: 'you', hint: `You lead ${wins}–${losses}. Rematch to extend it.` };
  if (wins < losses) return { lead: 'opponent', hint: `${opponentLabel} leads ${losses}–${wins}. Rematch to level it.` };
  return { lead: 'level', hint: `All square at ${wins}–${losses}. The next game takes the lead.` };
}
