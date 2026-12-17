/**
 * review_completion_jobs.user_id must cascade on account deletion (migration 2026-12-17_review_completion_jobs_user_cascade.sql),
 * and the rollback must restore the previous SET NULL. Runs against the REAL schema (every supabase/*.sql and migration) in the
 * owned loopback PostgreSQL the identity-audit suite uses:
 *
 *   PGHOST=127.0.0.1 PGPORT=55439 PGUSER=postgres server/scripts/setupIdentityAuditDb.sh racehorse_identity_audit
 *   IDENTITY_AUDIT_TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:55439/racehorse_identity_audit npx vitest run src/reviewJobsUserCascade.postgres.integration.test.ts
 *
 * Skipped unless that exact loopback URL is set. Never point this at a real project. The suite leaves the database migrated.
 */
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { diffCascadeDeleteManifest, type CascadeAllowlist, type LiveConstraintRow } from '../scripts/checkCascadeDeleteCompleteness';

const DB_URL = process.env.IDENTITY_AUDIT_TEST_DATABASE_URL ?? 'postgresql://postgres@127.0.0.1:55439/racehorse_identity_audit';
const enabled = /^postgresql:\/\/postgres@127\.0\.0\.1:\d+\/racehorse_identity_audit$/.test(DB_URL)
  && process.env.IDENTITY_AUDIT_TEST_DATABASE_URL === DB_URL;
const d = enabled ? describe : describe.skip;

const SUPABASE = join(__dirname, '..', '..', 'supabase');
const MIGRATION = join(SUPABASE, 'migrations', '2026-12-17_review_completion_jobs_user_cascade.sql');
const ROLLBACK = join(SUPABASE, 'rollbacks', '2026-12-17_review_completion_jobs_user_cascade.sql');

function psql(input: string, args: string[] = []): string {
  if (!enabled) throw new Error('Refusing nonlocal database');
  return execFileSync(process.env.PSQL_BIN || 'psql', ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-At', ...args, DB_URL], {
    input, encoding: 'utf8', timeout: 30_000, stdio: ['pipe', 'pipe', 'pipe'],
  }).trim();
}
const fkAction = () => psql(
  "select confdeltype::text from pg_constraint where conrelid='public.review_completion_jobs'::regclass and contype='f' and conname='review_completion_jobs_user_id_fkey'",
);
const applyFile = (path: string) => psql(readFileSync(path, 'utf8'));
const q = (v: string) => `'${v}'`;

/** Inserts two accounts and four jobs (two for u1, one for u2, one already orphaned), deletes u1, returns what is left. */
function deleteAccountScenario(): { left: string[]; orphanUserIdIsNull: boolean } {
  const u1 = randomUUID();
  const u2 = randomUUID();
  const job = (id: string, user: string | null) =>
    `insert into public.review_completion_jobs(id,user_id,game_digest,source_match_id,status,job_payload) values (${q(id)},${user ? q(user) : 'null'},${q(`dg-${id}`)},${q(`m-${id}`)},'pending','{}'::jsonb);`;
  const out = psql(`begin;
    insert into auth.users(id,email) values (${q(u1)},${q(`${u1}@racehorse-test.invalid`)}), (${q(u2)},${q(`${u2}@racehorse-test.invalid`)});
    ${job('j1', u1)} ${job('j2', u1)} ${job('j3', u2)} ${job('j4', null)}
    delete from auth.users where id = ${q(u1)};
    select id || ':' || coalesce(user_id::text, 'null') from public.review_completion_jobs where id in ('j1','j2','j3','j4') order by id;
    rollback;`);
  const left = out.split('\n').filter(Boolean).map((row) => row.split(':')[0]!);
  return { left, orphanUserIdIsNull: out.includes('j4:null') };
}

d('review_completion_jobs.user_id account-deletion behaviour', () => {
  // Whatever happens, leave the scratch database in the migrated state.
  afterAll(() => { applyFile(MIGRATION); });

  it('the fully migrated schema cascades', () => {
    expect(fkAction()).toBe('c');
  });

  it('deleting an account deletes only that account\'s jobs; other accounts\' jobs and already-orphaned rows stay', () => {
    const { left, orphanUserIdIsNull } = deleteAccountScenario();
    expect(left).toEqual(['j3', 'j4']);
    expect(orphanUserIdIsNull).toBe(true);
  });

  it('the migration is safe to run twice', () => {
    applyFile(MIGRATION);
    applyFile(MIGRATION);
    expect(fkAction()).toBe('c');
  });

  it('the rollback restores SET NULL: the account\'s jobs survive with no owner (the old behaviour), then re-applying cascades again', () => {
    try {
      applyFile(ROLLBACK);
      applyFile(ROLLBACK); // also idempotent
      expect(fkAction()).toBe('n');
      const { left } = deleteAccountScenario();
      expect(left).toEqual(['j1', 'j2', 'j3', 'j4']);
    } finally {
      applyFile(MIGRATION);
    }
    expect(fkAction()).toBe('c');
    expect(deleteAccountScenario().left).toEqual(['j3', 'j4']);
  });

  it('refuses (and changes nothing) when a hand-made second foreign key on user_id exists', () => {
    psql('alter table public.review_completion_jobs add constraint rcj_extra_fk foreign key (user_id) references auth.users (id) on delete set null');
    try {
      expect(() => applyFile(MIGRATION)).toThrow(/exactly one foreign key/);
      // the transaction rolled back: the named FK is exactly as it was (still cascading)
      expect(fkAction()).toBe('c');
    } finally {
      psql('alter table public.review_completion_jobs drop constraint if exists rcj_extra_fk');
      applyFile(MIGRATION);
    }
    expect(fkAction()).toBe('c');
  });

  it('the CI cascade-completeness check: no finding for this table when migrated, the "missing_cascade" finding when rolled back', () => {
    const allowlist = JSON.parse(readFileSync(join(SUPABASE, 'cascade-delete-allowlist.json'), 'utf8')) as CascadeAllowlist;
    const manifest = () => JSON.parse(psql('select coalesce(json_agg(m), \'[]\'::json) from public.list_cascade_delete_manifest() m') || '[]') as LiveConstraintRow[];
    const mine = (rows: LiveConstraintRow[]) => diffCascadeDeleteManifest(rows, allowlist).findings.filter((f) => f.table === 'review_completion_jobs');
    expect(mine(manifest())).toEqual([]);
    try {
      applyFile(ROLLBACK);
      const findings = mine(manifest());
      expect(findings).toHaveLength(1);
      expect(findings[0]).toMatchObject({ table: 'review_completion_jobs', columns: ['user_id'], kind: 'missing_cascade' });
    } finally {
      applyFile(MIGRATION);
    }
  });
});
