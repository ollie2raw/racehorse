#!/usr/bin/env node
/**
 * Rollback rehearsal check: three read-only GETs (one request each) to the public server, then a PASS/FAIL table.
 * Prints the release (commit), uptime and liveRooms so the owner can record "before" and "after" a rehearsal step.
 * See docs/ops/rollback-rehearsal.md. Run it from the owner's machine or a GitHub runner, never from an agent against production.
 *
 *   node scripts/rollbackRehearsalCheck.mjs [--server-url https://racehorse.onrender.com] [--expect-release <commit or prefix>]
 *                                           [--require-quiet] [--timeout-ms 20000]
 *
 * --expect-release  FAIL unless /health `release` starts with the given value (at least 7 characters).
 * --require-quiet   FAIL unless liveRooms is 0 (the "roll back only at liveRooms 0" rule).
 * No credential, no write, no dependency. fetch is injectable (runChecks({ fetchImpl })) so tests never touch the network.
 */
import { pathToFileURL } from 'node:url';

export const DEFAULT_SERVER_URL = 'https://racehorse.onrender.com';
export const USER_AGENT = 'racehorse-rollback-rehearsal-check/1 (read-only; one request per path)';
const PATHS = ['/health', '/healthz', '/ready'];

export function parseArgs(argv) {
  const out = { serverUrl: DEFAULT_SERVER_URL, expectRelease: undefined, requireQuiet: false, timeoutMs: 20000 };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    const next = () => {
      const v = argv[i + 1];
      if (v === undefined) throw new Error(`${flag} needs a value`);
      i += 1;
      return v;
    };
    if (flag === '--server-url') {
      const raw = next();
      let u;
      try { u = new URL(raw); } catch { throw new Error(`--server-url is not a URL: ${raw}`); }
      if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error('--server-url must be http or https');
      out.serverUrl = u.toString().replace(/\/+$/, '');
    } else if (flag === '--expect-release') {
      out.expectRelease = next().trim();
      if (!/^[0-9a-f]{7,40}$/i.test(out.expectRelease)) throw new Error('--expect-release must be 7 to 40 hex characters');
    } else if (flag === '--require-quiet') out.requireQuiet = true;
    else if (flag === '--timeout-ms') {
      out.timeoutMs = Number(next());
      if (!Number.isFinite(out.timeoutMs) || out.timeoutMs <= 0) throw new Error('--timeout-ms must be a positive number');
    } else throw new Error(`unknown argument ${flag}`);
  }
  return out;
}

const row = (name, status, detail) => ({ name, status, detail });

async function get(fetchImpl, url, timeoutMs) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, { method: 'GET', headers: { 'user-agent': USER_AGENT, accept: 'application/json' }, signal: ctl.signal });
    let body = null;
    try { body = await res.json(); } catch { /* not JSON */ }
    return { status: res.status, body };
  } catch (err) {
    return { status: 0, body: null, error: err instanceof Error ? err.message : String(err) };
  } finally {
    clearTimeout(timer);
  }
}

/** Returns { results, facts } where facts is { release, uptimeSeconds, liveRooms } read from /health (undefined when absent). */
export async function runChecks({ serverUrl = DEFAULT_SERVER_URL, expectRelease, requireQuiet = false, timeoutMs = 20000, fetchImpl = globalThis.fetch } = {}) {
  const base = serverUrl.replace(/\/+$/, '');
  const res = {};
  for (const p of PATHS) res[p] = await get(fetchImpl, `${base}${p}`, timeoutMs); // sequential, one request each
  const results = [];
  const h = res['/health'];
  const body = h.body ?? {};
  const release = typeof body.release === 'string' && body.release.length > 0 ? body.release : undefined;
  const uptimeSeconds = Number.isFinite(body.uptimeSeconds) ? body.uptimeSeconds : undefined;
  const liveRooms = typeof body.reviewYield?.liveRooms === 'number' ? body.reviewYield.liveRooms : undefined;
  if (h.status !== 200) results.push(row('/health', 'FAIL', h.error ? `network: ${h.error}` : `status ${h.status}`));
  else if (body.ok !== true) results.push(row('/health', 'FAIL', 'ok is not true'));
  else if (release === undefined || uptimeSeconds === undefined || liveRooms === undefined) results.push(row('/health', 'FAIL', 'release, uptimeSeconds or reviewYield.liveRooms missing'));
  else results.push(row('/health', 'PASS', `release=${release.slice(0, 12)} uptime=${uptimeSeconds}s liveRooms=${liveRooms}`));

  const z = res['/healthz'];
  if (z.status !== 200) results.push(row('/healthz', 'FAIL', z.error ? `network: ${z.error}` : `status ${z.status}`));
  else if (z.body?.status !== 'ok' || z.body?.db !== 'ok') results.push(row('/healthz', 'FAIL', `status=${z.body?.status} db=${z.body?.db}`));
  else results.push(row('/healthz', 'PASS', 'status ok, db ok'));

  const r = res['/ready'];
  results.push(r.status === 200 ? row('/ready', 'PASS', 'ready') : row('/ready', 'FAIL', r.error ? `network: ${r.error}` : `status ${r.status}`));

  if (expectRelease) {
    const ok = release !== undefined && release.toLowerCase().startsWith(expectRelease.toLowerCase());
    results.push(ok ? row('release matches --expect-release', 'PASS', release.slice(0, 12)) : row('release matches --expect-release', 'FAIL', `server reports ${release ?? 'nothing'}, expected ${expectRelease}`));
  }
  if (requireQuiet) {
    results.push(liveRooms === 0 ? row('quiet (liveRooms 0)', 'PASS', 'liveRooms=0') : row('quiet (liveRooms 0)', 'FAIL', `liveRooms=${liveRooms ?? 'unknown'}`));
  }
  return { results, facts: { release, uptimeSeconds, liveRooms } };
}

export const exitCodeFor = (results) => (results.some((r) => r.status === 'FAIL') ? 1 : 0);

export function formatTable(results) {
  const w = Math.max(...results.map((x) => x.name.length), 4);
  return results.map((x) => `${x.status.padEnd(5)} ${x.name.padEnd(w)}  ${x.detail}`).join('\n');
}

async function main() {
  let args;
  try { args = parseArgs(process.argv.slice(2)); } catch (err) { console.error(err.message); process.exit(2); }
  const { results, facts } = await runChecks(args);
  console.log(`checked ${args.serverUrl} at ${new Date().toISOString()}`);
  console.log(formatTable(results));
  console.log(`facts: ${JSON.stringify(facts)}`);
  process.exit(exitCodeFor(results));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
