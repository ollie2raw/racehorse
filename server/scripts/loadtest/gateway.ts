/**
 * Load-test gateway (loopback only). Sits between the server under test and an OWNED local PostgREST:
 *  - strips the Supabase `/rest/v1` prefix,
 *  - answers `/auth/v1/*` with a synthetic stand-in (tokens `syn.<uuid>`, ids read once from the owned database),
 *  - counts requests, request bytes, response bytes and latency per "METHOD table" key; `GET /__stats` returns
 *    the counters and `POST /__stats/reset` clears them.
 * It refuses any non-loopback upstream. It never talks to a hosted project and holds no credentials.
 *
 *   tsx gateway.ts <port> <upstream-postgrest-url> <psql-url-for-owned-db>
 */
import http from 'node:http';
import { execFileSync } from 'node:child_process';

const [portArg, upstreamArg, dbUrl] = process.argv.slice(2);
if (!portArg || !upstreamArg || !dbUrl) throw new Error('usage: gateway.ts <port> <upstream> <db-url>');
const upstream = new URL(upstreamArg);
if (!['127.0.0.1', 'localhost'].includes(upstream.hostname)) throw new Error('refusing non-loopback upstream');
if (!/^postgresql:\/\/[^@]*@127\.0\.0\.1:/.test(dbUrl)) throw new Error('refusing non-loopback database');

const psqlBin = process.env.PSQL_BIN || '/opt/homebrew/opt/postgresql@16/bin/psql';
const loadIds = () =>
  new Set(
    execFileSync(psqlBin, ['-X', '-At', dbUrl, '-c', 'select id from auth.users'], { encoding: 'utf8' })
      .split('\n')
      .filter(Boolean),
  );
let userIds = loadIds();

type Bucket = { n: number; reqBytes: number; resBytes: number; latMs: number[]; errors: number };
let buckets = new Map<string, Bucket>();
let startedAt = Date.now();
let reqLog: Array<{ t: number; key: string; rq: number; rs: number; ms: number; fields?: Record<string, number> }> | null = null;

/** Top-level JSON field sizes of a request body (write-path attribution; sizes only, no content kept). */
function fieldSizes(body: Buffer): Record<string, number> | undefined {
  try {
    const j = JSON.parse(body.toString('utf8')) as unknown;
    const row = Array.isArray(j) ? j[0] : j;
    if (!row || typeof row !== 'object') return undefined;
    return Object.fromEntries(Object.entries(row as Record<string, unknown>).map(([k, v]) => [k, JSON.stringify(v)?.length ?? 0]));
  } catch { return undefined; }
}
const agent = new http.Agent({ keepAlive: true, maxSockets: 256 });

function keyFor(method: string, path: string): string {
  const [route] = path.split('?');
  const m = /^\/(rpc\/)?([a-z_0-9]+)/i.exec(route ?? '');
  return `${method} ${m ? `${m[1] ?? ''}${m[2]}` : route}`;
}

function pct(sorted: number[], p: number): number {
  return sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))]! : 0;
}

function snapshot() {
  const out: Record<string, unknown> = {};
  let n = 0, rq = 0, rs = 0;
  for (const [k, b] of buckets) {
    const lat = [...b.latMs].sort((a, c) => a - c);
    out[k] = { n: b.n, reqBytes: b.reqBytes, resBytes: b.resBytes, errors: b.errors, p50: pct(lat, 50), p95: pct(lat, 95), p99: pct(lat, 99) };
    n += b.n; rq += b.reqBytes; rs += b.resBytes;
  }
  const cpu = process.cpuUsage();
  return { elapsedMs: Date.now() - startedAt, total: { n, reqBytes: rq, resBytes: rs }, cpuMs: (cpu.user + cpu.system) / 1000, rss: process.memoryUsage().rss, buckets: out };
}

