/**
 * QUICK MATCH load (local stack only, loopback). N searchers connect, identify (synthetic accounts with seeded ratings) and join the RANKED queue
 * (`queue:join`) with staggered or bursty arrival. They get paired by the server's own pairing loop (rating windows, 2 s tick plus one immediate tick
 * per join), accept the offer by joining the matched room, then hold the seat for a moment and leave. By DEFAULT the harness does not play (quick-match rooms open with a pre-game draw and move traffic is then unmeasured). With --play-moves each seat plays the game through the real room protocol instead: it picks a tile in the pre-game draw (`game:pregame_draw_pick`, as the client does), then on its turn sends `game:action` (MOVE / DRAW / PASS, a random legal choice from the `legalMoves` / `canDraw` the server sends in `state:update`), and `hand:ready` between hands, until the game ends or --play-seconds passes. Searchers who wait too
 * long GIVE UP, the way a player who accepts "Play Fritz instead" does: that offer plays locally and sends the server only `queue:leave`
 * (docs/quick-match-fritz-backfill-design.md). The harness uses the same clock as that design: give up at 8 s if (almost) nobody else is searching,
 * otherwise at 20 s. The server's own 90 s `queue:timeout` still applies to anyone who does not give up (use --giveup-s 0).
 *
 * Measured: pairing wait p50/p95/p99 (queue:join emit to queue:matched), unpaired rate (gave up / server timeout / never resolved), queue depth over
 * time (a monitor socket polls `queue:online` every second), join/leave/room-join latency, server CPU and event-loop lag during the queue phase
 * against an idle baseline, background CPU, and the cost of one pairing pass at several queue depths (the harness times the server's real
 * `findPairs` in-process; every `queue:join` triggers one such pass).
 *
 * Needs the stack built with LT_FULL_SCHEMA=1 (profiles, matchmaking_matches) and `. <stack>/env.sh` sourced. Run from server/:
 *
 *   node --import tsx scripts/loadtest/quickMatchLoad.ts --players 40 --ramp-seconds 20 --out $LT_STACK_DIR/runs/qm40
 *   node --import tsx scripts/loadtest/quickMatchLoad.ts --players 400 --ramp-seconds 60 --arrival bursty --bursts 4 --rating-sd 300 --out $LT_STACK_DIR/runs/qm400
 *   node --import tsx scripts/loadtest/printLaunchResult.ts $LT_STACK_DIR/runs/qm400/quick-match-400.json
 *
 * Flags: --players N (40) ; --ramp-seconds S (arrival spread, 30) ; --arrival uniform|poisson|bursty (uniform) ; --bursts B (4) ;
 * --rating-sd R (profile rating spread around 1500, default 150; larger = sparser queue = longer waits and deeper queue) ;
 * --giveup-alone-s (8) ; --giveup-s (20; 0 = never give up, the server's 90 s timeout applies) ; --hold-ms (2000, seat held after a match before room:leave) ;
 * --timeout-ms (ack timeout, 20000) ; --max-seconds (hard stop, ramp + 150) ;
 * --baseline-seconds (idle CPU baseline before arrivals, 8) ; --s1 0|1 (LIVE_SESSION_LOG_ENTRIES, 1) ; --seed N ; --max-error-pct (1) ; --max-p99-ms (wait p99 breaking rule, 45000) ;
 * --play-moves (off) ; --play-seconds (90, per seat, from the room join) ; --move-pause-ms-min / --move-pause-ms-max (1000 / 4000, think time before each action and each draw pick; 0 allowed).
 * With --play-moves the result gains a `play` section: games finished, moves/draws/passes sent, actions rejected by error, per-action ack latency (OpBook `game_action`, `pregame_pick` is fire-and-forget and only counted),
 * and server CPU and event-loop lag over the play phase (first seat starting to play until the last one stopping).
 * --out DIR.
 */
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { io, type Socket } from 'socket.io-client';
import { findPairs } from '../../src/matchmaking/pairing';
import type { QueuedPlayer } from '../../src/matchmaking/types';
import {
  BASE, OpBook, Sampler, ServerUnderTest, arg, diskFreeGiB, ensureUsers, fmt, gw, loadavg, machineInfo, mean, num, pct, preflight, psAll, psql, seeded, sleep,
  summariseSamples, token, uid, writeResult,
} from './launchCommon';

