import { describe, expect, it } from 'vitest';
// @ts-expect-error -- plain .mjs script, no type declarations
import { runChecks, formatTable, parseArgs, exitCodeFor } from './postDeployCheck.mjs';

const SERVER = 'https://server.example.test';
const CLIENT = 'https://client.example.test';
const SHA = 'a'.repeat(40);

const GOOD_HEADERS: Record<string, string> = {
  'content-type': 'text/html; charset=utf-8',
  'x-frame-options': 'DENY',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'strict-transport-security': 'max-age=63072000; includeSubDomains; preload',
  'permissions-policy': 'camera=(), microphone=(), geolocation=()',
  'content-security-policy':
    "default-src 'self'; script-src 'self' https://*.i.posthog.com; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'self';",
};

const INDEX_HTML = `<!doctype html><html><head>
<link rel="modulepreload" crossorigin href="/assets/vendor-123.js">
<link rel="stylesheet" crossorigin href="/assets/index-abc.css">
<script type="module" crossorigin src="/assets/index-abc.js"></script>
</head><body></body></html>`;

type Route = { status?: number; body?: string; headers?: Record<string, string>; throws?: boolean };

function makeFetch(overrides: Record<string, Route> = {}) {
  const routes: Record<string, Route> = {
    [`${SERVER}/health`]: {
      body: JSON.stringify({ ok: true, release: SHA, uptimeSeconds: 732, process: { rssMb: 123 }, reviewYield: { liveRooms: 0 } }),
      headers: { 'content-type': 'application/json' },
    },
    [`${SERVER}/healthz`]: { body: JSON.stringify({ status: 'ok', db: 'ok', release: SHA, uptimeSeconds: 732 }) },
    [`${SERVER}/ready`]: { body: JSON.stringify({ ok: true }) },
    [`${SERVER}/api/daily-fritz/today`]: { status: 401, body: '{"error":"unauthorized"}' },
    [`${SERVER}/api/ghost/unlock-progress`]: { status: 401, body: '{"error":"unauthorized"}' },
    [`${SERVER}/api/daily-fritz/history`]: { status: 401, body: '{"error":"Unauthorized"}' },
    [`${SERVER}/api/progress/journey`]: { status: 401, body: '{"error":"Unauthorized"}' },
    [`${SERVER}/api/game-reviews/recent`]: { status: 401, body: '{"error":"Unauthorized"}' },
    [`${SERVER}/api/daily-fritz/seed-commitments`]: {
      body: JSON.stringify({
        ok: true,
        scheme: 'hmac-sha256-v1',
        commitments: [
          { date: '2098-03-11', commitment: 'c'.repeat(64), seed: 'daily-fritz-v2-x' },
          { date: '2098-03-12', commitment: 'd'.repeat(64), seed: null },
        ],
      }),
    },
    [`OPTIONS ${SERVER}/api/daily-fritz/today https://playracehorse.com`]: {
      status: 204,
      headers: { 'access-control-allow-origin': 'https://playracehorse.com' },
    },
    [`OPTIONS ${SERVER}/api/daily-fritz/today capacitor://localhost`]: {
      status: 204,
      headers: { 'access-control-allow-origin': 'capacitor://localhost' },
    },
    [`OPTIONS ${SERVER}/api/daily-fritz/today https://www.playracehorse.com`]: {
      status: 204,
      headers: { 'access-control-allow-origin': 'https://www.playracehorse.com' },
    },
    [`OPTIONS ${SERVER}/api/daily-fritz/today https://smoke-check.invalid`]: { status: 200, body: 'GET, HEAD' },
    [`${SERVER}/socket.io/?EIO=4&transport=polling`]: { body: '0{"sid":"abc","upgrades":["websocket"],"pingInterval":25000}' },
    [`${CLIENT}/`]: { body: INDEX_HTML, headers: GOOD_HEADERS },
    [`${CLIENT}/assets/vendor-123.js`]: { body: 'export{};' },
    [`${CLIENT}/assets/index-abc.css`]: { body: 'body{}', headers: { 'content-type': 'text/css' } },
    [`${CLIENT}/assets/index-abc.js`]: { body: `const v="${SHA}",api="https://server.example.test";` },
    [`${CLIENT}/privacy`]: { body: '<html>privacy</html>', headers: { 'content-type': 'text/html' } },
    [`${CLIENT}/terms`]: { body: '<html>terms</html>', headers: { 'content-type': 'text/html' } },
    [`${CLIENT}/support`]: { body: '<html>support</html>', headers: { 'content-type': 'text/html' } },
    [`${CLIENT}/robots.txt`]: { body: 'User-agent: *\nAllow: /', headers: { 'content-type': 'text/plain' } },
    [`${CLIENT}/sitemap.xml`]: { body: '<urlset></urlset>', headers: { 'content-type': 'application/xml' } },
    ...overrides,
  };
  const calls: { url: string; method: string; origin?: string; userAgent?: string }[] = [];
  const fetchImpl = async (url: string, init?: { method?: string; headers?: Record<string, string> }) => {
    const method = init?.method ?? 'GET';
    calls.push({ url, method, origin: init?.headers?.origin, userAgent: init?.headers?.['user-agent'] });
    const r = method === 'GET' ? routes[url] : routes[`${method} ${url} ${init?.headers?.origin ?? ''}`];
    if (!r) return new Response('not found', { status: 404 });
    if (r.throws) throw new Error('boom');
    return new Response(r.status === 204 ? null : (r.body ?? ''), { status: r.status ?? 200, headers: { 'content-type': 'application/json', ...(r.headers ?? {}) } });
  };
  return { fetchImpl, calls };
}

