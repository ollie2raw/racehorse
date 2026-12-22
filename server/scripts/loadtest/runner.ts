/**
 * Capacity load-test runner. Starts (or reuses) NOTHING remote: it expects the owned local stack from
 * `docs/CAPACITY_2026-12.md` (scratch Postgres + PostgREST + gateway on loopback), spawns the server under test and N
 * simulated players, samples every process, and writes `<out>/level-<N>.json`.
 *
 *   tsx runner.ts --players 100 --seconds 240 --out DIR [--restart sigterm|sigkill|none] [--profile] [--win 30]
 *
 * Env: LT_STACK_DIR (scratch dir holding key.txt), LT_PG_PORT (55471), LT_GW_PORT (55473), LT_PORT (3199).
 */
import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const args = process.argv.slice(2);
const arg = (name: string, d?: string) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : d; };
const flag = (name: string) => args.includes(`--${name}`);
const PLAYERS = Number(arg('players', '50'));
const SECONDS = Number(arg('seconds', '240'));
const OUT = resolve(arg('out', '.')!);
const RESTART = arg('restart', 'sigterm')!;
const PROFILE = flag('profile');
const WIN = arg('win', '30')!;
const THINK = arg('think', '1800')!;
const STACK = process.env.LT_STACK_DIR ?? '';
const PG_PORT = process.env.LT_PG_PORT ?? '55471';
const GW_PORT = process.env.LT_GW_PORT ?? '55473';
const PORT = Number(process.env.LT_PORT ?? 3199);
const DB = `postgresql://postgres@127.0.0.1:${PG_PORT}/racehorse_cap`;
const PSQL = '/opt/homebrew/opt/postgresql@16/bin/psql';
const SERVER_DIR = resolve(__dirname, '../..');
const KEY = readFileSync(join(STACK, 'key.txt'), 'utf8').trim();
const GW = `http://127.0.0.1:${GW_PORT}`;
mkdirSync(OUT, { recursive: true });
if (!/^[0-9]+$/.test(PG_PORT) || DB.includes('supabase')) throw new Error('refusing');

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const sh = (cmd: string, a: string[]) => execFileSync(cmd, a, { encoding: 'utf8', maxBuffer: 64 << 20 });
const psql = (q: string) => sh(PSQL, ['-X', '-At', '-F', '\t', DB, '-c', q]).trim();
const gw = async (p: string) => (await fetch(`${GW}${p}`)).json() as Promise<any>;
const diskFreeGiB = () => Number(sh('df', ['-k', '/System/Volumes/Data']).trim().split('\n')[1]!.split(/\s+/)[3]) / 1024 / 1024;

// ---------- process sampling ----------
type Ps = { pid: number; ppid: number; cpuPct: number; rssKb: number; cpuSec: number; cmd: string };
function parseTime(t: string): number { // [[H:]M:]S.hh
  const parts = t.split(':').map(Number);
  return parts.reduce((acc, v) => acc * 60 + v, 0);
}
function psAll(): Ps[] {
  const out = sh('ps', ['-axo', 'pid=,ppid=,%cpu=,rss=,time=,command=']);
  return out.split('\n').filter(Boolean).map((l) => {
    const m = /^\s*(\d+)\s+(\d+)\s+([\d.]+)\s+(\d+)\s+(\S+)\s+(.*)$/.exec(l)!;
    return { pid: +m[1]!, ppid: +m[2]!, cpuPct: +m[3]!, rssKb: +m[4]!, cpuSec: parseTime(m[5]!), cmd: m[6]! };
  });
}
function descendants(all: Ps[], root: number): Set<number> {
  const s = new Set([root]);
  let grew = true;
  while (grew) { grew = false; for (const p of all) if (!s.has(p.pid) && s.has(p.ppid)) { s.add(p.pid); grew = true; } }
  return s;
}
const pidOfCmd = (all: Ps[], needle: string) => all.find((p) => p.cmd.includes(needle) && !p.cmd.startsWith('ps '))?.pid;

const children: ChildProcess[] = [];
const harnessPids = new Set<number>([process.pid]);
let serverProc: ChildProcess | null = null;
let serverLog = join(OUT, `server-${PLAYERS}.log`);
let serverGen = 0;

