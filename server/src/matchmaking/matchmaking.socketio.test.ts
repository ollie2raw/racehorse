/**
 * Real socket.io server + real socket.io-client over loopback: the cancel / recover / half-open journeys that the fake
 * socket tests model. Only Supabase (rating read, match rows) and the block lookup are stubbed. Identity is the
 * handshake `auth.userId`, treated as a verified account.
 */
import { createServer, type Server as HttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Server } from 'socket.io';
import { io as connect, type Socket as ClientSocket } from 'socket.io-client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as rooms from '../rooms';

vi.mock('../supabaseUtils', async () => {
  const actual = await vi.importActual<typeof import('../supabaseUtils')>('../supabaseUtils');
  return {
    ...actual,
    supabaseFetch: vi.fn(async (path: string) => (path.startsWith('/rest/v1/profiles') ? [{ glicko_rating: 1500 }] : undefined)),
  };
});
vi.mock('../moderation/blockStore', async () => {
  const actual = await vi.importActual<typeof import('../moderation/blockStore')>('../moderation/blockStore');
  return { ...actual, listBlockCounterpartiesOrNull: vi.fn(async () => new Set<string>()) };
});
vi.mock('./persistence', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./persistence')>();
  return { ...actual, recordMatchStart: vi.fn(async ({ roomCode }: { roomCode: string }) => ({ id: `mm-${roomCode}`, roomCode })) };
});

const { registerMatchmakingHandlers, resetMatchmakingRuntimeForTests, getMatchmakingQueueServiceForTests } =
  await import('./index');
const { getTicketBook, endTicketsForStartedRoom } = await import('./ticketBook');

const UA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const UB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const UC = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

type TestClient = ClientSocket & { log: Array<{ ev: string; args: any[] }> };
let httpServer: HttpServer;
let ioServer: Server;
let port: number;
const clients: TestClient[] = [];

async function waitFor(cond: () => boolean, what: string, ms = 4000): Promise<void> {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 5));
  }
}
const settle = () => new Promise((r) => setTimeout(r, 120));

async function client(userId: string): Promise<TestClient> {
  const c = connect(`http://127.0.0.1:${port}`, {
    transports: ['websocket'], forceNew: true, reconnection: false, auth: { userId },
  }) as TestClient;
  c.log = [];
  c.onAny((ev, ...args) => c.log.push({ ev, args }));
  clients.push(c);
  await new Promise<void>((res, rej) => { c.once('connect', () => res()); c.once('connect_error', rej); });
  return c;
}
const ack = (s: ClientSocket, ev: string, payload: unknown = {}) => new Promise<any>((resolve) => s.emit(ev, payload, resolve));
const got = (c: TestClient, ev: string) => c.log.filter((l) => l.ev === ev).map((l) => l.args[0]);

beforeEach(async () => {
  rooms.resetRoomRuntimeForTests();
  resetMatchmakingRuntimeForTests();
  httpServer = createServer();
  ioServer = new Server(httpServer, { transports: ['websocket'], pingInterval: 60_000, pingTimeout: 60_000 });
  ioServer.use((socket, next) => {
    const userId = socket.handshake.auth?.userId;
    if (typeof userId === 'string') { socket.data.userId = userId; socket.data.username = `u-${userId.slice(0, 4)}`; }
    next();
  });
  ioServer.on('connection', (socket) => registerMatchmakingHandlers(ioServer, socket, vi.fn()));
  await new Promise<void>((res) => httpServer.listen(0, '127.0.0.1', res));
  port = (httpServer.address() as AddressInfo).port;
});

afterEach(async () => {
  for (const c of clients.splice(0)) c.close();
  resetMatchmakingRuntimeForTests();
  await new Promise<void>((res) => { ioServer.close(() => res()); });
  rooms.resetRoomRuntimeForTests();
});

describe('quick match over real sockets', () => {
  it('A cancels before the pair forms: B is never matched with A (only with a later C)', async () => {
    const a = await client(UA);
    const b = await client(UB);
    expect((await ack(a, 'queue:join')).ok).toBe(true);
    expect(await ack(a, 'queue:leave')).toMatchObject({ ok: true });
    expect((await ack(b, 'queue:join')).ok).toBe(true);
    await settle();
    expect(got(a, 'queue:matched')).toEqual([]);
    expect(got(b, 'queue:matched')).toEqual([]);
    expect(getMatchmakingQueueServiceForTests()!.list().map((p) => p.userId)).toEqual([UB]);
    const c = await client(UC);
    await ack(c, 'queue:join');
    await waitFor(() => got(b, 'queue:matched').length === 1 && got(c, 'queue:matched').length === 1, 'B and C matched');
    expect(got(b, 'queue:matched')[0].opponent.userId).toBe(UC);
    expect(got(a, 'queue:matched')).toEqual([]);
  });

  it('offered, A drops and comes back on a NEW socket with the same identity: offer re-sent, match proceeds', async () => {
    const a1 = await client(UA);
    const b = await client(UB);
    await ack(a1, 'queue:join');
    await ack(b, 'queue:join');
    await waitFor(() => got(a1, 'queue:matched').length === 1 && got(b, 'queue:matched').length === 1, 'offers');
    const code = got(a1, 'queue:matched')[0].roomCode as string;
    a1.close();
    await waitFor(() => getTicketBook().get(UA)?.socketGone === true, 'server noticing the drop');
    const a2 = await client(UA);
    const r = await ack(a2, 'queue:join');
    expect(r).toMatchObject({ ok: true, recovered: true });
    await waitFor(() => got(a2, 'queue:matched').length === 1, 're-sent offer');
    expect(got(a2, 'queue:matched')[0].roomCode).toBe(code);
    expect(getTicketBook().get(UA)).toMatchObject({ state: 'offered', socketGone: false });
    expect(getMatchmakingQueueServiceForTests()!.size()).toBe(0);
    expect(got(b, 'queue:offer_cancelled')).toEqual([]);
    // The match proceeds: the room deals and both tickets end as started.
    rooms.peekRoom(code)!.state = { gameOver: false } as never;
    endTicketsForStartedRoom(code);
    expect(getTicketBook().size()).toBe(0);
  });

  it('half-open: the server lost the old socket without a disconnect event; re-search on a new socket is not already_queued', async () => {
    const a1 = await client(UA);
    expect((await ack(a1, 'queue:join')).ok).toBe(true);
    const oldId = a1.id as string;
    ioServer.sockets.sockets.delete(oldId); // forced removal; its 'disconnect' handler never runs
    const a2 = await client(UA);
    const r = await ack(a2, 'queue:join');
    expect(r.ok).toBe(true);
    expect(r.error).toBeUndefined();
    const q = getMatchmakingQueueServiceForTests()!.list();
    expect(q.map((p) => p.socketId)).toEqual([a2.id]);
    expect(getTicketBook().size()).toBe(1);
  });
});
