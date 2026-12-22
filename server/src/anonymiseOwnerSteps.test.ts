import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// The owner pastes the SQL out of docs/ops/anonymise-deleted-player-owner-steps.md; it must be exactly what the migration and rollback files contain.
const ROOT = join(__dirname, '..', '..');
const doc = readFileSync(join(ROOT, 'docs', 'ops', 'anonymise-deleted-player-owner-steps.md'), 'utf8');
const file = (kind: 'migrations' | 'rollbacks') =>
  readFileSync(join(ROOT, 'supabase', kind, '2026-12-22_anonymise_deleted_user.sql'), 'utf8').replace(/\n+$/, '');

describe('anonymise-deleted-player owner steps', () => {
  it('embeds the migration file verbatim', () => {
    expect(doc).toContain('```sql\n' + file('migrations') + '\n```');
  });
  it('embeds the rollback file verbatim', () => {
    expect(doc).toContain('```sql\n' + file('rollbacks') + '\n```');
  });
  it('step 4 is a batched statement that repeats until 0, with the limit in the SQL and the instruction in words', () => {
    const step4 = doc.slice(doc.indexOf('**4. '), doc.indexOf('**5. '));
    expect(step4).toContain('limit 50');
    expect(step4).toContain('select count(*) as accounts_done from (');
    expect(step4).toContain('public.anonymise_deleted_user(x.u)');
    expect(step4).toContain('not exists (select 1 from auth.users a where a.id = x.u)');
    expect(step4).toMatch(/until `accounts_done` is `0`/);
  });
  it('states the definition of a deleted player, irreversibility, the backup step and the live-sessions limit', () => {
    expect(doc).toContain('no row in `auth.users`');
    expect(doc).toContain('irreversible');
    expect(doc).toMatch(/point-in-time recovery/);
    expect(doc).toContain('room_live_sessions');
  });
});
