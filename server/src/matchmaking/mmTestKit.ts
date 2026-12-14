/**
 * Test-only fakes for the matchmaking socket layer: an `io` whose `sockets.sockets` is a real Map of the connected
 * socket ids (the server now refuses to offer a match to a socket that is not in it), and sockets that carry
 * `connected` and can really "disconnect" (flag off, leave the map, fire the handler).
 */
import { vi } from 'vitest';
import type { Server } from 'socket.io';

export type Emitted = { to: string; event: string; payload: unknown };

export type FakeIo = Server & {
  __sockets: Map<string, unknown>;
  __emitted: Emitted[];
  /** Mark a socket id as connected without a fake socket object (handleMatched-only tests). */
  __connect(...ids: string[]): void;
  __drop(id: string): void;
  __emittedTo(id: string, event: string): unknown[];
};

const bareSocket = (id: string) => ({ id, connected: true, data: {} as Record<string, unknown>, leave: vi.fn() });

export function makeFakeIo(connectedIds: string[] = []): FakeIo {
  const sockets = new Map<string, unknown>();
  const emitted: Emitted[] = [];
  for (const id of connectedIds) sockets.set(id, bareSocket(id));
  const io = {
    sockets: { sockets },
    to: vi.fn((id: string) => ({
      emit: vi.fn((event: string, payload?: unknown) => { emitted.push({ to: id, event, payload }); }),
    })),
    emit: vi.fn(),
    __sockets: sockets,
    __emitted: emitted,
    __connect(...ids: string[]) { for (const id of ids) sockets.set(id, bareSocket(id)); },
    __drop(id: string) { sockets.delete(id); },
    __emittedTo(id: string, event: string) {
      return emitted.filter((e) => e.to === id && e.event === event).map((e) => e.payload);
    },
  };
  return io as unknown as FakeIo;
}

export type FakeSocket = ReturnType<typeof makeFakeSocket>;

export function makeFakeSocket(io: FakeIo, id: string, userId: string | null, username = `p-${id}`) {
  const handlers: Record<string, (...args: unknown[]) => unknown> = {};
  const socket = {
    id,
    connected: true,
    data: userId ? { userId, username } : {},
    on(event: string, handler: (...args: unknown[]) => unknown) { handlers[event] = handler; },
    emit: vi.fn(),
    join: vi.fn(),
    leave: vi.fn(),
    async trigger(event: string, ...args: unknown[]) { return handlers[event]?.(...args); },
    /** A real disconnect: the transport is gone, the server forgets the socket, then the handler runs. */
    async disconnect() {
      socket.connected = false;
      io.__sockets.delete(id);
      await handlers.disconnect?.();
    },
  };
  io.__sockets.set(id, socket);
  return socket;
}

export function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

/** Let already-resolved promise chains run (no timers involved). */
export async function flush(times = 20): Promise<void> {
  for (let i = 0; i < times; i += 1) await Promise.resolve();
}
