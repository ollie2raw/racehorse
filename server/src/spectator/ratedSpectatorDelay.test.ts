import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createInitialState } from '../game/engine';
import { createReservedRoom, getRoom, resetRoomRuntimeForTests } from '../rooms';
import {
  getSpectatorSnapshot,
  listSpectatorSessions,
  publishMultiplayerSpectatorSnapshot,
  registerSpectatorHandlers,
  resetSpectatorRegistryForTests,
} from './spectatorRegistry';
import { isRatedSpectatorRoom, spectatorDelayMs } from './spectatorDelay';

// Far-future clock: the test must not depend on the wall clock.
const T0 = Date.UTC(2041, 5, 1, 12, 0, 0);
const roster = [{ id: 'seat-a', username: 'Alice', userId: 'u1' }, { id: 'seat-b', username: 'Bob', userId: 'u2' }];

function ratedRoom() {
  createReservedRoom('RATED1');
  const room = getRoom('RATED1');
  room.matchmakingMatchId = 'matchmaking:1';
  const initial = createInitialState(['seat-a', 'seat-b'], { skipPregameDraw: true });
  const handA = Array.from({ length: 7 }, (_, high) => ({ low: 0, high }));
  const handB = Array.from({ length: 7 }, (_, high) => ({ low: 1, high: Math.max(1, high) }));
  room.state = {
    ...initial,
    boneyard: [{ low: 5, high: 5 }, { low: 6, high: 6 }],
    players: { 'seat-a': { ...initial.players['seat-a'], hand: handA }, 'seat-b': { ...initial.players['seat-b'], hand: handB } },
  };
  return room;
}
const makeIo = () => ({ emit: vi.fn(), to: vi.fn(() => ({ emit: vi.fn() })) }) as never;
function makeSocket(id: string, userId?: string) {
  const handlers = new Map<string, (...args: never[]) => void>();
  const value = { id, data: userId ? { userId } : {}, on: (e: string, h: (...a: never[]) => void) => { handlers.set(e, h); return value; }, join: vi.fn(), leave: vi.fn() } as never;
  return { value, handlers };
}

