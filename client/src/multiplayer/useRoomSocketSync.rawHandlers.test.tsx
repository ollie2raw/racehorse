// @vitest-environment jsdom
/**
 * useRoomSocketSync: what the player sees when the server pushes a room event.
 *
 * The hook registers its raw socket handlers once. These tests capture them (as useRoomSocketSync.inviteError.test.tsx does) and push the
 * payloads the server sends, then assert the visible consequence: the roster, the opponent-disconnect banner and its toast, the idle-forfeit
 * warning, the tournament clock and the "result could not be saved" notice. The state projection router (state:update) has its own suites
 * (projectionGates, socketEventBus.*.behaviorTests.ts); this file covers the small handlers that had no test at all.
 */
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clearIdleWarning, idleWarningSecondsLeft } from '../match/idleWarningStore';
import { logger } from '../utils/logger';

const handlers = vi.hoisted(() => new Map<string, (payload: unknown, ...rest: unknown[]) => void>());
const recordTournamentClock = vi.hoisted(() => vi.fn());

vi.mock('./socketEventBus', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./socketEventBus')>();
  return {
    ...actual,
    registerRawSocketEventHandler: vi.fn((name: string, fn: (payload: unknown) => void) => {
      handlers.set(name, fn);
      return () => handlers.delete(name);
    }),
  };
});

vi.mock('../tournament/tournamentMatchClock', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../tournament/tournamentMatchClock')>();
  return { ...actual, recordTournamentClock };
});

const { useRoomSocketSync } = await import('./useRoomSocketSync');

/** Anything the test did not set up reads as an inert function/object, so the hook's wiring cannot throw on it. */
function inert(): unknown {
  const fn = () => undefined;
  return new Proxy(fn, { get: (_t, prop) => (prop === 'current' ? undefined : inert()), apply: () => undefined });
}
function withFallback<T extends object>(base: T): T {
  return new Proxy(base, { get: (target, prop) => (prop in target ? (target as Record<string | symbol, unknown>)[prop] : inert()) });
}

function setup({ you = 'me', joinedRoom = 'ABCD', phase = 'in_lobby' }: { you?: string; joinedRoom?: string | null; phase?: string } = {}) {
  const ui = {
    showToast: vi.fn(),
    normalizeRoomPlayers: vi.fn((value: unknown) => (Array.isArray(value) ? value : [])),
    setOpponentDisconnected: vi.fn(),
    setOpponentDisconnectMessage: vi.fn(),
  };
  const trySchedulePlayerReady = vi.fn();
  const dispatchSession = vi.fn();
  const schedulePlayerReady = vi.fn();
  const roomPlayersRef = { current: [] as unknown[] };
  const setPlayers = vi.fn();
  const source = {
    socket: null,
    syncRuntime: withFallback({
      roomRuntime: withFallback({}),
      recoveryRuntime: withFallback({}),
      sessionRefsRuntime: withFallback({
        sessionRef: { current: { phase, context: { roomCode: joinedRoom, playerReadyEmitted: false } } },
        dispatchSession,
        schedulePlayerReadyRef: { current: schedulePlayerReady },
        trySchedulePlayerReadyRef: { current: trySchedulePlayerReady },
      }),
    }),
    syncUi: withFallback(ui),
    syncDom: withFallback({ youRef: { current: you } }),
    setState: vi.fn(),
    setPlayers,
    roomPlayersRef,
  };
  renderHook(() => useRoomSocketSync(source as never));
  return { ui, trySchedulePlayerReady, roomPlayersRef, setPlayers, dispatchSession, schedulePlayerReady };
}

/**
 * wrapSocketHandler catches every handler exception and logs it through logger.error, so a handler that crashed on a payload would otherwise look
 * like one that quietly ignored it. Every call here therefore also asserts that no handler error was logged.
 */
const handlerErrors = vi.spyOn(logger, 'error').mockImplementation(() => undefined);

const fire = (event: string, payload?: unknown) => {
  const handler = handlers.get(event);
  expect(handler, `${event} handler is registered`).toBeTypeOf('function');
  handler!(payload);
  expect(handlerErrors, `the ${event} handler crashed on ${JSON.stringify(payload)}`).not.toHaveBeenCalled();
};

beforeEach(() => {
  handlerErrors.mockClear();
  handlers.clear();
  recordTournamentClock.mockClear();
  clearIdleWarning();
});

describe('useRoomSocketSync registers a handler for every room event it owns', () => {
  it.each([
    'friend:invite:error',
    'room:update',
    'room:request_ready',
    'state:spectate',
    'game:draw_animation',
    'player:disconnected',
    'player:reconnected',
    'tournament:clock',
    'idle:warning',
    'player:reconnect_timeout',
    'player:disconnect_stall',
    'match:result_persist_failed',
  ])('%s', (event) => {
    setup();
    expect(handlers.has(event), `${event} must be handled`).toBe(true);
  });
});

