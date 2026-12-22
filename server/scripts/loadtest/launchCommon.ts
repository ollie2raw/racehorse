/**
 * Shared pieces of the launch-spike harness (dfSpike.ts, quickMatchLoad.ts): CLI args, the owned local stack (loopback only),
 * process sampling (the SAME `ps` + probe.cjs sampling as runner.ts), server start/stop, user seeding, percentiles, result files and
 * the printed summary. No server code is changed or imported here.
 *
 * HOSTED MODE (--target-url / LT_TARGET_URL, see hostedEnv.ts and targetGuard.ts): the same scripts drive an already-running THROWAWAY hosted server; the
 * local server, gateway, database, process sampling and SQL are skipped, and synthetic accounts come from the throwaway Supabase project.
 *
 * Env (as for runner.ts): LT_STACK_DIR (folder holding key.txt), LT_PG_PORT (55471), LT_GW_PORT (55473), LT_PORT (3199, the server under test).
 */
import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import { createWriteStream, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { HOSTED } from './hostedEnv';
import { hostedUsers, seedHostedUsers } from './hostedUsers';

const args = process.argv.slice(2);
export const arg = (name: string, d: string): string => { const i = args.indexOf(`--${name}`); return i >= 0 && args[i + 1] !== undefined ? args[i + 1]! : d; };
export const num = (name: string, d: number): number => { const v = Number(arg(name, String(d))); if (!Number.isFinite(v)) throw new Error(`--${name} must be a number`); return v; };
export const flag = (name: string): boolean => args.includes(`--${name}`);

export const STACK = process.env.LT_STACK_DIR ?? '';
export const PG_PORT = process.env.LT_PG_PORT ?? '55471';
export const GW_PORT = process.env.LT_GW_PORT ?? '55473';
export const PORT = Number(process.env.LT_PORT ?? 3199);
export const DB_NAME = 'racehorse_cap';
export const DB = `postgresql://postgres@127.0.0.1:${PG_PORT}/${DB_NAME}`;
export const PSQL = process.env.PSQL_BIN || '/opt/homebrew/opt/postgresql@16/bin/psql';
export const SERVER_DIR = resolve(__dirname, '../..');
export const GW = `http://127.0.0.1:${GW_PORT}`;
export const BASE = HOSTED ? HOSTED.target.url : `http://127.0.0.1:${PORT}`;
export const uid = (i: number) => (HOSTED ? hostedUsers[i - 1]!.id : `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`);
export const token = (i: number) => (HOSTED ? hostedUsers[i - 1]!.token : `syn.${uid(i)}`);
export { HOSTED };
/** Runs `f` on the local stack; in hosted mode returns `d` (no SQL, gateway or process access exists there). */
export const localOnly = <T>(f: () => T, d: T): T => (HOSTED ? d : f());

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
export const sh = (cmd: string, a: string[]) => execFileSync(cmd, a, { encoding: 'utf8', maxBuffer: 64 << 20 });
export const psql = (q: string) => { if (HOSTED) throw new Error('psql is local-only (hosted mode never runs SQL)'); return sh(PSQL, ['-X', '-At', '-F', '\t', DB, '-c', q]).trim(); };
export const gw = async (p: string): Promise<any> => (HOSTED ? {} : (await fetch(`${GW}${p}`)).json());
export const diskFreeGiB = () => Number(sh('df', ['-k', '/System/Volumes/Data']).trim().split('\n')[1]!.split(/\s+/)[3]) / 1024 / 1024;

export function pct(a: number[], p: number): number | null {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]!;
}
export const mean = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
export const fmt = (v: number | null | undefined, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v.toFixed(d) : 'n/a');

/** Deterministic PRNG (mulberry32) so a run's arrival pattern is repeatable with --seed. */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

export function preflight(players: number, out: string): number {
  if (HOSTED) { if (players < 1) throw new Error('--players must be at least 1'); mkdirSync(out, { recursive: true }); return diskFreeGiB(); }
  if (!STACK) throw new Error('LT_STACK_DIR is not set: source <stack-dir>/env.sh first (see docs/CAPACITY_2026-12.md section 12)');
  if (!/^[0-9]+$/.test(PG_PORT)) throw new Error('refusing: bad LT_PG_PORT');
  const free = diskFreeGiB();
  if (free < 3) throw new Error(`disk ${free.toFixed(2)} GiB free < 3 GiB, stopping`);
  if (players < 1) throw new Error('--players must be at least 1');
  mkdirSync(out, { recursive: true });
  return free;
}

