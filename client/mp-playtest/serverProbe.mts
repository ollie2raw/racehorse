/**
 * TEST-ONLY, READ-ONLY server probe. Preloaded into the playtest game-server process (`node --import`), it shares the
 * server's module instances, so it can report live in-memory state the product does not expose: rooms and seats, the
 * matchmaking tickets, and the disconnect-grace timers. Binds to loopback only and never mutates anything.
 */
import http from 'node:http';

const PORT = Number(process.env.MP_PLAYTEST_PROBE_PORT ?? 0);
if (PORT > 0 && process.env.NODE_ENV !== 'production') {
  const start = async () => {
    const roomsMod = await import('../../server/src/rooms.ts');
    const grace = await import('../../server/src/multiplayer/disconnectGrace.ts');
    const book = await import('../../server/src/matchmaking/ticketBook.ts');
    const snapshot = () => {
      const now = Date.now();
      const rooms = roomsMod.listRoomCodes().map((code: string) => {
        const r = roomsMod.peekRoom(code) as unknown as Record<string, unknown> | undefined;
        const st = (r?.state ?? null) as Record<string, unknown> | null;
        const seats = ((r?.players ?? []) as string[]).map((seat) => ({ seat, graceTimer: grace.getDisconnectGracePhaseForSeat(code, seat) ?? null }));
        return { code, seats, dealt: Boolean(st), phase: st ? String(st.phase ?? st.status ?? '') : null, gameSequence: st ? (st.sequence ?? st.stateSequence ?? null) : null, roomKeys: r ? Object.keys(r).slice(0, 40) : [], graceSeats: grace.listActiveDisconnectGraceSeats(code) };
      });
      const tickets = book.getTicketBook().list().map((t: Record<string, unknown>) => ({ user: String(t.username), state: t.state, room: t.roomCode ?? null, socketGone: Boolean(t.socketGone), msToDeadline: typeof t.deadlineMs === 'number' ? (t.deadlineMs as number) - now : null, ageMs: now - Number(t.stateSinceMs) }));
      return { at: now, rooms, tickets };
    };
    const srv = http.createServer((req, res) => {
      res.setHeader('content-type', 'application/json');
      if (req.url === '/probe') { try { res.end(JSON.stringify(snapshot())); } catch (e) { res.statusCode = 500; res.end(JSON.stringify({ error: String(e) })); } } else { res.statusCode = 404; res.end('{}'); }
    });
    srv.on('error', () => { /* port still held by the previous process during a restart: probe is best-effort */ });
    const bind = (n: number) => { srv.listen(PORT, '127.0.0.1'); srv.once('error', () => { if (n > 0) setTimeout(() => bind(n - 1), 1000); }); };
    bind(15);
  };
  // Wait for the server to finish booting before touching its modules.
  setTimeout(() => { start().catch((e) => console.error('[probe] failed', e)); }, 2000);
}
