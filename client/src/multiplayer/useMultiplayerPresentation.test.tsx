// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useMultiplayerPresentation } from './useMultiplayerPresentation';
import type { GameState, Tile } from '../types';
import type { RoomPlayer } from './protocol';

const YOU = 'player-you';
const OPP = 'player-opp';

function makeState(overrides: Partial<GameState> = {}): GameState {
  return {
    config: { scoringMultiple: 5, winningScore: 100 },
    playerIds: [YOU, OPP],
    players: {
      [YOU]: { id: YOU, hand: [], score: 0 },
      [OPP]: { id: OPP, hand: [], score: 0 },
    },
    board: {
      mainLine: [],
      leftEnd: 3,
      rightEnd: 5,
      leftEndIsDouble: false,
      rightEndIsDouble: false,
      hubDoubles: [],
    },
    boneyard: [],
    deadTiles: [],
    currentPlayerIndex: 1, // OPP turn
    handNumber: 1,
    handOpen: true,
    handOver: false,
    gameOver: false,
    winnerId: null,
    consecutivePasses: 0,
    sequence: 1,
    ...overrides,
  };
}

describe('useMultiplayerPresentation passed toast logic', () => {
  let showScoreLikeToast: any;
  let showScoreToast: any;
  let setFlyingTiles: any;

  beforeEach(() => {
    showScoreLikeToast = vi.fn();
    showScoreToast = vi.fn();
    setFlyingTiles = vi.fn();
  });

  const baseParams = {
    you: YOU,
    isMutedRef: { current: true } as any,
    opponentName: 'OpponentName',
    players: [
      { id: YOU, username: 'You', userId: '1' },
      { id: OPP, username: 'OpponentName', userId: '2' },
    ] as RoomPlayer[],
    myHand: [] as Tile[],
    opponentTileCount: 0,
    drawSequenceActive: false,
    boneyardCount: 0,
    showScoreLikeToast: (...args: any[]) => showScoreLikeToast(...args),
    showScoreToast: (...args: any[]) => showScoreToast(...args),
    setFlyingTiles: (...args: any[]) => setFlyingTiles(...args),
    boneyardRef: { current: null } as any,
    handAreaRef: { current: null } as any,
    opponentPillRef: { current: null } as any,
  };

  it('does NOT trigger passed toast on transition when recentAutoPasses is empty (prevents false positive heuristic)', () => {
    // Initial state where it was OPP turn
    const state1 = makeState({ currentPlayerIndex: 1, sequence: 1 });
    const { rerender } = renderHook(
      ({ state, recentAutoPasses }) =>
        useMultiplayerPresentation({
          ...baseParams,
          state,
          recentAutoPasses,
        }),
      {
        initialProps: { state: state1, recentAutoPasses: [] as string[] },
      },
    );

    // Transition to state2: turn switched to YOU, board count and hand length unchanged.
    // The old heuristic would have matched: currentPlayerIndex changed AND hand length same AND board count same.
    // However, recentAutoPasses is empty.
    const state2 = makeState({ currentPlayerIndex: 0, sequence: 2 });
    rerender({ state: state2, recentAutoPasses: [] });

    expect(showScoreLikeToast).not.toHaveBeenCalledWith('OpponentName passed', 'opp');
  });

  it('triggers passed toast on transition when opponent is in recentAutoPasses', () => {
    const state1 = makeState({ currentPlayerIndex: 1, sequence: 1 });
    const { rerender } = renderHook(
      ({ state, recentAutoPasses }) =>
        useMultiplayerPresentation({
          ...baseParams,
          state,
          recentAutoPasses,
        }),
      {
        initialProps: { state: state1, recentAutoPasses: [] as string[] },
      },
    );

    // Transition to state2: turn switched, and opponent (OPP) is marked as auto-passed.
    const state2 = makeState({ currentPlayerIndex: 0, sequence: 2 });
    rerender({ state: state2, recentAutoPasses: [OPP] });

    expect(showScoreLikeToast).toHaveBeenCalledWith('OpponentName passed', 'opp');
  });

  it('does NOT trigger passed toast when opponent plays a double/move keeping board count flat and hand length simulated as flat (prevents false positive)', () => {
    // Initial state: opponent turn, hand count = 2, board has a double hub.
    const state1 = makeState({
      currentPlayerIndex: 1,
      sequence: 1,
      players: {
        [YOU]: { id: YOU, hand: [], score: 0 },
        [OPP]: { id: OPP, hand: [{ low: 2, high: 2 }, { low: 3, high: 4 }], score: 0 },
      },
      board: {
        mainLine: [{ tile: { low: 5, high: 5 }, orientation: 'horizontal-normal' }],
        leftEnd: 5,
        rightEnd: 5,
        leftEndIsDouble: true,
        rightEndIsDouble: true,
        hubDoubles: [],
      },
    });

    const { rerender } = renderHook(
      ({ state, recentAutoPasses }) =>
        useMultiplayerPresentation({
          ...baseParams,
          state,
          recentAutoPasses,
        }),
      {
        initialProps: { state: state1, recentAutoPasses: [] as string[] },
      },
    );

    // Transition to state2: turn switched to YOU, board count remains flat (simulating a double play or flat count condition),
    // and hand length of OPP is simulated as flat (e.g. 2 tiles) to test the robustness of the new signal-based pass logic.
    // recentAutoPasses is empty.
    const state2 = makeState({
      currentPlayerIndex: 0,
      sequence: 2,
      players: {
        [YOU]: { id: YOU, hand: [], score: 0 },
        [OPP]: { id: OPP, hand: [{ low: 3, high: 4 }, { low: 6, high: 6 }], score: 0 }, // Hand length still 2
      },
      board: {
        mainLine: [{ tile: { low: 5, high: 5 }, orientation: 'horizontal-normal' }],
        leftEnd: 5,
        rightEnd: 5,
        leftEndIsDouble: true,
        rightEndIsDouble: true,
        hubDoubles: [], // flat board count
      },
    });

    rerender({ state: state2, recentAutoPasses: [] });

    expect(showScoreLikeToast).not.toHaveBeenCalledWith('OpponentName passed', 'opp');
  });
});