describe('room:update', () => {
  it('stores and shows the new roster, and asks to be ready once an opponent has joined', () => {
    const { ui, roomPlayersRef, setPlayers, trySchedulePlayerReady } = setup();
    const roster = [{ id: 'me' }, { id: 'them' }];
    fire('room:update', { players: roster });
    expect(ui.normalizeRoomPlayers).toHaveBeenCalledWith(roster);
    expect(roomPlayersRef.current).toEqual(roster);
    expect(setPlayers).toHaveBeenCalledWith(roster);
    expect(trySchedulePlayerReady).toHaveBeenCalledTimes(1);
  });

  it('does not signal ready while the host is still alone in the room', () => {
    const { setPlayers, trySchedulePlayerReady } = setup();
    fire('room:update', { players: [{ id: 'me' }] });
    expect(setPlayers).toHaveBeenCalledWith([{ id: 'me' }]);
    expect(trySchedulePlayerReady).not.toHaveBeenCalled();
  });

  it('treats a payload with no players as an empty roster instead of throwing', () => {
    const { roomPlayersRef, setPlayers, trySchedulePlayerReady } = setup();
    roomPlayersRef.current = [{ id: 'stale' }];
    fire('room:update', {}); // fire() fails the test if the handler logged an error
    expect(setPlayers).toHaveBeenCalledWith([]);
    expect(roomPlayersRef.current).toEqual([]);
    expect(trySchedulePlayerReady).not.toHaveBeenCalled();
  });
});

describe('room:request_ready (the server asks a seated player to confirm they are ready)', () => {
  it('confirms ready for the room we are in, whatever the case or spacing of the code', () => {
    const { dispatchSession, schedulePlayerReady } = setup({ joinedRoom: 'ABCD' });
    fire('room:request_ready', { roomCode: ' abcd ' });
    expect(dispatchSession).toHaveBeenCalledWith({ type: 'ROOM_REQUEST_READY' });
    expect(schedulePlayerReady).toHaveBeenCalledTimes(1);
  });

  it('confirms ready when the request names no room (the server means our room)', () => {
    const { dispatchSession, schedulePlayerReady } = setup({ joinedRoom: 'ABCD' });
    fire('room:request_ready', {});
    expect(dispatchSession).toHaveBeenCalledTimes(1);
    expect(schedulePlayerReady).toHaveBeenCalledTimes(1);
  });

  it('ignores a request for a different room', () => {
    const { dispatchSession, schedulePlayerReady } = setup({ joinedRoom: 'ABCD' });
    fire('room:request_ready', { roomCode: 'ZZZZ' });
    expect(dispatchSession).not.toHaveBeenCalled();
    expect(schedulePlayerReady).not.toHaveBeenCalled();
  });

  it('ignores a request while we are in no room', () => {
    const { dispatchSession, schedulePlayerReady } = setup({ joinedRoom: null });
    fire('room:request_ready', { roomCode: 'ABCD' });
    expect(dispatchSession).not.toHaveBeenCalled();
    expect(schedulePlayerReady).not.toHaveBeenCalled();
  });

  it('ignores a late request once the match has started (it must not restart the ready handshake mid-game)', () => {
    for (const phase of ['in_match', 'match_ended']) {
      handlers.clear();
      const { dispatchSession, schedulePlayerReady } = setup({ joinedRoom: 'ABCD', phase });
      fire('room:request_ready', { roomCode: 'ABCD' });
      expect(dispatchSession, phase).not.toHaveBeenCalled();
      expect(schedulePlayerReady, phase).not.toHaveBeenCalled();
    }
  });
});

describe('player:disconnected', () => {
  it("shows the opponent-disconnected banner and a toast when the OTHER seat drops", () => {
    const { ui } = setup({ you: 'me' });
    fire('player:disconnected', { playerId: 'them', graceMs: 30_000, policy: 'grace' });
    expect(ui.setOpponentDisconnected).toHaveBeenCalledWith(true);
    expect(ui.setOpponentDisconnectMessage).toHaveBeenCalledTimes(1);
    expect(String(ui.setOpponentDisconnectMessage.mock.calls[0]![0]).length).toBeGreaterThan(0);
    expect(ui.showToast).toHaveBeenCalledWith('Opponent disconnected.', 2500);
  });

  it("never shows the opponent banner for our own seat's disconnect, or for a payload with no seat", () => {
    const { ui } = setup({ you: 'me' });
    fire('player:disconnected', { playerId: 'me' });
    fire('player:disconnected', {});
    fire('player:disconnected', undefined);
    expect(ui.setOpponentDisconnected).not.toHaveBeenCalled();
    expect(ui.showToast).not.toHaveBeenCalled();
  });
});