const PLAYERS = num('players', 40);
const RAMP_S = num('ramp-seconds', 30);
const ARRIVAL = arg('arrival', 'uniform');
const BURSTS = num('bursts', 4);
const RATING_SD = num('rating-sd', 150);
const GIVEUP_ALONE_S = num('giveup-alone-s', 8);
const GIVEUP_S = num('giveup-s', 20);
const HOLD_MS = num('hold-ms', 2000);
const ACK_TIMEOUT = num('timeout-ms', 20_000);
const PLAY = process.argv.includes('--play-moves');
const PLAY_S = num('play-seconds', 90);
const PAUSE_MIN = num('move-pause-ms-min', 1000);
const PAUSE_MAX = Math.max(PAUSE_MIN, num('move-pause-ms-max', 4000));
const MAX_S = num('max-seconds', RAMP_S + 150 + (PLAY ? PLAY_S : 0));
const BASELINE_S = num('baseline-seconds', 8);
const S1 = arg('s1', '1') === '1';
const SEED = num('seed', 1);
const MAX_ERR_PCT = num('max-error-pct', 1);
const MAX_WAIT_P99 = num('max-p99-ms', 45_000);
const OUT = resolve(arg('out', '.'));
const rand = seeded(SEED);

type Ack = Record<string, any> & { ok?: boolean; error?: string };
const book = new OpBook();
const waits: number[] = [];
const gaveUpAfter: number[] = [];
const outcomes: Record<string, number> = {};
const bump = (o: Record<string, number>, k: string) => { o[k] = (o[k] ?? 0) + 1; };
const extra = { connects: 0, connectErrors: 0, disconnects: 0, identifyFail: {} as Record<string, number>, joinFail: {} as Record<string, number>, offersSeen: 0, roomJoinFail: {} as Record<string, number>, stateUpdates: 0, gamesWithState: 0, offerCancelled: 0, matchAbandoned: 0, leaveOffered: 0 };
let resolved = 0;
let lastQueued = 0;
const arrivals: number[] = [];
const play = { seatsPlaying: 0, active: 0, from: 0, to: 0, gamesFinished: 0, seatsGameOver: 0, seatsTimedOut: 0, picksSent: 0, movesSent: 0, drawsSent: 0, passesSent: 0, handReadySent: 0, rejected: {} as Record<string, number>, ackTimeouts: 0 };
const pause = () => PAUSE_MIN + rand() * (PAUSE_MAX - PAUSE_MIN);
type PTile = { high: number; low: number };
type PMove = { type: string; tile?: PTile; position?: string };
type PUpdate = { you?: string; legalMoves?: PMove[]; canDraw?: boolean; preGameDraw?: { phase: string; tiles: Array<{ id: string; revealed: boolean; outOfPlay: boolean }>; currentRound?: { you: unknown } } | null; state?: { playerIds: string[]; currentPlayerIndex: number; handNumber: number; handOver: boolean; gameOver: boolean; sequence: number } };

function emitAck(s: Socket, ev: string, op: string, ...a: unknown[]): Promise<Ack | null> {
  return new Promise((resolveAck) => {
    const t0 = performance.now();
    const timer = setTimeout(() => { book.record(op, performance.now() - t0, 'timeout'); resolveAck(null); }, ACK_TIMEOUT);
    s.emit(ev, ...a, (r: Ack) => {
      clearTimeout(timer);
      const ms = performance.now() - t0;
      if (r && r.ok === false && r.error !== 'offered') book.record(op, ms, `ack_${String(r.error ?? 'false')}`); else book.record(op, ms);
      resolveAck(r ?? {});
    });
  });
}