describe('useMultiplayerPresentation — score toast survives the optimistic→authoritative double update', () => {
  let showScoreLikeToast: any;
  let showScoreToast: any;

  const params = () => ({
    you: YOU,
    isMutedRef: { current: true } as any,
    opponentName: 'OpponentName',
    players: [
      { id: YOU, username: 'You', userId: '1' },
      { id: OPP, username: 'OpponentName', userId: '2' },
    ] as RoomPlayer[],
    myHand: [] as Tile[],
    opponentTileCount: 0,
    drawSequenceActive: false,
    boneyardCount: 0,
    showScoreLikeToast: (...a: any[]) => showScoreLikeToast(...a),
    showScoreToast: (...a: any[]) => showScoreToast(...a),
    setFlyingTiles: vi.fn() as any,
    boneyardRef: { current: null } as any,
    handAreaRef: { current: null } as any,
    opponentPillRef: { current: null } as any,
  });

  beforeEach(() => {
    showScoreLikeToast = vi.fn();
    showScoreToast = vi.fn();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.runOnlyPendingTimers();
    vi.useRealTimers();
  });

  it('still fires the score toast when the authoritative update lands before the 80ms defer', () => {
    const s0 = makeState({ currentPlayerIndex: 0, sequence: 1 });
    const { rerender } = renderHook(({ state }) => useMultiplayerPresentation({ ...params(), state }), {
      initialProps: { state: s0 },
    });

    // Optimistic local apply: YOU score jumps to 5, same object shape otherwise.
    const optimistic = makeState({
      currentPlayerIndex: 1,
      sequence: 2,
      players: { [YOU]: { id: YOU, hand: [], score: 5 }, [OPP]: { id: OPP, hand: [], score: 0 } },
    });
    rerender({ state: optimistic });

    // Authoritative echo arrives ~45ms later — a new object, identical score.
    vi.advanceTimersByTime(45);
    const authoritative = makeState({
      currentPlayerIndex: 1,
      sequence: 2,
      players: { [YOU]: { id: YOU, hand: [], score: 5 }, [OPP]: { id: OPP, hand: [], score: 0 } },
    });
    rerender({ state: authoritative });

    vi.advanceTimersByTime(200);

    expect(showScoreToast).toHaveBeenCalledTimes(1);
    expect(showScoreToast).toHaveBeenCalledWith('you', 5, 'You');
  });

  it('does not double-fire when the same score is re-projected', () => {
    const s0 = makeState({ currentPlayerIndex: 1, sequence: 1 });
    const { rerender } = renderHook(({ state }) => useMultiplayerPresentation({ ...params(), state }), {
      initialProps: { state: s0 },
    });

    const scored = makeState({
      currentPlayerIndex: 0,
      sequence: 2,
      players: { [YOU]: { id: YOU, hand: [], score: 0 }, [OPP]: { id: OPP, hand: [], score: 10 } },
    });
    rerender({ state: scored });
    vi.advanceTimersByTime(200);
    rerender({ state: { ...scored, sequence: 3 } });
    vi.advanceTimersByTime(200);

    expect(showScoreToast).toHaveBeenCalledTimes(1);
    expect(showScoreToast).toHaveBeenCalledWith('opp', 10, 'OpponentName');
  });
});

