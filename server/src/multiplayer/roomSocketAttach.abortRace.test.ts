/**
 * An attach whose start-lock / socket-sync wait ends AFTER the matchmaking room was deleted by an abort (decline, seat
 * deadline, the other seat's M6 abort) must not ack success: it runs the abort dep (awaited), leaves the room channel,
 * and throws match_sync_failed. OLD BUG: the swallowed start error fell through and the client got a successful join to
 * a room that no longer exists.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createReservedRoom, deleteRoom, joinRoom, peekRoom, resetRoomRuntimeForTests } from '../rooms';
import { initRoomSession, resetRoomSessionStoresForTests, setRoomRoster } from './roomSession';
import { createRoomSocketAttach } from './roomSocketAttach';
import * as livePersistence from './roomLivePersistence';
import * as matchTerminalJoin from './matchTerminalJoin';

function makeSocket(id: string) {
  return { id, data: {} as Record<string, unknown>, rooms: new Set<string>([id]), leave: vi.fn(), join: vi.fn(), emit: vi.fn() } as any;
}
const baseDeps = {
  resolveSocketIdentity: async () => ({ username: 'Guest', userId: null }),
  normalizeUsername: (v: unknown) => String(v ?? 'Guest'),
  normalizeUserId: (v: unknown) => (typeof v === 'string' ? v : null),
  tryHydrateMatchmakingRoomShell: async () => 'skipped' as const,
  waitUntilMatchmakingRoomSocketsReady: async () => 'ready' as const,
  onAfterMatchStarted: async () => undefined,
  notifyRoomPlayersInGame: () => undefined,
  persistRoomMatchLog: async () => undefined,
};
const makeIo = () => ({ sockets: { sockets: new Map() }, to: vi.fn(() => ({ emit: vi.fn() })) }) as any;

describe('matchmaking attach racing an abort', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    resetRoomRuntimeForTests();
    resetRoomSessionStoresForTests();
    initRoomSession(makeIo(), { ...baseDeps, onGameOver: () => null } as any);
    vi.spyOn(matchTerminalJoin, 'resolveArchivedTerminalJoin').mockResolvedValue(null);
  });

  it('room deleted while the attach waits: throws match_sync_failed, awaits the abort dep, no success ack', async () => {
    const code = 'MMRACE1';
    const room = createReservedRoom(code, { winningScore: 60 });
    room.matchmakingMatchId = 'mm-race';
    room.matchmakingParticipantUserIds = ['user-a', 'user-b'];
    joinRoom(code, 'p1');
    setRoomRoster(code, [{ id: 'p1', socketId: 'sock-a', username: 'A', userId: 'user-a' }]);
    vi.spyOn(livePersistence, 'ensureRoomHydrated').mockResolvedValue({ kind: 'already_in_memory' } as any);

    const order: string[] = [];
    let abortDone = false;
    const socket = makeSocket('sock-b');
    const { attachSocketToTrackedRoom } = createRoomSocketAttach({
      io: makeIo(),
      socket,
      handlerDeps: {
        ...baseDeps,
        // The abort lands while this attach is waiting for the sockets / the start lock.
        waitUntilMatchmakingRoomSocketsReady: async () => { deleteRoom(code); order.push('deleted'); return 'ready' as const; },
        abortMatchmakingMatchOnStartFailure: async () => {
          await Promise.resolve();
          abortDone = true;
          order.push('abort-dep');
          return 'no_pair_recorded' as any;
        },
      } as any,
    });

    await expect(
      attachSocketToTrackedRoom({ roomCode: code, username: 'B', userId: 'user-b', via: 'room:join', hydrateMatchmakingRoom: true }),
    ).rejects.toThrow('match_sync_failed');
    expect(peekRoom(code)).toBeUndefined();
    expect(abortDone).toBe(true); // awaited before the throw
    expect(socket.leave).toHaveBeenCalledWith(code);
    expect(socket.data.roomId).toBeUndefined();
  });
});
