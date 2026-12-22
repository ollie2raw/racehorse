/**
 * Daily Fritz LAUNCH-DAY SPIKE (local stack only, loopback). N players start today's Daily Fritz at about the same time; each one runs the real
 * VERIFIED write path over HTTP against the real server: GET /today, POST /start, then for every hand POST /next-hand (or /record-game on the
 * game's last hand) with that hand's transcript, then POST /complete, then GET /leaderboard/<date>.
 *
 * How valid evidence is made without touching server or verifier code: the day's set is the same for everyone, so ONE valid 3-game run
 * (transcripts) is played ONCE with the repository's own protocol driver (server/src/testing/dailyFritzTranscriptDriver.ts: the real game-core
 * engine and the official Fritz policy), against the real deals of the day's run. Every synthetic user then replays that run with its own
 * attempt id. The server verifies every hand for every user for real (the verifier re-derives Fritz's moves and checks the state digests).
 * The first synthetic user (a PILOT, not counted) plays the run first; if the server does not accept it the harness stops and says why.
 *
 * Needs the stack built with LT_FULL_SCHEMA=1 (see docs/CAPACITY_2026-12.md section 12), and `. <stack>/env.sh` sourced in the shell.
 *
 *   # run from server/ ; one result file per run:  <out>/df-spike-<players>.json
 *   node --import tsx scripts/loadtest/dfSpike.ts --players 40 --ramp-seconds 10 --out $LT_STACK_DIR/runs/df40
 *   node --import tsx scripts/loadtest/dfSpike.ts --players 400 --ramp-seconds 10 --think-ms 500 --out $LT_STACK_DIR/runs/df400
 *   node --import tsx scripts/loadtest/printLaunchResult.ts $LT_STACK_DIR/runs/df400/df-spike-400.json     # print the table again
 *
 * Flags (all optional): --players N (default 40) ; --ramp-seconds S (arrival spread, uniform; 0 = everyone at the same instant; default 10) ;
 * --think-ms M (mean pause before each hand's submission, exponential, default 300; real players take far longer, a smaller value makes the
 * spike harsher because the same work arrives sooner) ; --timeout-ms (per request, default 30000) ; --max-seconds (hard stop, default 900) ;
 * --transactional 0|1 (DAILY_FRITZ_TRANSACTIONAL_COMMANDS, default 1) ; --s1 0|1 (LIVE_SESSION_LOG_ENTRIES, default 1) ;
 * --script FILE (reuse a recorded run; only valid for the same run date and tier) ; --policy longest|first_legal|last_legal|mirror (how the recorded player plays; default tries all three and keeps the longest set) ; --seed N ; --max-error-pct (breaking-point rule, default 1) ;
 * --max-p99-ms (breaking-point rule, default 10000) ; --out DIR.
 */
import './hostedEnv';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  DAILY_FRITZ_AUTHORITY_STATE_DIGEST_VERSION, DAILY_FRITZ_TRANSCRIPT_PROTOCOL_VERSION, FRITZ_POLICY_VERSION, GAME_RULES_VERSION, applyGameCommand, canDraw,
  chooseOfficialFritzDecisionForVersion, getDailyFritzAuthorityStateDigest, getFritzPolicyContract, getLegalMoves,
  type DailyFritzTranscript, type DailyFritzTranscriptAction, type GameCommand, type GameState,
} from '@racehorse/game-core';
import { createOfficialDailyFritzHandState } from '../../src/dailyFritzVerifier';
import { DAILY_FRITZ_VERIFICATION_PROTOCOL_VERSION } from '../../src/http/routes/dailyFritzVerificationPolicy';
import { getDailyFritzRun, getDailyFritzHandForGame } from '../../src/http/stores/dailyFritzStore';
import { resolveDailyFritzDrawWinner, type DailyFritzSetGameNumber, type DailyFritzSetResult } from '../../src/dailyFritz';
import { appendDailyFritzGameToSet } from '../../src/dailyFritzSkunk';
import { buildHonestDailyFritzHandTranscript, type DailyFritzProtocolHandInput } from '../../src/testing/dailyFritzTranscriptDriver';
import {
  BASE, GW, HOSTED, OpBook, STACK, Sampler, ServerUnderTest, arg, diskFreeGiB, ensureUsers, fmt, gw, killAll, loadavg, machineInfo, mean, num, pct, preflight, printOps, printProcs,
  localOnly, psAll, psql, seeded, sleep, summariseSamples, token, uid, writeResult,
} from './launchCommon';
import { cleanupHostedUsers } from './hostedUsers';
import { targetInfo } from './hostedEnv';

