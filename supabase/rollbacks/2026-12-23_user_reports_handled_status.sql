-- Rollback for 2026-12-23_user_reports_handled_status.sql. Drops the index, the two checks and the two columns. The only data lost is the
-- handled marks (status and handled_at); no report row is deleted. Save them first if you want to keep them
-- (docs/ops/reports-handled-status-owner-steps.md, Undo). Nothing in the server reads these columns, so no code change is needed first.
-- Verify afterwards (expect 0):
--   select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'user_reports' and column_name in ('status', 'handled_at');

begin;
set local lock_timeout = '3s';

drop index if exists public.user_reports_open_idx;

alter table public.user_reports
  drop constraint if exists user_reports_handled_consistency,
  drop constraint if exists user_reports_status_check,
  drop column if exists handled_at,
  drop column if exists status;

commit;