/**
 * Makes sure `n` synthetic accounts exist (ids as setup-local-stack.sh creates them) with a profile row each, rating spread around 1500 (seeded,
 * Box-Muller, `ratingSd`), then tells the gateway to reload its user list. Needs the FULL schema (LT_FULL_SCHEMA=1) because of `profiles`.
 */
export async function ensureUsers(n: number, ratingSd: number, seed: number): Promise<void> {
  if (HOSTED) { await seedHostedUsers(n, ratingSd, seeded(seed + 17)); return; }
  psql(`insert into auth.users (id) select ('00000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid from generate_series(1, ${n}) g on conflict (id) do nothing`);
  const r = seeded(seed + 17);
  const rows: string[] = [];
  for (let i = 1; i <= n; i += 1) {
    const g = Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
    rows.push(`('${uid(i)}','loadplayer_${i}',${Math.max(400, Math.round(1500 + g * ratingSd))})`);
  }
  for (let i = 0; i < rows.length; i += 500) {
    psql(`insert into public.profiles (id, username, glicko_rating) values ${rows.slice(i, i + 500).join(',')} on conflict (id) do update set glicko_rating = excluded.glicko_rating`);
  }
  await fetch(`${GW}/__reload-users`);
}

// ---------- process sampling (same approach as runner.ts) ----------
export type Ps = { pid: number; ppid: number; cpuPct: number; rssKb: number; cpuSec: number; cmd: string };
const parseTime = (t: string) => t.split(':').map(Number).reduce((acc, v) => acc * 60 + v, 0);
export function psAll(): Ps[] {
  return sh('ps', ['-axo', 'pid=,ppid=,%cpu=,rss=,time=,command=']).split('\n').filter(Boolean).map((l) => {
    const m = /^\s*(\d+)\s+(\d+)\s+([\d.]+)\s+(\d+)\s+(\S+)\s+(.*)$/.exec(l)!;
    return { pid: +m[1]!, ppid: +m[2]!, cpuPct: +m[3]!, rssKb: +m[4]!, cpuSec: parseTime(m[5]!), cmd: m[6]! };
  });
}
export function descendants(all: Ps[], root: number): Set<number> {
  const s = new Set([root]);
  let grew = true;
  while (grew) { grew = false; for (const p of all) if (!s.has(p.pid) && s.has(p.ppid)) { s.add(p.pid); grew = true; } }
  return s;
}
export const pidOfCmd = (all: Ps[], needle: string) => all.find((p) => p.cmd.includes(needle) && !p.cmd.startsWith('ps '))?.pid;
export const loadavg = () => sh('uptime', []).trim().replace(/^.*load averages?: /, '');

export type Sample = { t: number; server: number; serverRssKb: number; gw: number; pgrst: number; pg: number; loadgen: number; bg: number };

