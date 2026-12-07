import { describe, expect, it } from 'vitest';
import { EMPTY_SERIES, seriesReducer, summariseSeries, type SeriesState } from './seriesTally';

const start: SeriesState = { ...EMPTY_SERIES, key: 'fritz' };
const game = (winner: 'you' | 'opponent' | null, key = 'fritz') => ({ type: 'game' as const, key, winner });

describe('seriesReducer', () => {
  it('counts a win and a loss separately', () => {
    const afterWin = seriesReducer(start, game('you'));
    expect(afterWin).toMatchObject({ wins: 1, losses: 0, games: 1 });
    expect(seriesReducer(afterWin, game('opponent'))).toMatchObject({ wins: 1, losses: 1, games: 2 });
  });

  it('counts a game with no winner as played but not as a win or loss', () => {
    expect(seriesReducer(start, game(null))).toMatchObject({ wins: 0, losses: 0, games: 1 });
  });

  it('starts over for a different opponent instead of adding to the old record', () => {
    const vsFirst = seriesReducer(seriesReducer(start, game('you')), game('you'));
    expect(vsFirst).toMatchObject({ wins: 2, games: 2 });
    expect(seriesReducer(vsFirst, game('opponent', 'someone-else'))).toEqual({
      key: 'someone-else',
      wins: 0,
      losses: 1,
      games: 1,
    });
  });
});

describe('summariseSeries', () => {
  it('has nothing to say before a game has been played', () => {
    expect(summariseSeries(EMPTY_SERIES, 'Fritz')).toBeNull();
  });

  it('frames a lead as something to extend', () => {
    expect(summariseSeries({ wins: 2, losses: 1, games: 3 }, 'Fritz')).toEqual({
      lead: 'you',
      hint: 'You lead 2–1. Rematch to extend it.',
    });
  });

  it('frames a deficit as something to level, naming the opponent', () => {
    expect(summariseSeries({ wins: 0, losses: 1, games: 1 }, 'Fritz')).toEqual({
      lead: 'opponent',
      hint: 'Fritz leads 1–0. Rematch to level it.',
    });
  });

  it('frames a tie as the next game deciding the lead', () => {
    expect(summariseSeries({ wins: 1, losses: 1, games: 2 }, 'Fritz')).toEqual({
      lead: 'level',
      hint: 'All square at 1–1. The next game takes the lead.',
    });
  });

  it('treats a drawn first game as level at 0–0', () => {
    expect(summariseSeries({ wins: 0, losses: 0, games: 1 }, 'Fritz')?.lead).toBe('level');
  });
});