describe('player:disconnect_stall (the server could not save an auto-move)', () => {
  it('says the server is retrying while the opponent is gone, without a toast', () => {
    const { ui } = setup({ you: 'me' });
    fire('player:disconnect_stall', { playerId: 'them', phase: 'retry' });
    expect(ui.setOpponentDisconnected).toHaveBeenCalledWith(true);
    expect(String(ui.setOpponentDisconnectMessage.mock.calls[0]![0])).toMatch(/waiting for server recovery/i);
    expect(ui.showToast).not.toHaveBeenCalled();
  });

  it('tells the player the game is paused, with a 4.5 s toast, when the server gave up for now', () => {
    const { ui } = setup({ you: 'me' });
    fire('player:disconnect_stall', { playerId: 'them', phase: 'paused' });
    expect(String(ui.setOpponentDisconnectMessage.mock.calls[0]![0])).toMatch(/paused/i);
    expect(ui.showToast).toHaveBeenCalledWith(expect.stringMatching(/paused/i), 4500);
  });

  it("prefers the server's own wording when it sends one, and ignores a blank message", () => {
    const { ui } = setup({ you: 'me' });
    fire('player:disconnect_stall', { playerId: 'them', phase: 'retry', message: 'Saving your game…' });
    expect(ui.setOpponentDisconnectMessage).toHaveBeenLastCalledWith('Saving your game…');
    fire('player:disconnect_stall', { playerId: 'them', phase: 'retry', message: '   ' });
    expect(String(ui.setOpponentDisconnectMessage.mock.calls[1]![0])).toMatch(/waiting for server recovery/i);
  });

  it('ignores a stall that is about our own seat or names no seat', () => {
    const { ui } = setup({ you: 'me' });
    fire('player:disconnect_stall', { playerId: 'me', phase: 'paused' });
    fire('player:disconnect_stall', { phase: 'paused' });
    expect(ui.setOpponentDisconnected).not.toHaveBeenCalled();
    expect(ui.showToast).not.toHaveBeenCalled();
  });
});

describe('idle:warning (the rated idle-forfeit countdown)', () => {
  it("starts our own countdown from the server's time", () => {
    setup({ you: 'me' });
    expect(idleWarningSecondsLeft('me')).toBe(0);
    fire('idle:warning', { playerId: 'me', forfeitInMs: 20_000 });
    const left = idleWarningSecondsLeft('me');
    expect(left).toBeGreaterThan(15);
    expect(left).toBeLessThanOrEqual(20);
  });

  it("does not warn us about the opponent's idle time, or about a payload with no time", () => {
    setup({ you: 'me' });
    // The store is keyed by seat, so a warning recorded for the opponent would not show on our seat: check both seats.
    fire('idle:warning', { playerId: 'them', forfeitInMs: 20_000 });
    expect(idleWarningSecondsLeft('them'), "the opponent's idle time is not ours to show").toBe(0);
    fire('idle:warning', { playerId: 'me' });
    fire('idle:warning', { playerId: 'me', forfeitInMs: '20000' });
    expect(idleWarningSecondsLeft('me')).toBe(0);
  });
});

describe('tournament:clock', () => {
  it('records the clock for the room we are in, whatever the case of the code', () => {
    setup({ joinedRoom: 'ABCD' });
    fire('tournament:clock', { roomCode: ' abcd ', tournamentClock: { remainingMs: 5000 }, serverNow: '2026-12-18T20:00:00Z' });
    expect(recordTournamentClock).toHaveBeenCalledWith('ABCD', { remainingMs: 5000 }, '2026-12-18T20:00:00Z');
  });

  it('ignores a clock for another room, a clock with no room, and any clock while we are in no room', () => {
    setup({ joinedRoom: 'ABCD' });
    fire('tournament:clock', { roomCode: 'ZZZZ', tournamentClock: {} });
    fire('tournament:clock', { tournamentClock: {} });
    expect(recordTournamentClock).not.toHaveBeenCalled();
    handlers.clear();
    setup({ joinedRoom: null });
    fire('tournament:clock', { roomCode: 'ABCD', tournamentClock: {} });
    expect(recordTournamentClock).not.toHaveBeenCalled();
  });
});

describe('match:result_persist_failed', () => {
  it("shows the server's message for 5 s", () => {
    const { ui } = setup();
    fire('match:result_persist_failed', { message: 'Ratings will update shortly.' });
    expect(ui.showToast).toHaveBeenCalledWith('Ratings will update shortly.', 5000);
  });

  it('falls back to a plain explanation that ratings may not update', () => {
    const { ui } = setup();
    fire('match:result_persist_failed', {});
    fire('match:result_persist_failed', { message: '  ' });
    expect(ui.showToast).toHaveBeenCalledTimes(2);
    for (const call of ui.showToast.mock.calls) expect(String(call[0])).toMatch(/result couldn't be saved.*ratings may not update/i);
  });
});
