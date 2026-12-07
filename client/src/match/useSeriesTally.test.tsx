// @vitest-environment jsdom
import { StrictMode } from 'react';
import { renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useSeriesTally } from './useSeriesTally';

type Props = { finished: boolean; winner: 'you' | 'opponent' | null; opponentKey: string; known?: boolean };
const props = (over: Partial<Props> = {}): Props => ({ finished: false, winner: null, opponentKey: 'fritz', ...over });

describe('useSeriesTally while the game state is briefly unknown (e.g. cleared and restored around a reconnect)', () => {
  it('does not count the same finished game twice when the state disappears and comes back finished', () => {
    const { result, rerender } = renderHook((p: Props) => useSeriesTally(p), { initialProps: props() });
    rerender(props({ finished: true, winner: 'you' }));
    expect(result.current.games).toBe(1);
    rerender(props({ finished: false, known: false })); // state is null: not "a new game in progress"
    rerender(props({ finished: true, winner: 'you' })); // the same finished game is restored
    expect(result.current).toMatchObject({ wins: 1, games: 1 });
  });

  it('does not count a finished game that is the first state ever seen (mounted before the state arrived)', () => {
    const { result, rerender } = renderHook((p: Props) => useSeriesTally(p), { initialProps: props({ known: false }) });
    rerender(props({ finished: true, winner: 'you' }));
    expect(result.current.games).toBe(0);
    rerender(props()); // a rematch starts
    rerender(props({ finished: true, winner: 'you' }));
    expect(result.current).toMatchObject({ wins: 1, games: 1 });
  });

  it('still counts the next game if a rematch happened while the state was unknown', () => {
    const { result, rerender } = renderHook((p: Props) => useSeriesTally(p), { initialProps: props() });
    rerender(props({ finished: true, winner: 'you' }));
    rerender(props({ known: false }));
    rerender(props()); // restored as a fresh, unfinished game
    rerender(props({ finished: true, winner: 'opponent' }));
    expect(result.current).toMatchObject({ wins: 1, losses: 1, games: 2 });
  });
});

describe('useSeriesTally', () => {
  it('starts empty', () => {
    const { result } = renderHook((p: Props) => useSeriesTally(p), { initialProps: props() });
    expect(result.current).toMatchObject({ wins: 0, losses: 0, games: 0 });
  });

  it('counts a game once when it finishes, and not again while it stays finished', () => {
    const { result, rerender } = renderHook((p: Props) => useSeriesTally(p), { initialProps: props() });
    rerender(props({ finished: true, winner: 'you' }));
    expect(result.current).toMatchObject({ wins: 1, losses: 0, games: 1 });
    rerender(props({ finished: true, winner: 'you' }));
    rerender(props({ finished: true, winner: 'you' }));
    expect(result.current.games).toBe(1);
  });

  it('keeps the record across an in-place rematch and adds the next game', () => {
    const { result, rerender } = renderHook((p: Props) => useSeriesTally(p), { initialProps: props() });
    rerender(props({ finished: true, winner: 'you' }));
    rerender(props()); // rematch: the game resets
    expect(result.current).toMatchObject({ wins: 1, games: 1 });
    rerender(props({ finished: true, winner: 'opponent' }));
    expect(result.current).toMatchObject({ wins: 1, losses: 1, games: 2 });
  });

  it('does not count a game it mounted into already finished (a reconnect, not a game played here)', () => {
    const { result, rerender } = renderHook((p: Props) => useSeriesTally(p), {
      initialProps: props({ finished: true, winner: 'you' }),
    });
    expect(result.current.games).toBe(0);
    rerender(props({ finished: true, winner: 'you' }));
    expect(result.current.games).toBe(0);
  });

  it('starts a fresh series when the opponent changes', () => {
    const { result, rerender } = renderHook((p: Props) => useSeriesTally(p), { initialProps: props() });
    rerender(props({ finished: true, winner: 'you' }));
    expect(result.current.wins).toBe(1);
    rerender(props({ opponentKey: 'someone-else' }));
    expect(result.current).toMatchObject({ wins: 0, losses: 0, games: 0 });
    rerender(props({ opponentKey: 'someone-else', finished: true, winner: 'opponent' }));
    expect(result.current).toMatchObject({ wins: 0, losses: 1, games: 1 });
  });

  it('counts each game exactly once under StrictMode double-invoked effects', () => {
    const { result, rerender } = renderHook((p: Props) => useSeriesTally(p), {
      initialProps: props(),
      wrapper: StrictMode,
    });
    rerender(props({ finished: true, winner: 'you' }));
    expect(result.current).toMatchObject({ wins: 1, games: 1 });
  });
});
