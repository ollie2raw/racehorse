/**
 * Load generator worker: simulated players as Socket.IO clients speaking the real room protocol
 * (presence:identify, room:create/join, player:ready, game:start, hand:ready, game:action, room:leave).
 * Legal moves come from the server's own `state:update.legalMoves` (produced by game-core); the policy is
 * "first legal play, else draw, else pass" with randomised think time.
 *
 * Roles: active pairs (play game after game), churn pairs (same, but each player drops and re-joins
 * every 20-60 s), idle sockets (identified, never join a room). Every dropped socket reconnects and re-joins.
 * Writes one JSON result file at the end. Loopback only.
 *
 * env: LT_URL, LT_START (first player index, 1-based), LT_ACTIVE_PAIRS, LT_CHURN_PAIRS, LT_IDLE, LT_END_AT (epoch ms),
 *      LT_OUT (file), LT_THINK_MEAN_MS (default 1800), LT_WIN (30|60), LT_RAMP_MS (spread of start times)
 */
import { randomUUID } from 'node:crypto';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { writeFileSync } from 'node:fs';
import { io, type Socket } from 'socket.io-client';

type Ack = Record<string, unknown> & { ok?: boolean; error?: string };
type Tile = { high: number; low: number };
type Move = { type: string; tile?: Tile; position?: string };
type GState = { playerIds: string[]; currentPlayerIndex: number; handNumber: number; handOver: boolean; gameOver: boolean; sequence: number };
type Update = { you?: string; legalMoves?: Move[]; canDraw?: boolean; state?: GState };

const URL_ = process.env.LT_URL ?? 'http://127.0.0.1:3199';
if (!/^http:\/\/(127\.0\.0\.1|localhost):/.test(URL_)) throw new Error('loadgen refuses non-loopback targets');
const START = Number(process.env.LT_START ?? 1);
const ACTIVE_PAIRS = Number(process.env.LT_ACTIVE_PAIRS ?? 0);
const CHURN_PAIRS = Number(process.env.LT_CHURN_PAIRS ?? 0);
const IDLE = Number(process.env.LT_IDLE ?? 0);
const END_AT = Number(process.env.LT_END_AT ?? Date.now() + 60_000);
const OUT = process.env.LT_OUT ?? 'loadgen-out.json';
const THINK = Number(process.env.LT_THINK_MEAN_MS ?? 1800);
const WIN = Number(process.env.LT_WIN ?? 30);
const RAMP = Number(process.env.LT_RAMP_MS ?? 20_000);
const ACK_TIMEOUT = 20_000;
const EVENTS = process.env.LT_EVENTS === '1';
const ev = (name: string) => { if (EVENTS) m.events.push([Date.now(), name]); };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
// LT_SEED makes the load pattern (which tile, think times, drop timing) repeatable between runs, so S1-off and S1-on see the same load. The server's own
// shuffle is not seeded, so the dealt games still differ; only the players' behaviour is reproducible.
const rand: () => number = (() => {
  const seed = process.env.LT_SEED;
  if (!seed) return Math.random;
  let a = (Number(seed) + (Number(process.env.LT_SHARD ?? 0) * 7919)) >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
})();
const rnd = (a: number, b: number) => a + rand() * (b - a);
const uid = (i: number) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
const stopped = () => Date.now() >= END_AT;

const m = {
  acks: [] as Array<[number, number]>, // [emitted-at epoch ms, latency ms] for game:action acks that returned ok
  ackErrors: {} as Record<string, number>,
  ackTimeouts: 0,
  connects: 0, connectErrors: 0, disconnects: 0, reconnects: 0,
  rejoinOk: 0, rejoinFail: 0, rejoinMs: [] as number[], rejoinOpMs: [] as number[],
  events: [] as Array<[number, string]>,
  identifyMs: [] as number[], createMs: [] as number[], joinMs: [] as number[], startMs: [] as number[],
  gamesStarted: 0, gamesCompleted: 0, gamesAbandoned: 0, handsCompleted: 0,
  setupFail: {} as Record<string, number>,
  identifyFail: {} as Record<string, number>,
  notUpReason: {} as Record<string, number>,
  loopLag: { p50: 0, p99: 0, max: 0 },
  stateUpdates: 0, stateBytes: 0,
  gameDurMs: [] as number[],
};
const bump = (o: Record<string, number>, k: string) => { o[k] = (o[k] ?? 0) + 1; };

