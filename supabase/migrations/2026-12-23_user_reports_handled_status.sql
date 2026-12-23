-- Reports handled status: user_reports.status and user_reports.handled_at (Tier C; see docs/ops/reports-handled-status-owner-steps.md and
-- docs/audits/moderation-reports-handled-status-design.md section 5.1, migration M1).
--
-- What it does. Adds two columns to public.user_reports so the owner can record which reports were reviewed, and so the "reviewed within
-- 24 hours" aim in the Terms can be measured:
--   status      text not null default 'open'   one of 'open', 'actioned', 'no_action'
--   handled_at  timestamptz                    null while open; set when the owner marks it handled
-- plus two checks (the status vocabulary; handled_at is null exactly when status is 'open') and a small partial index over open reports.
-- Every existing row becomes 'open' with a null handled_at; nothing is backfilled here (the owner stamps the backlog separately, a documented
-- one-time statement, not part of this file).
--
-- Why. v1 moderation is manual. Without these columns the table cannot say which reports were dealt with.
--
-- Who touches it. Only the owner, by hand, in the SQL editor. The server never reads or writes the new columns (the report insert relies on
-- the defaults), so the server code works the same before and after this is applied. No policy and no grant is added: the table stays
-- row level security on, no policies, service role only. No foreign key is changed and no retention behaviour changes.
--
-- Safe to re-run (`if not exists`, and each check is added only when missing). One short transaction with a 3 second lock timeout: if
-- something holds a lock on user_reports it gives up and changes nothing, so run it again a little later. Adding a column with a constant
-- default does not rewrite the table; the two checks scan the (small) table once.
-- Rollback: supabase/rollbacks/2026-12-23_user_reports_handled_status.sql. Verify:
--   select column_name, data_type, is_nullable, column_default from information_schema.columns
--   where table_schema = 'public' and table_name = 'user_reports' and column_name in ('status', 'handled_at') order by column_name;

begin;
set local lock_timeout = '3s';

alter table public.user_reports
  add column if not exists status text not null default 'open',
  add column if not exists handled_at timestamptz;

do $$
begin
  if not exists (select 1 from pg_constraint where conrelid = 'public.user_reports'::regclass and conname = 'user_reports_status_check') then
    alter table public.user_reports
      add constraint user_reports_status_check check (status in ('open', 'actioned', 'no_action'));
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.user_reports'::regclass and conname = 'user_reports_handled_consistency') then
    alter table public.user_reports
      add constraint user_reports_handled_consistency check ((status = 'open') = (handled_at is null));
  end if;
end
$$;

create index if not exists user_reports_open_idx
  on public.user_reports (created_at) where status = 'open';

comment on column public.user_reports.status is
  'open, actioned or no_action. Set by the owner in the SQL editor; the server never writes it.';

do $$
begin
  if (select count(*) from information_schema.columns
      where table_schema = 'public' and table_name = 'user_reports'
        and ((column_name = 'status' and data_type = 'text' and is_nullable = 'NO')
          or (column_name = 'handled_at' and data_type = 'timestamp with time zone' and is_nullable = 'YES'))) <> 2 then
    raise exception 'user_reports.status / handled_at were not created as expected';
  end if;
  if (select count(*) from pg_constraint where conrelid = 'public.user_reports'::regclass
        and conname in ('user_reports_status_check', 'user_reports_handled_consistency')) <> 2 then
    raise exception 'user_reports status constraints were not created';
  end if;
  if not exists (select 1 from pg_indexes where schemaname = 'public' and tablename = 'user_reports' and indexname = 'user_reports_open_idx') then
    raise exception 'user_reports_open_idx was not created';
  end if;
end
$$;

commit;
