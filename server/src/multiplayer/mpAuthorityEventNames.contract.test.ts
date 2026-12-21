/**
 * Every event name the server can write to mp_authority_events must be accepted by the table as the repo's migrations leave it.
 *
 * The write is best-effort and swallowed (recordMpAuthorityEventBestEffort), so a name the table rejects loses its funnel rows
 * silently. The first guard is static: the names in the MpAuthorityFunnelEvent type, the literal names at every emit call site, and
 * the CHECK left by replaying supabase/migrations in byte order must agree. The second runs against the real schema in the owned
 * loopback PostgreSQL the identity-audit suite uses (skipped unless IDENTITY_AUDIT_TEST_DATABASE_URL is set to that exact URL; see
 * reviewJobsUserCascade.postgres.integration.test.ts for the setup command).
 */
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..', '..', '..');
const SERVER_SRC = join(ROOT, 'server', 'src');
const MIGRATIONS = join(ROOT, 'supabase', 'migrations');

function typeUnionNames(): string[] {
  const src = readFileSync(join(__dirname, 'mpAuthorityTelemetry.ts'), 'utf8');
  const block = /export type MpAuthorityFunnelEvent =([^;]+);/.exec(src)?.[1] ?? '';
  return [...block.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
}

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.ts$/.test(name) && !/\.test\.ts$/.test(name)) out.push(p);
  }
  return out;
}

/** Literal names passed to emitMpAuthorityFunnel(...) anywhere in server source (also inside a ternary in the argument list). */
function emittedLiteralNames(): { names: Set<string>; callSites: number } {
  const names = new Set<string>();
  let callSites = 0;
  for (const file of walk(SERVER_SRC)) {
    const src = readFileSync(file, 'utf8');
    for (const m of src.matchAll(/emitMpAuthorityFunnel\(\s*([^{]*?)\{/g)) {
      callSites += 1;
      for (const lit of m[1].matchAll(/'(private_[a-z_]+)'/g)) names.add(lit[1]);
    }
  }
  return { names, callSites };
}

/**
 * Replays the migrations that touch mp_authority_events in byte order and returns the event names the table's `event` CHECK
 * still allows, or null when the column has no CHECK. `create table if not exists` is a no-op once the table exists, which is
 * exactly how the 08-20 CHECK survived the 09-01 file.
 */
function finalEventCheck(): Set<string> | null {
  let exists = false;
  let allowed: Set<string> | null = null;
  const files = readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  for (const f of files) {
    const sql = readFileSync(join(MIGRATIONS, f), 'utf8').replace(/--[^\n]*/g, '');
    if (!/mp_authority_events/.test(sql)) continue;
    const create = /create table if not exists public\.mp_authority_events\s*\(([\s\S]*?)\n\);/.exec(sql);
    if (create && !exists) {
      exists = true;
      const check = /event text not null check \(\s*event in \(([\s\S]*?)\)\s*\)/.exec(create[1]);
      allowed = check ? new Set([...check[1].matchAll(/'([a-z_]+)'/g)].map((m) => m[1])) : null;
    }
    const dropsEventCheck =
      /alter table public\.mp_authority_events[\s\S]*?drop constraint (if exists )?(mp_authority_events_event_check|%I)/.test(sql);
    if (dropsEventCheck) allowed = null;
    const addsEventCheck = /alter table public\.mp_authority_events\s+add constraint [a-z_]*event[a-z_]* check/.test(sql);
    if (addsEventCheck) {
      throw new Error(`${f} adds an event CHECK: extend finalEventCheck() in this test to read it`);
    }
  }
  return allowed;
}

describe('mp_authority_events event names vs the migrations', () => {
  it('the type union and every emit call site use the same names', () => {
    const union = typeUnionNames();
    const { names, callSites } = emittedLiteralNames();
    expect(callSites).toBeGreaterThan(20);
    expect(union.length).toBeGreaterThan(14);
    for (const n of names) expect(union, `emitted but not in MpAuthorityFunnelEvent: ${n}`).toContain(n);
  });

  it('the table, as the migrations leave it, accepts every name the server can emit', () => {
    const union = typeUnionNames();
    const allowed = finalEventCheck();
    if (allowed === null) return; // no CHECK on event: any name is accepted
    const rejected = union.filter((n) => !allowed.has(n));
    expect(rejected, `names the final CHECK rejects: ${rejected.join(', ')}. Add a migration, do not edit an applied one.`).toEqual([]);
  });
});

const DB_URL = process.env.IDENTITY_AUDIT_TEST_DATABASE_URL ?? '';
const enabled = /^postgresql:\/\/postgres@127\.0\.0\.1:\d+\/racehorse_identity_audit$/.test(DB_URL);
const d = enabled ? describe : describe.skip;

d('mp_authority_events on the real migrated schema', () => {
  it('inserts every emittable event name', () => {
    const values = typeUnionNames().map((n) => `('${n}')`).join(',');
    const out = execFileSync(process.env.PSQL_BIN || 'psql', ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-At', DB_URL], {
      input: `begin; insert into public.mp_authority_events(event) values ${values}; select count(*) from public.mp_authority_events; rollback;`,
      encoding: 'utf8',
      timeout: 30_000,
    }).trim();
    expect(Number(out.split('\n')[0])).toBeGreaterThanOrEqual(typeUnionNames().length);
  });
});
