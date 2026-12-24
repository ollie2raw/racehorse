#!/usr/bin/env node
/**
 * Post-deploy verification: read-only GETs against the public client and server, then a PASS/FAIL table and an exit code.
 * This automates the "health check once per batch" rule in CLAUDE.md. See docs/ops/post-deploy-verification.md.
 *
 *   node client/scripts/postDeployCheck.mjs [--base-url https://playracehorse.com] [--server-url https://racehorse.onrender.com]
 *                                           [--expect-sha <commit>] [--expect-server-sha <commit>] [--timeout-ms 20000] [--retries 1]
 *
 * It sends GET requests only, needs no credential, writes nothing anywhere, and has no dependencies. The fetch
 * implementation is injectable (runChecks({ fetchImpl })) so the unit tests never touch the network.
 */
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const DEFAULT_CLIENT_URL = 'https://playracehorse.com';
export const DEFAULT_SERVER_URL = 'https://racehorse.onrender.com';
const MAX_ASSETS = 60;
const MAX_BODY_BYTES = 8 * 1024 * 1024;
/** Says who is calling, so an operator reading server logs can tell this check from a person. */
export const USER_AGENT = 'racehorse-post-deploy-check/2 (GitHub Actions; read-only; one request per path)';
/** The two browser origins the CORS rows use: the real site (must be allowed) and a reserved-name origin nobody owns (must not be). */
export const CORS_ALLOWED_PROBE_ORIGIN = 'https://playracehorse.com';
export const CORS_DENIED_PROBE_ORIGIN = 'https://smoke-check.invalid';
/** Seed commitments must be live from this Pacific calendar day on (the cutover); a 404 (switch off) is accepted only before it. Override: --seed-required-from or SEED_REQUIRED_FROM. */
export const DEFAULT_SEED_REQUIRED_FROM = '2026-12-27';
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const pacificDate = (now) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
const PROTECTED_ROUTES = [
  ['daily endpoint signed out is 401', '/api/daily-fritz/today'],
  ['daily history signed out is 401', '/api/daily-fritz/history'],
  ['ghost progress signed out is 401', '/api/ghost/unlock-progress'],
  ['journey progress signed out is 401', '/api/progress/journey'],
  ['game reviews signed out is 401', '/api/game-reviews/recent'],
];

const trimSlash = (u) => u.replace(/\/+$/, '');

function assertHttpUrl(value, flag) {
  let u;
  try {
    u = new URL(value);
  } catch {
    throw new Error(`${flag} is not a URL: ${value}`);
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error(`${flag} must be http or https`);
  return trimSlash(u.toString());
}

export function parseArgs(argv) {
  const out = { clientUrl: DEFAULT_CLIENT_URL, serverUrl: DEFAULT_SERVER_URL, expectSha: undefined, expectServerSha: undefined, seedRequiredFrom: process.env.SEED_REQUIRED_FROM || DEFAULT_SEED_REQUIRED_FROM, timeoutMs: 20000, retries: 1 };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    const next = () => {
      const v = argv[i + 1];
      if (v === undefined) throw new Error(`${flag} needs a value`);
      i += 1;
      return v;
    };
    if (flag === '--base-url') out.clientUrl = assertHttpUrl(next(), flag);
    else if (flag === '--server-url') out.serverUrl = assertHttpUrl(next(), flag);
    else if (flag === '--expect-sha') out.expectSha = next().trim();
    else if (flag === '--expect-server-sha') out.expectServerSha = next().trim();
    else if (flag === '--seed-required-from') out.seedRequiredFrom = next().trim();
    else if (flag === '--timeout-ms') out.timeoutMs = Number(next());
    else if (flag === '--retries') {
      const v = next().trim();
      out.retries = v === '' ? Number.NaN : Number(v);
    }
    else throw new Error(`unknown argument ${flag}`);
  }
  if (!Number.isInteger(out.retries) || out.retries < 0) throw new Error('--retries must be a whole number, 0 or more');
  if (!DATE_RE.test(out.seedRequiredFrom)) throw new Error('--seed-required-from / SEED_REQUIRED_FROM must be YYYY-MM-DD');
  out.clientUrl = trimSlash(out.clientUrl);
  out.serverUrl = trimSlash(out.serverUrl);
  return out;
}