function emitAck(s: Socket, ev: string, ...args: unknown[]): Promise<{ ack: Ack | null; ms: number }> {
  return new Promise((resolve) => {
    const t0 = performance.now();
    const timer = setTimeout(() => resolve({ ack: null, ms: performance.now() - t0 }), ACK_TIMEOUT);
    s.emit(ev, ...args, (r: Ack) => { clearTimeout(timer); resolve({ ack: r ?? {}, ms: performance.now() - t0 }); });
  });
}

class Bot {
  socket!: Socket;
  seat: string | null = null;
  latest: Update | null = null;
  roomCode: string | null = null;
  identified = false;
  readySent = new Set<number>();
  actingSeq = -1;
  gameOverResolvers: Array<() => void> = [];
  gameOverSeen = false;
  handSeen = new Set<number>();
  disconnectedAt = 0;
  manualDrop = false;
  idx: number;
  constructor(idx: number, public churn: boolean) { this.idx = idx; }
  get identity() { return { username: `LT${this.idx}`, userId: uid(this.idx), authToken: `syn.${uid(this.idx)}` }; }

  connect(): Promise<boolean> {
    return new Promise((resolve) => {
      const s = io(URL_, { transports: ['websocket'], reconnection: false, autoConnect: false });
      this.socket = s;
      s.on('state:update', (p: Update) => this.onUpdate(p));
      s.on('disconnect', () => { m.disconnects += 1; this.identified = false; this.disconnectedAt = this.disconnectedAt || Date.now(); void this.reconnectLoop(); });
      s.once('connect_error', () => { m.connectErrors += 1; resolve(false); });
      s.once('connect', () => { m.connects += 1; resolve(true); });
      s.connect();
    });
  }
  async identify(): Promise<boolean> {
    const { ack, ms } = await emitAck(this.socket, 'presence:identify', this.identity);
    m.identifyMs.push(ms);
    this.identified = Boolean(ack && ack.ok !== false);
    if (!this.identified) bump(m.identifyFail, ack ? JSON.stringify(ack).slice(0, 80) : 'timeout');
    return this.identified;
  }
  reconnecting = false;
  async reconnectLoop() {
    if (this.reconnecting || stopped()) return;
    this.reconnecting = true;
    const wasManual = this.manualDrop;
    try {
      await sleep(wasManual ? rnd(1000, 5000) : rnd(500, 4000));
      let attempt = 0;
      let opStart = Date.now();
      while (!stopped()) {
        attempt += 1;
        opStart = Date.now();
        this.socket.removeAllListeners();
        this.socket.disconnect();
        if (await this.connect()) {
          m.reconnects += 1;
          if (await this.identify()) {
            if (!this.roomCode) { this.disconnectedAt = 0; break; }
            const { ack } = await emitAck(this.socket, 'room:join', this.roomCode, this.identity);
            if (ack?.ok) {
              m.rejoinOk += 1; m.rejoinMs.push(Date.now() - this.disconnectedAt); m.rejoinOpMs.push(Date.now() - opStart); this.disconnectedAt = 0;
              if (typeof ack.you === 'string') this.seat = ack.you;
              if (ack.state && typeof ack.state === 'object') this.onUpdate({ you: this.seat ?? undefined, state: ack.state as GState, legalMoves: (ack.legalMoves as Move[]) ?? [], canDraw: Boolean(ack.canDraw) });
              break;
            }
            m.rejoinFail += 1;
            bump(m.setupFail, `rejoin:${String(ack?.error ?? 'timeout')}`);
            if (ack?.error) { this.roomCode = null; this.disconnectedAt = 0; break; }
          }
        }
        await sleep(Math.min(8000, 500 * 2 ** Math.min(attempt, 4)) * rnd(0.6, 1.4));
      }
    } finally {
      this.manualDrop = false;
      this.reconnecting = false;
    }
  }
  dropForChurn() {
    if (!this.socket?.connected || this.reconnecting) return;
    this.manualDrop = true;
    this.disconnectedAt = Date.now();
    this.socket.disconnect(); // fires 'disconnect' -> reconnectLoop
  }

