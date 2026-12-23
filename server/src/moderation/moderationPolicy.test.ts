import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { REPORT_CATEGORIES, REPORT_SOURCES } from './moderationPolicy';

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');

describe('report vocabulary drift', () => {
  it('client, server and database CHECK constraints agree', () => {
    const client = read('../../../client/src/moderation/moderationTypes.ts');
    const sql = read('../../../supabase/migrations/2026-10-12_user_reports_and_blocks.sql');

    const clientCategories = [...client.matchAll(/value: '([a-z_]+)'/g)].map((m) => m[1]);
    expect(clientCategories).toEqual([...REPORT_CATEGORIES]);

    const sqlList = (column: string) =>
      [...(sql.match(new RegExp(`check \\(${column} in \\(([^)]*)\\)\\)`))?.[1] ?? '').matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
    expect(sqlList('category')).toEqual([...REPORT_CATEGORIES]);
    expect(sqlList('source')).toEqual([...REPORT_SOURCES]);
  });

  it('handled-status migration keeps the status vocabulary and stays additive', () => {
    const raw = read('../../../supabase/migrations/2026-12-23_user_reports_handled_status.sql');
    const sql = raw.replace(/--.*$/gm, '');
    const rollback = read('../../../supabase/rollbacks/2026-12-23_user_reports_handled_status.sql').replace(/--.*$/gm, '');
    const statuses = [...(sql.match(/check \(status in \(([^)]*)\)\)/)?.[1] ?? '').matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
    expect(statuses).toEqual(['open', 'actioned', 'no_action']);
    expect(sql).toMatch(/add column if not exists status text not null default 'open'/);
    expect(sql).toMatch(/add column if not exists handled_at timestamptz;/);
    expect(sql).toMatch(/check \(\(status = 'open'\) = \(handled_at is null\)\)/);
    expect(sql).toMatch(/create index if not exists user_reports_open_idx[\s\S]*where status = 'open'/);
    expect(sql).toMatch(/set local lock_timeout = '3s'/);
    // Idempotency guards on each constraint.
    for (const name of ['user_reports_status_check', 'user_reports_handled_consistency']) {
      expect(sql).toMatch(new RegExp(`if not exists \\(select 1 from pg_constraint[^)]*conname = '${name}'\\)`));
    }
    // Closing verify block raises.
    expect(sql).toMatch(/raise exception 'user_reports\.status \/ handled_at were not created/);
    expect(sql).toMatch(/raise exception 'user_reports status constraints were not created'/);
    expect(sql).toMatch(/raise exception 'user_reports_open_idx was not created'/);
    // No policy, grant or foreign-key change: the table stays service-role only and keeps its cascade.
    expect(sql).not.toMatch(/create policy|grant |foreign key|references /i);
    // Rollback drops the index and both constraints before the columns.
    const at = (re: RegExp) => rollback.search(re);
    const idx = at(/drop index if exists public\.user_reports_open_idx/);
    const c1 = at(/drop constraint if exists user_reports_handled_consistency/);
    const c2 = at(/drop constraint if exists user_reports_status_check/);
    const col1 = at(/drop column if exists handled_at/);
    const col2 = at(/drop column if exists status/);
    expect(idx).toBeGreaterThanOrEqual(0);
    expect(Math.max(idx, c1, c2)).toBeLessThan(Math.min(col1, col2));
    expect(Math.min(idx, c1, c2, col1, col2)).toBeGreaterThanOrEqual(0);
  });

  it('the report routes never reference the handled columns (works before and after the migration)', () => {
    // Strip comments and HTTP response statuses (res.status(...)), then look for the user_reports columns in any form.
    const route = read('./routes.ts')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/.*$/gm, '')
      .replace(/\.status\(/g, '.http(');
    expect(route).not.toMatch(/handled_at|handledAt/);
    expect(route).not.toMatch(/['"`]?\bstatus['"`]?\s*[:=]/);
    expect(route).not.toMatch(/\bstatus=|[?&,]select=[^'"`]*\bstatus\b/);
  });
});