export class Sampler {
  samples: Sample[] = [];
  private cpuPrev = new Map<number, number>();
  private tPrev = Date.now();
  private gwPid: number | undefined; private prPid: number | undefined; private pgPid: number | undefined;
  constructor(private serverPid: () => number | undefined, private extraMine: () => number[] = () => []) {
    if (HOSTED) return; // no local processes to sample
    const all = psAll();
    this.gwPid = pidOfCmd(all, 'loadtest/gateway.ts');
    this.prPid = pidOfCmd(all, `${STACK}/postgrest.conf`);
    this.pgPid = pidOfCmd(all, `${STACK}/pgdata`);
    if (!this.gwPid || !this.prPid || !this.pgPid) throw new Error('local stack not running (gateway / PostgREST / Postgres not found in the process list)');
  }
  /** One sample; call every ~2 s. */
  tick(): Sample {
    if (HOSTED) { const z: Sample = { t: Date.now(), server: 0, serverRssKb: 0, gw: 0, pgrst: 0, pg: 0, loadgen: 0, bg: 0 }; this.samples.push(z); return z; }
    const now = Date.now();
    const all = psAll();
    const dt = (now - this.tPrev) / 1000; this.tPrev = now;
    const cpuOf = (pids: Iterable<number>) => {
      let d = 0;
      for (const pid of pids) { const p = all.find((x) => x.pid === pid); if (!p) continue; const prev = this.cpuPrev.get(pid); if (prev !== undefined) d += p.cpuSec - prev; this.cpuPrev.set(pid, p.cpuSec); }
      return (d / dt) * 100;
    };
    const sp = this.serverPid();
    const srv = sp ? [sp] : [];
    const pgSet = this.pgPid ? descendants(all, this.pgPid) : new Set<number>();
    const lgSet = new Set<number>(); for (const p of this.extraMine()) descendants(all, p).forEach((x) => lgSet.add(x));
    const srvTree = sp ? descendants(all, sp) : new Set<number>();
    const mine = new Set<number>([...srvTree, this.gwPid!, this.prPid!, ...pgSet, ...lgSet, process.pid]);
    const bg = all.filter((p) => !mine.has(p.pid) && !p.cmd.startsWith('ps ')).reduce((s, p) => s + p.cpuPct, 0);
    const s: Sample = {
      t: now, server: cpuOf(srv), serverRssKb: srv.length ? (all.find((p) => p.pid === srv[0])?.rssKb ?? 0) : 0,
      gw: cpuOf([this.gwPid!]), pgrst: cpuOf([this.prPid!]), pg: cpuOf(pgSet), loadgen: cpuOf(lgSet), bg,
    };
    this.samples.push(s);
    return s;
  }
  topBackground(): Array<{ pid: number; cpu: number; cmd: string }> {
    if (HOSTED) return [];
    const all = psAll();
    const mine = new Set<number>([process.pid]);
    const sp = this.serverPid(); if (sp) descendants(all, sp).forEach((x) => mine.add(x));
    if (this.pgPid) descendants(all, this.pgPid).forEach((x) => mine.add(x));
    mine.add(this.gwPid!); mine.add(this.prPid!);
    return all.filter((p) => !mine.has(p.pid) && !p.cmd.startsWith('ps ')).sort((a, b) => b.cpuPct - a.cpuPct).slice(0, 5).map((p) => ({ pid: p.pid, cpu: p.cpuPct, cmd: p.cmd.slice(0, 90) }));
  }
}

/** Summary of samples inside [from, to) as the runner reports them: server CPU mean/p95/max, RSS, background CPU. */
export function summariseSamples(samples: Sample[], from: number, to: number, idleRssKb: number) {
  const ss = samples.filter((s) => s.t >= from && s.t < to && s.server > 0);
  return {
    seconds: (to - from) / 1000,
    serverCpuPctMean: mean(ss.map((s) => s.server)), serverCpuPctP95: pct(ss.map((s) => s.server), 95), serverCpuPctMax: Math.max(0, ...ss.map((s) => s.server)),
    serverRssMiBIdle: idleRssKb / 1024, serverRssMiBPeak: Math.max(0, ...ss.map((s) => s.serverRssKb)) / 1024,
    gatewayCpuPct: mean(ss.map((s) => s.gw)), postgrestCpuPct: mean(ss.map((s) => s.pgrst)), postgresCpuPct: mean(ss.map((s) => s.pg)), loadgenCpuPct: mean(ss.map((s) => s.loadgen)),
    backgroundCpuPctMean: mean(ss.map((s) => s.bg)), backgroundCpuPctMax: Math.max(0, ...ss.map((s) => s.bg)),
  };
}

