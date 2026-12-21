/**
 * Write-path measurement: ONE pair plays complete games against the owned stack while the gateway logs every
 * database request (method, table, bytes, per-field sizes). Output is attributed per move, per hand and per game.
 *   tsx writepath.ts --games 3 --win 30 --out DIR
 * Requires the same stack as runner.ts (LT_STACK_DIR with key.txt).
 */
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

const args = process.argv.slice(2);
const arg = (n: string, d: string) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1]! : d; };
const GAMES = Number(arg('games', '3'));
const WIN = arg('win', '30');
const OUT = resolve(arg('out', '.'));
const STACK = process.env.LT_STACK_DIR ?? '';
const PORT = 3198;
const GW = `http://127.0.0.1:${process.env.LT_GW_PORT ?? '55473'}`;
const KEY = readFileSync(join(STACK, 'key.txt'), 'utf8').trim();
const SERVER_DIR = resolve(__dirname, '../..');
mkdirSync(OUT, { recursive: true });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const server = spawn(process.execPath, ['--import', 'tsx', 'src/index.ts'], {
    cwd: SERVER_DIR, stdio: 'ignore',
    env: { ...process.env, PORT: String(PORT), NODE_ENV: 'production', TOURNAMENT_SCHEDULER_ENABLED: 'false', SUPABASE_URL: GW, SUPABASE_SERVICE_KEY: KEY, VITE_SUPABASE_ANON_KEY: KEY },
  });
  for (let i = 0; i < 100; i += 1) { try { if ((await fetch(`http://127.0.0.1:${PORT}/healthz`)).ok) break; } catch { /* wait */ } await sleep(500); }
  await sleep(4000);
  await fetch(`${GW}/__log/start`);
  const out = join(OUT, `writepath-lg-${WIN}.json`);
  const endAt = Date.now() + 25 * 60_000;
  // stop after GAMES completed games: poll the output only at the end, so run with a long horizon and kill via marker
  const lg = spawn(process.execPath, ['--import', 'tsx', join(__dirname, 'loadgen.ts')], {
    cwd: SERVER_DIR, stdio: ['ignore', 'ignore', 'inherit'],
    env: { ...process.env, LT_URL: `http://127.0.0.1:${PORT}`, LT_START: '1', LT_ACTIVE_PAIRS: '1', LT_END_AT: String(endAt), LT_OUT: out, LT_WIN: WIN, LT_THINK_MEAN_MS: '300', LT_RAMP_MS: '1', LT_EVENTS: '1' },
  });
  // count completed games from the gateway log (one room_match_logs insert per game)
  let logged: any[] = [];
  const t0 = Date.now();
  while (Date.now() - t0 < 24 * 60_000) {
    await sleep(5000);
    const snap = (await (await fetch(`${GW}/__stats`)).json()) as any;
    const done = snap.buckets['POST room_match_logs']?.n ?? 0;
    if (done >= GAMES) break;
  }
  logged = (await (await fetch(`${GW}/__log/stop`)).json()) as any[];
  lg.kill('SIGTERM'); server.kill('SIGTERM');
  writeFileSync(join(OUT, `writepath-requests-${WIN}.json`), JSON.stringify(logged));
  process.stdout.write(`captured ${logged.length} requests\n`);
  process.exit(0);
}
void main();