export const exitCodeFor = (results) => (results.some((r) => r.status === 'FAIL') ? 1 : 0);

export function formatTable(results) {
  const w = Math.max(...results.map((r) => r.name.length), 5);
  const lines = results.map((r) => `${r.status.padEnd(4)}  ${r.name.padEnd(w)}  ${r.detail ?? ''}`);
  const failed = results.filter((r) => r.status === 'FAIL').length;
  lines.push('', failed ? `RESULT: FAIL (${failed} failed)` : 'RESULT: PASS');
  return lines.join('\n');
}

/** One request (GET unless told otherwise) with a timeout, one retry on a network error (a sleeping free-tier server). Never throws. */
async function get(fetchImpl, url, { timeoutMs, retries, method = 'GET', headers = {} }) {
  let lastErr = 'no attempt';
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      const res = await fetchImpl(url, { method, headers: { 'user-agent': USER_AGENT, ...headers }, redirect: 'follow', signal: AbortSignal.timeout(timeoutMs) });
      const buf = await res.arrayBuffer();
      const text = buf.byteLength <= MAX_BODY_BYTES ? new TextDecoder().decode(buf) : '';
      return { ok: true, status: res.status, headers: res.headers, text };
    } catch (err) {
      lastErr = err instanceof Error ? err.message : String(err);
    }
  }
  return { ok: false, status: 0, headers: new Headers(), text: '', error: lastErr };
}

