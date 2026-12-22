/**
 * READ-ONLY probe of the request-URL length limit of a hosted Supabase REST gateway, on the THROWAWAY project only.
 * Issues GET /rest/v1/profiles?select=id&id=in.(<N random uuids>) for N = 50, 100, 200, 300, 350, 400, 500, 800 and records the HTTP status and the
 * HTTP/1.1 request-line length of each; the answer is the length at which the first non-2xx appears. Writes nothing, reads no user data (the random
 * ids match no row), prints no key. Guarded like the load harness: it refuses production hosts and needs the exact-host confirmation.
 *
 *   THROWAWAY_SUPABASE_URL=... THROWAWAY_SUPABASE_ANON_KEY=... CHAOS_CONFIRM_THROWAWAY_SUPABASE=<exact host of that URL> \
 *     node --import tsx scripts/loadtest/urlLengthProbe.ts [--key anon|service] [--out result.json]
 * (`--key service` uses THROWAWAY_SUPABASE_SERVICE_KEY instead.) NOT run by the agent that wrote it; see docs/ops/staging-measurement-plan.md.
 */
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { assertSupabaseTarget, requestLineLength } from './targetGuard';

export const PROBE_SIZES: readonly number[] = [50, 100, 200, 300, 350, 400, 500, 800];
export type ProbeRow = { ids: number; requestLineLength: number; status: number | 'error' };
export type ProbeResult = { host: string; rows: ProbeRow[]; firstNon2xx: ProbeRow | null; lastOk: ProbeRow | null };

/** The probe itself (no guard here: callers guard; tests point it at a fake loopback server). Stops at the first non-2xx. */
export async function runProbe(baseUrl: string, key: string, sizes: readonly number[] = PROBE_SIZES, fetchImpl: typeof fetch = fetch): Promise<ProbeResult> {
  const rows: ProbeRow[] = [];
  let firstNon2xx: ProbeRow | null = null;
  for (const n of sizes) {
    const ids = Array.from({ length: n }, () => randomUUID()).join(',');
    const pathAndQuery = `/rest/v1/profiles?select=id&id=in.(${ids})`;
    const row: ProbeRow = { ids: n, requestLineLength: requestLineLength('GET', pathAndQuery), status: 'error' };
    try {
      const r = await fetchImpl(`${baseUrl}${pathAndQuery}`, { method: 'GET', headers: { apikey: key, authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(30_000) });
      await r.arrayBuffer();
      row.status = r.status;
    } catch { row.status = 'error'; }
    rows.push(row);
    if (row.status === 'error' || row.status < 200 || row.status >= 300) { firstNon2xx = row; break; }
  }
  const oks = rows.filter((r) => typeof r.status === 'number' && r.status >= 200 && r.status < 300);
  return { host: new URL(baseUrl).host, rows, firstNon2xx, lastOk: oks[oks.length - 1] ?? null };
}

async function main() {
  const argv = process.argv.slice(2);
  const arg = (n: string) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : undefined; };
  const url = process.env.THROWAWAY_SUPABASE_URL;
  const which = arg('key') ?? 'anon';
  if (which !== 'anon' && which !== 'service') throw new Error('--key must be anon or service');
  const key = which === 'anon' ? process.env.THROWAWAY_SUPABASE_ANON_KEY : process.env.THROWAWAY_SUPABASE_SERVICE_KEY;
  if (!url || !key) throw new Error(`needs THROWAWAY_SUPABASE_URL and THROWAWAY_SUPABASE_${which === 'anon' ? 'ANON' : 'SERVICE'}_KEY in the environment`);
  const target = assertSupabaseTarget(url, process.env, [key]);
  console.log(`urlLengthProbe: READ-ONLY GETs against throwaway Supabase ${target.host} (confirmed by CHAOS_CONFIRM_THROWAWAY_SUPABASE); sizes ${PROBE_SIZES.join(', ')}; key from the environment, never printed.`);
  const result = await runProbe(target.url, key);
  for (const r of result.rows) console.log(`ids ${String(r.ids).padStart(4)}  request line ${String(r.requestLineLength).padStart(6)} bytes  status ${r.status}`);
  console.log(result.firstNon2xx
    ? `first non-2xx at ${result.firstNon2xx.ids} ids (request line ${result.firstNon2xx.requestLineLength} bytes, status ${result.firstNon2xx.status}); last OK: ${result.lastOk ? `${result.lastOk.ids} ids / ${result.lastOk.requestLineLength} bytes` : 'none'}`
    : `no non-2xx up to ${PROBE_SIZES[PROBE_SIZES.length - 1]} ids (${result.rows[result.rows.length - 1]?.requestLineLength} bytes): the limit is above the largest size tried`);
  const out = arg('out');
  if (out) writeFileSync(out, JSON.stringify({ at: new Date().toISOString(), ...result }, null, 1)); // host and numbers only, no key
}
if (require.main === module) main().catch((e) => { console.error(`urlLengthProbe failed: ${(e as Error).message}`); process.exit(1); });
