import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Proof that the newcomer-ramp migration changes the three functions it replaces ONLY by the marked additions: with every
 * `-- >>> newcomer ramp` ... `-- <<< newcomer ramp` block removed, each function body is byte-identical to the latest earlier
 * definition in supabase/migrations. Also pins the owner-steps page to the migration and rollback files.
 */
const ROOT = join(__dirname, '..', '..');
const read = (...parts: string[]) => readFileSync(join(ROOT, ...parts), 'utf8');
const migration = read('supabase', 'migrations', '2026-12-22_daily_fritz_newcomer_ramp.sql');
const rollback = read('supabase', 'rollbacks', '2026-12-22_daily_fritz_newcomer_ramp.sql');

function functionBody(sql: string, name: string): string {
  const start = sql.indexOf(`create or replace function public.${name}(`);
  if (start < 0) throw new Error(`${name} not found`);
  const open = sql.indexOf('as $$', start);
  const close = sql.indexOf('\n$$;', open);
  return sql.slice(open, close + 4);
}
const stripMarked = (body: string) => body.replace(/^[ \t]*-- >>> newcomer ramp[\s\S]*?-- <<< newcomer ramp\n/gm, '');

describe('newcomer ramp migration: nothing else changed in the replaced functions', () => {
  const cases: Array<[string, string]> = [
    ['commit_daily_fritz_attempt_command', '2026-08-19_daily_fritz_finalize_legacy_unverified.sql'],
    ['start_daily_fritz_attempt_command', '2026-08-01_daily_fritz_transactional_commands.sql'],
    ['invalidate_daily_fritz_challenge', '2026-08-01_daily_fritz_published_challenges.sql'],
  ];
  for (const [name, file] of cases) {
    it(`${name} equals its latest earlier body (${file}) apart from the marked blocks`, () => {
      const before = functionBody(read('supabase', 'migrations', file), name);
      const after = functionBody(migration, name);
      expect(after).not.toBe(before);
      expect(stripMarked(after)).toBe(before);
      expect(after).toContain('newcomer ramp');
    });
  }

  it('the earlier file used as the baseline really is the latest definition of each function', () => {
    const defs = (name: string) => {
      const dir = join(ROOT, 'supabase', 'migrations');
      return require('node:fs').readdirSync(dir).filter((f: string) => f !== '2026-12-22_daily_fritz_newcomer_ramp.sql'
        && readFileSync(join(dir, f), 'utf8').includes(`create or replace function public.${name}(`)).sort();
    };
    expect(defs('commit_daily_fritz_attempt_command').pop()).toBe('2026-08-19_daily_fritz_finalize_legacy_unverified.sql');
    expect(defs('start_daily_fritz_attempt_command').pop()).toBe('2026-08-01_daily_fritz_transactional_commands.sql');
    expect(defs('invalidate_daily_fritz_challenge').pop()).toBe('2026-08-01_daily_fritz_published_challenges.sql');
  });

  it('is one idempotent transaction with a lock timeout and carries its own closing check', () => {
    expect(migration).toMatch(/^begin;\nset local lock_timeout = '3s';/m);
    expect(migration).toContain('add column if not exists newcomer_ramp boolean not null default false');
    expect(migration).toContain('drop constraint if exists daily_fritz_published_challenges_date_version_key');
    expect(migration).toContain('create unique index if not exists');
    expect(migration.trimEnd().endsWith('commit;')).toBe(true);
    expect(rollback).toMatch(/^begin;\nset local lock_timeout = '3s';/m);
    expect(rollback.trimEnd().endsWith('commit;')).toBe(true);
  });
});

describe('Daily Fritz newcomer ramp owner steps', () => {
  const doc = read('docs', 'ops', 'daily-fritz-newcomer-ramp-owner-steps.md');
  const trim = (s: string) => s.replace(/\n+$/, '');
  it('embeds the migration file verbatim', () => {
    expect(doc).toContain('```sql\n' + trim(migration) + '\n```');
  });
  it('embeds the rollback file verbatim', () => {
    expect(doc).toContain('```sql\n' + trim(rollback) + '\n```');
  });
  it('has a one-statement read-only BEFORE and AFTER query, and the go-live order', () => {
    expect(doc).toMatch(/\*\*1\. Before \(read-only\)/);
    expect(doc).toMatch(/\*\*3\. After \(read-only\)/);
    expect(doc).toContain('DAILY_FRITZ_NEWCOMER_RAMP');
    expect(doc).toMatch(/liveRooms/);
    expect(doc).toMatch(/## Undo/);
  });
});