const row = (name, status, detail) => ({ name, status, detail });
const netFail = (name, r) => row(name, 'FAIL', `request failed: ${r.error}`);

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** Same-origin asset paths named by modulepreload, stylesheet and script tags of the index page. */
export function extractAssetPaths(html) {
  const paths = new Set();
  for (const tag of html.match(/<(?:link|script)\b[^>]*>/gi) ?? []) {
    const isLink = /^<link/i.test(tag);
    if (isLink && !/rel=["'](?:modulepreload|stylesheet)["']/i.test(tag)) continue;
    const m = tag.match(isLink ? /href=["']([^"']+)["']/i : /src=["']([^"']+)["']/i);
    if (m && m[1].startsWith('/') && !m[1].startsWith('//')) paths.add(m[1]);
  }
  return [...paths];
}

const REQUIRED_HEADERS = {
  'x-frame-options': (v) => v.toUpperCase() === 'DENY',
  'x-content-type-options': (v) => v.toLowerCase() === 'nosniff',
  'referrer-policy': (v) => v.length > 0,
  'strict-transport-security': (v) => /max-age=\d{7,}/.test(v),
  'permissions-policy': (v) => v.length > 0,
};

function securityProblems(headers) {
  const problems = [];
  for (const [name, ok] of Object.entries(REQUIRED_HEADERS)) {
    const v = headers.get(name);
    if (!v || !ok(v)) problems.push(`${name} ${v ? 'wrong' : 'missing'}`);
  }
  const csp = headers.get('content-security-policy');
  if (!csp) problems.push('content-security-policy missing');
  else {
    if (!/default-src\s+'self'/.test(csp)) problems.push("CSP default-src 'self' missing");
    if (!/frame-ancestors\s+'none'/.test(csp)) problems.push("CSP frame-ancestors 'none' missing");
    const script = csp.match(/script-src([^;]*)/)?.[1] ?? '';
    if (/'unsafe-inline'|'unsafe-eval'/.test(script)) problems.push('CSP script-src allows unsafe-inline/eval');
  }
  return problems;
}

const shaMatches = (actual, expected) => {
  const a = String(actual ?? '').toLowerCase();
  const e = expected.toLowerCase();
  return a.length > 0 && (a === e || (e.length >= 7 && a.startsWith(e)) || (a.length >= 7 && e.startsWith(a)));
};

export async function runChecks({ fetchImpl = globalThis.fetch, serverUrl = DEFAULT_SERVER_URL, clientUrl = DEFAULT_CLIENT_URL, expectSha, expectServerSha, timeoutMs = 20000, retries = 1, seedRequiredFrom = DEFAULT_SEED_REQUIRED_FROM, now = () => new Date() } = {}) {
  const req = { timeoutMs, retries };
  const results = [];
  const g = (url, extra) => get(fetchImpl, url, { ...req, ...extra });

  // Server
  const health = await g(`${serverUrl}/health`);
  let serverRelease;
  if (!health.ok) results.push(netFail('server /health', health));
  else {
    const body = parseJson(health.text);
    const liveRooms = body?.reviewYield?.liveRooms;
    serverRelease = body?.release;
    if (health.status !== 200 || !body || body.ok !== true) results.push(row('server /health', 'FAIL', `status ${health.status}, ok=${body?.ok}`));
    else if (typeof liveRooms !== 'number') results.push(row('server /health', 'FAIL', 'reviewYield.liveRooms missing'));
    else if (typeof body.release !== 'string' || body.release.length === 0) results.push(row('server /health', 'FAIL', 'release missing'));
    else if (!Number.isFinite(body.uptimeSeconds) || body.uptimeSeconds < 0) results.push(row('server /health', 'FAIL', 'uptimeSeconds missing'));
    else if (!body.process || typeof body.process !== 'object' || !Number.isFinite(body.process.rssMb)) results.push(row('server /health', 'FAIL', 'process fields missing'));
    else results.push(row('server /health', 'PASS', `release=${String(serverRelease).slice(0, 12)} uptime=${body.uptimeSeconds}s liveRooms=${liveRooms} rssMb=${body.process.rssMb}`));
  }
  if (expectServerSha) {
    results.push(
      shaMatches(serverRelease, expectServerSha)
        ? row('server release matches --expect-server-sha', 'PASS', String(serverRelease).slice(0, 12))
        : row('server release matches --expect-server-sha', 'FAIL', `server reports ${serverRelease ?? 'nothing'}, expected ${expectServerSha.slice(0, 12)}`),
    );
  }

  const healthz = await g(`${serverUrl}/healthz`);
  if (!healthz.ok) results.push(netFail('server /healthz', healthz));
  else {
    const body = parseJson(healthz.text);
    if (healthz.status !== 200 || body?.status !== 'ok' || body?.db !== 'ok') results.push(row('server /healthz', 'FAIL', `status ${healthz.status}, body status=${body?.status}`));
    else if (typeof body.release !== 'string' || body.release.length === 0 || !Number.isFinite(body.uptimeSeconds)) results.push(row('server /healthz', 'FAIL', 'release or uptimeSeconds missing'));
    else results.push(row('server /healthz', 'PASS', `db ok, uptime=${body.uptimeSeconds}s`));
  }

  const ready = await g(`${serverUrl}/ready`);
  if (!ready.ok) results.push(netFail('server /ready', ready));
  else results.push(ready.status === 200 ? row('server /ready', 'PASS', '200') : row('server /ready', 'FAIL', `status ${ready.status}`));

  for (const [name, path] of PROTECTED_ROUTES) {
    const r = await g(`${serverUrl}${path}`);
    if (!r.ok) results.push(netFail(name, r));
    else results.push(r.status === 401 ? row(name, 'PASS', '401') : row(name, 'FAIL', `expected 401, got ${r.status}`));
  }

  // Public seed-commitments endpoint: 200 with the documented shape, or 404 while the secret-seed switch is off. Anything else is a failure.
  const seeds = await g(`${serverUrl}/api/daily-fritz/seed-commitments`);
  if (!seeds.ok) results.push(netFail('daily seed commitments shape', seeds));
  else if (seeds.status === 404) {
    const today = pacificDate(now());
    results.push(today < seedRequiredFrom ? row('daily seed commitments shape', 'PASS', `404 (secret-seed switch off; required from ${seedRequiredFrom})`) : row('daily seed commitments shape', 'FAIL', `404: the secret-seed switch must be on from ${seedRequiredFrom} (Pacific today ${today})`));
  }
  else {
    const body = parseJson(seeds.text);
    const list = body?.commitments;
    const entryOk = (e) => e && /^\d{4}-\d{2}-\d{2}$/.test(e.date) && /^[0-9a-f]{64}$/.test(e.commitment) && (e.seed === null || typeof e.seed === 'string');
    if (seeds.status !== 200 || body?.ok !== true || typeof body.scheme !== 'string') results.push(row('daily seed commitments shape', 'FAIL', `status ${seeds.status}, ok=${body?.ok}`));
    else if (!Array.isArray(list) || list.length === 0 || !list.every(entryOk)) results.push(row('daily seed commitments shape', 'FAIL', 'commitments missing or malformed'));
    else results.push(row('daily seed commitments shape', 'PASS', `${list.length} entries, scheme ${body.scheme}`));
  }

  // CORS preflight for the app origin (allowed, echoed) and for a stranger (not echoed).
  const preflight = (origin) => g(`${serverUrl}/api/daily-fritz/today`, { method: 'OPTIONS', headers: { origin, 'access-control-request-method': 'GET', 'access-control-request-headers': 'authorization,content-type' } });
  for (const [name, origin] of [
    ['CORS preflight for the app origin', CORS_ALLOWED_PROBE_ORIGIN],
    ['CORS preflight for the www origin', 'https://www.playracehorse.com'],
    ['CORS preflight for the iOS app origin', 'capacitor://localhost'],
  ]) {
    const r = await preflight(origin);
    if (!r.ok) results.push(netFail(name, r));
    else if (r.status >= 400 || r.headers.get('access-control-allow-origin') !== origin) results.push(row(name, 'FAIL', `status ${r.status}, allow-origin=${r.headers.get('access-control-allow-origin')}`));
    else results.push(row(name, 'PASS', origin));
  }
  const corsNo = await preflight(CORS_DENIED_PROBE_ORIGIN);
  if (!corsNo.ok) results.push(netFail('CORS preflight refuses a stranger', corsNo));
  else {
    const echoed = corsNo.headers.get('access-control-allow-origin');
    results.push(echoed && echoed !== 'null' ? row('CORS preflight refuses a stranger', 'FAIL', `allow-origin=${echoed}`) : row('CORS preflight refuses a stranger', 'PASS', 'origin not echoed'));
  }

  // Realtime transport: the Socket.IO engine handshake over polling (one GET). It opens no room, no seat and no match.
  const engine = await g(`${serverUrl}/socket.io/?EIO=4&transport=polling`);
  if (!engine.ok) results.push(netFail('realtime engine handshake', engine));
  else results.push(engine.status === 200 && /^0\{.*"sid"/.test(engine.text) ? row('realtime engine handshake', 'PASS', 'open packet received') : row('realtime engine handshake', 'FAIL', `status ${engine.status}, no open packet`));

  // Client
  const index = await g(`${clientUrl}/`);
  if (!index.ok) results.push(netFail('client index.html', index));
  else if (index.status !== 200 || !/<html/i.test(index.text)) results.push(row('client index.html', 'FAIL', `status ${index.status}`));
  else results.push(row('client index.html', 'PASS', '200'));

  if (index.ok && index.status === 200) {
    const assetPaths = extractAssetPaths(index.text).slice(0, MAX_ASSETS);
    const assetBodies = new Map();
    const bad = [];
    for (const p of assetPaths) {
      const r = await g(`${clientUrl}${p}`);
      if (!r.ok || r.status !== 200) bad.push(`${p} (${r.ok ? r.status : 'network'})`);
      else assetBodies.set(p, r.text);
    }
    const assetName = 'client assets (modulepreload, stylesheet, script)';
    if (assetPaths.length === 0) results.push(row(assetName, 'FAIL', 'index.html names no assets'));
    else if (bad.length) results.push(row(assetName, 'FAIL', `not 200: ${bad.join(', ')}`));
    else results.push(row(assetName, 'PASS', `${assetPaths.length} assets`));

    const apiName = 'client bundle names the API origin';
    const scriptTexts = [...assetBodies.entries()].filter(([p]) => p.endsWith('.js')).map(([, t]) => t);
    const apiHost = new URL(serverUrl).host;
    results.push(
      scriptTexts.some((t) => t.includes(apiHost))
        ? row(apiName, 'PASS', apiHost)
        : row(apiName, 'FAIL', `${apiHost} not found in ${scriptTexts.length} script assets (wrong or missing VITE_SERVER_URL?)`),
    );

    const shaName = 'client commit matches --expect-sha';
    if (!expectSha) results.push(row(shaName, 'SKIP', 'no --expect-sha given'));
    else {
      const scripts = [...assetBodies.entries()].filter(([p]) => p.endsWith('.js'));
      const hit = scripts.some(([, text]) => text.includes(expectSha));
      results.push(hit ? row(shaName, 'PASS', expectSha.slice(0, 12)) : row(shaName, 'FAIL', `commit ${expectSha.slice(0, 12)} not found in ${scripts.length} script assets (stale deploy or build without VITE_APP_VERSION)`));
    }

    const problems = securityProblems(index.headers);
    results.push(problems.length ? row('client security headers and CSP', 'FAIL', problems.join('; ')) : row('client security headers and CSP', 'PASS', 'headers and CSP as vercel.json sets them'));
  } else {
    results.push(row('client assets (modulepreload, stylesheet, script)', 'FAIL', 'index.html not available'));
    results.push(row('client bundle names the API origin', 'FAIL', 'index.html not available'));
    results.push(row('client commit matches --expect-sha', expectSha ? 'FAIL' : 'SKIP', 'index.html not available'));
    results.push(row('client security headers and CSP', 'FAIL', 'index.html not available'));
  }

  // Public pages
  const pageProblems = [];
  for (const p of ['/privacy', '/terms', '/support']) {
    const r = await g(`${clientUrl}${p}`);
    if (!r.ok || r.status !== 200) pageProblems.push(`${p} (${r.ok ? r.status : 'network'})`);
  }
  results.push(pageProblems.length ? row('public pages (privacy, terms, support)', 'FAIL', `not 200: ${pageProblems.join(', ')}`) : row('public pages (privacy, terms, support)', 'PASS', '200'));

  const robots = await g(`${clientUrl}/robots.txt`);
  results.push(robots.ok && robots.status === 200 && /user-agent/i.test(robots.text) && !/<html/i.test(robots.text) ? row('robots.txt', 'PASS', '200') : row('robots.txt', 'FAIL', robots.ok ? `status ${robots.status} or not a robots file` : `request failed: ${robots.error}`));

  const sitemap = await g(`${clientUrl}/sitemap.xml`);
  results.push(sitemap.ok && sitemap.status === 200 && /<urlset/i.test(sitemap.text) ? row('sitemap.xml', 'PASS', '200') : row('sitemap.xml', 'FAIL', sitemap.ok ? `status ${sitemap.status} or not a sitemap` : `request failed: ${sitemap.error}`));

  return results;
}

async function main() {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(err.message);
    process.exit(2);
  }
  console.log(`Post-deploy check: client ${args.clientUrl}, server ${args.serverUrl}`);
  const results = await runChecks(args);
  const table = formatTable(results);
  console.log(table);
  if (process.env.GITHUB_STEP_SUMMARY) {
    try {
      appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Post-deploy check\n\n\`\`\`\n${table}\n\`\`\`\n`);
    } catch {
      // the summary is a courtesy; never fail on it
    }
  }
  process.exit(exitCodeFor(results));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
