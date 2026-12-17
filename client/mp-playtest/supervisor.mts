/**
 * Playtest supervisor: owns the local fake Supabase and the local game-server process, and exposes a tiny control API
 * on loopback so a test can stop, hard-kill and restart the server and flip the fake auth service into an outage.
 *
 * SAFETY: this process never reads or forwards any real Supabase setting. The game server is started with an explicit
 * environment (fake URL on 127.0.0.1, fake key); every inherited Supabase, database, Sentry, PostHog, Render or Vercel variable is dropped.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startFakeSupabase } from './fakeSupabase.ts';
import { CLIENT_PORT, PROBE_PORT, GAME_PORT, GAME_URL, STUB_PORT, STUB_URL, SUPERVISOR_PORT } from './ports.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const serverDir = path.resolve(here, '../../server');
const stub = await startFakeSupabase(STUB_PORT);
let child: ChildProcess | null = null;
let log: string[] = [];
let startedAt = 0;

const ALLOWED = /^(PATH|HOME|USER|LOGNAME|SHELL|TMPDIR|TMP|TEMP|LANG|LC_[A-Z_]+|TERM|TZ|NODE_OPTIONS|NODE_PATH|npm_config_[a-z_]+)$/;
// Keys server/.env (loaded by server/src/loadEnv.ts for anything left unset) could otherwise refill with real values.
const BLANKED = ['SENTRY_DSN', 'POSTHOG_API_KEY', 'POSTHOG_KEY', 'SUPABASE_POOLER_URL', 'DATABASE_URL', 'SUPABASE_DB_URL', 'ADMIN_SECRET', 'DAILY_PUZZLE_CRON_SECRET', 'RACEHORSE_ALLOW_PRODUCTION_SUPABASE', 'CLIENT_URL', 'SERVER_URL', 'RESEND_API_KEY', 'OPENAI_API_KEY', 'ANTHROPIC_API_KEY'];

function cleanEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(process.env)) if (ALLOWED.test(k)) env[k] = v;
  for (const k of BLANKED) env[k] = '';
  return {
    ...env,
    PORT: String(GAME_PORT),
    MP_PLAYTEST_PROBE_PORT: String(PROBE_PORT),
    NODE_ENV: 'development',
    SUPABASE_URL: STUB_URL,
    SUPABASE_SERVICE_KEY: 'local-playtest-fake-key',
    CORS_ALLOWED_ORIGINS: `http://localhost:${CLIENT_PORT}`,
    MP_PRIVATE_CERT_MODE: '1',
    E2E_INSPECT: '1',
    REVIEW_SWEEP_ENABLED: 'false',
    DAILY_FRITZ_MEMORY_STORE: '1',
  };
}

/** Inspect the environment the server will really get: every URL-ish value must be empty or loopback. */
function assertLoopback(): void {
  const e = cleanEnv();
  if (e.SUPABASE_URL !== STUB_URL || !/^http:\/\/127\.0\.0\.1:\d+$/.test(String(e.SUPABASE_URL))) throw new Error('refusing: SUPABASE_URL is not the local stub');
  for (const [k, v] of Object.entries(e)) {
    if (typeof v === 'string' && /^https?:\/\//i.test(v) && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/.test(v)) throw new Error(`refusing: ${k} points at a non-local host`);
  }
}

async function waitReady(timeoutMs = 60_000): Promise<void> {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    try {
      const r = await fetch(`${GAME_URL}/ping`, { signal: AbortSignal.timeout(1500) });
      if (r.ok) return;
    } catch { /* not yet */ }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error('game server did not become ready');
}

async function start(): Promise<void> {
  if (child) return;
  assertLoopback();
  log = [];
  const c = spawn(process.execPath, ['--import', 'tsx', '--import', path.resolve(here, 'serverProbe.mts'), 'src/index.ts'], { cwd: serverDir, env: cleanEnv(), stdio: ['ignore', 'pipe', 'pipe'] });
  const keep = (b: Buffer) => { log.push(...b.toString().split('\n').filter(Boolean)); if (log.length > 400) log = log.slice(-400); };
  c.stdout?.on('data', keep); c.stderr?.on('data', keep);
  c.on('exit', () => { if (child === c) child = null; });
  child = c;
  startedAt = Date.now();
  await waitReady();
}

async function stop(signal: NodeJS.Signals): Promise<void> {
  const c = child;
  if (!c) return;
  const exited = new Promise<void>((resolve) => c.once('exit', () => resolve()));
  c.kill(signal);
  await Promise.race([exited, new Promise((r) => setTimeout(r, 8000))]);
  if (child === c) { c.kill('SIGKILL'); await exited; }
  child = null;
}

const api = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
  const ok = (extra: object = {}) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ ok: true, running: Boolean(child), ...extra })); };
  try {
    if (url.pathname === '/health') return ok();
    if (url.pathname === '/start') { await start(); return ok(); }
    if (url.pathname === '/stop') { await stop('SIGTERM'); return ok(); }
    if (url.pathname === '/kill') { await stop('SIGKILL'); return ok(); }
    if (url.pathname === '/restart') { await stop('SIGTERM'); await start(); return ok(); }
    if (url.pathname === '/hardrestart') { await stop('SIGKILL'); await start(); return ok(); }
    if (url.pathname === '/outage') { stub.setOutage(Boolean(body.on)); return ok({ outage: Boolean(body.on) }); }
    if (url.pathname === '/seed') { stub.seed(String(body.table), body.rows as Array<Record<string, unknown>>); return ok(); }
    if (url.pathname === '/reset') { stub.reset(); return ok(); }
    if (url.pathname === '/state') return ok({ auth: stub.authCalls(), uptimeMs: child ? Date.now() - startedAt : 0, liveRows: stub.rows('room_live_sessions').length, liveSessions: stub.rows('room_live_sessions').map((r) => ({ room: r.room_code, status: r.status, seq: r.game_state_sequence, evSeq: r.last_event_sequence })) });
    if (url.pathname === '/probe') { try { const r = await fetch(`http://127.0.0.1:${PROBE_PORT}/probe`); return ok({ probe: await r.json() }); } catch (e) { return ok({ probe: { error: String(e) } }); } }
    if (url.pathname === '/log') return ok({ log: log.slice(-Number(url.searchParams.get('n') ?? 60)) });
    res.writeHead(404); res.end();
  } catch (e) {
    res.writeHead(500, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: false, error: e instanceof Error ? e.message : String(e) }));
  }
});
api.listen(SUPERVISOR_PORT, '127.0.0.1', () => console.log(`mp-playtest supervisor on :${SUPERVISOR_PORT}`));
await start();
const shutdown = async () => { await stop('SIGKILL'); await stub.close(); api.close(); process.exit(0); };
process.on('SIGINT', shutdown); process.on('SIGTERM', shutdown);
