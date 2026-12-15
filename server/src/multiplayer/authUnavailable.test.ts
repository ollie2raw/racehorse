import { beforeEach, describe, expect, it, vi } from 'vitest';

type Resolution =
  | { kind: 'authenticated'; userId: string; isAnonymous: boolean }
  | { kind: 'anonymous' }
  | { kind: 'auth_unavailable'; retryAfterMs: number; reason: 'rate_limited' }
  | { kind: 'auth_rejected' };

const resolver = vi.hoisted(() => ({ next: vi.fn() }));
vi.mock('../platform/auth/authResolution', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../platform/auth/authResolution')>()),
  resolveAccessToken: (token: string) => resolver.next(token),
}));
vi.mock('../supabaseUtils', () => ({ supabaseFetch: vi.fn().mockResolvedValue([]) }));

import { createReservedRoom, getRoom, joinRoom, resetRoomRuntimeForTests } from '../rooms';
import {
  getRoomRoster,
  initRoomSession,
  resetRoomSessionStoresForTests,
  setRoomRoster,
  type RoomSessionHandlerDeps,
} from './roomSession';
import { createRoomSocketAttach } from './roomSocketAttach';
import { registerRoomJoinHandlers } from './registerRoomJoinHandlers';
import { registerRoomLifecycleHandlers } from './registerRoomLifecycleHandlers';
import { registerRoomSpectateHandlers } from './registerRoomSpectateHandlers';
import { registerPresenceHandlers } from '../social/registerPresenceHandlers';
import { isOnline, resetPresenceRegistry, socketsByUserId } from '../social/presenceRegistry';
import { resolveSocketIdentityFromConfig } from './socketIdentity';
import * as grace from './disconnectGrace';

const U = '11111111-1111-4111-8111-111111111111';
const V = '22222222-2222-4222-8222-222222222222';
const unavailable = (): Resolution => ({ kind: 'auth_unavailable', retryAfterMs: 1500, reason: 'rate_limited' });
const authed = (userId: string): Resolution => ({ kind: 'authenticated', userId, isAnonymous: false });

const isUuidLike = (v: string | null | undefined) =>
  Boolean(v && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v));
const normalizeUsername = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : 'Guest');
const normalizeUserId = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
const normalizeAuthToken = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);

const resolveSocketIdentity: RoomSessionHandlerDeps['resolveSocketIdentity'] = (config) =>
  resolveSocketIdentityFromConfig(config, { normalizeUsername, normalizeUserId, normalizeAuthToken, isUuidLike });

const handlerDeps: RoomSessionHandlerDeps = {
  resolveSocketIdentity,
  normalizeUsername,
  normalizeUserId,
  tryHydrateMatchmakingRoomShell: async () => 'skipped',
  waitUntilMatchmakingRoomSocketsReady: async () => undefined,
  onAfterMatchStarted: async () => undefined,
  notifyRoomPlayersInGame: () => undefined,
  persistRoomMatchLog: async () => undefined,
};

function makeSocket(id: string) {
  const handlers = new Map<string, (...args: any[]) => unknown>();
  const socket: any = {
    id,
    data: {} as Record<string, unknown>,
    rooms: new Set<string>([id]),
    handlers,
    on: (e: string, h: (...a: any[]) => unknown) => { handlers.set(e, h); return socket; },
    join: vi.fn((c: string) => { socket.rooms.add(c); }),
    leave: vi.fn(),
    emit: vi.fn(),
    connected: true,
    disconnect: vi.fn(),
  };
  return socket;
}