const server = http.createServer((req, res) => {
  const chunks: Buffer[] = [];
  req.on('data', (c: Buffer) => chunks.push(c));
  req.on('end', () => {
    const body = Buffer.concat(chunks);
    const method = req.method ?? 'GET';
    const url = req.url ?? '/';
    const json = (status: number, payload: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(payload));
    };
    if (url === '/__stats') return json(200, snapshot());
    if (url === '/__stats/reset') {
      buckets = new Map();
      startedAt = Date.now();
      return json(200, { ok: true });
    }
    if (url === '/__log/start') { reqLog = []; return json(200, { ok: true }); }
    if (url === '/__log/stop') { const l = reqLog ?? []; reqLog = null; return json(200, l); }
    if (url === '/__reload-users') {
      userIds = loadIds();
      return json(200, { users: userIds.size });
    }
    if (url.startsWith('/auth/v1/')) {
      const p = url.split('?')[0]!;
      if (method === 'GET' && p === '/auth/v1/user') {
        const token = String(req.headers.authorization ?? '').replace(/^Bearer\s+/i, '');
        const id = token.startsWith('syn.') ? token.slice(4) : '';
        return userIds.has(id) ? json(200, { id, aud: 'authenticated', role: 'authenticated' }) : json(401, { message: 'invalid token' });
      }
      // Just enough admin and password-grant surface for scripts/rankedRestartChaos.ts (throwaway accounts, loopback only). Values are validated
      // against strict patterns because they go into SQL text for the owned scratch database.
      const SAFE_EMAIL = /^[a-z0-9._+-]{1,80}@[a-z0-9.-]{1,60}$/i;
      const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      const q = (sql: string) => execFileSync(psqlBin, ['-X', '-At', dbUrl, '-c', sql], { encoding: 'utf8' }).trim();
      if (method === 'POST' && p === '/auth/v1/admin/users') {
        let b: { email?: string } = {};
        try { b = JSON.parse(body.toString('utf8')) as { email?: string }; } catch { /* below */ }
        if (!b.email || !SAFE_EMAIL.test(b.email)) return json(422, { message: 'bad email' });
        const id = q(`insert into auth.users (id, email) values (gen_random_uuid(), '${b.email.toLowerCase()}') returning id`).split('\n')[0]!;
        userIds.add(id);
        return json(200, { id, email: b.email });
      }
      if (method === 'POST' && p === '/auth/v1/token' && url.includes('grant_type=password')) {
        let b: { email?: string } = {};
        try { b = JSON.parse(body.toString('utf8')) as { email?: string }; } catch { /* below */ }
        if (!b.email || !SAFE_EMAIL.test(b.email)) return json(400, { message: 'bad email' });
        const id = q(`select id from auth.users where email = '${b.email.toLowerCase()}'`);
        return UUID.test(id) ? json(200, { access_token: `syn.${id}`, token_type: 'bearer', user: { id } }) : json(400, { message: 'invalid login' });
      }
      const del = /^\/auth\/v1\/admin\/users\/([0-9a-f-]{36})$/i.exec(p);
      if (method === 'DELETE' && del && UUID.test(del[1]!)) {
        try { q(`delete from auth.users where id = '${del[1]}'`); } catch { /* rows still reference it: the chaos script cleans its own rows first */ }
        userIds.delete(del[1]!);
        return json(200, {});
      }
      return json(404, { message: 'not implemented by the load-test stand-in' });
    }
    const path = url.replace(/^\/rest\/v1/, '') || '/';
    const key = keyFor(method, path);
    const t0 = performance.now();
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries(req.headers)) {
      if (typeof v === 'string' && !['host', 'connection', 'content-length'].includes(k)) headers[k] = v;
    }
    headers['content-length'] = String(body.length);
    const up = http.request({ host: upstream.hostname, port: upstream.port, path, method, headers, agent }, (ur) => {
      const rc: Buffer[] = [];
      ur.on('data', (c: Buffer) => rc.push(c));
      ur.on('end', () => {
        const payload = Buffer.concat(rc);
        const b = buckets.get(key) ?? { n: 0, reqBytes: 0, resBytes: 0, latMs: [], errors: 0 };
        b.n += 1; b.reqBytes += body.length; b.resBytes += payload.length; b.latMs.push(performance.now() - t0);
        if ((ur.statusCode ?? 500) >= 400) b.errors += 1;
        buckets.set(key, b);
        reqLog?.push({ t: Date.now(), key, rq: body.length, rs: payload.length, ms: performance.now() - t0, fields: method === 'GET' ? undefined : fieldSizes(body) });
        const h = { ...ur.headers } as Record<string, string | string[] | undefined>;
        delete h['transfer-encoding']; delete h['connection'];
        h['content-length'] = String(payload.length);
        res.writeHead(ur.statusCode ?? 502, h as http.OutgoingHttpHeaders);
        res.end(payload);
      });
    });
    up.on('error', () => {
      const b = buckets.get(key) ?? { n: 0, reqBytes: 0, resBytes: 0, latMs: [], errors: 0 };
      b.n += 1; b.errors += 1; b.reqBytes += body.length;
      buckets.set(key, b);
      res.statusCode = 502;
      res.end();
    });
    up.end(body);
  });
});
server.listen(Number(portArg), '127.0.0.1', () => process.stdout.write(`gateway listening ${portArg} users=${userIds.size}\n`));