const PLAYERS = num('players', 40);
const RAMP_S = num('ramp-seconds', 10);
const THINK_MS = num('think-ms', 300);
const TIMEOUT_MS = num('timeout-ms', 30_000);
const MAX_S = num('max-seconds', 900);
const TRANSACTIONAL = arg('transactional', '1') === '1';
const S1 = arg('s1', '1') === '1';
const SEED = num('seed', 1);
const MAX_ERR_PCT = num('max-error-pct', 1);
const MAX_P99 = num('max-p99-ms', 10_000);
const OUT = resolve(arg('out', '.'));
const CLIENT_RELEASE = 'daily-fritz-authority-soak';
const rand = seeded(SEED);

type ScriptHand = { handIndex: number; terminal: boolean; transcript: DailyFritzTranscript };
type ScriptGame = { gameNumber: 1 | 2 | 3; hands: ScriptHand[]; playerScore: number; fritzScore: number };
type RunScript = { policy?: string; runDate: string; fritzTier: string; winningScore: number; challengeId: string; games: ScriptGame[] };


/**
 * Same loop as the repository's protocol driver (server/src/testing/dailyFritzTranscriptDriver.ts), except the PLAYER also plays the official Fritz policy.
 * The driver's two scripted player policies (first/last legal tile) lose every game by a skunk, which ends the set after one game; an evenly matched
 * player produces the longer sets (2 to 3 games) a real run has. Still real game-core and the real policy, only used for both seats.
 */
function buildMirrorHandTranscript(input: DailyFritzProtocolHandInput): { transcript: DailyFritzTranscript; terminalState: GameState } {
  let state = createOfficialDailyFritzHandState({
    deal: input.deal, handIndex: input.handIndex, drawWinner: input.drawWinner, winningScore: input.winningScore, dealSize: input.dealSize,
    playerScore: input.playerScore, fritzScore: input.fritzScore,
  });
  const actions: DailyFritzTranscriptAction[] = [];
  for (let sequence = 0; sequence < 512 && !state.handOver; sequence += 1) {
    const actorId = state.playerIds[state.currentPlayerIndex]!;
    const actor = actorId === 'player' ? 'player' as const : 'fritz' as const;
    const preStateDigest = getDailyFritzAuthorityStateDigest(state);
    const decision = chooseOfficialFritzDecisionForVersion({ version: input.fritzPolicyVersion, state, participantId: actor, tier: input.fritzTier });
    const action: DailyFritzTranscriptAction = decision.kind === 'play'
      ? { sequence, actor, kind: 'play', tile: decision.tile, position: decision.position, preStateDigest }
      : { sequence, actor, kind: decision.kind, preStateDigest };
    actions.push(action);
    const command: GameCommand = action.kind === 'play'
      ? { version: 1, commandId: `mirror:${input.gameNumber}:${input.handIndex}:${sequence}`, sequence: state.sequence, actorId, kind: 'play', tile: action.tile, position: action.position }
      : { version: 1, commandId: `mirror:${input.gameNumber}:${input.handIndex}:${sequence}`, sequence: state.sequence, actorId, kind: action.kind };
    state = applyGameCommand(state, command).state;
  }
  if (!state.handOver) throw new Error('mirror driver exceeded 512 actions');
  void canDraw; void getLegalMoves;
  return {
    terminalState: state,
    transcript: {
      protocolVersion: DAILY_FRITZ_TRANSCRIPT_PROTOCOL_VERSION, rulesVersion: GAME_RULES_VERSION, fritzPolicyVersion: input.fritzPolicyVersion,
      fritzPolicyContract: getFritzPolicyContract(input.fritzPolicyVersion), stateDigestVersion: DAILY_FRITZ_AUTHORITY_STATE_DIGEST_VERSION,
      clientRelease: input.clientRelease ?? CLIENT_RELEASE, challengeId: input.challengeId, attemptId: input.attemptId, gameNumber: input.gameNumber, handIndex: input.handIndex, actions,
    },
  };
}