  onUpdate(p: Update) {
    m.stateUpdates += 1;
    m.stateBytes += JSON.stringify(p).length;
    this.latest = p;
    if (typeof p.you === 'string' && p.you) this.seat = p.you;
    const s = p.state;
    if (!s) return;
    if (s.gameOver) { if (!this.gameOverSeen) { this.gameOverSeen = true; this.gameOverResolvers.splice(0).forEach((r) => r()); } return; }
    if (s.handOver) {
      if (!this.handSeen.has(s.handNumber)) { this.handSeen.add(s.handNumber); if (this.seat && s.playerIds[0] === this.seat) ev('handover'); }
      if (!this.readySent.has(s.handNumber) && this.roomCode) {
        this.readySent.add(s.handNumber);
        const code = this.roomCode;
        void sleep(rnd(800, 3000)).then(() => emitAck(this.socket, 'hand:ready', code, s.handNumber));
      }
      return;
    }
    if (this.seat && s.playerIds[s.currentPlayerIndex] === this.seat && this.actingSeq !== s.sequence) {
      this.actingSeq = s.sequence;
      void this.act(s.sequence);
    }
  }
  async act(seq: number) {
    const think = Math.min(7000, 700 + -Math.log(1 - rand()) * THINK);
    await sleep(think);
    const cur = this.latest;
    const s = cur?.state;
    if (!s || s.sequence !== seq || s.handOver || s.gameOver || !this.roomCode || !this.socket.connected) { if (s && s.sequence === seq) this.actingSeq = -1; return; }
    const play = (cur.legalMoves ?? []).find((mv) => mv.type === 'play' && mv.tile && mv.position);
    const action = play
      ? { type: 'MOVE', move: { tile: play.tile, position: play.position }, requestId: randomUUID() }
      : cur.canDraw ? { type: 'DRAW', requestId: randomUUID() } : { type: 'PASS', requestId: randomUUID() };
    const t = Date.now();
    const { ack, ms } = await emitAck(this.socket, 'game:action', this.roomCode, action);
    if (!ack) { m.ackTimeouts += 1; this.actingSeq = -1; return; }
    if (ack.ok) { m.acks.push([t, ms]); ev(`move:${action.type}`); }
    else { bump(m.ackErrors, String(ack.error ?? 'unknown')); this.actingSeq = -1; }
  }
  waitGameOver(maxMs: number, stallMs: number): Promise<'over' | 'timeout' | 'stalled'> {
    return new Promise((resolve) => {
      let lastSeq = -2; let lastChange = Date.now();
      const iv = setInterval(() => {
        const sq = this.latest?.state?.sequence ?? -1;
        if (sq !== lastSeq) { lastSeq = sq; lastChange = Date.now(); }
        if (this.gameOverSeen) { clearInterval(iv); resolve('over'); }
        else if (stopped()) { clearInterval(iv); resolve('timeout'); }
        else if (Date.now() - lastChange > stallMs) { clearInterval(iv); resolve('stalled'); }
      }, 500);
      setTimeout(() => { clearInterval(iv); resolve('timeout'); }, maxMs);
    });
  }
  resetForGame() { this.seat = null; this.latest = null; this.readySent.clear(); this.actingSeq = -1; this.gameOverSeen = false; this.handSeen.clear(); }
}

async function churnTimer(b: Bot) {
  while (!stopped()) { await sleep(rnd(20_000, 60_000)); if (b.roomCode) b.dropForChurn(); }
}

async function ensureUp(b: Bot): Promise<boolean> {
  for (let i = 0; i < 6 && !stopped(); i += 1) {
    if (b.socket?.connected && b.identified) return true;
    if (!b.socket?.connected && !b.reconnecting) { if (await b.connect()) await b.identify(); }
    else await sleep(1000);
  }
  return Boolean(b.socket?.connected && b.identified);
}

