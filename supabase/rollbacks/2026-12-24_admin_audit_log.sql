-- Rollback for 2026-12-24_admin_audit_log.sql: removes the audit table and its trigger function (the rows go with it; export first if you want them).
begin;
set local lock_timeout = '3s';

drop trigger if exists admin_audit_log_no_change on public.admin_audit_log;
drop table if exists public.admin_audit_log;
drop function if exists public.admin_audit_log_append_only();

commit;
