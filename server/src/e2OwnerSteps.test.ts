import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// The owner pastes the SQL out of docs/ops/e2-owner-steps.md; it must be exactly what the migration and rollback files contain.
const ROOT = join(__dirname, '..', '..');
const doc = readFileSync(join(ROOT, 'docs', 'ops', 'e2-owner-steps.md'), 'utf8');
const file = (kind: 'migrations' | 'rollbacks') =>
  readFileSync(join(ROOT, 'supabase', kind, '2026-12-17_review_completion_jobs_user_cascade.sql'), 'utf8').replace(/\n+$/, '');

describe('E2 owner steps', () => {
  it('embeds the migration file verbatim', () => {
    expect(doc).toContain('```sql\n' + file('migrations') + '\n```');
  });
  it('embeds the rollback file verbatim', () => {
    expect(doc).toContain('```sql\n' + file('rollbacks') + '\n```');
  });
});
