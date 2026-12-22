import { describe, expect, it } from 'vitest';
import { runSyntheticChecks, summariseSyntheticChecks } from './syntheticHealthCheck';

const SERVER = 'https://game.example.test';
const SITE = 'https://site.example.test';
const SUPA = 'https://supa.example.test';
const base = { serverUrl: SERVER, siteUrl: SITE, now: () => 0, matchId: () => 'synthetic-test' };
const signedInConfig = { ...base, supabaseUrl: SUPA, anonKey: 'anon', email: 'probe@example.test', password: 'not-a-real-password' };

type Handler = (url: string, init?: RequestInit) => Response | undefined;
function fakeFetch(overrides: Record<string, Handler | Response> = {}, seen: string[] = []): typeof fetch {
  const j = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers });
  const defaults: Record<string, Handler | Response> = {
    [`${SERVER}/healthz`]: j({ db: 'ok' }),
    [`${SERVER}/ready`]: j({ gameCore: { consistent: true, softInvariants: false } }),
    [`${SERVER}/health`]: j({ release: 'abcdef123456', reviewYield: { liveRooms: 0 } }),
    [`${SERVER}/api/daily-fritz/today`]: (_u, init) => ((init?.headers as Record<string, string> | undefined)?.authorization ? j({ run_date: '2026-12-22' }) : j({}, 401)),
    [SITE]: new Response('<html></html>', { status: 200, headers: { 'content-security-policy': `default-src 'self'; connect-src ${SERVER.replace('https://', '')}` } }),
    [`${SUPA}/auth/v1/token?grant_type=password`]: j({ access_token: 'tok', user: { id: 'u-1' } }),
    [`${SERVER}/api/bot-matches/local/start`]: j({ matchId: 'm-1', roomCode: 'local:synthetic-test' }),
    [`${SERVER}/api/bot-matches/local/resolve`]: j({ ok: true }),
  };
  const table = { ...defaults, ...overrides };
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input); seen.push(`${init?.method ?? 'GET'} ${url}`);
    const entry = table[url];
    if (!entry) return new Response('not found', { status: 404 });
    const res = typeof entry === 'function' ? entry(url, init) : entry.clone();
    return res ?? new Response('', { status: 500 });
  }) as typeof fetch;
}

describe('synthetic health check', () => {
  it('passes when everything answers, and never puts the password or the token in a result', async () => {
    const results = await runSyntheticChecks(signedInConfig, fakeFetch());
    expect(results.every((r) => r.ok)).toBe(true);
    expect(results).toHaveLength(8);
    const text = JSON.stringify(results);
    expect(text).not.toContain('not-a-real-password');
    expect(text).not.toContain('"tok"');
    expect(summariseSyntheticChecks(results).ok).toBe(true);
  });

  it('runs only the public checks, and says so, when the credentials are not set', async () => {
    const results = await runSyntheticChecks(base, fakeFetch());
    expect(results.filter((r) => r.skipped)).toHaveLength(1);
    expect(results.every((r) => r.ok)).toBe(true);
    expect(results).toHaveLength(6);
  });

  it('fails when the database probe says the database is down', async () => {
    const results = await runSyntheticChecks(base, fakeFetch({ [`${SERVER}/healthz`]: new Response(JSON.stringify({ db: 'error' }), { status: 503 }) }));
    const bad = results.filter((r) => !r.ok);
    expect(bad.map((r) => r.name)).toEqual(['server /healthz: database reachable']);
    expect(summariseSyntheticChecks(results).ok).toBe(false);
  });

  it('fails when the engine is inconsistent or strict invariants are off', async () => {
    const a = await runSyntheticChecks(base, fakeFetch({ [`${SERVER}/ready`]: new Response(JSON.stringify({ gameCore: { consistent: false, reason: 'stale' } })) }));
    expect(a.find((r) => r.name.startsWith('server /ready'))?.ok).toBe(false);
    const b = await runSyntheticChecks(base, fakeFetch({ [`${SERVER}/ready`]: new Response(JSON.stringify({ gameCore: { consistent: true, softInvariants: true } })) }));
    expect(b.find((r) => r.name.startsWith('server /ready'))?.ok).toBe(false);
  });

  it('fails when the unauthenticated daily endpoint stops returning 401, and when the CSP loses the server', async () => {
    const r = await runSyntheticChecks(base, fakeFetch({
      [`${SERVER}/api/daily-fritz/today`]: new Response('<html>oops</html>', { status: 502 }),
      [SITE]: new Response('', { status: 200, headers: { 'content-security-policy': "default-src 'self'" } }),
    }));
    expect(r.filter((x) => !x.ok).map((x) => x.name)).toEqual([
      'Daily Fritz /today without sign-in answers 401 (not 5xx, not HTML)',
      'website answers and its CSP names the game server',
    ]);
  });

  it('stops after a failed sign-in and reports it without echoing the answer body', async () => {
    const r = await runSyntheticChecks(signedInConfig, fakeFetch({ [`${SUPA}/auth/v1/token?grant_type=password`]: new Response(JSON.stringify({ error: 'invalid_grant', hint: 'secret-ish' }), { status: 400 }) }));
    const last = r[r.length - 1]!;
    expect(last.name).toBe('test account signs in');
    expect(last.ok).toBe(false);
    expect(last.detail).toBe('sign-in status 400');
  });

  it('fails the Fritz step when the server cannot issue a deal, and when the resolve is not acknowledged', async () => {
    const a = await runSyntheticChecks(signedInConfig, fakeFetch({ [`${SERVER}/api/bot-matches/local/start`]: new Response('{}', { status: 500 }) }));
    expect(a[a.length - 1]!.ok).toBe(false);
    const b = await runSyntheticChecks(signedInConfig, fakeFetch({ [`${SERVER}/api/bot-matches/local/resolve`]: new Response(JSON.stringify({ ok: false }), { status: 200 }) }));
    expect(b[b.length - 1]!.ok).toBe(false);
  });

  it('reports a network error as a failed check instead of throwing', async () => {
    const boom = (async () => { throw new Error('connect ECONNREFUSED'); }) as unknown as typeof fetch;
    const results = await runSyntheticChecks(base, boom);
    expect(results.filter((r) => !r.ok)).toHaveLength(5);
  });
});