/**
 * Plays the whole set once with the protocol driver and returns every hand's transcript. The set ends the way the server ends it
 * (appendDailyFritzGameToSet: two game wins, or a game-1 skunk which decides the set at once). Three player policies are tried (first legal tile, last legal tile, and 'mirror': the player plays the official Fritz policy too) and the LONGER set
 * is kept (more hands = more verification work per player = a harsher and more representative spike), unless --policy picks one.
 */
async function buildScript(runDate: string, challengeId: string): Promise<RunScript> {
  const run = await getDailyFritzRun(runDate);
  if (!run) throw new Error(`run ${runDate} not found through the gateway`);
  const build = (playerPolicy: 'first_legal' | 'last_legal' | 'mirror'): RunScript => {
    const games: ScriptGame[] = [];
    let set: DailyFritzSetResult = { version: 2, format: 'best_of_3', playerGamesWon: 0, fritzGamesWon: 0, totalPointDiff: 0, games: [] } as DailyFritzSetResult;
    for (const gameNumber of [1, 2, 3] as const) {
      if (set.setWinner) break;
      const drawWinner = resolveDailyFritzDrawWinner({ runDate, gameNumber: gameNumber as DailyFritzSetGameNumber, metadata: run.metadata });
      const hands: ScriptHand[] = [];
      let you = 0, fritz = 0;
      for (let handIndex = 0; handIndex < 60; handIndex += 1) {
        const driver = playerPolicy === 'mirror' ? buildMirrorHandTranscript : buildHonestDailyFritzHandTranscript;
        const { transcript, terminalState } = driver({
          challengeId, attemptId: 'PLACEHOLDER', gameNumber, handIndex,
          deal: getDailyFritzHandForGame(run, gameNumber as DailyFritzSetGameNumber, handIndex), drawWinner, winningScore: run.winningScore, dealSize: run.dealSize as 7 | 14,
          playerScore: you, fritzScore: fritz, fritzTier: run.fritzTier, fritzPolicyVersion: FRITZ_POLICY_VERSION as 1 | 2, clientRelease: CLIENT_RELEASE, playerPolicy: playerPolicy === 'mirror' ? undefined : playerPolicy,
        });
        you = terminalState.players.player.score;
        fritz = terminalState.players.fritz.score;
        const terminal = Math.max(you, fritz) >= run.winningScore && you !== fritz;
        hands.push({ handIndex, terminal, transcript });
        if (terminal) break;
      }
      if (!hands[hands.length - 1]?.terminal) throw new Error(`game ${gameNumber} did not finish in 60 hands`);
      games.push({ gameNumber, hands, playerScore: you, fritzScore: fritz });
      set = appendDailyFritzGameToSet(set, {
        gameNumber, seed: `${runDate}:${gameNumber}`, playerWon: you > fritz, playerScore: you, fritzScore: fritz, pointDiff: you - fritz,
        movesUsed: hands.reduce((n, h) => n + h.transcript.actions.length, 0), handsPlayed: hands.length, completedAt: new Date().toISOString(),
      });
    }
    return { runDate, fritzTier: run.fritzTier, winningScore: run.winningScore, challengeId, games, policy: playerPolicy };
  };
  const want = arg('policy', 'longest');
  const cands = (want === 'first_legal' || want === 'last_legal' || want === 'mirror' ? [want] : ['first_legal', 'last_legal', 'mirror']).map((p) => build(p as 'first_legal' | 'last_legal' | 'mirror'));
  const hands = (r: RunScript) => r.games.reduce((n, g) => n + g.hands.length, 0);
  return cands.sort((x, y) => hands(y) - hands(x))[0]!;
}

