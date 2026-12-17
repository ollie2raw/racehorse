/**
 * A local, in-memory stand-in for the slice of Supabase (auth + PostgREST) the game server uses, for the
 * multiplayer playtest suite. It is the ONLY "database" the suite ever talks to. It listens on loopback, keeps
 * everything in memory, and is thrown away with the process.
 *
 * Auth:   GET /auth/v1/user  with `Bearer tok_<uuid>[_anything]` answers that uuid's user; `outage` mode answers 503.
 * REST:   a small table store with PostgREST-style `col=eq.value` / `in.(a,b)` filters, upsert (`on_conflict`),
 *         `Prefer: return=representation`, and the single-object Accept header. Unknown tables behave as empty,
 *         so unrelated server background work (review sweep, daily jobs) is harmless.
 * RPC:    `persist_room_live_session` upserts the live row (and entries); `next_room_writer_epoch` counts up;
 *         every other RPC answers `null`.
 * Control: POST /__ctl/outage {on:boolean}   POST /__ctl/reset   GET /__ctl/state
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';

type Row = Record<string, unknown>;

export type FakeSupabase = {
  url: string;
  port: number;
  close(): Promise<void>;
  setOutage(on: boolean): void;
  reset(): void;
  seed(table: string, rows: Row[]): void;
  rows(table: string): Row[];
  authCalls(): { total: number; ok: number; unavailable: number };
};

const USER_RE = /^tok_([0-9a-f-]{36})/i;

class UnsupportedFilter extends Error {}

function matches(row: Row, query: URLSearchParams): boolean {
  for (const [key, raw] of query.entries()) {
    if (['select', 'limit', 'offset', 'order', 'on_conflict', 'columns'].includes(key)) continue;
    if (key === 'or' || key === 'and') throw new UnsupportedFilter(`filter ${key}= is not supported by the playtest stub`);
    const dot = raw.indexOf('.');
    if (dot < 0) throw new UnsupportedFilter(`filter ${key}=${raw} is not supported by the playtest stub`);
    const op = raw.slice(0, dot);
    const value = raw.slice(dot + 1);
    const cell = row[key];
    const cellText = cell === null || cell === undefined ? 'null' : String(cell);
    const num = (v: string) => Number(v);
    if (op === 'eq') { if (cellText !== value) return false; }
    else if (op === 'neq') { if (cellText === value) return false; }
    else if (op === 'is') { if (cellText !== value) return false; }
    else if (op === 'in') {
      const set = value.replace(/^\(|\)$/g, '').split(',').map((s) => s.replace(/^"|"$/g, ''));
      if (!set.includes(cellText)) return false;
    }
    else if (op === 'gt') { if (!(num(cellText) > num(value))) return false; }
    else if (op === 'gte') { if (!(num(cellText) >= num(value))) return false; }
    else if (op === 'lt') { if (!(num(cellText) < num(value))) return false; }
    else if (op === 'lte') { if (!(num(cellText) <= num(value))) return false; }
    else throw new UnsupportedFilter(`operator ${op} on ${key} is not supported by the playtest stub`);
  }
  return true;
}

export async function startFakeSupabase(port = 0): Promise<FakeSupabase> {
  const tables = new Map<string, Row[]>();
  let outage = false;
  let epoch = 0;
  const auth = { total: 0, ok: 0, unavailable: 0 };
  const table = (name: string): Row[] => {
    let t = tables.get(name);
    if (!t) { t = []; tables.set(name, t); }
    return t;
  };
  const primaryKey = (name: string): string =>
    name === 'room_live_sessions' ? 'room_code' : name === 'profiles' ? 'id' : 'id';

  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => { try {
      const url = new URL(req.url ?? '/', 'http://localhost');
      const bodyText = Buffer.concat(chunks).toString('utf8');
      let body: unknown = null;
      if (bodyText) { try { body = JSON.parse(bodyText); } catch { body = null; } }
      const cors: Record<string, string> = {
        'access-control-allow-origin': String(req.headers.origin ?? '*'),
        'access-control-allow-headers': String(req.headers['access-control-request-headers'] ?? '*'),
        'access-control-allow-methods': 'GET,POST,PATCH,PUT,DELETE,OPTIONS',
        'access-control-expose-headers': 'content-range',
        vary: 'origin',
      };
      if (req.method === 'OPTIONS') { res.writeHead(204, cors); res.end(); return; }
      const send = (status: number, payload?: unknown, headers: Record<string, string> = {}) => {
        res.writeHead(status, { 'content-type': 'application/json', ...cors, ...headers });
        res.end(payload === undefined ? '' : JSON.stringify(payload));
      };

      if (url.pathname.startsWith('/__ctl/')) {
        if (url.pathname === '/__ctl/outage') { outage = Boolean((body as { on?: boolean } | null)?.on); return send(200, { outage }); }
        if (url.pathname === '/__ctl/seed') {
          const { table: name, rows } = body as { table: string; rows: Row[] };
          const t = table(name); const pk = primaryKey(name);
          for (const r of rows) { const i = t.findIndex((x) => x[pk] === r[pk]); if (i >= 0) t[i] = { ...t[i], ...r }; else t.push({ ...r }); }
          return send(200, { seeded: rows.length });
        }
        if (url.pathname === '/__ctl/reset') { tables.clear(); outage = false; return send(200, {}); }
        return send(200, { outage, auth, tables: Object.fromEntries([...tables].map(([k, v]) => [k, v.length])) });
      }

      if (url.pathname === '/auth/v1/user') {
        auth.total += 1;
        if (outage) { auth.unavailable += 1; return send(503, { message: 'upstream unavailable (test outage)' }); }
        const token = (req.headers.authorization ?? '').replace(/^Bearer\s+/i, '');
        const m = USER_RE.exec(token);
        if (!m) return send(401, { message: 'invalid token' });
        auth.ok += 1;
        return send(200, { id: m[1], aud: 'authenticated', role: 'authenticated', email: `${m[1].slice(0, 8)}@mp-playtest.invalid`, user_metadata: {} });
      }
      if (url.pathname.startsWith('/auth/v1/')) return send(404, { message: 'not implemented in the playtest stub' });

      if (url.pathname.startsWith('/rest/v1/rpc/')) {
        const fn = url.pathname.slice('/rest/v1/rpc/'.length);
        if (outage) return send(503, { message: 'upstream unavailable (test outage)' });
        if (fn === 'next_room_writer_epoch') { epoch += 1; return send(200, epoch); }
        if (fn === 'persist_room_live_session') {
          const args = (body ?? {}) as { p_session?: Row; p_entries?: Row[] };
          const session = args.p_session ?? {};
          const t = table('room_live_sessions');
          const i = t.findIndex((r) => r.room_code === session.room_code);
          if (i >= 0) t[i] = { ...t[i], ...session }; else t.push({ ...session });
          for (const e of args.p_entries ?? []) {
            const entries = table('room_live_session_entries');
            const j = entries.findIndex((r) => r.room_code === session.room_code && r.stream === e.stream && r.idx === e.idx);
            const row = { room_code: session.room_code, ...e };
            if (j >= 0) entries[j] = row; else entries.push(row);
          }
          return send(200, null);
        }
        return send(200, null);
      }

      const m = /^\/rest\/v1\/([a-z_0-9]+)$/.exec(url.pathname);
      if (!m) return send(404, { message: 'not found' });
      if (outage) return send(503, { message: 'upstream unavailable (test outage)' });
      const name = m[1];
      const t = table(name);
      const prefer = String(req.headers.prefer ?? '');
      const wantRows = /return=representation/.test(prefer);
      const single = /vnd\.pgrst\.object/.test(String(req.headers.accept ?? ''));
      const out = (rows: Row[], status = 200) => {
        if (single) return rows.length === 1 ? send(status, rows[0]) : send(406, { message: 'expected a single row' });
        return send(status, rows);
      };

      if (req.method === 'GET' || req.method === 'HEAD') {
        const limit = Number(url.searchParams.get('limit') ?? Infinity);
        return out(t.filter((r) => matches(r, url.searchParams)).slice(0, Number.isFinite(limit) ? limit : undefined));
      }
      if (req.method === 'POST') {
        const incoming = (Array.isArray(body) ? body : [body]).filter(Boolean) as Row[];
        const pk = url.searchParams.get('on_conflict') ?? primaryKey(name);
        const stored: Row[] = [];
        for (const row of incoming) {
          const withId = name === 'matchmaking_matches' && !row.id ? { ...row, id: crypto.randomUUID() } : row;
          const keys = pk.split(',');
          const i = keys.some((k) => withId[k] === undefined) ? -1 : t.findIndex((r) => keys.every((k) => r[k] === withId[k]));
          if (i >= 0) { t[i] = { ...t[i], ...withId }; stored.push(t[i]); } else { t.push({ ...withId }); stored.push(withId); }
        }
        return wantRows ? send(201, stored) : send(201);
      }
      if (req.method === 'PATCH') {
        const hit = t.filter((r) => matches(r, url.searchParams));
        for (const r of hit) Object.assign(r, body ?? {});
        return wantRows ? send(200, hit) : send(204);
      }
      if (req.method === 'DELETE') {
        const keep = t.filter((r) => !matches(r, url.searchParams));
        const removed = t.length - keep.length;
        t.length = 0; t.push(...keep);
        return wantRows ? send(200, []) : (removed, send(204));
      }
      return send(405, { message: 'method not allowed' });
    } catch (e) {
      res.writeHead(e instanceof UnsupportedFilter ? 400 : 500, { 'content-type': 'application/json', 'access-control-allow-origin': '*' });
      res.end(JSON.stringify({ message: e instanceof Error ? e.message : String(e), stub: 'unsupported' }));
    } });
  });

  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));
  const actual = (server.address() as AddressInfo).port;
  return {
    url: `http://127.0.0.1:${actual}`,
    port: actual,
    close: () => new Promise((resolve) => { server.closeAllConnections?.(); server.close(() => resolve()); }),
    setOutage: (on) => { outage = on; },
    reset: () => { tables.clear(); outage = false; },
    seed: (name, rows) => { const t = table(name); const pk = primaryKey(name); for (const r of rows) { const i = t.findIndex((x) => x[pk] === r[pk]); if (i >= 0) t[i] = { ...t[i], ...r }; else t.push({ ...r }); } },
    rows: (name) => [...table(name)],
    authCalls: () => ({ ...auth }),
  };
}
