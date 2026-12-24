# Reports handled status: owner steps (2026-12-23)

Status: **applied and verified by the owner 2026-12-23 (columns_present 2; owner-reported, not independently verified).** The steps below are kept as the record. Tier C. Written for the owner; I never touch the database.
Design: `docs/audits/moderation-reports-handled-status-design.md` (section 5.1, M1). Statements for daily use: `docs/ops/moderation-verification-pack.md` section 4a.

## What this is, in plain language
Player reports sit in `public.user_reports`. The table cannot say which ones you have dealt with, so the "we review reports within 24 hours" aim in the
Terms cannot be measured. This migration adds two columns, `status` (open, actioned or no_action) and `handled_at`, plus a small index of open reports.
Every existing report becomes `open`. You mark reports by hand in the SQL editor. The server never reads or writes the new columns, so the game works
the same before and after. Nobody but the service role (and you, in the dashboard) can see the table, and that does not change.

**Order that matters (do not skip):**
1. Apply the migration (steps 1 to 4).
2. Run the one-time backlog statement (step 5).
3. Tell me. I mark the held pull request ready and it merges (it adds only a test and docs, so the order is for the record: nothing in it needs the columns).

## Safety
- One short transaction, safe to run twice, 3 second lock timeout (if it says `lock timeout`, nothing changed: run it again a minute later).
- Adds a column with a constant default and a nullable column: no table rewrite, no report row is removed or edited except the new columns' values.
- A closing check inside the migration aborts everything if the columns, checks or index are missing afterwards.
- No policy and no grant is added. No foreign key changes: reports are still removed when an account is deleted (a later, separate decision).
- Rollback file: `supabase/rollbacks/2026-12-23_user_reports_handled_status.sql`.

## Steps (Supabase dashboard, production project, SQL editor)
One statement per paste. Keep a text file for the outputs. Write down the time you run step 3 written with an explicit offset, for example `'2026-12-23 18:30:00+00'` (not just a date, and not a time without an offset): it is the `<migration apply time>` below, used word for word in step 5 and in the measurement statement.

**1. Backup note (read-only).** Record the count.
```sql
select count(*) as reports_rows from public.user_reports;
```

**2. Before (read-only).** Expect `columns_present` = 0. If it says 2, stop: it is applied.
```sql
select count(*) as columns_present from information_schema.columns
where table_schema = 'public' and table_name = 'user_reports' and column_name in ('status', 'handled_at');
```

**3. Apply.** Paste the whole contents of `supabase/migrations/2026-12-23_user_reports_handled_status.sql` and run it. Success is "Success. No rows returned".

**4. After (read-only).** Expect `columns_present` = 2, `open_rows` equal to step 1, `handled_rows` = 0, and `reports_rows` equal to step 1.
```sql
select
  (select count(*) from information_schema.columns
    where table_schema = 'public' and table_name = 'user_reports' and column_name in ('status', 'handled_at')) as columns_present,
  (select count(*) from public.user_reports where status = 'open') as open_rows,
  (select count(*) from public.user_reports where status <> 'open') as handled_rows,
  (select count(*) from public.user_reports) as reports_rows;
```

**5. Backlog statement (ONE TIME, owner ruling: the backlog is stamped reviewed).** This is not part of the migration. It records that every report
that existed when you applied the migration was reviewed. Replace the time with the one you wrote down in step 3. Expect one row back per existing report.
```sql
update public.user_reports
   set status = 'no_action', handled_at = now()
 where status = 'open'
   and created_at < '<migration apply time>'
returning id;
```
Then read the open reports with the daily statement in the verification pack (section 4a): it should return nothing until a new report arrives.

Paste back "applied", the step 4 numbers and the step 5 row count. Never paste a password or key.

## Re-opening a report
If you marked one by mistake, set both columns together (the database rejects one without the other):
```sql
update public.user_reports set status = 'open', handled_at = null where id = '<report id>' returning id, status, handled_at;
```

## Undo (only if you decide to back out)
Nothing in the server reads the columns, so this is safe at any time. It loses only the handled marks. To keep them, save them first:
```sql
create table public.user_reports_handled_backup as
select id, status, handled_at from public.user_reports where status <> 'open';
alter table public.user_reports_handled_backup enable row level security;
revoke all on public.user_reports_handled_backup from anon, authenticated;
```
Then run `supabase/rollbacks/2026-12-23_user_reports_handled_status.sql`. To restore later: re-apply the migration, then
`update public.user_reports r set status = b.status, handled_at = b.handled_at from public.user_reports_handled_backup b where b.id = r.id;`.
Drop the backup table only when you are sure.