// ---------- the server under test ----------
export class ServerUnderTest {
  proc: ChildProcess | null = null;
  constructor(private out: string, private label: string, private extraEnv: Record<string, string>) {}
  probeFile() { return join(this.out, `probe-${this.label}.jsonl`); }
  async start(): Promise<number> {
    if (HOSTED) { // the server is already running: only wait for it to answer /healthz
      const t = Date.now();
      for (let i = 0; i < 120; i += 1) {
        try { const r = await fetch(`${BASE}/healthz`, { signal: AbortSignal.timeout(5000) }); if (r.ok) return Date.now() - t; } catch { /* not up */ }
        await sleep(1000);
      }
      throw new Error('the hosted server did not answer /healthz');
    }
    const KEY = readFileSync(join(STACK, 'key.txt'), 'utf8').trim();
    writeFileSync(this.probeFile(), '');
    const logPath = join(this.out, `server-${this.label}.log`);
    const t0 = Date.now();
    const p = spawn(process.execPath, ['--require', join(__dirname, 'probe.cjs'), '--import', 'tsx', 'src/index.ts'], {
      cwd: SERVER_DIR,
      env: {
        ...process.env, PORT: String(PORT), NODE_ENV: 'production', TOURNAMENT_SCHEDULER_ENABLED: 'false',
        SUPABASE_URL: GW, SUPABASE_SERVICE_KEY: KEY, VITE_SUPABASE_ANON_KEY: KEY,
        // Every simulated player shares 127.0.0.1; the per-IP default limit would measure the limiter, not the server (same knob runner.ts raises).
        LIMIT_DEFAULT_MAX: '1000000',
        LOADTEST_PROBE_FILE: this.probeFile(),
        ...this.extraEnv,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    writeFileSync(logPath, '');
    const ws = createWriteStream(logPath, { flags: 'a' });
    p.stdout?.pipe(ws); p.stderr?.pipe(ws);
    this.proc = p;
    for (let i = 0; i < 120; i += 1) {
      try { const r = await fetch(`${BASE}/healthz`, { signal: AbortSignal.timeout(1500) }); if (r.ok) return Date.now() - t0; } catch { /* not up */ }
      await sleep(500);
    }
    throw new Error('server did not start (see server log in the out folder)');
  }
  async stop(): Promise<void> {
    const p = this.proc; if (!p) return; // hosted: nothing was started, nothing is stopped
    const exited = new Promise<void>((r) => p.once('exit', () => r()));
    p.kill('SIGTERM');
    await Promise.race([exited, sleep(20_000)]);
    try { p.kill('SIGKILL'); } catch { /* gone */ }
  }
  /** Event-loop lag and warn/error log lines from the in-process probe and the server log. */
  report(from: number, to: number) {
    if (HOSTED) return { lagMeanMs: 0, lagP99MsMedianWindow: 0, lagP99MsWorstWindow: 0, lagMaxMs: 0, probeCpuPctMean: 0, probeCpuPctMax: 0, heapMiBPeak: 0, series: [] as Array<{ t: number; lagP99: number; lagMax: number; cpu: number; rssMiB: number }>, logWarnErr: {} as Record<string, number> };
    const probe = readFileSync(this.probeFile(), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as { t: number; lagMeanMs: number; lagP99Ms: number; lagMaxMs: number; cpuPct: number; rss: number; heapUsed: number });
    const w = probe.filter((r) => r.t >= from && r.t < to);
    const adj = (v: number) => Math.max(0, v - 10); // the probe's 10 ms resolution is subtracted, as in runner.ts
    const logLevels: Record<string, number> = {};
    try {
      for (const line of readFileSync(join(this.out, `server-${this.label}.log`), 'utf8').split('\n')) {
        const mm = /"level":(\d+).*?"msg":"([^"]{0,80})"/.exec(line);
        if (mm && Number(mm[1]) >= 40) { const k = `${mm[1]}:${mm[2]}`; logLevels[k] = (logLevels[k] ?? 0) + 1; }
      }
    } catch { /* no log */ }
    return {
      lagMeanMs: adj(mean(w.map((r) => r.lagMeanMs))), lagP99MsMedianWindow: adj(pct(w.map((r) => r.lagP99Ms), 50) ?? 0), lagP99MsWorstWindow: adj(Math.max(0, ...w.map((r) => r.lagP99Ms))), lagMaxMs: adj(Math.max(0, ...w.map((r) => r.lagMaxMs))),
      probeCpuPctMean: mean(w.map((r) => r.cpuPct)), probeCpuPctMax: Math.max(0, ...w.map((r) => r.cpuPct)), heapMiBPeak: Math.max(0, ...w.map((r) => r.heapUsed)) / 2 ** 20,
      series: probe.map((r) => ({ t: r.t, lagP99: +adj(r.lagP99Ms).toFixed(1), lagMax: +adj(r.lagMaxMs).toFixed(1), cpu: +r.cpuPct.toFixed(1), rssMiB: +(r.rss / 2 ** 20).toFixed(0) })),
      logWarnErr: logLevels,
    };
  }
}

// ---------- operation timing ----------
export type OpStats = { n: number; ok: number; errors: Record<string, number>; ms: number[] };
export class OpBook {
  ops = new Map<string, OpStats>();
  record(op: string, ms: number, error?: string) {
    const o = this.ops.get(op) ?? { n: 0, ok: 0, errors: {}, ms: [] };
    o.n += 1;
    if (error) o.errors[error] = (o.errors[error] ?? 0) + 1; else { o.ok += 1; o.ms.push(ms); }
    this.ops.set(op, o);
  }
  summary() {
    const out: Record<string, { n: number; ok: number; errors: Record<string, number>; p50: number | null; p95: number | null; p99: number | null; max: number | null }> = {};
    for (const [k, o] of this.ops) out[k] = { n: o.n, ok: o.ok, errors: o.errors, p50: pct(o.ms, 50), p95: pct(o.ms, 95), p99: pct(o.ms, 99), max: pct(o.ms, 100) };
    return out;
  }
  errorsByKind(): Record<string, number> {
    const e: Record<string, number> = {};
    for (const [op, o] of this.ops) for (const [k, v] of Object.entries(o.errors)) e[`${op}:${k}`] = (e[`${op}:${k}`] ?? 0) + v;
    return e;
  }
}

export function printOps(ops: ReturnType<OpBook['summary']>) {
  console.log('operation'.padEnd(26) + 'n'.padStart(7) + 'ok'.padStart(7) + 'err'.padStart(6) + 'p50 ms'.padStart(9) + 'p95 ms'.padStart(9) + 'p99 ms'.padStart(9) + 'max ms'.padStart(9));
  for (const [k, o] of Object.entries(ops)) {
    console.log(k.padEnd(26) + String(o.n).padStart(7) + String(o.ok).padStart(7) + String(o.n - o.ok).padStart(6) + fmt(o.p50).padStart(9) + fmt(o.p95).padStart(9) + fmt(o.p99).padStart(9) + fmt(o.max).padStart(9));
  }
}

export function printProcs(p: ReturnType<typeof summariseSamples>, lag: ReturnType<ServerUnderTest['report']>, bgStart: string, bgEnd: string) {
  console.log(`server cpu% (ps, 100 = one core) mean ${fmt(p.serverCpuPctMean)} p95 ${fmt(p.serverCpuPctP95)} max ${fmt(p.serverCpuPctMax)}; RSS MiB idle ${fmt(p.serverRssMiBIdle)} peak ${fmt(p.serverRssMiBPeak)}; heap peak ${fmt(lag.heapMiBPeak)}`);
  console.log(`event loop lag ms (probe-adjusted) mean ${fmt(lag.lagMeanMs, 1)} p99(median window) ${fmt(lag.lagP99MsMedianWindow, 1)} worst-window p99 ${fmt(lag.lagP99MsWorstWindow, 1)} max ${fmt(lag.lagMaxMs, 1)}`);
  console.log(`other cpu% gateway ${fmt(p.gatewayCpuPct)} postgrest ${fmt(p.postgrestCpuPct)} postgres ${fmt(p.postgresCpuPct)} loadgen ${fmt(p.loadgenCpuPct)}; BACKGROUND (everything else on the machine) mean ${fmt(p.backgroundCpuPctMean)} max ${fmt(p.backgroundCpuPctMax)}; load avg start ${bgStart} end ${bgEnd}`);
  if (Object.keys(lag.logWarnErr).length) console.log(`server log warn/error lines: ${JSON.stringify(lag.logWarnErr)}`);
}

export function machineInfo() {
  return { model: sh('sysctl', ['-n', 'machdep.cpu.brand_string']).trim(), cores: Number(sh('sysctl', ['-n', 'hw.ncpu']).trim()), ramGiB: Number(sh('sysctl', ['-n', 'hw.memsize']).trim()) / 2 ** 30, node: process.version };
}

export function writeResult(out: string, name: string, result: unknown): string {
  const f = join(out, name);
  writeFileSync(f, JSON.stringify(result, null, 1));
  return f;
}

export function killAll(children: ChildProcess[]) { for (const c of children) { try { c.kill('SIGTERM'); } catch { /* gone */ } } }
