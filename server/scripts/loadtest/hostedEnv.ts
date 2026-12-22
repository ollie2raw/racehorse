/**
 * Hosted-target switch for the launch-spike harness. IMPORT THIS FIRST (side effects run at import, before server modules read their env).
 *
 * `--target-url https://<throwaway-server>` (or env LT_TARGET_URL) makes dfSpike.ts / quickMatchLoad.ts drive an already-running hosted server instead of
 * starting the local stack. Without it nothing here does anything (HOSTED is null) and the loopback behaviour is unchanged.
 *
 * Hosted mode REQUIRES (all read from the environment, never printed, never written to result files):
 *   CHAOS_CONFIRM_THROWAWAY            = exact host of --target-url
 *   CHAOS_CONFIRM_THROWAWAY_SUPABASE   = exact host of THROWAWAY_SUPABASE_URL
 *   THROWAWAY_SUPABASE_URL, THROWAWAY_SUPABASE_SERVICE_KEY, THROWAWAY_SUPABASE_ANON_KEY
 *   --seed-users                       (the only source of real tokens; accounts are deleted at the end unless --keep-users)
 * See targetGuard.ts for the rules (production hosts can never be confirmed) and docs/ops/staging-measurement-plan.md.
 */
import { assertNotProductionSupabase } from '../../src/platform/env/productionSupabaseGuard';
import { assertServerTarget, assertSupabaseTarget, type GuardedTarget } from './targetGuard';

export type HostedConfig = { target: GuardedTarget; supabase: GuardedTarget; serviceKey: string; anonKey: string; keepUsers: boolean };

const argv = process.argv.slice(2);
const argOf = (n: string): string | undefined => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : undefined; };

function resolve(): HostedConfig | null {
  const raw = argOf('target-url') ?? process.env.LT_TARGET_URL;
  if (!raw) return null;
  const target = assertServerTarget(raw, process.env);
  if (target.loopback) return null; // a loopback --target-url is just the local stack: nothing hosted to guard
  if (!argv.includes('--seed-users')) throw new Error('refusing: hosted mode needs --seed-users (throwaway accounts are the only source of real tokens)');
  const need = (n: string) => { const v = process.env[n]; if (!v) throw new Error(`hosted mode needs ${n} in the environment`); return v; };
  const url = need('THROWAWAY_SUPABASE_URL');
  const serviceKey = need('THROWAWAY_SUPABASE_SERVICE_KEY');
  const anonKey = need('THROWAWAY_SUPABASE_ANON_KEY');
  const supabase = assertSupabaseTarget(url, process.env, [serviceKey, anonKey]);
  // The harness process itself (the Daily Fritz script builder reads the day's run) must see ONLY the throwaway project.
  process.env.SUPABASE_URL = supabase.url;
  process.env.SUPABASE_SERVICE_KEY = serviceKey;
  process.env.VITE_SUPABASE_ANON_KEY = anonKey;
  delete process.env.SUPABASE_ANON_KEY; delete process.env.SUPABASE_POOLER_URL; delete process.env.VITE_SUPABASE_URL;
  assertNotProductionSupabase('loadtest-hosted', { env: process.env, argv: [] });
  return { target, supabase, serviceKey, anonKey, keepUsers: argv.includes('--keep-users') };
}

export const HOSTED: HostedConfig | null = resolve();

if (HOSTED) {
  console.log(`HOSTED MODE: server target ${HOSTED.target.host} (confirmed by CHAOS_CONFIRM_THROWAWAY); throwaway Supabase ${HOSTED.supabase.host} (confirmed by CHAOS_CONFIRM_THROWAWAY_SUPABASE); synthetic accounts ${HOSTED.keepUsers ? 'KEPT (--keep-users)' : 'deleted at the end'}. Keys are read from the environment and never printed.`);
}

/** What result files record about the target: the host only, never a key. */
export const targetInfo = (): { mode: 'local' | 'hosted'; host: string } => (HOSTED ? { mode: 'hosted', host: HOSTED.target.host } : { mode: 'local', host: '127.0.0.1' });
