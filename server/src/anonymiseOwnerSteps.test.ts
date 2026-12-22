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
});
