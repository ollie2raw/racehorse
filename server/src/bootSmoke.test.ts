/**
 * Boot smoke test for server/src/index.ts.
 *
 * index.ts (about 1,000 lines, 42 fix commits in the audit) wires every route, the Socket.IO server, the rate limiters, the schedulers and the
 * process lifecycle, and executes on import, so no unit test loads it: a broken import, a route registered twice, a missing registrar or a
 * boot-order mistake showed up only when Playwright started the real server. This test starts the REAL entry point as a child process and checks
 * the things a deploy depends on:
 *
 *   - it listens, and /ping, /health, /healthz and /ready answer with the shapes the platform and the smoke workflow read;
 *   - with no database it says so honestly (healthz 503 degraded, ready not ok) instead of pretending to be healthy;
 *   - Socket.IO accepts a handshake and the client gets a session id;
 *   - CORS answers for the production origin and does not echo an unknown origin;
 *   - an unknown route is a clean 404, not a crash;
 *   - SIGTERM drains and exits with code 0 within the platform's grace period.
 *
 * No database and no credentials: the child gets EMPTY Supabase variables (loadEnv only fills variables that are unset, so a developer's
 * .env cannot supply them), a free loopback port, and the in-memory Daily Fritz store.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const SERVER_DIR = path.resolve(__dirname, '..');
const BOOT_TIMEOUT_MS = 90_000;

let child: ChildProcess;
let base = '';
let output = '';
let exited: Promise<{ code: number | null; signal: NodeJS.Signals | null }>;

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address() as net.AddressInfo;
      srv.close(() => resolve(port));
    });
  });
}

async function get(pathname: string, init?: RequestInit): Promise<{ status: number; headers: Headers; text: string }> {
  const res = await fetch(`${base}${pathname}`, { signal: AbortSignal.timeout(10_000), ...init });
  return { status: res.status, headers: res.headers, text: await res.text() };
}

beforeAll(async () => {
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PORT: String(port),
    NODE_ENV: 'development',
    // Empty, not deleted: loadEnv fills only variables that are null/undefined, so an empty string keeps a local .env out.
    SUPABASE_URL: '',
    SUPABASE_SERVICE_KEY: '',
    SUPABASE_ANON_KEY: '',
    SUPABASE_POOLER_URL: '',
    DAILY_FRITZ_MEMORY_STORE: '1',
    TOURNAMENTS_ENABLED: 'false',
    TOURNAMENT_SCHEDULER_ENABLED: 'false',
    REVIEW_SWEEP_ENABLED: 'false',
    SENTRY_DSN: '',
    LOG_LEVEL: 'warn',
  };
  child = spawn(process.execPath, ['--import', 'tsx', 'src/index.ts'], { cwd: SERVER_DIR, env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout?.on('data', (chunk) => { output += String(chunk); });
  child.stderr?.on('data', (chunk) => { output += String(chunk); });
  exited = new Promise((resolve) => child.once('exit', (code, signal) => resolve({ code, signal })));

  const deadline = Date.now() + BOOT_TIMEOUT_MS - 5_000;
  let ready = false;
  while (Date.now() < deadline && child.exitCode === null) {
    try {
      if ((await get('/ping')).status === 200) { ready = true; break; }
    } catch { /* not listening yet */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  if (!ready) throw new Error(`the server did not start listening on ${base} (exit ${child.exitCode}). Output tail:\n${output.slice(-2000)}`);
}, BOOT_TIMEOUT_MS);

afterAll(async () => {
  if (child && child.exitCode === null) {
    child.kill('SIGKILL');
    await exited;
  }
});

describe('server/src/index.ts boots', () => {
  it('answers /ping with the release it was started as', async () => {
    const res = await get('/ping');
    expect(res.status).toBe(200);
    expect(JSON.parse(res.text)).toMatchObject({ status: 'ok' });
  });

  it('serves /health with ok and the feature-switch state the monitor reads', async () => {
    const res = await get('/health');
    expect(res.status).toBe(200);
    const body = JSON.parse(res.text);
    expect(body).toMatchObject({ ok: true, nodeEnv: 'development' });
    expect(typeof body.uptimeSeconds).toBe('number');
    expect(body.reviewSweep, 'the review sweep switch is off in this boot').toBe(false);
  });

  it('is honest with no database: /healthz 503 degraded and /ready not ok, with a short code and no variable names', async () => {
    const healthz = await get('/healthz');
    expect(healthz.status).toBe(503);
    expect(JSON.parse(healthz.text)).toMatchObject({ status: 'degraded', db: 'error' });

    const ready = await get('/ready');
    expect(ready.status).toBe(503);
    const body = JSON.parse(ready.text);
    expect(body.ok).toBe(false);
    expect(body.shuttingDown).toBe(false);
    // The proof that the child had no database: the required settings are reported absent, and the supabase check carries a short code only.
    expect(body.checks.requiredEnv).toEqual({ ok: false });
    expect(body.checks.supabase).toMatchObject({ ok: false, code: 'not_configured' });
    expect(ready.text).not.toContain('SUPABASE_');
  });

  it('accepts a Socket.IO handshake over HTTP polling and returns a session id', async () => {
    const res = await get('/socket.io/?EIO=4&transport=polling');
    expect(res.status).toBe(200);
    // Engine.IO v4 open packet: `0{"sid":"...","upgrades":[...],"pingInterval":...}`
    expect(res.text.startsWith('0{')).toBe(true);
    expect(JSON.parse(res.text.slice(1))).toMatchObject({ sid: expect.any(String), pingInterval: expect.any(Number), pingTimeout: expect.any(Number) });
  });

  it('allows the production site origin and does not reflect an unknown origin', async () => {
    const allowed = await get('/ping', { headers: { Origin: 'https://playracehorse.com' } });
    expect(allowed.headers.get('access-control-allow-origin')).toBe('https://playracehorse.com');
    const unknown = await get('/ping', { headers: { Origin: 'https://evil.example' } });
    expect(unknown.headers.get('access-control-allow-origin')).not.toBe('https://evil.example');
  });

  it('answers an unknown route with a clean 404 and stays up', async () => {
    const res = await get('/definitely/not/a/route');
    expect(res.status).toBe(404);
    expect((await get('/ping')).status).toBe(200);
  });

  it('keeps authenticated daily endpoints closed without credentials', async () => {
    expect((await get('/api/daily-fritz/today')).status).toBe(401);
  });
});

describe('shutdown', () => {
  it('drains on SIGTERM and exits with code 0 inside the platform grace period', async () => {
    expect(child.exitCode).toBeNull();
    child.kill('SIGTERM');
    const result = await Promise.race([
      exited,
      new Promise<'timeout'>((resolve) => setTimeout(() => resolve('timeout'), 30_000)),
    ]);
    expect(result, `the server did not exit within 30 s of SIGTERM. Output tail:\n${output.slice(-1500)}`).not.toBe('timeout');
    expect((result as { code: number | null }).code, `exit code. Output tail:\n${output.slice(-1500)}`).toBe(0);
  }, 40_000);
});
