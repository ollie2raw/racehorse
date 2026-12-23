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
    const sql = read('../../../supabase/migrations/2026-12-23_user_reports_handled_status.sql');
    const rollback = read('../../../supabase/rollbacks/2026-12-23_user_reports_handled_status.sql');
    const statuses = [...(sql.match(/check \(status in \(([^)]*)\)\)/)?.[1] ?? '').matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
    expect(statuses).toEqual(['open', 'actioned', 'no_action']);
    expect(sql).toMatch(/add column if not exists status text not null default 'open'/);
    expect(sql).toMatch(/add column if not exists handled_at timestamptz;/);
    expect(sql).toMatch(/create index if not exists user_reports_open_idx[\s\S]*where status = 'open'/);
    expect(sql).toMatch(/set local lock_timeout = '3s'/);
    // No policy, grant or foreign-key change: the table stays service-role only and keeps its cascade.
    expect(sql.replace(/--.*$/gm, '')).not.toMatch(/create policy|grant |foreign key|references /i);
    expect(rollback).toMatch(/drop column if exists status/);
    expect(rollback).toMatch(/drop column if exists handled_at/);
  });

  it('the report insert body never names the handled columns (works before and after the migration)', () => {
    const route = read('./routes.ts');
    expect(route).not.toMatch(/handled_at|\bstatus:\s*'open'/);
  });
});