describe('useMultiplayerPresentation — draw animation survives the authoritative echo', () => {
  let setFlyingTiles: any;

  const rect = () => ({ left: 0, top: 0, width: 10, height: 10 }) as DOMRect;
  const el = () => ({ getBoundingClientRect: rect }) as unknown as HTMLElement;

  const params = (myHand: Tile[]) => ({
    you: YOU,
    isMutedRef: { current: true } as any,
    opponentName: 'OpponentName',
    players: [
      { id: YOU, username: 'You', userId: '1' },
      { id: OPP, username: 'OpponentName', userId: '2' },
    ] as RoomPlayer[],
    myHand,
    opponentTileCount: 0,
    drawSequenceActive: false,
    boneyardCount: 0,
    showScoreLikeToast: vi.fn() as any,
    showScoreToast: vi.fn() as any,
    setFlyingTiles: setFlyingTiles as any,
    boneyardRef: { current: el() } as any,
    handAreaRef: { current: el() } as any,
    opponentPillRef: { current: el() } as any,
  });

  beforeEach(() => {
    setFlyingTiles = vi.fn();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const tile = (low: number, high: number) => ({ low, high }) as Tile;

  /**
   * A normal (non-forced) draw grows myHand by one, which arms the tile-fly
   * timers. The effect advanced prevMyHandLenRef immediately and returned
   * clearTimeout-for-all as its cleanup, so MP-JIT's authoritative echo
   * cancelled every pending fly timer, and the re-run saw no hand growth and
   * armed nothing. The draw animation never played.
   */
  it('still plays the tile-fly when the echo lands before the animation timers', () => {
    const hand0 = [tile(1, 2), tile(3, 4)];
    const hand1 = [...hand0, tile(5, 6)];

    const { rerender } = renderHook(
      ({ myHand, state }) => useMultiplayerPresentation({ ...params(myHand), state }),
      { initialProps: { myHand: hand0, state: makeState({ sequence: 1 }) } },
    );

    // Establish the baseline hand length.
    rerender({ myHand: hand0, state: makeState({ sequence: 2 }) });

    // Optimistic apply: the drawn tile lands in hand.
    rerender({ myHand: hand1, state: makeState({ sequence: 3 }) });

    // Authoritative echo ~45ms later, same hand.
    vi.advanceTimersByTime(45);
    rerender({ myHand: hand1, state: makeState({ sequence: 4 }) });

    vi.advanceTimersByTime(500);

    expect(setFlyingTiles).toHaveBeenCalled();
  });

  // Probe: staggered timers (i * 150) are the ones an echo at ~45ms could
  // actually cancel. The first tile's timer is armed at 0ms and fires first.
  it('plays every tile of a multi-tile draw across an echo', () => {
    const hand0 = [tile(1, 2)];
    const hand2 = [...hand0, tile(5, 6), tile(0, 1)];

    const { rerender } = renderHook(
      ({ myHand, state }) => useMultiplayerPresentation({ ...params(myHand), state }),
      { initialProps: { myHand: hand0, state: makeState({ sequence: 1 }) } },
    );

    rerender({ myHand: hand0, state: makeState({ sequence: 2 }) });
    rerender({ myHand: hand2, state: makeState({ sequence: 3 }) });

    vi.advanceTimersByTime(45);
    rerender({ myHand: hand2, state: makeState({ sequence: 4 }) });

    vi.advanceTimersByTime(1000);

    expect(setFlyingTiles).toHaveBeenCalledTimes(2);
  });
});

describe('useMultiplayerPresentation draw flights', () => {
  const rect = () => ({ left: 0, top: 0, width: 10, height: 10 }) as DOMRect;
  const refEl = () => ({ current: { getBoundingClientRect: rect } }) as any;

  function drawParams(setFlyingTiles: any, oppCount: number) {
    return {
      you: YOU,
      isMutedRef: { current: true } as any,
      opponentName: 'OpponentName',
      players: [
        { id: YOU, username: 'You', userId: '1' },
        { id: OPP, username: 'OpponentName', userId: '2' },
      ] as RoomPlayer[],
      myHand: [] as Tile[],
      opponentTileCount: oppCount,
      drawSequenceActive: false,
      boneyardCount: 0,
      showScoreLikeToast: vi.fn(),
      showScoreToast: vi.fn(),
      setFlyingTiles,
      boneyardRef: refEl(),
      handAreaRef: refEl(),
      opponentPillRef: refEl(),
      state: makeState(),
      recentAutoPasses: [],
    };
  }

  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it('flies a tile for an opponent draw normally, and queues none under reduced motion', () => {
    vi.useFakeTimers();
    const normal = vi.fn();
    const a = renderHook((p) => useMultiplayerPresentation(p), { initialProps: drawParams(normal, 7) });
    a.rerender(drawParams(normal, 8));
    vi.advanceTimersByTime(500);
    expect(normal).toHaveBeenCalled();
    a.unmount();

    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('prefers-reduced-motion'), addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    const reduced = vi.fn();
    const b = renderHook((p) => useMultiplayerPresentation(p), { initialProps: drawParams(reduced, 7) });
    b.rerender(drawParams(reduced, 8));
    vi.advanceTimersByTime(500);
    expect(reduced).not.toHaveBeenCalled();
  });
});