async function startServer(): Promise<number> {
  serverGen += 1;
  const nodeArgs = ['--require', join(__dirname, 'probe.cjs')];
  if (process.env.LT_GC_PROBE === '1') nodeArgs.push('--expose-gc'); // retained-heap probe (see probe.cjs)
  if (PROFILE) nodeArgs.push('--cpu-prof', `--cpu-prof-dir=${join(OUT, `prof-${PLAYERS}-gen${serverGen}`)}`);
  nodeArgs.push('--import', 'tsx', 'src/index.ts');
  const t0 = Date.now();
  const p = spawn(process.execPath, nodeArgs, {
    cwd: SERVER_DIR,
    env: {
      ...process.env, PORT: String(PORT), NODE_ENV: 'production', TOURNAMENT_SCHEDULER_ENABLED: 'false',
      SUPABASE_URL: GW, SUPABASE_SERVICE_KEY: KEY, VITE_SUPABASE_ANON_KEY: KEY,
      // Every simulated player shares 127.0.0.1, and the default per-socket-event limit is keyed by IP until a socket has
      // identified (600/min). Raise only that one knob so the harness measures the server, not its per-IP limiter.
      // Per-user limits (game:action etc.) stay at their defaults. Pass --default-limit prod to keep the default.
      ...(arg('default-limit', 'raised') === 'prod' ? {} : { LIMIT_DEFAULT_MAX: '1000000' }),
      LOADTEST_PROBE_FILE: join(OUT, `probe-${PLAYERS}.jsonl`),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const { createWriteStream } = await import('node:fs');
  const ws = createWriteStream(serverLog, { flags: 'a' });
  p.stdout?.pipe(ws); p.stderr?.pipe(ws);
  serverProc = p;
  children.push(p);
  for (let i = 0; i < 120; i += 1) {
    try { const r = await fetch(`http://127.0.0.1:${PORT}/healthz`, { signal: AbortSignal.timeout(1500) }); if (r.ok) return Date.now() - t0; } catch { /* not up */ }
    await sleep(500);
  }
  throw new Error('server did not start');
}
async function stopServer(sig: 'SIGTERM' | 'SIGKILL'): Promise<number> {
  const p = serverProc!;
  const t0 = Date.now();
  const exited = new Promise<void>((r) => p.once('exit', () => r()));
  p.kill(sig);
  await Promise.race([exited, sleep(40_000)]);
  return Date.now() - t0;
}

function topBackground(): Array<{ pid: number; cpu: number; cmd: string }> {
  const all = psAll();
  const mine = new Set<number>(harnessPids);
  const pg = pidOfCmd(all, `${STACK}/pgdata`) ; if (pg) descendants(all, pg).forEach((x) => mine.add(x));
  const pr = pidOfCmd(all, `${STACK}/postgrest.conf`); if (pr) mine.add(pr);
  const g = pidOfCmd(all, 'loadtest/gateway.ts'); if (g) mine.add(g);
  for (const c of children) if (c.pid) descendants(all, c.pid).forEach((x) => mine.add(x));
  return all.filter((p) => !mine.has(p.pid) && !p.cmd.startsWith('ps ')).sort((a, b) => b.cpuPct - a.cpuPct).slice(0, 5)
    .map((p) => ({ pid: p.pid, cpu: p.cpuPct, cmd: p.cmd.slice(0, 90) }));
}
const loadavg = () => sh('uptime', []).trim().replace(/^.*load averages?: /, '');
function topInstant(): string {
  try { return sh('top', ['-l', '2', '-n', '6', '-o', 'cpu', '-stats', 'pid,command,cpu', '-s', '1']).split('PID').pop()!.trim().split('\n').slice(0, 7).join(' | '); } catch { return 'n/a'; }
}

function pct(a: number[], p: number) { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]!; }

async function main() {
  const startDisk = diskFreeGiB();
  if (startDisk < 3) throw new Error(`disk ${startDisk.toFixed(2)} GiB < 3 GiB, stopping`);
  // clean database state so every level starts equal
  psql(`truncate room_live_session_entries, room_live_session_generations, room_live_sessions, room_command_receipts, mp_authority_events, matches, room_match_logs, game_records restart identity cascade`);
  psql(`select pg_stat_statements_reset()`);
  await gw('/__stats/reset');
  const bgStart = { loadavg: loadavg(), top5: topBackground(), top: topInstant() };

  serverLog = join(OUT, `server-${PLAYERS}.log`);
  writeFileSync(serverLog, '');
  writeFileSync(join(OUT, `probe-${PLAYERS}.jsonl`), '');
  const bootMs = await startServer();
  await sleep(4000);
  const idleRss = (() => { const a = psAll(); return a.find((p) => p.pid === serverProc!.pid)?.rssKb ?? 0; })();

  // plan the mix: 70% active pairs, 20% churn pairs, 10% idle sockets
  const idle = Math.round(PLAYERS * 0.1);
  const pairsTotal = Math.floor((PLAYERS - idle) / 2);
  const churnPairs = Math.round(pairsTotal * (0.2 / 0.9));
  const activePairs = pairsTotal - churnPairs;
  const idleExtra = PLAYERS - 2 * pairsTotal;
  const workers = Math.max(1, Math.ceil(PLAYERS / 160));
  const rampMs = Math.min(60_000, 15_000 + PLAYERS * 40);
  const endAt = Date.now() + SECONDS * 1000;
  const wl: Array<{ start: number; a: number; c: number; i: number; out: string }> = [];
  let next = 1;
  let aLeft = activePairs, cLeft = churnPairs, iLeft = idleExtra;
  for (let w = 0; w < workers; w += 1) {
    const a = Math.ceil(aLeft / (workers - w)), c = Math.ceil(cLeft / (workers - w)), i = Math.ceil(iLeft / (workers - w));
    aLeft -= a; cLeft -= c; iLeft -= i;
    wl.push({ start: next, a, c, i, out: join(OUT, `loadgen-${PLAYERS}-${w}.json`) });
    next += 2 * (a + c) + i;
  }
  const runStart = Date.now();
  await gw('/__stats/reset');
  const lsn0 = psql(`select pg_current_wal_lsn()`);
  const db0 = psql(`select xact_commit, tup_inserted, tup_updated, tup_deleted, blks_read from pg_stat_database where datname='racehorse_cap'`).split('\t').map(Number);
  const gwPid = pidOfCmd(psAll(), 'loadtest/gateway.ts')!;
  const prPid = pidOfCmd(psAll(), `${STACK}/postgrest.conf`)!;
  const pgPid = pidOfCmd(psAll(), `${STACK}/pgdata`)!;
  for (const w of wl) {
    const p = spawn(process.execPath, ['--import', 'tsx', join(__dirname, 'loadgen.ts')], {
      cwd: SERVER_DIR,
      env: { ...process.env, LT_URL: `http://127.0.0.1:${PORT}`, LT_START: String(w.start), LT_ACTIVE_PAIRS: String(w.a), LT_CHURN_PAIRS: String(w.c), LT_IDLE: String(w.i), LT_END_AT: String(endAt), LT_OUT: w.out, LT_WIN: WIN, LT_THINK_MEAN_MS: THINK, LT_RAMP_MS: String(rampMs) },
      stdio: ['ignore', 'ignore', 'inherit'],
    });
    children.push(p); harnessPids.add(p.pid!);
  }

  // samplers
  type Sample = { t: number; server: number; serverRssKb: number; gw: number; pgrst: number; pg: number; pgRssKb: number; loadgen: number; bg: number; load: string };
  const samples: Sample[] = [];
  const cpuPrev = new Map<number, number>();
  let tPrev = Date.now();
  const restartAt = RESTART === 'none' ? Infinity : runStart + Math.floor(SECONDS * 1000 * 0.62);
  let restartInfo: Record<string, unknown> | null = null;
  let restarting = false;
  while (Date.now() < endAt + 5000) {
    await sleep(2000);
    const now = Date.now();
    const all = psAll();
    const dt = (now - tPrev) / 1000; tPrev = now;
    const cpuOf = (pids: Iterable<number>) => { let d = 0; for (const pid of pids) { const p = all.find((x) => x.pid === pid); if (!p) continue; const prev = cpuPrev.get(pid); if (prev !== undefined) d += p.cpuSec - prev; cpuPrev.set(pid, p.cpuSec); } return (d / dt) * 100; };
    const srv = serverProc?.pid && !restarting ? [serverProc.pid] : [];
    const pgSet = pgPid ? descendants(all, pgPid) : new Set<number>();
    const lgSet = new Set<number>(); for (const c of children) if (c.pid && c !== serverProc) descendants(all, c.pid).forEach((x) => lgSet.add(x));
    const mine = new Set<number>([...srv, gwPid, prPid, ...pgSet, ...lgSet, process.pid]);
    const bg = all.filter((p) => !mine.has(p.pid) && !p.cmd.startsWith('ps ') && !(serverProc?.pid && descendants(all, serverProc.pid).has(p.pid))).reduce((s, p) => s + p.cpuPct, 0);
    samples.push({
      t: now, server: cpuOf(srv), serverRssKb: srv.length ? (all.find((p) => p.pid === srv[0])?.rssKb ?? 0) : 0, gw: cpuOf([gwPid]), pgrst: cpuOf([prPid]),
      pg: cpuOf(pgSet), pgRssKb: [...pgSet].reduce((s, pid) => s + (all.find((p) => p.pid === pid)?.rssKb ?? 0), 0), loadgen: cpuOf(lgSet), bg, load: loadavg(),
    });
    if (!restarting && now >= restartAt && !restartInfo) {
      restarting = true;
      restartInfo = { signal: RESTART, at: now };
      void (async () => {
        const stopMs = await stopServer(RESTART === 'sigkill' ? 'SIGKILL' : 'SIGTERM');
        const bootMs2 = await startServer();
        Object.assign(restartInfo!, { stopMs, bootMs: bootMs2, backAt: Date.now() });
        restarting = false;
      })();
    }
  }
  const lsn1 = psql(`select pg_current_wal_lsn()`);
  const walBytes = Number(psql(`select pg_wal_lsn_diff('${lsn1}','${lsn0}')`));
  const db1 = psql(`select xact_commit, tup_inserted, tup_updated, tup_deleted, blks_read from pg_stat_database where datname='racehorse_cap'`).split('\t').map(Number);
  const pss = psql(`select left(regexp_replace(query,'\\s+',' ','g'),110), calls, round(total_exec_time::numeric,1), round(mean_exec_time::numeric,3), round(max_exec_time::numeric,1), rows from pg_stat_statements where dbid=(select oid from pg_database where datname='racehorse_cap') order by total_exec_time desc limit 12`);
  const pgAgg = psql(`select sum(calls), round(sum(total_exec_time)::numeric,1), round((sum(total_exec_time)/nullif(sum(calls),0))::numeric,4) from pg_stat_statements where dbid=(select oid from pg_database where datname='racehorse_cap')`);
  const gwStats = await gw('/__stats');
  const rooms = psql(`select count(*) from room_live_sessions`);
  const bgEnd = { loadavg: loadavg(), top5: topBackground(), top: topInstant() };
  await sleep(1500);
  // collect loadgen outputs
  const lg = wl.map((w) => (existsSync(w.out) ? JSON.parse(readFileSync(w.out, 'utf8')) : null)).filter(Boolean);
  const sum = (k: string) => lg.reduce((s, r) => s + (r[k] ?? 0), 0);
  const cat = (k: string): number[] => lg.flatMap((r) => r[k] ?? []);
  const acks: Array<[number, number]> = cat('acks') as any;
  const restartT = (restartInfo as any)?.at as number | undefined;
  const steadyFrom = runStart + rampMs + 15_000;
  const steadyTo = restartT ?? endAt;
  const steady = acks.filter(([t]) => t >= steadyFrom && t < steadyTo).map(([, l]) => l);
  const post = restartT ? acks.filter(([t]) => t >= ((restartInfo as any).backAt ?? Infinity) + 30_000).map(([, l]) => l) : [];
  const probe = readFileSync(join(OUT, `probe-${PLAYERS}.jsonl`), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const pSteady = probe.filter((r: any) => r.t >= steadyFrom && r.t < steadyTo);
  const RES = 10;
  const lagAdj = (v: number) => Math.max(0, v - RES);
  const mean = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
  const ss = samples.filter((s) => s.t >= steadyFrom && s.t < steadyTo && s.server > 0);
  const ack = (lg.length ? true : false);
  const serverText = readFileSync(serverLog, 'utf8');
  const logLevels: Record<string, number> = {};
  for (const line of serverText.split('\n')) { const mm = /"level":(\d+).*?"msg":"([^"]{0,80})"/.exec(line); if (mm && Number(mm[1]) >= 40) { const k = `${mm[1]}:${mm[2]}`; logLevels[k] = (logLevels[k] ?? 0) + 1; } }
  const steadySec = (steadyTo - steadyFrom) / 1000;
  const result = {
    machine: { model: sh('sysctl', ['-n', 'machdep.cpu.brand_string']).trim(), cores: Number(sh('sysctl', ['-n', 'hw.ncpu']).trim()), ramGiB: Number(sh('sysctl', ['-n', 'hw.memsize']).trim()) / 2 ** 30, node: process.version },
    config: { players: PLAYERS, seconds: SECONDS, win: WIN, thinkMeanMs: THINK, restart: RESTART, profile: PROFILE, mix: { activePairs, churnPairs, idle: idle + idleExtra }, workers, rampMs },
    bgStart, bgEnd, diskFreeGiBStart: startDisk, diskFreeGiBEnd: diskFreeGiB(),
    bootMs, restart: restartInfo,
    ack: { steadyN: steady.length, p50: pct(steady, 50), p95: pct(steady, 95), p99: pct(steady, 99), max: pct(steady, 100), postRestartN: post.length, postP50: pct(post, 50), postP95: pct(post, 95), postP99: pct(post, 99), steadySec },
    loadgenLoopLagMs: lg.map((r) => r.loopLag),
    identifyFail: lg.reduce((o: Record<string, number>, r) => { for (const [k, v] of Object.entries(r.identifyFail ?? {})) o[k] = (o[k] ?? 0) + (v as number); return o; }, {}),
    notUpReason: lg.reduce((o: Record<string, number>, r) => { for (const [k, v] of Object.entries(r.notUpReason ?? {})) o[k] = (o[k] ?? 0) + (v as number); return o; }, {}),
    ackErrors: lg.reduce((o: Record<string, number>, r) => { for (const [k, v] of Object.entries(r.ackErrors ?? {})) o[k] = (o[k] ?? 0) + (v as number); return o; }, {}),
    ackTimeouts: sum('ackTimeouts'),
    clients: { connects: sum('connects'), connectErrors: sum('connectErrors'), disconnects: sum('disconnects'), reconnects: sum('reconnects'), rejoinOk: sum('rejoinOk'), rejoinFail: sum('rejoinFail'), rejoinMsP50: pct(cat('rejoinMs'), 50), rejoinMsP95: pct(cat('rejoinMs'), 95), rejoinMsMax: pct(cat('rejoinMs'), 100), gamesStarted: sum('gamesStarted'), gamesCompleted: sum('gamesCompleted'), gamesAbandoned: sum('gamesAbandoned'), handsCompleted: sum('handsCompleted'), identifyP50: pct(cat('identifyMs'), 50), identifyP95: pct(cat('identifyMs'), 95), createP50: pct(cat('createMs'), 50), createP95: pct(cat('createMs'), 95), joinP95: pct(cat('joinMs'), 95), startP95: pct(cat('startMs'), 95), stateUpdates: sum('stateUpdates'), stateBytes: sum('stateBytes'), gameDurP50Ms: pct(cat('gameDurMs'), 50), setupFail: lg.reduce((o: Record<string, number>, r) => { for (const [k, v] of Object.entries(r.setupFail ?? {})) o[k] = (o[k] ?? 0) + (v as number); return o; }, {}) },
    server: {
      lagMeanMs: lagAdj(mean(pSteady.map((r: any) => r.lagMeanMs))), lagP99Ms: lagAdj(pct(pSteady.map((r: any) => r.lagP99Ms), 50) ?? 0), lagP99WorstWindowMs: lagAdj(Math.max(0, ...pSteady.map((r: any) => r.lagP99Ms))), lagMaxMs: lagAdj(Math.max(0, ...pSteady.map((r: any) => r.lagMaxMs))),
      cpuPctMean: mean(pSteady.map((r: any) => r.cpuPct)), cpuPctP95: pct(pSteady.map((r: any) => r.cpuPct), 95), cpuPctMax: Math.max(0, ...pSteady.map((r: any) => r.cpuPct)),
      rssMiBIdle: idleRss / 1024, rssMiBSteadyMax: Math.max(0, ...pSteady.map((r: any) => r.rss)) / 2 ** 20, heapMiBSteadyMax: Math.max(0, ...pSteady.map((r: any) => r.heapUsed)) / 2 ** 20, heapAfterGcMiBSteadyMax: Math.max(0, ...pSteady.filter((r: any) => r.heapAfterGc != null).map((r: any) => r.heapAfterGc)) / 2 ** 20, heapAfterGcMiBFirstLast: (() => { const g = pSteady.filter((r: any) => r.heapAfterGc != null).map((r: any) => +(r.heapAfterGc / 2 ** 20).toFixed(0)); return g.length ? [g[0], g[g.length - 1]] : null; })(), handlesMax: Math.max(0, ...pSteady.map((r: any) => r.handles)),
      logWarnErr: logLevels,
    },
    procs: { serverCpuPct: mean(ss.map((s) => s.server)), gatewayCpuPct: mean(ss.map((s) => s.gw)), postgrestCpuPct: mean(ss.map((s) => s.pgrst)), postgresCpuPct: mean(ss.map((s) => s.pg)), loadgenCpuPct: mean(ss.map((s) => s.loadgen)), postgresRssMiB: Math.max(0, ...ss.map((s) => s.pgRssKb)) / 1024, backgroundCpuPctMean: mean(ss.map((s) => s.bg)), backgroundCpuPctMax: Math.max(0, ...ss.map((s) => s.bg)), loadAvgSamples: [samples[0]?.load, samples[Math.floor(samples.length / 2)]?.load, samples[samples.length - 1]?.load] },
    db: {
      seconds: SECONDS, walBytes, xactCommit: db1[0]! - db0[0]!, tupInserted: db1[1]! - db0[1]!, tupUpdated: db1[2]! - db0[2]!, tupDeleted: db1[3]! - db0[3]!, blksRead: db1[4]! - db0[4]!,
      statementsAgg: pgAgg, topStatements: pss, liveSessionRowsAtEnd: Number(rooms),
    },
    gateway: gwStats,
    series: samples.map((s) => ({ t: s.t - runStart, server: +s.server.toFixed(1), rssMiB: +(s.serverRssKb / 1024).toFixed(0), pg: +s.pg.toFixed(1), pgrst: +s.pgrst.toFixed(1), gw: +s.gw.toFixed(1), lg: +s.loadgen.toFixed(1), bg: +s.bg.toFixed(1) })),
    lagSeries: probe.map((r: any) => ({ t: r.t - runStart, p99: +lagAdj(r.lagP99Ms).toFixed(1), max: +lagAdj(r.lagMaxMs).toFixed(1), cpu: +r.cpuPct.toFixed(1), rssMiB: +(r.rss / 2 ** 20).toFixed(0) })),
  };
  void ack;
  writeFileSync(join(OUT, `level-${PLAYERS}.json`), JSON.stringify(result, null, 1));
  // shut down
  for (const c of children) { try { c.kill('SIGTERM'); } catch { /* gone */ } }
  await sleep(2500);
  if (PROFILE) {
    const d = join(OUT, `prof-${PLAYERS}-gen${serverGen}`);
    process.stdout.write(`profile dir ${d}: ${existsSync(d) ? readdirSync(d).map((f) => `${f} ${statSync(join(d, f)).size}`).join(',') : 'missing'}\n`);
  }
  process.stdout.write(`level ${PLAYERS} done: ack p50=${result.ack.p50?.toFixed(1)} p95=${result.ack.p95?.toFixed(1)} p99=${result.ack.p99?.toFixed(1)} n=${result.ack.steadyN} serverCpu=${result.procs.serverCpuPct.toFixed(0)}% lagP99=${result.server.lagP99Ms.toFixed(1)}ms games=${result.clients.gamesCompleted}\n`);
  process.exit(0);
}
main().catch((e) => { process.stderr.write(`${e?.stack ?? e}\n`); for (const c of children) { try { c.kill('SIGKILL'); } catch { /* gone */ } } process.exit(1); });
