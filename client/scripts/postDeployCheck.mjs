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
  const out = { clientUrl: DEFAULT_CLIENT_URL, serverUrl: DEFAULT_SERVER_URL, expectSha: undefined, expectServerSha: undefined, timeoutMs: 20000, retries: 1 };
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
    else if (flag === '--timeout-ms') out.timeoutMs = Number(next());
    else if (flag === '--retries') out.retries = Number(next());
    else throw new Error(`unknown argument ${flag}`);
  }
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

/** GET with a timeout, one retry on a network error (a sleeping free-tier server). Never throws. */
async function get(fetchImpl, url, { timeoutMs, retries }) {
  let lastErr = 'no attempt';
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      const res = await fetchImpl(url, { method: 'GET', redirect: 'follow', signal: AbortSignal.timeout(timeoutMs) });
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

export async function runChecks({ fetchImpl = globalThis.fetch, serverUrl = DEFAULT_SERVER_URL, clientUrl = DEFAULT_CLIENT_URL, expectSha, expectServerSha, timeoutMs = 20000, retries = 1 } = {}) {
  const req = { timeoutMs, retries };
  const results = [];
  const g = (url) => get(fetchImpl, url, req);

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
    else results.push(row('server /health', 'PASS', `release=${String(serverRelease).slice(0, 12)} liveRooms=${liveRooms}`));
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
    results.push(healthz.status === 200 && body?.status === 'ok' && body?.db === 'ok' ? row('server /healthz', 'PASS', 'db ok') : row('server /healthz', 'FAIL', `status ${healthz.status}, body status=${body?.status}`));
  }

  const ready = await g(`${serverUrl}/ready`);
  if (!ready.ok) results.push(netFail('server /ready', ready));
  else results.push(ready.status === 200 ? row('server /ready', 'PASS', '200') : row('server /ready', 'FAIL', `status ${ready.status}`));

  for (const [name, path] of [
    ['daily endpoint signed out is 401', '/api/daily-fritz/today'],
    ['ghost progress signed out is 401', '/api/ghost/unlock-progress'],
  ]) {
    const r = await g(`${serverUrl}${path}`);
    if (!r.ok) results.push(netFail(name, r));
    else results.push(r.status === 401 ? row(name, 'PASS', '401') : row(name, 'FAIL', `expected 401, got ${r.status}`));
  }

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
