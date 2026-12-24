-- Admin audit log (Tier C; DRAFT, the owner applies; see docs/design/l5-admin-spectator-deletion.md).
--
-- Property. An append-only record of operator actions: when, which action, a target reference (never a raw user id or a secret), the outcome and the
-- final HTTP status. Signed-in and anonymous clients can neither read nor write it; only the server (service role) can insert. Rows can not be
-- updated or deleted, not even by the service role, without dropping the trigger first.
-- Nothing in the server writes this table yet: admin routes log structured lines first (ADMIN_AUDIT_ENABLED). The writer ships after this is applied.
--
-- Safe to re-run. One short transaction with a 3 second lock timeout. Rollback: supabase/rollbacks/2026-12-24_admin_audit_log.sql.
-- Verify (read-only):
--   select relrowsecurity from pg_class where oid = 'public.admin_audit_log'::regclass;   -- expect true
--   select count(*) from pg_policies where schemaname = 'public' and tablename = 'admin_audit_log';   -- expect 0

begin;
set local lock_timeout = '3s';

create table if not exists public.admin_audit_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  action text not null check (char_length(action) between 1 and 64),
  target_ref text check (target_ref is null or char_length(target_ref) <= 64),
  outcome text not null check (char_length(outcome) between 1 and 32),
  status integer,
  release text check (release is null or char_length(release) <= 64)
);

alter table public.admin_audit_log enable row level security;
revoke all on public.admin_audit_log from anon, authenticated;

create or replace function public.admin_audit_log_append_only() returns trigger
language plpgsql as $$
begin
  raise exception 'admin_audit_log is append-only';
end;
$$;

drop trigger if exists admin_audit_log_no_change on public.admin_audit_log;
create trigger admin_audit_log_no_change
  before update or delete on public.admin_audit_log
  for each row execute function public.admin_audit_log_append_only();

commit;