describe('rated-game spectator feed is delayed and carries no hidden information', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(T0);
    resetRoomRuntimeForTests();
    resetSpectatorRegistryForTests();
    delete process.env.SPECTATOR_RATED_DELAY_MS;
    delete process.env.SPECTATOR_FEED_VERIFIED_MODE;
  });
  afterEach(() => { vi.useRealTimers(); delete process.env.SPECTATOR_RATED_DELAY_MS; delete process.env.SPECTATOR_FEED_VERIFIED_MODE; });

  it('defaults to 60 seconds, accepts an override, clamps it, and 0 switches the delay off', () => {
    expect(spectatorDelayMs()).toBe(60_000);
    process.env.SPECTATOR_RATED_DELAY_MS = '15000';
    expect(spectatorDelayMs()).toBe(15_000);
    process.env.SPECTATOR_RATED_DELAY_MS = '0';
    expect(spectatorDelayMs()).toBe(0);
    process.env.SPECTATOR_RATED_DELAY_MS = '99999999';
    expect(spectatorDelayMs()).toBe(600_000);
    process.env.SPECTATOR_RATED_DELAY_MS = 'soon';
    expect(spectatorDelayMs()).toBe(60_000);
  });

  it('treats every room except a private one as rated', () => {
    expect(isRatedSpectatorRoom({ matchmakingMatchId: 'm', config: {} } as never)).toBe(true);
    expect(isRatedSpectatorRoom({ scheduledTournamentMatchId: 't', config: {} } as never)).toBe(true);
    expect(isRatedSpectatorRoom({ config: { tournamentId: 'x' } } as never)).toBe(true);
    expect(isRatedSpectatorRoom({ config: {} } as never)).toBe(false);
  });

  it('shows a published position to spectators only after the delay', () => {
    const room = ratedRoom();
    publishMultiplayerSpectatorSnapshot(makeIo(), room, roster);
    expect(listSpectatorSessions()).toEqual([]);
    vi.advanceTimersByTime(59_000);
    expect(listSpectatorSessions()).toEqual([]);
    vi.advanceTimersByTime(2_000);
    expect(listSpectatorSessions()).toHaveLength(1);
  });

  it('keeps showing the older position while a newer one is still inside the delay', () => {
    const room = ratedRoom();
    publishMultiplayerSpectatorSnapshot(makeIo(), room, roster);
    vi.advanceTimersByTime(61_000);
    const id = listSpectatorSessions()[0].sessionId;
    const before = getSpectatorSnapshot(id)!;
    room.state = { ...room.state!, sequence: before.sequence + 5, consecutivePasses: 1 };
    publishMultiplayerSpectatorSnapshot(makeIo(), room, roster);
    vi.advanceTimersByTime(30_000);
    expect(getSpectatorSnapshot(id)!.sequence).toBe(before.sequence);
    vi.advanceTimersByTime(31_000);
    expect(getSpectatorSnapshot(id)!.sequence).toBe(before.sequence + 5);
  });

  it('with the delay set to 0 the feed is immediate (the rollback)', () => {
    process.env.SPECTATOR_RATED_DELAY_MS = '0';
    publishMultiplayerSpectatorSnapshot(makeIo(), ratedRoom(), roster);
    expect(listSpectatorSessions()).toHaveLength(1);
  });

  it('a spectator payload for a rated room contains no hand, boneyard tiles, seat tokens or seeds', () => {
    process.env.SPECTATOR_RATED_DELAY_MS = '0';
    const room = ratedRoom();
    (room as unknown as Record<string, unknown>).randomSeed = 'seed-should-never-leave';
    publishMultiplayerSpectatorSnapshot(makeIo(), room, roster);
    const text = JSON.stringify(getSpectatorSnapshot(listSpectatorSessions()[0].sessionId));
    for (const forbidden of ['"hand"', '"boneyard"', 'socketId', 'authToken', 'recoveryToken', 'inviteCode', 'verificationToken', 'randomSeed', 'plannedMove', 'seed-should-never-leave']) {
      expect(text, forbidden).not.toContain(forbidden);
    }
    // Only counts are public.
    expect(text).toContain('"handCount":7');
    expect(text).toContain('"boneyardCount":2');
  });

  describe('verified identity on join', () => {
    function setup() {
      process.env.SPECTATOR_RATED_DELAY_MS = '0';
      publishMultiplayerSpectatorSnapshot(makeIo(), ratedRoom(), roster);
      return listSpectatorSessions()[0].sessionId;
    }

    it('enforce: an anonymous socket cannot join a session', () => {
      process.env.SPECTATOR_FEED_VERIFIED_MODE = 'enforce';
      const id = setup();
      const anon = makeSocket('anon');
      registerSpectatorHandlers(makeIo(), anon.value);
      const ack = vi.fn();
      anon.handlers.get('spectator:join')!({ sessionId: id } as never, ack as never);
      expect(ack).toHaveBeenCalledWith({ ok: false, error: 'auth_required' });
      expect(getSpectatorSnapshot(id)!.spectatorCount).toBe(0);
    });

    it('enforce: a socket with a verified account id may join', () => {
      process.env.SPECTATOR_FEED_VERIFIED_MODE = 'enforce';
      const id = setup();
      const user = makeSocket('user', '3f2b9c1e-8a44-4d52-9b0e-6a1f2c3d4e5f');
      registerSpectatorHandlers(makeIo(), user.value);
      const ack = vi.fn();
      user.handlers.get('spectator:join')!({ sessionId: id } as never, ack as never);
      expect(ack.mock.calls[0][0].ok).toBe(true);
    });

    it('observe (default): an anonymous socket still joins today', () => {
      const id = setup();
      const anon = makeSocket('anon');
      registerSpectatorHandlers(makeIo(), anon.value);
      const ack = vi.fn();
      anon.handlers.get('spectator:join')!({ sessionId: id } as never, ack as never);
      expect(ack.mock.calls[0][0].ok).toBe(true);
    });
  });
});