function arrivalOffsets(): number[] {
  const out: number[] = [];
  const span = RAMP_S * 1000;
  if (ARRIVAL === 'poisson') {
    let t = 0; const mean = span / Math.max(1, PLAYERS);
    for (let i = 0; i < PLAYERS; i += 1) { t += -Math.log(1 - rand()) * mean; out.push(t); }
  } else if (ARRIVAL === 'bursty') {
    // B burst centres evenly across the ramp; each player joins within about +-1.5 s of one (the "everyone opens the app at 6 pm" shape)
    for (let i = 0; i < PLAYERS; i += 1) {
      const c = (Math.floor(rand() * BURSTS) + 0.5) * (span / BURSTS);
      out.push(Math.max(0, c + (rand() + rand() + rand() - 1.5) * 1000));
    }
  } else {
    for (let i = 0; i < PLAYERS; i += 1) out.push(rand() * span);
  }
  return out;
}

async function searcher(idx: number, offsetMs: number, runEnd: () => boolean): Promise<void> {
  await sleep(offsetMs);
  if (runEnd()) return;
  arrivals.push(Date.now());
  const identity = { username: `LT${idx}`, userId: uid(idx), authToken: token(idx) };
  const s = io(BASE, { transports: ['websocket'], reconnection: false, autoConnect: false });
  let outcome: string | null = null;
  const finish = (o: string) => { if (outcome) return; outcome = o; bump(outcomes, o); resolved += 1; };
  const connected = await new Promise<boolean>((res) => {
    s.once('connect_error', () => { extra.connectErrors += 1; res(false); });
    s.once('connect', () => { extra.connects += 1; res(true); });
    s.connect();
  });
  if (!connected) { finish('connect_failed'); return; }
  s.on('disconnect', () => { extra.disconnects += 1; if (!outcome) finish('disconnected'); });
  const idAck = await emitAck(s, 'presence:identify', 'identify', identity);
  if (!idAck || idAck.ok === false) { bump(extra.identifyFail, idAck ? JSON.stringify(idAck).slice(0, 60) : 'timeout'); finish('identify_failed'); s.close(); return; }

  let joinedAt = 0;
  let matchedRoom: string | null = null;
  let giveUpTimers: NodeJS.Timeout[] = [];
  let leaving = false;
  const clearTimers = () => { giveUpTimers.forEach(clearTimeout); giveUpTimers = []; };

  // --- play-moves: the seat's view of the room, driven only by what the server sends ---
  let seat: string | null = null;
  let latest: PUpdate | null = null;
  let over = false;
  let actingSeq = -2;
  let pickSig = '';
  const readySent = new Set<number>();
  let playRoom: string | null = null;
  const onPlayUpdate = (p: PUpdate) => {
    if (!PLAY || !playRoom || over) return;
    latest = p;
    if (typeof p.you === 'string' && p.you) seat = p.you;
    const d = p.preGameDraw;
    if (d && d.phase !== 'done') {
      // the pre-game draw: each seat picks one face-down tile; a tie clears the picks and both pick again
      if ((d.phase === 'pick-player' || d.phase === 'pick-opponent') && d.currentRound && !d.currentRound.you) {
        const free = d.tiles.filter((t) => !t.revealed && !t.outOfPlay);
        const sig = `${d.tiles.filter((t) => t.outOfPlay).length}`;
        if (free.length && sig !== pickSig) {
          pickSig = sig;
          const slot = free[Math.floor(rand() * free.length)]!.id;
          const room = playRoom;
          void sleep(pause()).then(() => { if (!over && room) { play.picksSent += 1; s.emit('game:pregame_draw_pick', { slotId: slot }); } });
        }
      }
      return;
    }
    const st = p.state;
    if (!st) return;
    if (st.gameOver) { over = true; play.seatsGameOver += 1; return; }
    if (st.handOver) {
      if (!readySent.has(st.handNumber)) {
        readySent.add(st.handNumber);
        const room = playRoom;
        void sleep(pause()).then(async () => { if (over || !room) return; play.handReadySent += 1; await emitAck(s, 'hand:ready', 'hand_ready', room, st.handNumber); });
      }
      return;
    }
    if (seat && st.playerIds[st.currentPlayerIndex] === seat && actingSeq !== st.sequence) {
      actingSeq = st.sequence;
      void (async () => {
        await sleep(pause());
        const cur = latest;
        const now = cur?.state;
        if (over || !playRoom || !now || now.sequence !== st.sequence || now.handOver || now.gameOver) { if (now && now.sequence === st.sequence) actingSeq = -2; return; }
        const plays = (cur!.legalMoves ?? []).filter((m) => m.type === 'play' && m.tile && m.position);
        let action: Record<string, unknown>;
        if (plays.length) { const m = plays[Math.floor(rand() * plays.length)]!; action = { type: 'MOVE', move: { tile: m.tile, position: m.position }, requestId: randomUUID() }; play.movesSent += 1; }
        else if (cur!.canDraw) { action = { type: 'DRAW', requestId: randomUUID() }; play.drawsSent += 1; }
        else { action = { type: 'PASS', requestId: randomUUID() }; play.passesSent += 1; }
        const r = await emitAck(s, 'game:action', 'game_action', playRoom, action);
        if (!r) { play.ackTimeouts += 1; actingSeq = -2; }
        else if (!r.ok) { bump(play.rejected, String(r.error ?? 'unknown')); actingSeq = -2; }
      })();
    }
  };
  const runPlay = async () => {
    playRoom = matchedRoom;
    play.seatsPlaying += 1; play.active += 1;
    if (!play.from) play.from = Date.now();
    const end = Date.now() + PLAY_S * 1000;
    while (!over && Date.now() < end && s.connected && !runEnd()) await sleep(250);
    if (!over) play.seatsTimedOut += 1;
    play.to = Date.now(); play.active -= 1;
    playRoom = null;
  };

  const afterMatch = async (code: string) => {
    const ack = await emitAck(s, 'room:join', 'room_join', code, identity);
    if (!ack?.ok) { bump(extra.roomJoinFail, String(ack?.error ?? 'timeout')); return; }
    if (PLAY) {
      if (ack.you && typeof ack.you === 'string') seat = ack.you;
      if (ack.state || ack.preGameDraw) onPlayUpdate({ you: seat ?? undefined, state: ack.state, legalMoves: ack.legalMoves, canDraw: Boolean(ack.canDraw), preGameDraw: ack.preGameDraw } as PUpdate);
      await runPlay();
    }
    await sleep(HOLD_MS);
    void emitAck(s, 'room:leave', 'room_leave', code);
    await sleep(300);
    s.close();
  };

  // state:update arrives once both players are seated (the room is dealt, starting in its pre-game draw); only counted, never answered (see the header)
  s.on('state:update', (p: PUpdate) => { extra.stateUpdates += 1; onPlayUpdate(p); });
  s.on('queue:matched', (p: { roomCode?: string }) => {
    extra.offersSeen += 1;
    if (outcome === 'backfilled' || !p?.roomCode) return;
    clearTimers();
    if (!outcome) { waits.push(Date.now() - joinedAt); finish('paired'); }
    matchedRoom = p.roomCode;
    playRoom = PLAY ? p.roomCode : null;
    void afterMatch(p.roomCode);
  });
  s.on('queue:timeout', () => { clearTimers(); finish('server_timeout'); s.close(); });
  s.on('queue:ended', (p: { reason?: string }) => { clearTimers(); finish(`ended_${p?.reason ?? 'unknown'}`); });
  s.on('queue:offer_cancelled', () => { extra.offerCancelled += 1; });
  s.on('room:match_abandoned', () => { extra.matchAbandoned += 1; });

  joinedAt = Date.now();
  const jr = await emitAck(s, 'queue:join', 'queue_join', { userId: identity.userId, username: identity.username, searchId: randomUUID() });
  if (!jr?.ok) { bump(extra.joinFail, String(jr?.error ?? 'timeout')); finish('join_failed'); s.close(); return; }
  if (matchedRoom || outcome) return;
  const giveUp = async () => {
    if (outcome || leaving || matchedRoom) return;
    leaving = true;
    const r = await emitAck(s, 'queue:leave', 'queue_leave', {});
    if (r?.error === 'offered') { extra.leaveOffered += 1; leaving = false; return; } // an offer exists: take the match, as the design says
    // `ok:false` with no error means no ticket (already matched or ended): then the matched/ended event decides; otherwise the player plays Fritz locally
    if (r?.ok && !outcome) { gaveUpAfter.push(Date.now() - joinedAt); finish('backfilled'); s.close(); }
    else leaving = false;
  };
  if (GIVEUP_S > 0) {
    giveUpTimers.push(setTimeout(() => { if (lastQueued <= 1) void giveUp(); }, GIVEUP_ALONE_S * 1000));
    giveUpTimers.push(setTimeout(() => { void giveUp(); }, GIVEUP_S * 1000));
  }
  // resolved by events; a hard stop closes everything in main()
  await new Promise<void>((res) => { const iv = setInterval(() => { if (runEnd()) { clearInterval(iv); res(); } }, 500); });
  clearTimers();
  if (!outcome) { finish('unresolved'); }
  s.close();
}

