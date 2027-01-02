/** Guest sessions are unranked everywhere. Socket side: the real identify flow and handlers run; token verification and the database are faked. */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const resolver = vi.hoisted(() => ({ next: vi.fn() }));
vi.mock('../platform/auth/authResolution', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../platform/auth/authResolution')>()),
  resolveAccessToken: (token: string) => resolver.next(token),
}));
vi.mock('../supabaseUtils', () => ({ supabaseFetch: vi.fn().mockResolvedValue([]) }));
const registerForTournament = vi.hoisted(() => vi.fn());
vi.mock('../scheduledTournament/persistence', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../scheduledTournament/persistence')>()),
  registerForTournament,
  fetchTournamentById: vi.fn().mockResolvedValue(null),
}));
vi.mock('../scheduledTournament/tournamentsFeature', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../scheduledTournament/tournamentsFeature')>()),
  isTournamentsEnabled: () => true,
}));

import { resolveQueueIdentity } from '../matchmaking';
import { registerTournamentSocketHandlers } from '../scheduledTournament/socketHandlers';
import { registerPresenceHandlers } from '../social/registerPresenceHandlers';
import { isOnline, resetPresenceRegistry, socketsByUserId } from '../social/presenceRegistry';
import { resolveSocketIdentityFromConfig } from './socketIdentity';

const U = '11111111-1111-4111-8111-111111111111';
const session = (isAnonymous: boolean) => ({ kind: 'authenticated' as const, userId: U, isAnonymous });

const isUuidLike = (v: string | null | undefined) =>
  Boolean(v && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v));
const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
const resolveSocketIdentity = (config: Parameters<typeof resolveSocketIdentityFromConfig>[0]) =>
  resolveSocketIdentityFromConfig(config, {
    normalizeUsername: (v) => text(v) ?? 'Guest',
    normalizeUserId: text,
    normalizeAuthToken: text,
    isUuidLike,
  });

function makeSocket() {
  const handlers = new Map<string, (...args: any[]) => unknown>();
  const socket: any = { id: 'sock-1', data: {} as Record<string, unknown>, handlers };
  socket.on = (e: string, h: (...a: any[]) => unknown) => { handlers.set(e, h); return socket; };
  return socket;
}
const io: any = { to: () => ({ emit: () => undefined }), emit: () => undefined, sockets: { sockets: new Map() } };
const call = (s: any, event: string, payload: Record<string, unknown>) =>
  new Promise<any>((resolve) => { void s.handlers.get(event)(payload, resolve); });

describe('guest sessions are unranked everywhere (sockets)', () => {
  let socket: any;
  const payload = { username: 'Ann', userId: U, authToken: 'tok' };

  beforeEach(() => {
    resolver.next.mockReset();
    registerForTournament.mockReset().mockResolvedValue({ already_registered: false });
    resetPresenceRegistry();
    socket = makeSocket();
    registerPresenceHandlers(socket, { io, socketsByUserId, resolveSocketIdentity, normalizeUserId: text, isUuidLike });
    registerTournamentSocketHandlers(io, socket);
  });

  it('holds for the socket identity', async () => {
    resolver.next.mockResolvedValue(session(true));
    expect(await resolveSocketIdentity(payload)).toEqual({ username: 'Ann', userId: null, guestSession: true, guestAccountId: U });
  });

  it('holds after a guest identifies', async () => {
    resolver.next.mockResolvedValue(session(true));
    expect(await call(socket, 'presence:identify', payload)).toEqual({ ok: false });
    expect(socket.data.userId).toBeUndefined();
    expect(isOnline(U)).toBe(false);
    expect(await call(socket, 'tournament:register', { tournamentId: 't1' })).toMatchObject({ ok: false, error: 'not_authenticated' });
    expect(registerForTournament).not.toHaveBeenCalled();
    expect(resolveQueueIdentity(socket, { userId: U, username: 'Ann' })).toEqual({ ok: false, error: 'not_authenticated' });
  });

  it('counts as an account once it identifies again after upgrading', async () => {
    resolver.next.mockResolvedValue(session(true));
    await call(socket, 'presence:identify', payload);
    resolver.next.mockResolvedValue(session(false));
    expect(await call(socket, 'presence:identify', { ...payload, authToken: 'tok-upgraded' })).toEqual({ ok: true });
    expect(socket.data.userId).toBe(U);
    expect(await call(socket, 'tournament:register', { tournamentId: 't1' })).toMatchObject({ ok: true });
    expect(registerForTournament).toHaveBeenCalledWith('t1', U);
  });

  it('an account keeps its identity when verification is unavailable', async () => {
    resolver.next.mockResolvedValue(session(false));
    await call(socket, 'presence:identify', payload);
    resolver.next.mockResolvedValue({ kind: 'auth_unavailable', retryAfterMs: 1500, reason: 'rate_limited' });
    expect(await call(socket, 'presence:identify', payload)).toMatchObject({ ok: false, error: 'auth_unavailable' });
    expect(socket.data.userId).toBe(U);
    expect(isOnline(U)).toBe(true);
  });
});