function wire(socket: any, io: any) {
  const attach = createRoomSocketAttach({ io, socket, handlerDeps });
  registerRoomJoinHandlers(io, socket, { handlerDeps, attachSocketToTrackedRoom: attach.attachSocketToTrackedRoom });
  registerRoomLifecycleHandlers(socket, {
    handlerDeps,
    leaveExistingSocketRooms: attach.leaveExistingSocketRooms,
    leaveTrackedRoom: attach.leaveTrackedRoom,
  });
  registerRoomSpectateHandlers(socket, { handlerDeps, leaveExistingSocketRooms: attach.leaveExistingSocketRooms });
  registerPresenceHandlers(socket, { io, socketsByUserId, resolveSocketIdentity, normalizeUserId, isUuidLike });
  return attach;
}

const join = (s: any, code: string, cfg: Record<string, unknown>) =>
  new Promise<any>((resolve) => { void s.handlers.get('room:join')(code, cfg, resolve); });
const identify = (s: any, cfg: Record<string, unknown>) =>
  new Promise<any>((resolve) => { void s.handlers.get('presence:identify')(cfg, resolve); });

describe('auth_unavailable never becomes an anonymous identity', () => {
  let emits: Array<[string, unknown]>;
  let io: any;
  let oldSocket: any;
  let identifyCalls: Array<string | null>;

  const seatedRoom = (code: string) => {
    createReservedRoom(code);
    joinRoom(code, 'p1');
    setRoomRoster(code, [{ id: 'p1', socketId: 'sock-old', username: 'Ann', userId: U }]);
    oldSocket.data.roomId = code;
    oldSocket.data.playerId = 'p1';
    oldSocket.data.userId = U;
  };

  beforeEach(() => {
    vi.restoreAllMocks();
    resolver.next.mockReset();
    resetRoomRuntimeForTests();
    resetRoomSessionStoresForTests();
    resetPresenceRegistry();
    emits = [];
    oldSocket = makeSocket('sock-old');
    io = {
      sockets: { sockets: new Map([['sock-old', oldSocket]]) },
      to: vi.fn(() => ({ emit: (e: string, p: unknown) => { emits.push([e, p]); } })),
    };
    initRoomSession(io, { ...handlerDeps, onGameOver: () => null });
    identifyCalls = [];
    const real = grace.beginSeatAttachInFlight;
    vi.spyOn(grace, 'beginSeatAttachInFlight').mockImplementation((...a) => {
      const h = real(...a);
      return { identify: (u) => { identifyCalls.push(u); h.identify(u); }, end: () => h.end() };
    });
  });

  it('(a,b,h) reconnect room:join during an outage changes nothing; the retry migrates the seat exactly once', async () => {
    seatedRoom('RECON1');
    const before = JSON.stringify(getRoomRoster('RECON1'));
    const sock = makeSocket('sock-new');
    wire(sock, io);

    resolver.next.mockResolvedValue(unavailable());
    for (let i = 0; i < 3; i += 1) {
      const ack = await join(sock, 'RECON1', { username: 'Ann', userId: U, authToken: 'tok' });
      expect(ack).toEqual({ ok: false, error: 'auth_unavailable', code: 'auth_unavailable', retryable: true, retryAfterMs: 1500 });
    }
    expect(JSON.stringify(getRoomRoster('RECON1'))).toBe(before);
    expect(oldSocket.emit).not.toHaveBeenCalled();
    expect(oldSocket.disconnect).not.toHaveBeenCalled();
    expect(oldSocket.leave).not.toHaveBeenCalled();
    expect(emits).toEqual([]);
    expect(sock.data.userId).toBeUndefined();
    expect(sock.data.roomId).toBeUndefined();
    expect(sock.join).not.toHaveBeenCalled();
    expect(identifyCalls).toEqual([]);
    expect(getRoom('RECON1').players).toEqual(['p1']);

    resolver.next.mockResolvedValue(authed(U));
    const ok = await join(sock, 'RECON1', { username: 'Ann', userId: U, authToken: 'tok' });
    expect(ok.ok).toBe(true);
    expect(ok.you).toBe('p1');
    const roster = getRoomRoster('RECON1');
    expect(roster).toHaveLength(1);
    expect(roster[0]).toMatchObject({ id: 'p1', socketId: 'sock-new', userId: U });
    expect(sock.data.userId).toBe(U);
    expect(oldSocket.emit).toHaveBeenCalledWith('room:session:superseded', expect.anything());
    expect(identifyCalls).toEqual([U]);
  });

  it('(e) explicit auth_rejected keeps today\'s null-identity path; no token + non-UUID claimed id stays a guest', async () => {
    resolver.next.mockResolvedValue({ kind: 'auth_rejected' });
    await expect(resolveSocketIdentity({ username: 'x', userId: U, authToken: 'bad' })).resolves.toEqual({ username: 'x', userId: null });
    await expect(resolveSocketIdentity({ username: 'x', userId: 'guest_abc' })).resolves.toEqual({ username: 'x', userId: 'guest_abc' });
    await expect(resolveSocketIdentity({ username: 'x', userId: U })).resolves.toEqual({ username: 'x', userId: null });
    // A present-but-unverifiable token never falls into the claimed-guest-id path.
    resolver.next.mockResolvedValue(unavailable());
    await expect(resolveSocketIdentity({ username: 'x', userId: 'guest_abc', authToken: 'tok' })).rejects.toMatchObject({
      name: 'AuthUnavailableError',
      retryAfterMs: 1500,
    });
    expect(resolver.next).toHaveBeenCalledTimes(2);
  });

  it('(c) presence:identify unavailable keeps identity and presence; a later success works; with none it stays none', async () => {
    const sock = makeSocket('sock-p');
    wire(sock, io);
    resolver.next.mockResolvedValue(authed(U));
    expect((await identify(sock, { userId: U, authToken: 'tok' })).ok).toBe(true);
    expect(isOnline(U)).toBe(true);

    resolver.next.mockResolvedValue(unavailable());
    for (let i = 0; i < 3; i += 1) {
      expect(await identify(sock, { userId: U, authToken: 'tok2' })).toEqual({
        ok: false, error: 'auth_unavailable', code: 'auth_unavailable', retryable: true, retryAfterMs: 1500,
      });
    }
    expect(sock.data.userId).toBe(U);
    expect(isOnline(U)).toBe(true);
    expect(socketsByUserId.get(U)?.size ?? [...(socketsByUserId.get(U) ?? [])].length).toBeLessThanOrEqual(1);

    resolver.next.mockResolvedValue(authed(U));
    expect((await identify(sock, { userId: U, authToken: 'tok3' })).ok).toBe(true);
    expect(isOnline(U)).toBe(true);

    const fresh = makeSocket('sock-q');
    wire(fresh, io);
    resolver.next.mockResolvedValue(unavailable());
    expect((await identify(fresh, { userId: V, authToken: 'tok' })).error).toBe('auth_unavailable');
    expect(fresh.data.userId).toBeUndefined();
    expect(isOnline(V)).toBe(false);
  });

  it('(c3) account switch during an outage drops A\'s identity and presence, and acks unavailable', async () => {
    const sock = makeSocket('sock-sw');
    wire(sock, io);
    resolver.next.mockResolvedValue(authed(U));
    await identify(sock, { userId: U, authToken: 'tok' });
    expect(isOnline(U)).toBe(true);
    resolver.next.mockResolvedValue(unavailable());
    const ack = await identify(sock, { userId: V, authToken: 'tokB' });
    expect(ack).toMatchObject({ ok: false, error: 'auth_unavailable', retryable: true });
    expect(sock.data.userId).toBeUndefined();
    expect(isOnline(U)).toBe(false);
  });

  it('(c2) an ordinary resolver throw for the same account still keeps identity (old catch branch)', async () => {
    const sock = makeSocket('sock-r');
    wire(sock, io);
    resolver.next.mockResolvedValue(authed(U));
    await identify(sock, { userId: U, authToken: 'tok' });
    resolver.next.mockRejectedValue(new Error('boom'));
    expect((await identify(sock, { userId: U, authToken: 'tok' })).ok).toBe(false);
    expect(sock.data.userId).toBe(U);
  });

  it('(d) room:create unavailable creates no room, no guest capability and no socket state', async () => {
    const sock = makeSocket('sock-c');
    wire(sock, io);
    resolver.next.mockResolvedValue(unavailable());
    const ack = await new Promise<any>((resolve) => { void sock.handlers.get('room:create')({ username: 'Ann', userId: U, authToken: 'tok' }, resolve); });
    expect(ack).toEqual({ ok: false, error: 'auth_unavailable', code: 'auth_unavailable', retryable: true, retryAfterMs: 1500 });
    expect(ack.guestReconnectToken).toBeUndefined();
    expect(sock.join).not.toHaveBeenCalled();
    expect(sock.data.roomId).toBeUndefined();
    expect(sock.data.userId).toBeUndefined();
  });

  it('room:spectate unavailable acks auth_unavailable (not auth_required) and does not leave rooms', async () => {
    const sock = makeSocket('sock-s');
    wire(sock, io);
    sock.data.roomId = 'WHATEVER';
    resolver.next.mockResolvedValue(unavailable());
    const ack = await new Promise<any>((resolve) => { void sock.handlers.get('room:spectate')('ABCDE', { authToken: 'tok' }, resolve); });
    expect(ack).toMatchObject({ ok: false, error: 'auth_unavailable', retryable: true, retryAfterMs: 1500 });
    expect(sock.data.roomId).toBe('WHATEVER');
    expect(sock.leave).not.toHaveBeenCalled();
  });

  it('(f) a null-identity attach cannot overwrite an authenticated seat nor blank socket.data.userId', async () => {
    seatedRoom('GUARD1');
    const before = JSON.stringify(getRoomRoster('GUARD1'));
    // Same socket that already holds the verified seat.
    const attach = createRoomSocketAttach({ io, socket: oldSocket, handlerDeps });
    await expect(
      attach.attachSocketToTrackedRoom({ roomCode: 'GUARD1', username: 'Ann', userId: null, via: 'room:join', hydrateMatchmakingRoom: true }),
    ).rejects.toThrow('auth_identity_required');
    expect(oldSocket.data.userId).toBe(U);
    expect(JSON.stringify(getRoomRoster('GUARD1'))).toBe(before);

    // An identity-less socket may only ever take a NEW seat; the authenticated seat is never written over.
    const sock = makeSocket('sock-anon');
    const attach2 = createRoomSocketAttach({ io, socket: sock, handlerDeps });
    await attach2.attachSocketToTrackedRoom({ roomCode: 'GUARD1', username: 'Ann', userId: null, via: 'room:join', hydrateMatchmakingRoom: true });
    const p1 = getRoomRoster('GUARD1').find((p) => p.id === 'p1');
    expect(p1).toMatchObject({ userId: U, socketId: 'sock-old' });
    expect(sock.data.playerId).not.toBe('p1');
  });

  it('(g) an expired/forged token naming another player cannot inherit that player\'s seat', async () => {
    seatedRoom('FORGE1');
    const before = JSON.stringify(getRoomRoster('FORGE1'));
    const sock = makeSocket('sock-evil');
    wire(sock, io);
    resolver.next.mockResolvedValue({ kind: 'auth_rejected' });
    const ack = await join(sock, 'FORGE1', { username: 'Ann', userId: U, authToken: 'expired' });
    expect(getRoomRoster('FORGE1')[0]).toMatchObject({ userId: U, socketId: 'sock-old' });
    expect(JSON.stringify(getRoomRoster('FORGE1').filter((p) => p.id === 'p1'))).toBe(JSON.stringify(JSON.parse(before)));
    expect(sock.data.userId ?? null).toBeNull();
    expect(oldSocket.disconnect).not.toHaveBeenCalled();
    expect(ack.you === 'p1' && ack.ok).toBeFalsy();
  });
});
