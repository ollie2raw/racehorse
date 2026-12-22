/**
 * Pure safety guard for a HOSTED load-test target (no I/O, no secrets printed). The load harness defaults to the loopback stack; a hosted target
 * (`--target-url` / LT_TARGET_URL) is accepted only when ALL of these hold:
 *   - the URL is https (http only for loopback), has no credentials, and its host is not a production host (deny-list below, subdomains included);
 *   - CHAOS_CONFIRM_THROWAWAY equals the target's host EXACTLY (not a prefix, a suffix or a substring);
 * and for the throwaway Supabase project (used only to create and delete synthetic accounts): https, not the production project, and
 * CHAOS_CONFIRM_THROWAWAY_SUPABASE equals its host exactly. A production host can NEVER be confirmed: the deny-list wins over the confirmation.
 * Same idea as rankedRestartChaos.ts (CHAOS_CONFIRM_THROWAWAY). Keys are only inspected for a production project ref, never returned or printed.
 */
import { supabaseRefFromKey } from '../../src/platform/env/productionSupabaseGuard';

/** Production SERVER hosts (the Render service and the public domain). Subdomains are denied too. Not overridable. */
export const PRODUCTION_SERVER_HOSTS: readonly string[] = ['racehorse.onrender.com', 'playracehorse.com'];
/** The production Supabase project host. Not overridable. */
export const PRODUCTION_SUPABASE_HOSTS: readonly string[] = ['fisfadjqllojdzibcdfx.supabase.co'];
export const PRODUCTION_SUPABASE_REFS: readonly string[] = PRODUCTION_SUPABASE_HOSTS.map((h) => h.split('.')[0]!);

type Env = Record<string, string | undefined>;
export type GuardedTarget = { url: string; host: string; loopback: boolean; confirmed: boolean };

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

function parse(raw: string, what: string): URL {
  let u: URL;
  try { u = new URL(raw); } catch { throw new Error(`refusing: ${what} is not a valid URL`); }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error(`refusing: ${what} must be an http(s) URL`);
  if (u.username || u.password) throw new Error(`refusing: ${what} must not contain credentials`);
  return u;
}
const hostOf = (u: URL) => u.hostname.toLowerCase().replace(/\.$/, '');
const under = (host: string, base: string) => host === base || host.endsWith(`.${base}`);

function denyProduction(host: string, what: string): void {
  for (const p of [...PRODUCTION_SERVER_HOSTS, ...PRODUCTION_SUPABASE_HOSTS]) {
    if (under(host, p)) throw new Error(`refusing: ${what} host ${host} is a PRODUCTION host; production can never be a load-test target and cannot be confirmed`);
  }
  for (const ref of PRODUCTION_SUPABASE_REFS) {
    if (host.includes(ref)) throw new Error(`refusing: ${what} host ${host} names the production Supabase project`);
  }
}

/** Throws unless `raw` is a safe load target for the SERVER under test. Returns the normalised target. */
export function assertServerTarget(raw: string, env: Env): GuardedTarget {
  const u = parse(raw, 'the target URL');
  const host = hostOf(u);
  denyProduction(host, 'the target');
  if (LOOPBACK.has(host)) return { url: u.origin, host, loopback: true, confirmed: false };
  if (u.protocol !== 'https:') throw new Error(`refusing: a non-loopback target (${host}) must use https`);
  if (env.CHAOS_CONFIRM_THROWAWAY !== host) {
    throw new Error(`refusing a non-loopback target (${host}): this harness creates load and accounts. Only point it at a separate THROWAWAY server and set CHAOS_CONFIRM_THROWAWAY=${host} to confirm.`);
  }
  return { url: u.origin, host, loopback: false, confirmed: true };
}

/**
 * Throws unless `raw` is the THROWAWAY Supabase project. `keys` (optional) are checked only for a production project ref claim.
 */
export function assertSupabaseTarget(raw: string, env: Env, keys: readonly string[] = []): GuardedTarget {
  const u = parse(raw, 'the throwaway Supabase URL');
  const host = hostOf(u);
  denyProduction(host, 'the Supabase');
  if (u.protocol !== 'https:') throw new Error(`refusing: the throwaway Supabase URL (${host}) must use https`);
  if (env.CHAOS_CONFIRM_THROWAWAY_SUPABASE !== host) {
    throw new Error(`refusing the Supabase project ${host}: set CHAOS_CONFIRM_THROWAWAY_SUPABASE=${host} to confirm it is a THROWAWAY project.`);
  }
  for (const k of keys) {
    const ref = k ? supabaseRefFromKey(k) : null;
    if (ref && PRODUCTION_SUPABASE_REFS.includes(ref)) throw new Error('refusing: a supplied key belongs to the PRODUCTION Supabase project');
  }
  return { url: u.origin, host, loopback: false, confirmed: true };
}

/** Length of the HTTP/1.1 request line, `GET /path?query HTTP/1.1` (what a proxy's URL-length limit applies to). */
export const requestLineLength = (method: string, pathAndQuery: string): number => `${method} ${pathAndQuery} HTTP/1.1`.length;