const book = new OpBook();
const pilotBook = new OpBook();
let currentBook = pilotBook;

async function call(op: string, method: 'GET' | 'POST', path: string, userIdx: number, body?: unknown, b: OpBook = currentBook): Promise<{ status: number; json: any } | null> {
  const t0 = performance.now();
  try {
    const r = await fetch(`${BASE}${path}`, {
      method, signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { authorization: `Bearer ${token(userIdx)}`, 'cf-connecting-ip': fakeIp(userIdx), ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const text = await r.text();
    let json: any = null; try { json = JSON.parse(text); } catch { /* not json */ }
    const ms = performance.now() - t0;
    if (r.status >= 400) { b.record(op, ms, `http_${r.status}${json?.code ? `:${json.code}` : ''}`); lastError = `${op} ${r.status} ${text.slice(0, 200)}`; return { status: r.status, json }; }
    b.record(op, ms);
    return { status: r.status, json };
  } catch (e) {
    // The cause code (ECONNRESET, ECONNREFUSED, UND_ERR_SOCKET, ...) says whether the server or the generator dropped the connection.
    const causeCode = ((e as { cause?: { code?: string } })?.cause?.code ?? '').toString();
    const name = (e as Error)?.name === 'TimeoutError' ? 'timeout' : `net:${(e as Error)?.name ?? 'error'}${causeCode ? `:${causeCode}` : ''}`;
    b.record(op, performance.now() - t0, name);
    lastError = `${op} ${name}`;
    return null;
  }
}
let lastError = '';
// Every real player has their own address; the per-IP REST limits (20/min on /today and /start, 90 per 5 min on submits) are keyed on it. One loopback address for
// all synthetic players would only measure those limits, so each user gets its own CF-Connecting-IP (honoured because loopback is a trusted infra peer, as in production).
const fakeIp = (i: number) => `100.64.${(i >> 8) & 255}.${i & 255}`;

type UserOutcome = 'verified_complete' | 'complete_unranked' | 'failed' | 'unfinished';
const stats = { started: 0, inflight: 0, outcomes: {} as Record<UserOutcome, number>, failedAt: {} as Record<string, number>, flowMs: [] as number[], completedAt: [] as number[] };
let stopAll = false;

const START_BODY = {
  verification_protocol_version: DAILY_FRITZ_VERIFICATION_PROTOCOL_VERSION, game_rules_version: GAME_RULES_VERSION, fritz_policy_version: FRITZ_POLICY_VERSION,
  fritz_policy_contract: getFritzPolicyContract(FRITZ_POLICY_VERSION), state_digest_version: DAILY_FRITZ_AUTHORITY_STATE_DIGEST_VERSION, client_release: CLIENT_RELEASE,
};

async function playUser(idx: number, script: RunScript, countIn: boolean): Promise<UserOutcome> {
  const t0 = performance.now();
  const fail = (step: string): UserOutcome => { stats.failedAt[step] = (stats.failedAt[step] ?? 0) + 1; return 'failed'; };
  await call('today', 'GET', '/api/daily-fritz/today', idx);
  const start = await call('start', 'POST', '/api/daily-fritz/start', idx, START_BODY);
  if (!start || start.status !== 200 || !start.json?.attempt_id) return fail('start');
  const attemptId = start.json.attempt_id as string;
  const verifiedMatchId = start.json.verified_match_id as string;
  const runDate = start.json.run_date as string;
  if (start.json.challenge_id !== script.challengeId || runDate !== script.runDate) return fail('start:run_mismatch');
  for (const game of script.games) {
    for (const hand of game.hands) {
      if (stopAll) return 'unfinished';
      await sleep(-Math.log(1 - rand()) * THINK_MS);
      const transcript = { ...hand.transcript, attemptId };
      const base = { attempt_id: attemptId, verified_match_id: verifiedMatchId, run_date: runDate, game_number: game.gameNumber, transcript };
      if (hand.terminal) {
        // the client also sends the game's final score with the transcript (the server reads the score from the verified hand and cross-checks it)
        const legacy = { player_score: game.playerScore, fritz_score: game.fritzScore, moves_used: game.hands.reduce((n, h) => n + h.transcript.actions.length, 0), hands_played: game.hands.length };
        const r = await call('record-game', 'POST', '/api/daily-fritz/record-game', idx, { ...base, ...legacy });
        if (!r || r.status !== 200) return fail(`record-game:g${game.gameNumber}`);
        if (r.json?.unverified) return fail('record-game:unverified');
      } else {
        const r = await call('next-hand', 'POST', '/api/daily-fritz/next-hand', idx, { ...base, completed_hand_index: hand.handIndex });
        // the server answers 409 "game is complete" only for a game-ending hand; a non-terminal hand must advance
        if (!r || r.status !== 200) return fail(`next-hand:g${game.gameNumber}h${hand.handIndex}`);
        if (r.json?.unverified) return fail('next-hand:unverified');
      }
    }
  }
  const done = await call('complete', 'POST', '/api/daily-fritz/complete', idx, { attempt_id: attemptId, verified_match_id: verifiedMatchId, run_date: runDate });
  if (!done || done.status !== 200) return fail('complete');
  await call('leaderboard', 'GET', `/api/daily-fritz/leaderboard/${runDate}`, idx);
  if (countIn) { stats.flowMs.push(performance.now() - t0); stats.completedAt.push(Date.now()); }
  return done.json?.rank != null ? 'verified_complete' : 'complete_unranked';
}

async function main() {
  const diskStart = preflight(PLAYERS, OUT);
  console.log(`dfSpike: ${PLAYERS} players, ramp ${RAMP_S}s, think ${THINK_MS}ms, transactional=${TRANSACTIONAL}, S1=${S1}, out ${OUT}`);
  await ensureUsers(PLAYERS + 1, 150, SEED);
  if (!HOSTED) psql(`truncate daily_fritz_attempt_operations, daily_fritz_attempts, daily_fritz_events, daily_fritz_hand_records, daily_fritz_outbox, daily_fritz_verified_games, daily_fritz_verified_hands, verified_single_player_matches restart identity cascade`);
  if (!HOSTED) psql(`select pg_stat_statements_reset()`);
  await gw('/__stats/reset');
  const server = new ServerUnderTest(OUT, `df-${PLAYERS}`, {
    DAILY_FRITZ_TRANSACTIONAL_COMMANDS: TRANSACTIONAL ? 'true' : 'false', ...(S1 ? { LIVE_SESSION_LOG_ENTRIES: 'true' } : {}),
  });
  const children: any[] = [];
  const sampler = new Sampler(() => server.proc?.pid, () => []);
  const bgStart = loadavg();
  const bootMs = await server.start();
  await sleep(3000);
  const idleRssKb = HOSTED ? 0 : psAll().find((p) => p.pid === server.proc!.pid)?.rssKb ?? 0;
  try {
    // ---- pilot: the first user plays the day once (not counted); it also creates the day's run, which in production is pre-generated ----
    const pilotStart = await call('start', 'POST', '/api/daily-fritz/start', 1, START_BODY, pilotBook);
    if (!pilotStart || pilotStart.status !== 200) throw new Error(`pilot start failed: ${lastError}`);
    const runDate = pilotStart.json.run_date as string;
    const challengeId = pilotStart.json.challenge_id as string;
    const scriptFile = arg('script', '');
    let script: RunScript;
    const tScript = Date.now();
    if (scriptFile && existsSync(scriptFile)) {
      script = JSON.parse(readFileSync(scriptFile, 'utf8')) as RunScript;
      if (script.runDate !== runDate || script.challengeId !== challengeId) throw new Error(`--script is for ${script.runDate}, the server's day is ${runDate}`);
    } else {
      script = await buildScript(runDate, challengeId);
      writeFileSync(join(OUT, `df-script-${runDate}.json`), JSON.stringify(script));
    }
    const scriptMs = Date.now() - tScript;
    const nHands = script.games.reduce((s, g) => s + g.hands.length, 0);
    console.log(`valid run for ${runDate} (${script.fritzTier}, to ${script.winningScore}): ${script.games.length} games (${script.policy ?? 'recorded'}), ${nHands} hands, built in ${(scriptMs / 1000).toFixed(1)}s; pilot playing it through the real server...`);
    const pilotOutcome = await playUser(1, script, false);
    if (pilotOutcome !== 'verified_complete') {
      throw new Error(`the pilot's run was not accepted as a verified, completed set (${pilotOutcome}; failed at ${JSON.stringify(stats.failedAt)}; last error: ${lastError}). The write path measurements are UNMEASURED.`);
    }
    console.log('pilot run accepted: verified set completed and ranked');
    stats.failedAt = {};

    // ---- the spike ----
    currentBook = book;
    await gw('/__stats/reset');
    localOnly(() => psql(`select pg_stat_statements_reset()`), '');
    const lsn0 = localOnly(() => psql(`select pg_current_wal_lsn()`), '');
    const db0 = localOnly(() => psql(`select xact_commit, tup_inserted, tup_updated, tup_deleted from pg_stat_database where datname='racehorse_cap'`).split('\t').map(Number), [NaN, NaN, NaN, NaN]);
    const runStart = Date.now();
    const deadline = runStart + MAX_S * 1000;
    const users: Array<Promise<void>> = [];
    for (let i = 0; i < PLAYERS; i += 1) {
      const idx = i + 2; // user 1 was the pilot
      const offset = RAMP_S > 0 ? rand() * RAMP_S * 1000 : 0;
      users.push((async () => {
        await sleep(offset);
        if (stopAll) { stats.outcomes.unfinished = (stats.outcomes.unfinished ?? 0) + 1; return; }
        stats.started += 1; stats.inflight += 1;
        const o = await playUser(idx, script, true);
        stats.inflight -= 1;
        stats.outcomes[o] = (stats.outcomes[o] ?? 0) + 1;
      })());
    }
    let allDone = false;
    void Promise.all(users).then(() => { allDone = true; });
    const series: Array<{ t: number; started: number; inflight: number; done: number; reqOk: number; reqErr: number; serverCpu: number; rssMiB: number }> = [];
    while (!allDone && Date.now() < deadline) {
      await sleep(2000);
      const s = sampler.tick();
      let ok = 0, err = 0; for (const o of book.ops.values()) { ok += o.ok; err += o.n - o.ok; }
      series.push({ t: Date.now() - runStart, started: stats.started, inflight: stats.inflight, done: stats.completedAt.length, reqOk: ok, reqErr: err, serverCpu: +s.server.toFixed(1), rssMiB: +(s.serverRssKb / 1024).toFixed(0) });
    }
    const hardStopped = !allDone;
    if (hardStopped) { stopAll = true; await sleep(Math.min(TIMEOUT_MS, 15_000)); }
    const runEnd = Date.now();
    const walBytes = localOnly(() => Number(psql(`select pg_wal_lsn_diff('${psql(`select pg_current_wal_lsn()`)}','${lsn0}')`)), NaN);
    const db1 = localOnly(() => psql(`select xact_commit, tup_inserted, tup_updated, tup_deleted from pg_stat_database where datname='racehorse_cap'`).split('\t').map(Number), [NaN, NaN, NaN, NaN]);
    const gwStats = await gw('/__stats');
    const attemptsDone = localOnly(() => psql(`select count(*) from daily_fritz_attempts where status='completed'`), 'NaN');
    const bgEnd = loadavg();
    const topBg = sampler.topBackground();
    const lag = server.report(runStart, runEnd);
    const procs = summariseSamples(sampler.samples, runStart, runEnd, idleRssKb);
    const ops = book.summary();
    const total = Object.values(ops).reduce((s, o) => s + o.n, 0);
    const errs = Object.values(ops).reduce((s, o) => s + (o.n - o.ok), 0);
    const worstP99 = Math.max(0, ...Object.values(ops).map((o) => o.p99 ?? 0));
    const reasons: string[] = [];
    const errPct = total ? (100 * errs) / total : 0;
    if (errPct > MAX_ERR_PCT) reasons.push(`request error rate ${errPct.toFixed(2)}% > ${MAX_ERR_PCT}%`);
    if (worstP99 > MAX_P99) reasons.push(`an operation's p99 ${worstP99.toFixed(0)} ms > ${MAX_P99} ms`);
    const notDone = PLAYERS - (stats.outcomes.verified_complete ?? 0);
    if (notDone > 0) reasons.push(`${notDone} of ${PLAYERS} players did not finish a verified, ranked set`);
    if (hardStopped) reasons.push(`hit --max-seconds ${MAX_S}`);
    const wallS = (runEnd - runStart) / 1000;
    const result = {
      kind: 'df-spike', at: new Date().toISOString(), target: targetInfo(),
      machine: machineInfo(),
      config: { players: PLAYERS, rampSeconds: RAMP_S, thinkMeanMs: THINK_MS, timeoutMs: TIMEOUT_MS, transactional: TRANSACTIONAL, s1: S1, seed: SEED, runDate, fritzTier: script.fritzTier, winningScore: script.winningScore, games: script.games.length, handsPerUser: nHands, maxErrPct: MAX_ERR_PCT, maxP99Ms: MAX_P99 },
      script: { buildMs: scriptMs },
      bootMs, diskFreeGiBStart: diskStart, diskFreeGiBEnd: diskFreeGiB(), bgStart, bgEnd, topBackgroundAtEnd: topBg,
      wallSeconds: wallS, hardStopped,
      outcomes: stats.outcomes, failedAt: stats.failedAt, attemptsCompletedInDb: Number(attemptsDone),
      flow: { p50: pct(stats.flowMs, 50), p95: pct(stats.flowMs, 95), p99: pct(stats.flowMs, 99), max: pct(stats.flowMs, 100) },
      requests: { total, errors: errs, errorPct: errPct, perSecond: total / wallS, byKind: book.errorsByKind() },
      ops,
      server: lag, procs,
      db: { walBytes, xactCommit: db1[0]! - db0[0]!, tupInserted: db1[1]! - db0[1]!, tupUpdated: db1[2]! - db0[2]!, tupDeleted: db1[3]! - db0[3]! },
      gateway: gwStats,
      breaking: { isBreaking: reasons.length > 0, reasons },
      series, cpuSeries: sampler.samples.map((s) => ({ t: s.t - runStart, server: +s.server.toFixed(1), rssMiB: +(s.serverRssKb / 1024).toFixed(0), pg: +s.pg.toFixed(1), pgrst: +s.pgrst.toFixed(1), gw: +s.gw.toFixed(1), bg: +s.bg.toFixed(1) })),
    };
    const file = writeResult(OUT, `df-spike-${PLAYERS}.json`, result);
    const { printDfSpike } = await import('./printLaunchResult');
    printDfSpike(result as any);
    console.log(`result: ${file}`);
    killAll(children);
    process.exitCode = 0;
  } finally {
    await server.stop();
  }
}
void mean; void GW; void STACK; void uid;
main().then(() => cleanupHostedUsers()).then(() => process.exit(process.exitCode ?? 0)).catch(async (e) => { console.error(`dfSpike failed: ${(e as Error)?.stack ?? e}`); await cleanupHostedUsers(); process.exit(1); });
