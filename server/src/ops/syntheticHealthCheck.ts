/**
 * Synthetic health check for production (item: docs/ops/synthetic-health-check-owner-steps.md).
 *
 * Plain functions with an injected `fetch` so the logic is unit-tested without a network. It makes only the calls a real player's app makes, as one
 * dedicated test account, and prints nothing that is secret (the access token is never logged or returned).
 *
 *   public:  /healthz (database ok), /ready (game engine consistent), /health (answers), Daily Fritz /today without sign-in (401), the website (200, CSP names the server)
 *   signed in (only when the four SYNTHETIC_* values are set): sign in, Daily Fritz /today (200 with a run date), start a verified Fritz match and resolve it
 *
 * The Fritz step is the server half of a game (start, then resolve): it checks that the server can issue a verified deal and write the match row. It does not
 * play moves, so it never writes a rated game or touches the test account's rating.
 */
export type CheckResult = { name: string; ok: boolean; skipped?: boolean; detail: string; ms: number };

export type SyntheticConfig = {
  serverUrl: string;
  siteUrl: string;
  supabaseUrl?: string;
  anonKey?: string;
  email?: string;
  password?: string;
  timeoutMs?: number;
  now?: () => number;
  matchId?: () => string;
};

type Fetch = typeof fetch;

const short = (value: unknown): string => String(value ?? '').replace(/\s+/g, ' ').slice(0, 160);

async function timed(name: string, ms: () => number, run: () => Promise<string>): Promise<CheckResult> {
  const t0 = ms();
  try {
    const detail = await run();
    return { name, ok: true, detail, ms: ms() - t0 };
  } catch (error) {
    return { name, ok: false, detail: short(error instanceof Error ? error.message : error), ms: ms() - t0 };
  }
}

export function syntheticCredentialsPresent(c: SyntheticConfig): boolean {
  return Boolean(c.supabaseUrl && c.anonKey && c.email && c.password);
}

export async function runSyntheticChecks(config: SyntheticConfig, f: Fetch = fetch): Promise<CheckResult[]> {
  const now = config.now ?? Date.now;
  const timeoutMs = config.timeoutMs ?? 15_000;
  const server = config.serverUrl.replace(/\/+$/, '');
  const site = config.siteUrl.replace(/\/+$/, '');
  const get = (url: string, init: RequestInit = {}) => f(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  const json = async (res: Response): Promise<any> => { try { return await res.json(); } catch { return null; } };
  const out: CheckResult[] = [];

  out.push(await timed('server /healthz: database reachable', now, async () => {
    const res = await get(`${server}/healthz`);
    const body = await json(res);
    if (res.status !== 200 || body?.db !== 'ok') throw new Error(`status ${res.status}, db=${short(body?.db)}`);
    return 'db ok';
  }));

  out.push(await timed('server /ready: game engine consistent, strict invariants', now, async () => {
    const res = await get(`${server}/ready`);
    const body = await json(res);
    const gc = body?.gameCore;
    if (!gc) throw new Error(`status ${res.status}: no gameCore field`);
    if (gc.consistent !== true) throw new Error(`gameCore.consistent=${short(gc.consistent)} (${short(gc.reason)})`);
    if (gc.softInvariants === true) throw new Error('soft invariants are on in production');
    return `status ${res.status}, consistent`;
  }));

  out.push(await timed('server /health: answers', now, async () => {
    const res = await get(`${server}/health`);
    const body = await json(res);
    if (res.status !== 200 || !body) throw new Error(`status ${res.status}`);
    return `status 200, liveRooms ${short(body?.reviewYield?.liveRooms ?? 'n/a')}, release ${short(body?.release ?? 'n/a').slice(0, 8)}`;
  }));

  out.push(await timed('Daily Fritz /today without sign-in answers 401 (not 5xx, not HTML)', now, async () => {
    const res = await get(`${server}/api/daily-fritz/today`);
    if (res.status !== 401) throw new Error(`status ${res.status}`);
    return '401';
  }));

  out.push(await timed('website answers and its CSP names the game server', now, async () => {
    const res = await get(site, { redirect: 'follow' });
    if (res.status !== 200) throw new Error(`status ${res.status}`);
    const csp = res.headers.get('content-security-policy') ?? '';
    const host = new URL(server).host;
    if (!csp.includes(host)) throw new Error(`CSP does not name ${host}`);
    return 'status 200, CSP ok';
  }));

  if (!syntheticCredentialsPresent(config)) {
    out.push({ name: 'signed-in checks', ok: true, skipped: true, ms: 0, detail: 'skipped: the SYNTHETIC_* secrets are not set' });
    return out;
  }

  let token = '';
  let userId = '';
  const signedIn = await timed('test account signs in', now, async () => {
    const res = await get(`${config.supabaseUrl!.replace(/\/+$/, '')}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: { apikey: config.anonKey!, 'content-type': 'application/json' },
      body: JSON.stringify({ email: config.email, password: config.password }),
    });
    const body = await json(res);
    if (res.status !== 200 || typeof body?.access_token !== 'string') throw new Error(`sign-in status ${res.status}`);
    token = body.access_token;
    userId = typeof body?.user?.id === 'string' ? body.user.id : '';
    if (!userId) throw new Error('sign-in returned no user id');
    return 'signed in';
  });
  out.push(signedIn);
  if (!signedIn.ok) return out;

  const auth = { authorization: `Bearer ${token}` };
  out.push(await timed('Daily Fritz /today signed in: 200 with a run date', now, async () => {
    const res = await get(`${server}/api/daily-fritz/today`, { headers: auth });
    const body = await json(res);
    if (res.status !== 200) throw new Error(`status ${res.status}`);
    const runDate = body?.run_date ?? body?.runDate ?? body?.run?.run_date;
    if (typeof runDate !== 'string') throw new Error('no run date in the answer');
    return `status 200, run ${runDate}`;
  }));

  const localMatchId = (config.matchId ?? (() => `synthetic-${now()}`))();
  out.push(await timed('Fritz match: server issues a verified deal, then the match resolves', now, async () => {
    const headers = { ...auth, 'content-type': 'application/json' };
    const start = await get(`${server}/api/bot-matches/local/start`, { method: 'POST', headers, body: JSON.stringify({ userId, localMatchId, fritzTier: 'elite' }) });
    const startBody = await json(start);
    if (start.status !== 200) throw new Error(`start status ${start.status}`);
    if (!startBody?.matchId && !startBody?.roomCode) throw new Error('start returned no match');
    const resolve = await get(`${server}/api/bot-matches/local/resolve`, { method: 'POST', headers, body: JSON.stringify({ userId, localMatchId }) });
    const resolveBody = await json(resolve);
    if (resolve.status !== 200 || resolveBody?.ok !== true) throw new Error(`resolve status ${resolve.status}`);
    return 'start 200, resolve ok';
  }));

  return out;
}

export function summariseSyntheticChecks(results: readonly CheckResult[]): { ok: boolean; lines: string[] } {
  const lines = results.map((r) => `${r.skipped ? 'SKIP' : r.ok ? 'PASS' : 'FAIL'}  ${r.name}  (${r.ms} ms)  ${r.detail}`);
  return { ok: results.every((r) => r.ok), lines };
}