/** Time one pairing pass (the server's real findPairs) over `depth` players nobody can pair with each other, the worst case for a single pass. */
function pairingPassCost(depth: number): { depth: number; ms: number } {
  const now = Date.now();
  const r = seeded(7);
  // ratings 1000 apart so no pair forms: every candidate is examined and rejected, which is what a deep, sparse queue costs
  const players: QueuedPlayer[] = Array.from({ length: depth }, (_, i) => ({ socketId: `s${i}`, userId: `u${i}`, username: `u${i}`, rating: i * 1000 + Math.floor(r() * 10), isSim: false, joinedAtMs: now - Math.floor(r() * 5000) } as QueuedPlayer));
  const t0 = performance.now();
  for (let k = 0; k < 3; k += 1) findPairs(players, now);
  return { depth, ms: (performance.now() - t0) / 3 };
}

async function main() {
  const diskStart = preflight(PLAYERS, OUT);
  console.log(`quickMatchLoad: ${PLAYERS} searchers, ${ARRIVAL} arrival over ${RAMP_S}s, rating sd ${RATING_SD}, give up ${GIVEUP_S > 0 ? `${GIVEUP_ALONE_S}s alone / ${GIVEUP_S}s` : 'never (server 90s timeout)'}, out ${OUT}`);
  await ensureUsers(PLAYERS, RATING_SD, SEED);
  psql(`truncate matchmaking_matches, room_live_session_entries, room_live_session_generations, room_live_sessions, room_command_receipts, mp_authority_events, matches, room_match_logs, game_records restart identity cascade`);
  psql(`select pg_stat_statements_reset()`);
  await gw('/__stats/reset');
  const server = new ServerUnderTest(OUT, `qm-${PLAYERS}`, { ...(S1 ? { LIVE_SESSION_LOG_ENTRIES: 'true' } : {}) });
  const sampler = new Sampler(() => server.proc?.pid, () => []);
  const bgStart = loadavg();
  const bootMs = await server.start();
  await sleep(3000);
  const idleRssKb = psAll().find((p) => p.pid === server.proc!.pid)?.rssKb ?? 0;
  try {
    // monitor socket: polls queue:online each second (queue depth + sockets online); also what searchers consult for the "alone" give-up rule
    const mon = io(BASE, { transports: ['websocket'], reconnection: false });
    await new Promise<void>((res, rej) => { mon.once('connect', () => res()); mon.once('connect_error', rej); });
    const depth: Array<{ t: number; queued: number; online: number }> = [];
    let monStop = false;
    const runStart0 = Date.now();
    void (async () => {
      while (!monStop) {
        const r = await new Promise<Ack | null>((res) => { const tm = setTimeout(() => res(null), 3000); mon.emit('queue:online', {}, (a: Ack) => { clearTimeout(tm); res(a); }); });
        if (r?.ok) { lastQueued = Number(r.queued ?? 0); depth.push({ t: Date.now() - runStart0, queued: lastQueued, online: Number(r.online ?? 0) }); }
        await sleep(1000);
      }
    })();
    // idle baseline (monitor socket only): what the server costs with nobody searching
    const baseFrom = Date.now();
    for (let i = 0; i < Math.max(1, Math.round(BASELINE_S / 2)); i += 1) { await sleep(2000); sampler.tick(); }
    const baseTo = Date.now();
    await gw('/__stats/reset');
    psql(`select pg_stat_statements_reset()`);
    const lsn0 = psql(`select pg_current_wal_lsn()`);
    const db0 = psql(`select xact_commit, tup_inserted, tup_updated, tup_deleted from pg_stat_database where datname='racehorse_cap'`).split('\t').map(Number);

    const runStart = Date.now();
    const deadline = runStart + MAX_S * 1000;
    let ended = false;
    const offsets = arrivalOffsets();
    const tasks = offsets.map((o, i) => searcher(i + 1, o, () => ended || Date.now() > deadline));
    const series: Array<{ t: number; arrived: number; resolved: number; paired: number; queued: number; serverCpu: number; rssMiB: number }> = [];
    let allDone = false;
    void Promise.all(tasks).then(() => { allDone = true; });
    while (Date.now() < deadline) {
      await sleep(2000);
      const s = sampler.tick();
      series.push({ t: Date.now() - runStart, arrived: arrivals.length, resolved, paired: outcomes.paired ?? 0, queued: lastQueued, serverCpu: +s.server.toFixed(1), rssMiB: +(s.serverRssKb / 1024).toFixed(0) });
      // all searchers have an outcome and the matched ones have left their rooms
      if (arrivals.length >= PLAYERS && resolved >= PLAYERS && Date.now() - runStart > RAMP_S * 1000 && play.active === 0) { await sleep(HOLD_MS + 1500); break; }
    }
    ended = true;
    monStop = true;
    await Promise.race([Promise.allSettled(tasks), sleep(6000)]);
    void allDone;
    const runEnd = Date.now();
    mon.close();
    const lsn1 = psql(`select pg_current_wal_lsn()`);
    const walBytes = Number(psql(`select pg_wal_lsn_diff('${lsn1}','${lsn0}')`));
    const db1 = psql(`select xact_commit, tup_inserted, tup_updated, tup_deleted from pg_stat_database where datname='racehorse_cap'`).split('\t').map(Number);
    const gwStats = await gw('/__stats');
    const matchRows = psql(`select count(*) from matchmaking_matches`);
    const bgEnd = loadavg();
    const topBg = sampler.topBackground();
    const lag = server.report(runStart, runEnd);
    const procs = summariseSamples(sampler.samples, runStart, runEnd, idleRssKb);
    const idleProcs = summariseSamples(sampler.samples, baseFrom, baseTo, idleRssKb);
    const ops = book.summary();
    const total = Object.values(ops).reduce((s, o) => s + o.n, 0);
    const errs = Object.values(ops).reduce((s, o) => s + (o.n - o.ok), 0);
    const paired = outcomes.paired ?? 0;
    const unpaired = PLAYERS - paired;
    const depthVals = depth.filter((d) => d.t >= baseTo - runStart0).map((d) => d.queued);
    const reasons: string[] = [];
    const errPct = total ? (100 * errs) / total : 0;
    if (errPct > MAX_ERR_PCT) reasons.push(`request/ack error rate ${errPct.toFixed(2)}% > ${MAX_ERR_PCT}%`);
    const waitP99 = pct(waits, 99);
    if (waitP99 !== null && waitP99 > MAX_WAIT_P99) reasons.push(`pairing wait p99 ${waitP99.toFixed(0)} ms > ${MAX_WAIT_P99} ms`);
    if ((outcomes.unresolved ?? 0) + (outcomes.connect_failed ?? 0) + (outcomes.identify_failed ?? 0) + (outcomes.join_failed ?? 0) > 0) reasons.push('some searchers never got an outcome or could not join (see outcomes)');
    if (lag.lagP99MsWorstWindow > 500) reasons.push(`event loop lag worst-window p99 ${lag.lagP99MsWorstWindow.toFixed(0)} ms > 500 ms`);
    const result = {
      kind: 'quick-match', at: new Date().toISOString(), machine: machineInfo(),
      config: { players: PLAYERS, rampSeconds: RAMP_S, arrival: ARRIVAL, bursts: BURSTS, ratingSd: RATING_SD, giveUpAloneS: GIVEUP_ALONE_S, giveUpS: GIVEUP_S, holdMs: HOLD_MS, playMoves: PLAY, playSeconds: PLAY_S, movePauseMsMin: PAUSE_MIN, movePauseMsMax: PAUSE_MAX, s1: S1, seed: SEED, maxErrPct: MAX_ERR_PCT, maxWaitP99Ms: MAX_WAIT_P99 },
      bootMs, diskFreeGiBStart: diskStart, diskFreeGiBEnd: diskFreeGiB(), bgStart, bgEnd, topBackgroundAtEnd: topBg, wallSeconds: (runEnd - runStart) / 1000,
      outcomes, pairedPct: (100 * paired) / PLAYERS, unpairedPct: (100 * unpaired) / PLAYERS,
      wait: { n: waits.length, p50: pct(waits, 50), p95: pct(waits, 95), p99: pct(waits, 99), max: pct(waits, 100), mean: mean(waits) },
      gaveUpAfterMs: { n: gaveUpAfter.length, p50: pct(gaveUpAfter, 50), max: pct(gaveUpAfter, 100) },
      queueDepth: { max: Math.max(0, ...depthVals), mean: mean(depthVals), p95: pct(depthVals, 95), series: depth },
      matchmakingMatchRows: Number(matchRows), extra,
      requests: { total, errors: errs, errorPct: errPct, byKind: book.errorsByKind() },
      ops, server: lag, procs,
      play: PLAY ? {
        ...play, gamesFinished: Math.floor(play.seatsGameOver / 2), playSeconds: play.from ? ((play.to || runEnd) - play.from) / 1000 : 0,
        ackMs: ops.game_action ?? null, handReadyAckMs: ops.hand_ready ?? null,
        rejectedTotal: Object.values(play.rejected).reduce((a, b) => a + b, 0),
        server: play.from ? server.report(play.from, play.to || runEnd) : null,
        procs: play.from ? summariseSamples(sampler.samples, play.from, play.to || runEnd, idleRssKb) : null,
      } : null, idleBaseline: idleProcs,
      pairingLoop: {
        note: 'tick interval 2000 ms plus one immediate pass per queue:join; cost per pass is findPairs() on a queue of that depth where nobody can pair (worst case), timed in this process',
        passCostMs: [10, 50, 100, 200, 400, 800, 1600].map(pairingPassCost),
        serverCpuPctDuringMinusIdle: procs.serverCpuPctMean - idleProcs.serverCpuPctMean,
        serverCpuPctPerQueuedPlayerMean: mean(depthVals) > 0 ? procs.serverCpuPctMean / mean(depthVals) : null,
      },
      db: { walBytes, xactCommit: db1[0]! - db0[0]!, tupInserted: db1[1]! - db0[1]!, tupUpdated: db1[2]! - db0[2]!, tupDeleted: db1[3]! - db0[3]! },
      gateway: gwStats, breaking: { isBreaking: reasons.length > 0, reasons },
      series, cpuSeries: sampler.samples.map((s) => ({ t: s.t - runStart, server: +s.server.toFixed(1), rssMiB: +(s.serverRssKb / 1024).toFixed(0), pg: +s.pg.toFixed(1), pgrst: +s.pgrst.toFixed(1), gw: +s.gw.toFixed(1), bg: +s.bg.toFixed(1) })),
    };
    const file = writeResult(OUT, `quick-match-${PLAYERS}.json`, result);
    const { printQuickMatch } = await import('./printLaunchResult');
    printQuickMatch(result as any);
    console.log(`result: ${file}`);
  } finally {
    await server.stop();
  }
}
void fmt;
main().then(() => process.exit(0)).catch((e) => { console.error(`quickMatchLoad failed: ${(e as Error)?.stack ?? e}`); process.exit(1); });