const opts = (fetchImpl: unknown, extra: Record<string, unknown> = {}) => ({
  fetchImpl,
  serverUrl: SERVER,
  clientUrl: CLIENT,
  expectSha: SHA,
  retries: 0,
  ...extra,
});

const statusOf = (results: { name: string; status: string }[], name: string) =>
  results.find((r) => r.name === name)?.status;

describe('runChecks', () => {
  it('passes every check against a healthy deployment and uses only GET', async () => {
    const { fetchImpl, calls } = makeFetch();
    const results = await runChecks(opts(fetchImpl));
    expect(results.filter((r: { status: string }) => r.status === 'FAIL')).toEqual([]);
    expect(exitCodeFor(results)).toBe(0);
    // Read-only: GET, plus the four OPTIONS preflights (which change nothing). No POST, PUT, PATCH or DELETE.
    expect(calls.every((c) => c.method === 'GET' || c.method === 'OPTIONS')).toBe(true);
    expect(calls.filter((c) => c.method === 'OPTIONS')).toHaveLength(4);
    // Each path once: no polling, no loops.
    expect(new Set(calls.map((c) => `${c.method} ${c.url} ${c.origin ?? ''}`)).size).toBe(calls.length);
    expect(calls.every((c) => c.userAgent?.startsWith('racehorse-post-deploy-check'))).toBe(true);
  });

  it('fails /health when uptime or process fields are missing', async () => {
    const a = makeFetch({ [`${SERVER}/health`]: { body: JSON.stringify({ ok: true, release: SHA, process: { rssMb: 1 }, reviewYield: { liveRooms: 0 } }) } });
    expect(statusOf(await runChecks(opts(a.fetchImpl)), 'server /health')).toBe('FAIL');
    const b = makeFetch({ [`${SERVER}/health`]: { body: JSON.stringify({ ok: true, release: SHA, uptimeSeconds: 5, reviewYield: { liveRooms: 0 } }) } });
    expect(statusOf(await runChecks(opts(b.fetchImpl)), 'server /health')).toBe('FAIL');
    const c = makeFetch({ [`${SERVER}/healthz`]: { body: JSON.stringify({ status: 'ok', db: 'ok' }) } });
    expect(statusOf(await runChecks(opts(c.fetchImpl)), 'server /healthz')).toBe('FAIL');
  });

  it('fails when any protected route answers anything but 401 signed out', async () => {
    for (const [name, path] of [
      ['daily history signed out is 401', '/api/daily-fritz/history'],
      ['journey progress signed out is 401', '/api/progress/journey'],
      ['game reviews signed out is 401', '/api/game-reviews/recent'],
    ]) {
      const { fetchImpl } = makeFetch({ [`${SERVER}${path}`]: { status: 200, body: '{}' } });
      expect(statusOf(await runChecks(opts(fetchImpl)), name)).toBe('FAIL');
    }
  });

  it('checks the seed-commitments shape: 404 (switch off) passes, 503 and malformed bodies fail', async () => {
    const url = `${SERVER}/api/daily-fritz/seed-commitments`;
    const name = 'daily seed commitments shape';
    const off = makeFetch({ [url]: { status: 404, body: '{"error":"Not available."}' } }).fetchImpl;
    const at = (iso: string, extra: Record<string, unknown> = {}) => opts(off, { now: () => new Date(iso), ...extra });
    // 404 passes only before the required-from date (default 2026-12-27, Pacific); fake clock, no wall clock.
    expect(statusOf(await runChecks(at('2026-12-26T20:00:00-08:00')), name)).toBe('PASS');
    expect(statusOf(await runChecks(at('2026-12-27T00:30:00-08:00')), name)).toBe('FAIL');
    expect(statusOf(await runChecks(at('2099-01-01T12:00:00Z')), name)).toBe('FAIL');
    expect(statusOf(await runChecks(at('2099-01-01T12:00:00Z', { seedRequiredFrom: '2100-01-01' })), name)).toBe('PASS');
    expect(statusOf(await runChecks(at('2000-01-01T12:00:00Z', { seedRequiredFrom: '1999-01-01' })), name)).toBe('FAIL');
    // 200 with commitments passes at any date.
    expect(statusOf(await runChecks(opts(makeFetch().fetchImpl, { now: () => new Date('2099-01-01T12:00:00Z') })), name)).toBe('PASS');
    expect(parseArgs(['--seed-required-from', '2030-05-06']).seedRequiredFrom).toBe('2030-05-06');
    expect(() => parseArgs(['--seed-required-from', 'soon'])).toThrow();
    expect(statusOf(await runChecks(opts(makeFetch({ [url]: { status: 503, body: '{}' } }).fetchImpl)), name)).toBe('FAIL');
    expect(statusOf(await runChecks(opts(makeFetch({ [url]: { body: JSON.stringify({ ok: true, scheme: 's', commitments: [{ date: '2098-03-12', commitment: 'short', seed: null }] }) } }).fetchImpl)), name)).toBe('FAIL');
    expect(statusOf(await runChecks(opts(makeFetch({ [url]: { body: JSON.stringify({ ok: true, scheme: 's', commitments: [] }) } }).fetchImpl)), name)).toBe('FAIL');
  });

  it('fails CORS when the app origin is not echoed or a stranger is', async () => {
    const allowed = `OPTIONS ${SERVER}/api/daily-fritz/today https://playracehorse.com`;
    const denied = `OPTIONS ${SERVER}/api/daily-fritz/today https://smoke-check.invalid`;
    const a = await runChecks(opts(makeFetch({ [allowed]: { status: 204 } }).fetchImpl));
    expect(statusOf(a, 'CORS preflight for the app origin')).toBe('FAIL');
    const b = await runChecks(opts(makeFetch({ [denied]: { status: 204, headers: { 'access-control-allow-origin': 'https://smoke-check.invalid' } } }).fetchImpl));
    expect(statusOf(b, 'CORS preflight refuses a stranger')).toBe('FAIL');
  });

  it('fails CORS when the iOS app origin or the www origin is not echoed', async () => {
    const ios = await runChecks(opts(makeFetch({ [`OPTIONS ${SERVER}/api/daily-fritz/today capacitor://localhost`]: { status: 204 } }).fetchImpl));
    expect(statusOf(ios, 'CORS preflight for the iOS app origin')).toBe('FAIL');
    const www = await runChecks(opts(makeFetch({ [`OPTIONS ${SERVER}/api/daily-fritz/today https://www.playracehorse.com`]: { status: 204 } }).fetchImpl));
    expect(statusOf(www, 'CORS preflight for the www origin')).toBe('FAIL');
  });

  it('rejects a bad --retries', () => {
    for (const v of ['abc', '-1', '1.5', '']) expect(() => parseArgs(['--retries', v])).toThrow();
    expect(parseArgs(['--retries', '0']).retries).toBe(0);
  });

  it('fails when the realtime engine handshake does not open', async () => {
    const { fetchImpl } = makeFetch({ [`${SERVER}/socket.io/?EIO=4&transport=polling`]: { status: 502, body: 'bad gateway' } });
    expect(statusOf(await runChecks(opts(fetchImpl)), 'realtime engine handshake')).toBe('FAIL');
  });

  it('fails when the client bundle does not name the API origin', async () => {
    const { fetchImpl } = makeFetch({ [`${CLIENT}/assets/index-abc.js`]: { body: `const v="${SHA}";` } });
    expect(statusOf(await runChecks(opts(fetchImpl)), 'client bundle names the API origin')).toBe('FAIL');
  });

  it('reports liveRooms from /health in the detail', async () => {
    const { fetchImpl } = makeFetch({
      [`${SERVER}/health`]: { body: JSON.stringify({ ok: true, release: SHA, uptimeSeconds: 9, process: { rssMb: 1 }, reviewYield: { liveRooms: 3 } }) },
    });
    const results = await runChecks(opts(fetchImpl));
    const health = results.find((r: { name: string }) => r.name === 'server /health');
    expect(health.status).toBe('PASS');
    expect(health.detail).toContain('liveRooms=3');
  });

  it('fails /health when liveRooms is missing or the body is not JSON', async () => {
    const a = makeFetch({ [`${SERVER}/health`]: { body: JSON.stringify({ ok: true, release: SHA }) } });
    expect(statusOf(await runChecks(opts(a.fetchImpl)), 'server /health')).toBe('FAIL');
    const b = makeFetch({ [`${SERVER}/health`]: { body: '<html>' } });
    expect(statusOf(await runChecks(opts(b.fetchImpl)), 'server /health')).toBe('FAIL');
  });

  it('fails /healthz when the database is degraded', async () => {
    const { fetchImpl } = makeFetch({ [`${SERVER}/healthz`]: { status: 503, body: '{"status":"degraded"}' } });
    const results = await runChecks(opts(fetchImpl));
    expect(statusOf(results, 'server /healthz')).toBe('FAIL');
    expect(exitCodeFor(results)).toBe(1);
  });

  it('fails /ready on a non-200', async () => {
    const { fetchImpl } = makeFetch({ [`${SERVER}/ready`]: { status: 503, body: '{}' } });
    expect(statusOf(await runChecks(opts(fetchImpl)), 'server /ready')).toBe('FAIL');
  });

  it('fails when the daily endpoint or ghost progress answers anything but 401 signed out', async () => {
    const { fetchImpl } = makeFetch({
      [`${SERVER}/api/daily-fritz/today`]: { status: 200, body: '{}' },
      [`${SERVER}/api/ghost/unlock-progress`]: { status: 500, body: '{}' },
    });
    const results = await runChecks(opts(fetchImpl));
    expect(statusOf(results, 'daily endpoint signed out is 401')).toBe('FAIL');
    expect(statusOf(results, 'ghost progress signed out is 401')).toBe('FAIL');
  });

  it('fails the client index when it is not served', async () => {
    const { fetchImpl } = makeFetch({ [`${CLIENT}/`]: { status: 502, body: 'bad gateway' } });
    expect(statusOf(await runChecks(opts(fetchImpl)), 'client index.html')).toBe('FAIL');
  });

  it('fails when a referenced asset is missing and names it', async () => {
    const { fetchImpl } = makeFetch({ [`${CLIENT}/assets/vendor-123.js`]: { status: 404, body: '' } });
    const results = await runChecks(opts(fetchImpl));
    const assets = results.find((r: { name: string }) => r.name === 'client assets (modulepreload, stylesheet, script)');
    expect(assets.status).toBe('FAIL');
    expect(assets.detail).toContain('/assets/vendor-123.js');
  });

  it('fails when the live client does not carry the expected commit', async () => {
    const { fetchImpl } = makeFetch({ [`${CLIENT}/assets/index-abc.js`]: { body: `const v="${'b'.repeat(40)}";` } });
    expect(statusOf(await runChecks(opts(fetchImpl)), 'client commit matches --expect-sha')).toBe('FAIL');
  });

  it('skips the commit check without --expect-sha', async () => {
    const { fetchImpl } = makeFetch();
    const results = await runChecks(opts(fetchImpl, { expectSha: undefined }));
    expect(statusOf(results, 'client commit matches --expect-sha')).toBe('SKIP');
    expect(exitCodeFor(results)).toBe(0);
  });

  it('fails when a security header is missing or the CSP lost frame-ancestors', async () => {
    const headers = { ...GOOD_HEADERS };
    delete headers['x-frame-options'];
    const a = makeFetch({ [`${CLIENT}/`]: { body: INDEX_HTML, headers } });
    const ra = await runChecks(opts(a.fetchImpl));
    expect(statusOf(ra, 'client security headers and CSP')).toBe('FAIL');
    const b = makeFetch({
      [`${CLIENT}/`]: { body: INDEX_HTML, headers: { ...GOOD_HEADERS, 'content-security-policy': "default-src 'self'" } },
    });
    expect(statusOf(await runChecks(opts(b.fetchImpl)), 'client security headers and CSP')).toBe('FAIL');
  });

  it('fails when script-src allows unsafe-inline', async () => {
    const { fetchImpl } = makeFetch({
      [`${CLIENT}/`]: {
        body: INDEX_HTML,
        headers: { ...GOOD_HEADERS, 'content-security-policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; frame-ancestors 'none'" },
      },
    });
    expect(statusOf(await runChecks(opts(fetchImpl)), 'client security headers and CSP')).toBe('FAIL');
  });

  it('fails when a legal page, robots.txt or sitemap.xml is not served as itself', async () => {
    const { fetchImpl } = makeFetch({
      [`${CLIENT}/terms`]: { status: 404, body: '' },
      [`${CLIENT}/robots.txt`]: { body: INDEX_HTML, headers: { 'content-type': 'text/html' } },
      [`${CLIENT}/sitemap.xml`]: { body: INDEX_HTML, headers: { 'content-type': 'text/html' } },
    });
    const results = await runChecks(opts(fetchImpl));
    expect(statusOf(results, 'public pages (privacy, terms, support)')).toBe('FAIL');
    expect(statusOf(results, 'robots.txt')).toBe('FAIL');
    expect(statusOf(results, 'sitemap.xml')).toBe('FAIL');
  });

  it('turns a network error into a FAIL row, never a thrown error', async () => {
    const { fetchImpl } = makeFetch({ [`${SERVER}/ready`]: { throws: true } });
    const results = await runChecks(opts(fetchImpl));
    expect(statusOf(results, 'server /ready')).toBe('FAIL');
  });

  it('checks the server release against --expect-server-sha when given', async () => {
    const { fetchImpl } = makeFetch();
    const bad = await runChecks(opts(fetchImpl, { expectServerSha: 'c'.repeat(40) }));
    expect(statusOf(bad, 'server release matches --expect-server-sha')).toBe('FAIL');
    const ok = await runChecks(opts(fetchImpl, { expectServerSha: SHA.slice(0, 8) }));
    expect(statusOf(ok, 'server release matches --expect-server-sha')).toBe('PASS');
  });
});

describe('formatTable and parseArgs', () => {
  it('prints one row per check and a verdict line', async () => {
    const { fetchImpl } = makeFetch({ [`${SERVER}/ready`]: { status: 503, body: '{}' } });
    const text = formatTable(await runChecks(opts(fetchImpl)));
    expect(text).toContain('FAIL');
    expect(text).toContain('server /ready');
    expect(text).toMatch(/RESULT: FAIL \(\d+ failed\)/);
  });

  it('parses flags and applies production defaults', () => {
    expect(parseArgs([])).toMatchObject({ clientUrl: 'https://playracehorse.com', serverUrl: 'https://racehorse.onrender.com' });
    const p = parseArgs(['--base-url', 'https://staging.example.test/', '--server-url', 'https://s.example.test', '--expect-sha', SHA]);
    expect(p).toMatchObject({ clientUrl: 'https://staging.example.test', serverUrl: 'https://s.example.test', expectSha: SHA });
  });

  it('rejects a non-http base url', () => {
    expect(() => parseArgs(['--base-url', 'file:///etc/passwd'])).toThrow();
  });
});