async function pairLoop(a: Bot, b: Bot) {
  await sleep(rnd(0, RAMP));
  if (!(await a.connect()) || !(await b.connect())) { bump(m.setupFail, 'initial_connect'); }
  await Promise.all([a.identify(), b.identify()]);
  let flip = false;
  while (!stopped()) {
    const [host, guest] = flip ? [b, a] : [a, b];
    flip = !flip;
    if (!(await ensureUp(host)) || !(await ensureUp(guest))) {
      bump(m.setupFail, 'not_up');
      for (const x of [host, guest]) bump(m.notUpReason, `conn=${x.socket?.connected} ident=${x.identified} recon=${x.reconnecting}`);
      await sleep(2000); continue;
    }
    host.resetForGame(); guest.resetForGame();
    const created = await emitAck(host.socket, 'room:create', { ...host.identity, winningScore: WIN, skipPregameDraw: true });
    m.createMs.push(created.ms);
    if (!created.ack?.ok) { bump(m.setupFail, `create:${String(created.ack?.error ?? 'timeout')}`); await sleep(rnd(2000, 5000)); continue; }
    const code = String(created.ack.roomCode);
    host.roomCode = code; guest.roomCode = code;
    if (typeof created.ack.you === 'string') host.seat = created.ack.you;
    const joined = await emitAck(guest.socket, 'room:join', code, guest.identity);
    m.joinMs.push(joined.ms);
    if (!joined.ack?.ok) { bump(m.setupFail, `join:${String(joined.ack?.error ?? 'timeout')}`); host.roomCode = guest.roomCode = null; await sleep(2000); continue; }
    if (typeof joined.ack.you === 'string') guest.seat = joined.ack.you;
    await emitAck(guest.socket, 'player:ready', code);
    const started = await emitAck(host.socket, 'game:start', code);
    m.startMs.push(started.ms);
    if (!started.ack?.ok) { bump(m.setupFail, `start:${String(started.ack?.error ?? 'timeout')}`); host.roomCode = guest.roomCode = null; await sleep(2000); continue; }
    m.gamesStarted += 1;
    ev('gamestart');
    const t0 = Date.now();
    const res = await Promise.race([host.waitGameOver(20 * 60_000, 90_000), guest.waitGameOver(20 * 60_000, 90_000)]);
    ev(`gameend:${res}`);
    if (res === 'over') { m.gamesCompleted += 1; m.gameDurMs.push(Date.now() - t0); m.handsCompleted += host.handSeen.size; } else m.gamesAbandoned += 1;
    const hc = host.roomCode;
    host.roomCode = guest.roomCode = null;
    if (hc) { void emitAck(host.socket, 'room:leave', hc); void emitAck(guest.socket, 'room:leave', hc); }
    await sleep(rnd(1500, 5000));
  }
}

async function idleLoop(b: Bot) {
  await sleep(rnd(0, RAMP));
  if (await b.connect()) await b.identify();
}

let players = 0;
const lagHist = monitorEventLoopDelay({ resolution: 10 });
lagHist.enable();
const dump = () => { m.loopLag = { p50: lagHist.percentile(50) / 1e6 - 10, p99: lagHist.percentile(99) / 1e6 - 10, max: lagHist.max / 1e6 - 10 }; writeFileSync(OUT, JSON.stringify({ players, ...m })); };
process.on('SIGTERM', () => { dump(); process.exit(0); });

async function main() {
  const tasks: Array<Promise<unknown>> = [];
  let i = START;
  for (let p = 0; p < ACTIVE_PAIRS + CHURN_PAIRS; p += 1) {
    const churn = p >= ACTIVE_PAIRS;
    const a = new Bot(i++, churn); const b = new Bot(i++, churn);
    tasks.push(pairLoop(a, b));
    if (churn) { tasks.push(churnTimer(a)); tasks.push(churnTimer(b)); }
  }
  const idleBots: Bot[] = [];
  for (let k = 0; k < IDLE; k += 1) { const b = new Bot(i++, false); idleBots.push(b); tasks.push(idleLoop(b)); }
  players = i - START;
  await sleep(Math.max(0, END_AT - Date.now()));
  await Promise.race([Promise.allSettled(tasks), sleep(8000)]);
  dump();
  process.exit(0);
}
void main();
