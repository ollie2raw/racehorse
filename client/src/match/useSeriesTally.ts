import { useEffect, useReducer, useRef } from 'react';
import { EMPTY_SERIES, seriesReducer, type SeriesTally } from './seriesTally';

type Params = {
  /** True while the game is over. */
  finished: boolean;
  /** Who won the finished game; null while it is in progress or when nobody did. */
  winner: 'you' | 'opponent' | null;
  /** Identifies the opponent. A different value starts a new series. */
  opponentKey: string;
  /**
   * False while the game state itself is missing (cleared and restored around a reconnect). Then `finished` is false only because
   * nothing is known, not because a game is in progress, so it must not count as the start of a new game.
   */
  known?: boolean;
};

/**
 * The record against this opponent. A game counts once, when it finishes after this host has SEEN it unfinished: that is the only
 * proof it was played here. So a host that mounts already finished, or whose first known state is a finished game (a reconnect into a
 * finished game), does not count it, and neither does the same finished game coming back after the state was briefly cleared.
 * Rematches that reset the game in place keep the record; leaving unmounts the host and ends the series.
 */
export function useSeriesTally({ finished, winner, opponentKey, known = true }: Params): SeriesTally {
  const [state, dispatch] = useReducer(seriesReducer, { ...EMPTY_SERIES, key: opponentKey });
  // True once an unfinished game has been seen since the last one was counted.
  const sawUnfinished = useRef(known && !finished);

  useEffect(() => {
    if (!known) return;
    if (!finished) {
      sawUnfinished.current = true;
    } else if (sawUnfinished.current) {
      sawUnfinished.current = false;
      dispatch({ type: 'game', key: opponentKey, winner });
    }
  }, [finished, winner, opponentKey, known]);

  return state.key === opponentKey ? state : EMPTY_SERIES;
}
