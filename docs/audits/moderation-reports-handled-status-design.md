# Design: handled status for player reports, and keeping report evidence when the reported account is deleted

Written 2026-12-23. **Tier A (docs only). DESIGN ONLY: nothing here is built, applied or approved.** The SQL below is a
**DRAFT, NOT APPLIED** sketch inside this document; no file was added under `supabase/migrations/`. Queue item 13.
Closes the design half of gaps G1 (manual workflow only), G2 and G3 in `docs/ops/moderation-verification-pack.md` section 7.

Owner rulings taken as given (not re-asked): v1 moderation is **manual** (no admin view); blocking does **not** hide players from
leaderboards (G4 is closed as "stay as the Terms describe").

This is not legal advice. Every place where wording or a legal basis is needed is marked **needs-owner/legal**. Public repo: no
real ids, handles, emails or production data appear here, and nothing describes how to get around the safeguards.

Not verified by the author: anything on production (current row counts, whether the live FK is still `cascade`), the migration
SQL below on any database, the CI `Cascade-delete completeness` job's behaviour against a changed FK, the legal text.

## 1. What exists today (read from the repo at the base commit)

| Fact | Source |
|---|---|
| `user_reports(id, reporter_user_id, reported_user_id, category, source, created_at)`; both user FKs are `not null ... references auth.users(id) on delete cascade`; unique `(reporter_user_id, reported_user_id, category)`; check `reporter_user_id <> reported_user_id`; indexes `user_reports_reported_created_idx (reported_user_id, created_at desc)` and `user_reports_reporter_created_idx` | `supabase/migrations/2026-10-12_user_reports_and_blocks.sql` |
| RLS on, no policies, `revoke all` from `anon, authenticated, public`, grant to `service_role` only. A client can neither read nor write it | same file |
| No status, handled or resolution column. The only way to know a report was dealt with is the owner's memory | `docs/ops/moderation-verification-pack.md` G2 |
| Server writes only through `POST /api/moderation/reports` (one insert, `on_conflict=reporter_user_id,reported_user_id,category`); 20 reports per reporter per rolling 24 hours; no endpoint lists reports (by design) | `server/src/moderation/routes.ts` (lines 17-30, 45-88), `moderationPolicy.ts` |
| One Sentry message per new report (id and category only) | `server/src/moderation/reportAlert.ts` |
| Owner reads reports in the Supabase SQL editor, daily, read-only | `docs/ops/moderation-rollout/README.md` "Daily: read new reports" |
| Promise: "We review every report and aim to act on it within 24 hours." (Terms conduct; Support, Reporting and blocking) | `client/src/legal/legalContent.mjs:270` and `:420`; pinned by `client/src/legal/termsModeration.test.ts` |
| Account deletion: `DELETE /api/account` checks the typed username, calls `anonymise_deleted_user` best effort (flag `ANONYMISE_ON_ACCOUNT_DELETE`), then deletes the auth user; reports, blocks and friends vanish through the FK cascade | `server/src/account/routes.ts:84-120`; `supabase/migrations/2026-12-22_anonymise_deleted_user.sql` (#678; the migration was applied by the owner, #681) |
| Privacy text today says deletion removes "Reports you filed, reports about you, and blocks in either direction." | `client/src/legal/legalContent.mjs:148` |
| Privacy text lists what is collected: "who reported or blocked whom, the reason ... and whether it came from a profile or a live match" and the purpose "To enforce blocks and review reports." | `legalContent.mjs:72` and `:95` |
| Retention section: "Account and game data is kept while you have an account, and removed when you delete it ... Analytics records, diagnostic records and provider logs are kept for the retention periods of the services that hold them." | `legalContent.mjs:135` |
| "Some information survives in a form that no longer links to your account" list (match results, feed entries, PostHog/Sentry) | `legalContent.mjs:150-155` |
| Other time promises in the policy: guest accounts deleted after 30 days of inactivity (`:211`); RUM rows deleted after 12 months (`:12` header, `docs/ops/rum-beacon.md`). There is **no** general "30 days after you delete" promise: deletion is "straight away" (`:142`) | `legalContent.mjs` |
| Precedent for keep-but-anonymise: old match logs keep the row and replace the id and username with a random placeholder and "Deleted player" | `2026-12-22_anonymise_deleted_user.sql` header |
| Guardrail: CI diffs every live FK to `auth.users(id)` against `supabase/cascade-delete-allowlist.json`; a deliberate non-cascade FK needs a recorded exception, and the match is exact on the delete action | `.github/workflows/security-posture.yml` job `cascade-delete-completeness`; `supabase/cascade-delete-allowlist.json` `_read_me` |

## 2. Part (a): handled status

### 2.1 What "handled" means

A report is **handled** when the owner has looked at it and recorded one of two outcomes:

- `actioned`: the owner did something about the reported player (contacted, changed or removed a username, limited or closed the
  account, or removed a result). The report itself does not record what, by design (no free text, no personal data in the row).
- `no_action`: the owner reviewed it and decided nothing was needed (not a violation, duplicate, cannot be assessed).

"Handled" is the owner's review event, not a promise about outcome; this matches the Terms ("we review every report and aim to act on it
within 24 hours ... we cannot promise a particular outcome"). The measurable quantity is therefore **time from `created_at` to
`handled_at`**, against 24 hours.

### 2.2 Schema options

| Option | Columns | For | Against |
|---|---|---|---|
| **A (recommended)** | `status text not null default 'open' check (status in ('open','actioned','no_action'))`, `handled_at timestamptz null`, check `(status = 'open') = (handled_at is null)` | Smallest thing that answers the SELECT; the check makes "open" and "handled_at null" impossible to disagree; enum is closed like `category` and `source` | Cannot record who handled it (one owner today) or why |
| B | A plus `handled_by text` | Useful once a second person reviews | Another identifier column; free text invites personal data. Add when a second reviewer exists |
| C | `handled_at` + `resolution` only, no status | Fewer columns | "Open" is "null", so a one-column index must be partial on null; no distinct dismissed state without `resolution` |
| D | A plus `resolution_note text` | Owner can write why | Free text in a table the policy says "never contains text" about; an `inappropriate_username` note would quote the username. Rejected for v1 |

Recommendation: **A**. Owner's own notes stay in the owner's private tracker, not in the database.

Existing rows: the migration backfills nothing; every existing row becomes `open` with `handled_at null`. The owner reads them once and
marks them handled (a one-off, see 3.3), so the first measurements start from a clean slate. Rows older than the first review are
excluded from the 24-hour figure by filtering on `created_at >= '<launch date>'`.

### 2.3 Index

The owner's query is "open reports, oldest first", with a small, shrinking open set. A partial index serves it and stays tiny:

```sql
create index user_reports_open_idx on public.user_reports (created_at) where status = 'open';
```

The existing `(reported_user_id, created_at desc)` index is kept (it serves "all reports about this player").

### 2.4 RLS: who can read and update

Unchanged: **service role only**. No policy is added, no grant to `authenticated` or `anon`. The owner reads and updates as the SQL
editor's dashboard role (which can see the table); the game server's service role can read and write but, in v1, **never updates
status** (no server code writes handled state; manual by ruling). The existing deny-all test list in
`server/src/identityRls.postgres.integration.test.ts` (`serverOnly`, includes `user_reports`) already covers the new columns, since
it denies the whole table.

## 3. The owner's manual workflow

All run in the production SQL editor as the dashboard role. One statement per paste (the editor shows only the last grid). No handles
or ids are written into the repo; the owner substitutes a report id from the first query.

### 3.1 List open reports, oldest first

```sql
select r.id,
       r.created_at,
       now() - r.created_at                          as age,
       (now() - r.created_at) > interval '24 hours'  as overdue,
       r.category,
       r.source,
       pr.username                                   as reported_username
from public.user_reports r
left join public.profiles pr on pr.id = r.reported_user_id
where r.status = 'open'
order by r.created_at asc
limit 50;
```

The reporter is deliberately not joined: the policy says the reported player is not told who reported them, and the owner rarely
needs the reporter to act. (The id is still in the row for abuse review.)

### 3.2 Mark a report handled

```sql
update public.user_reports
   set status = 'actioned',          -- or 'no_action'
       handled_at = now()
 where id = '<report id from 3.1>'
   and status = 'open'
returning id, status, handled_at;
```

Expected: one row back. Zero rows means it was already handled (the `status = 'open'` guard makes a repeat a no-op and never
overwrites an earlier `handled_at`). To close several reports about one player in one go, replace the id filter with
`reported_user_id = (select id from public.profiles where username = '<handle>')` and keep `status = 'open'`.

### 3.3 One-off: clear the backlog of pre-existing rows

After the migration, existing rows are `open`. The owner reviews them once with 3.1, then marks them. If the owner decides a backlog
was reviewed before this feature existed: `update public.user_reports set status = 'no_action', handled_at = now() where status = 'open' and created_at < '<cutover date>';`
This stamps `handled_at` with the cutover, so exclude those rows from the 24-hour measurement with `created_at >= '<cutover date>'`.
**needs-owner** (it records a review that may not have happened; the owner must be comfortable with that).

### 3.4 Measure the 24-hour aim

Share of reports in a window handled within 24 hours, plus what is still open:

```sql
select count(*)                                                                         as reports,
       count(*) filter (where status <> 'open' and handled_at - created_at <= interval '24 hours') as handled_within_24h,
       count(*) filter (where status <> 'open' and handled_at - created_at >  interval '24 hours') as handled_late,
       count(*) filter (where status = 'open'  and now() - created_at        >  interval '24 hours') as open_overdue,
       count(*) filter (where status = 'open'  and now() - created_at        <= interval '24 hours') as open_in_window,
       max(case when status = 'open' then now() - created_at end)                      as oldest_open_age
from public.user_reports
where created_at >= now() - interval '30 days'
  and created_at >= '<cutover date>';
```

Reading it: the promise is being kept when `handled_late = 0` and `open_overdue = 0`. Any non-zero is a number the owner can act on
(set the Sentry email rule, add cover). Append `and category = 'harassment'` etc. to split by reason. This is one row, a count and
intervals only; it holds no handle or id.

## 4. Part (b): keeping evidence when the reported account is deleted

### 4.1 The problem

`reported_user_id ... on delete cascade` (`2026-10-12_user_reports_and_blocks.sql`) removes every report about a player the moment their
auth user is deleted (`docs/audits/user-data-after-deletion-2026-12-22.md` rows for `user_reports`). A player who expects to be
reported can delete the account, and the reports, the count and the category history go with it. There is no way to answer "was this
a repeat offender" or "was this report handled" afterwards. It is G3 in the verification pack.

### 4.2 Options

Fields in a retained row, per option (reporter side: see 4.5).

| Option | FK change | Kept after the reported account is deleted | Personal data kept | Tradeoff |
|---|---|---|---|---|
| **0. Status quo** | none | nothing | none | Matches the current policy text exactly; evidence lost; offender can erase it |
| **1** | `reported_user_id` nullable, `on delete set null` | `category`, `source`, `created_at`, `status`, `handled_at`, reporter id | none about the reported player (id nulled) | Fully anonymous about the offender, so it proves "a report existed and was handled" and gives counts, but cannot show a repeat offender or help with a complaint about that person. Smallest privacy change |
| **2 (recommended)** | as 1, plus `reported_username_snapshot text null`, set by the server at report time | as 1, plus the username as it was when reported | the **username** (an identifier, and for the `inappropriate_username` category it is the evidence itself) | Lets the owner recognise a repeat offender and defend a decision. The username is personal data kept after deletion, so it needs a stated purpose, a fixed period, and policy text (4.4, 4.6). Cheap: no new table |
| 3 | drop the FK, keep the id as a bare uuid (as `ranked_games.opponent_id` does) | as 1, plus the old account id | the old account id: pseudonymous, but still joins to any other retained row that carries it (rated-game `opponent_id`, activity feed metadata, see the audit doc), so it keeps a thread to the person | Easiest for joins, weakest for privacy. Not recommended |
| 4 | a separate `report_evidence` table written at deletion time | a copy of selected fields | as chosen | More moving parts (a second write on the deletion path, which today is intentionally best-effort and must never block deletion); no gain over 2 |

Recommendation: **Option 2**, with the retention horizon in 4.3 and the purge in 4.3. Option 1 is the fallback if the owner or the
legal read rejects keeping a username (it still stops the "delete to erase the evidence" route for the existence and handling of the
report, but not for repeat-offender recognition).

Do not store: free text, the reporter's identity beyond the existing id, IP address, device data, or an email. The report row already
holds none of these.

### 4.3 What may be kept, for how long, and the purge (all needs-owner/legal)

The author cannot say what is lawful. The shape proposed for the owner to take to whoever advises on this:

- **Purpose:** keep safe the other players, handle repeat misconduct, and show that a reported player's report was reviewed (the
  app-store requirement the launch gate already cites, `docs/LAUNCH_V1.md` section 2c guideline 1.2). Candidate legal basis wording:
  "legitimate interests". Whether that basis, a legal-claims basis, or something else applies, and whether the balance against the
  right to erasure holds for a username, is **needs-owner/legal**.
- **Minimum fields:** `category`, `source`, `created_at`, `status`, `handled_at`, the username snapshot (Option 2 only). Nothing else.
- **Period:** proposed **12 months from the report's `created_at`**, then the row is deleted (matches the 12-month figure already used
  for RUM rows, `legalContent.mjs:12`). Period is **needs-owner/legal**; a shorter period (for example 6 months) lowers risk and cost
  and still covers a normal complaint window. Reports about accounts that still exist are unchanged by this and follow the
  existing "kept while you have an account" rule.
- **Mechanism for the purge, v1:** the owner runs one dashboard statement monthly (no scheduled job, no new infrastructure):
  `delete from public.user_reports where reported_user_id is null and created_at < now() - interval '12 months';`
  Because it deletes only rows already detached from an account, it never removes a live player's report. Putting the date in the
  owner's calendar is the control; an automated job is out of scope (see 7). This is a **manual promise**; the policy text must not
  say "automatically" unless that is built.
- **Access:** same as today: service role and the owner's dashboard role only. Never exposed through any API.
- **Right to access/erasure requests** about a retained row: a person who has deleted their account is not identifiable from the row
  except by the username snapshot; how the owner answers a request that quotes that username is **needs-owner/legal**.
- **Anonymise rather than keep?** The #678 precedent replaced the username with "Deleted player" because nothing needed the name.
  Here the name is the purpose, which is the honest difference; Option 1 is the same pattern applied fully.

### 4.4 Interplay with existing deletion promises

| Existing statement | Effect of Option 1/2 | Needed change |
|---|---|---|
| "Deletion happens straight away and cannot be undone" (`:142`, `:397`) | Still true for the account. One narrow category of record survives | Add the survive-list item (4.6) so "straight away" is not read as "everything" |
| "Deleting your account removes ... Reports you filed, reports about you, and blocks in either direction." (`:148`) | **Becomes false for reports about you** | Must change **before or with** the migration (4.6). Shipping the migration first would make the live policy inaccurate |
| "Account and game data is kept while you have an account, and removed when you delete it" (`:135`) | Not true for the retained report | Add a sentence naming the exception and the period |
| "Some information survives in a form that no longer links to your account" (`:150`) | The Option 2 row links by a username, so it does not fit this heading (it is **not** unlinked) | Needs its own wording; do not file it under "no longer links" (Option 1 would fit it, Option 2 would not) |
| Guest "30 days" (`:211`), RUM "12 months" | Unrelated tables | None. There is no deletion-delay promise to conflict with |
| "The player is not told who reported them" (`:420`) | Unchanged | None |

### 4.5 The reporter side

`reporter_user_id` stays `on delete cascade` in this design. A reporter who deletes their account removes their report (their
privacy, and it removes the only link to the person who raised it). The cost is that evidence from a reporter who leaves is lost; the
unique constraint also means a deleted reporter can be replaced by a new report only from a different account. Alternative (set null on
the reporter too, keep the report once handled) is a larger change in what the policy says about reporters; **not recommended for v1**.

### 4.6 Proposed policy and Terms wording (needs-owner/legal; proposed text, not applied)

Privacy, `deleting-your-account` list at `legalContent.mjs:148`: replace

> Reports you filed, reports about you, and blocks in either direction.

with

> Reports you filed, and blocks in either direction.

and add to the "survives" block (written for Option 2; for Option 1 delete the words "and the username you had when you were reported"
and move the sentence under the "no longer links to your account" list):

> If another player reported you before you deleted your account, we keep a short record of that report: the reason picked, whether it
> came from a profile or a live match, when it was made, whether we reviewed it, and the username you had when you were reported. We
> keep it to keep other players safe and to deal with repeat problems, and we delete it 12 months after the report was made. It is
> not shown to anyone else.

Privacy, `retention` section (`:135`), add:

> Reports about a player are kept for 12 months after they are made if that player deletes their account; see Deleting your account.

Privacy, collected data (`:72`): add "and the username you had when you were reported". Purposes (`:95`): "To enforce blocks and
review reports" already covers the purpose; add "and to keep a record of reports about accounts that were later deleted" if legal
wants the purpose spelled out. Legal-basis sentence (wording, if the policy has a basis section; none was found by the author, so where
it goes is **needs-owner/legal**):

> We rely on our legitimate interest in keeping players safe to keep this record.

The "12 months" and the basis are placeholders for the owner's decision; they are not facts.

Terms and Support, the 24-hour sentences (`:270`, `:420`): **no change needed** for handled status. The words "aim to act" stay
accurate. If the owner wants the stronger claim to be checkable, nothing in the text has to change; the SELECT in 3.4 is the evidence.

Tests that pin text and will need the new wording: `client/src/legal/termsModeration.test.ts` and any privacy-section test (search for
the sentence at `:148` when building). A grep, not a design decision.

## 5. Migration drafts (SQL in this document only)

> **DRAFT. NOT APPLIED. NOT A MIGRATION FILE.** Do not copy into `supabase/migrations/` without the owner's go-ahead. Never run on
> production by an agent; the owner applies after review, dev first (`docs/ops/owner-checklist-db-and-moderation.md` pattern).
> Constraint and index names are the author's guesses; the `2026-10-12` migration used auto-named FKs, so the FK name in step 2 must be
> read from the live catalogue first (the existing `verify.sql` V6 lists constraints).

### 5.1 Migration M1: handled status (Tier C, persistence)

```sql
-- DRAFT / NOT APPLIED. Handled status for user_reports. Additive; existing rows become 'open'.
alter table public.user_reports
  add column if not exists status text not null default 'open',
  add column if not exists handled_at timestamptz;

alter table public.user_reports
  add constraint user_reports_status_check check (status in ('open', 'actioned', 'no_action')),
  add constraint user_reports_handled_consistency check ((status = 'open') = (handled_at is null));

create index if not exists user_reports_open_idx
  on public.user_reports (created_at) where status = 'open';

comment on column public.user_reports.status is
  'open, actioned or no_action. Set by the owner in the SQL editor; the server never writes it.';
```

Rollback sketch (run in this order; data loss limited to the handled marks):

```sql
-- DRAFT rollback for M1
drop index if exists public.user_reports_open_idx;
alter table public.user_reports
  drop constraint if exists user_reports_handled_consistency,
  drop constraint if exists user_reports_status_check,
  drop column if exists handled_at,
  drop column if exists status;
```

Safe to deploy before any code, because no code reads or writes the columns and the insert path relies on the defaults. The
`ALTER ... ADD COLUMN ... NOT NULL DEFAULT` on a small table takes a brief lock only.

### 5.2 Migration M2: retention FK and snapshot (Tier C, persistence + privacy)

```sql
-- DRAFT / NOT APPLIED. Keep a report when the REPORTED account is deleted (Option 2).
-- Do not apply before the policy text in section 4.6 is live.
alter table public.user_reports
  add column if not exists reported_username_snapshot text;

alter table public.user_reports alter column reported_user_id drop not null;

-- The constraint name must be read from the live catalogue first; the original migration did not name it.
alter table public.user_reports drop constraint if exists user_reports_reported_user_id_fkey;
alter table public.user_reports
  add constraint user_reports_reported_user_id_fkey
  foreign key (reported_user_id) references auth.users(id) on delete set null;

-- A live report must still name an account; only a detached row may have a null target and it must carry its snapshot or be handled.
alter table public.user_reports
  add constraint user_reports_detached_has_snapshot
  check (reported_user_id is not null or reported_username_snapshot is not null) not valid;
```

Notes on the draft: `user_reports_not_self` (`reporter_user_id <> reported_user_id`) and the unique constraint treat NULL as distinct,
so a detached row neither violates nor blocks anything. `not valid` avoids a full-table check on existing rows; run `validate
constraint` after the owner confirms. Backfill of the snapshot for **existing** rows: a one-off
`update public.user_reports r set reported_username_snapshot = p.username from public.profiles p where p.id = r.reported_user_id and r.reported_username_snapshot is null;`
(owner, after M2; **needs-owner**, and decide whether pre-existing rows should carry the snapshot at all, since the policy period then
runs from their `created_at`).

Rollback sketch for M2 (the irreversible part is rows that were detached since M2: they cannot be re-attached, and `not null`
cannot be restored while any exist):

```sql
-- DRAFT rollback for M2: delete detached rows first (they are the retained evidence), then restore the original shape.
delete from public.user_reports where reported_user_id is null;
alter table public.user_reports drop constraint if exists user_reports_detached_has_snapshot;
alter table public.user_reports drop constraint if exists user_reports_reported_user_id_fkey;
alter table public.user_reports
  add constraint user_reports_reported_user_id_fkey
  foreign key (reported_user_id) references auth.users(id) on delete cascade;
alter table public.user_reports alter column reported_user_id set not null;
alter table public.user_reports drop column if exists reported_username_snapshot;
```

**CI guardrail interaction (needs care).** `cascade-delete-completeness` diffs the **live production** FKs against
`supabase/cascade-delete-allowlist.json` and the match is exact on the delete action. M2 changes a live FK from cascade to set null,
so the same PR must add an exception entry for `user_reports.reported_user_id` with `confdeltype: "n"` and the written reason; until
the owner applies M2 to production the job would fail on that PR (allowlist says set null, live says cascade), and after M2 is applied
but before the allowlist merges it would fail the other way. The PR therefore stays open (Tier C: it does not merge without the owner
anyway) and the owner applies M2 and merges as one sitting, or the exception is added in a tiny follow-up the moment M2 is applied.
A rollback to cascade also needs the exception removed. **Not verified** (the job runs only against production secrets).

## 6. Impact on code and tests

| Area | Today | Change |
|---|---|---|
| `server/src/moderation/routes.ts` insert | POST to `/rest/v1/user_reports?on_conflict=...&select=id` with four fields | M1: none (defaults). M2: add `reported_username_snapshot` to the body; the route already checks the target exists (`profileExists`, lines 16-21, `select=id` on `profiles`); widen that select to `id,username` (no extra round trip). Behind the flag in section 8 |
| `server/src/moderation/moderationPolicy.ts` | constants for categories, sources, rate limit | none |
| `server/src/moderation/reportAlert.ts` | message with id and category | none (do not add the username to the Sentry message) |
| `server/src/moderation/routes.test.ts`, `routes.alert.test.ts` | mock `/rest/v1/user_reports` GET and POST; assert path and stored body | M2: extend the stored-body assertion (new field present when the flag is on, absent when off) |
| `server/src/moderation/moderationPolicy.test.ts` | reads the **2026-10-12** SQL and compares the `category` and `source` CHECK lists with the client | stays valid (that file is not edited). Add a similar drift test for `status` against the M1 file |
| `supabase/tests/moderation_and_username_policy.sql` lines 186-195 | deletes a reported user and asserts `reports survived account deletion` raises | **this is the test that pins the cascade.** M2 inverts it: after delete, the row exists, `reported_user_id is null`, snapshot kept; the reporter-side cascade assertion stays. Dev project only, as the file says |
| `server/src/identityRls.postgres.integration.test.ts` `serverOnly` list | `user_reports` denied to every client principal | unchanged |
| `docs/ops/moderation-rollout/verify.sql` V6 and `owner-verification-kit.sql` | lists the expected constraints and indexes of the two tables | add the new constraint and index names, and the FK delete action `n` |
| `docs/audits/user-data-after-deletion-2026-12-22.md` lines 21 and 59 | "cascade (both)" and "reports about the player are erased too" | update in the M2 PR |
| `docs/ops/moderation-verification-pack.md` G2 and G3, section 8 step 4 | "the cascade is meant to remove them" | update in the M1 and M2 PRs; the cleanup step then also needs the purge of detached test rows |
| Client | report flow sends category and source only | no change for either migration |
| `server/src/account/routes.ts` | deletes the auth user; the FK does the rest | no change. Nothing is added to the deletion path, so it cannot become slower or fail because of this |
| `supabase/cascade-delete-allowlist.json` | no entry for `user_reports` | M2 adds one (section 5.2) |

## 7. Flags, kill switches and rollback

- **M1 (handled status):** needs no flag. It is additive, written by nobody but the owner, read by nobody in code. Rollback is the
  drop in 5.1. It is not a rated, money-like or game-persistence path; Definition of done item 4 is met by "no code path depends on it".
- **M2 (retention):** it changes persistence behaviour on account deletion, so it ships with a kill switch **registered in
  `server/src/envSchema.ts`** (Definition of done item 4), proposed name `MODERATION_REPORT_USERNAME_SNAPSHOT` (`flagUnlessFalse`, on
  unless exactly `false`, same convention as `ANONYMISE_ON_ACCOUNT_DELETE`, `envSchema.ts:110`). The flag controls only whether the
  snapshot is **written**. It cannot switch the FK back: the FK is the database's behaviour. Real rollback of the FK is the SQL in 5.2,
  and the honest statement for the PR is: "turning the flag off stops new snapshots; detached rows already in the table stay until the
  purge or the rollback SQL". With the flag off and the FK on `set null`, a report about a deleted player survives with no username
  (Option 1 behaviour), which is a safe degraded mode.
- **Deploy order for M2:** policy text and code (flag on) first, then the owner applies M2. Code that sends the snapshot column before
  M2 is applied would fail the insert (unknown column), so the **code must tolerate the migration not being applied**: either deploy the
  server change only after M2, or send the field only after a feature probe. Recommended: apply M2 first on dev and prod, then deploy the
  server change; the policy text can go live earlier (saying "may keep" is accurate in advance of the build). **needs-owner** for the
  exact sequence.
- **Purge automation:** out of scope (manual monthly statement, 4.3). A scheduled job would be new infrastructure and a new failure
  mode; revisit only if volumes grow.
- **Not proposed:** an admin view, an endpoint that lists reports, in-app notification of outcomes, or any server write of `status`
  (owner ruling: manual).

## 8. Tier assessment

Rule used: `CLAUDE.md` Merge tiers (a PR spanning tiers takes the highest). Launch triage: `docs/LAUNCH_V1.md` (P0/P1/P2).

| Piece | Content | Tier | Why | Triage |
|---|---|---|---|---|
| This design doc | docs only | **A** | docs | n/a |
| P1. Owner runbook update: the three SELECT/UPDATE statements from section 3 added to `docs/ops/moderation-rollout/README.md`, and the verification-pack gap rows | docs only; but it describes columns that do not exist until M1 is applied, so it merges **with or after** M1, not before | **A** (docs) | docs | follows M1 |
| P2. M1 migration + status drift test + `verify.sql` update | schema, persistence | **C** (migration, persistence). The owner reads it and applies it; never merged by an agent | Makes the 24-hour promise measurable. G2 is a measurement gap, not a crash; classed **P1 if it fits under a day** (it does, about half a day with the independent review), otherwise P2 |
| P3. Policy and Terms text (section 4.6) | `legalContent.mjs` copy | **C** because it is privacy-policy text tied to a persistence change. It is client-only copy (the Tier B shape), but CLAUDE.md puts persistence and privacy content under the owner's read, and the legal wording is **needs-owner/legal** | follows decision 1 |
| P4. M2 migration + allowlist exception + SQL test inversion + audit doc update | FK change, persistence, deletion behaviour | **C** | G3 is a data-integrity and abuse-resistance gap, not a crash or data loss; **P2** unless the owner or legal decides otherwise |
| P5. Server change: write the username snapshot behind the flag, tests | `server/src/moderation/routes.ts`, `envSchema.ts`, tests | **C** (persistence; independent review required, DoD item 6). Not Tier B: Tier B is client reads only, and no piece of this is client-only in a way that avoids persistence | with P4 |
| Reading and measurement SELECTs (section 3) | no code | none; run by the owner | n/a |

No piece qualifies as Tier B on its own: the only client-only change (policy copy) travels with a persistence change and a legal
review. Nothing here is a bundle-size risk (copy lines only; client bundle impact not measured, **not verified**).

## 9. Recommended build order and estimate

1. **Owner decision** on the three questions below. Nothing else starts before it.
2. **P2 (M1) + P1** as one Tier C PR: migration, drift test, `verify.sql`, runbook statements. Estimate about 0.5 day plus owner
   apply time. Apply on dev, run 3.1 to 3.4 against test rows, then production. This alone makes the 24-hour aim measurable.
3. **P3 (policy text)** drafted now (it can be reviewed in parallel), merged only when the owner and legal have set the wording and
   the period. About 0.25 day.
4. **P4 + P5 (M2, allowlist exception, server snapshot behind the flag)** as one Tier C PR after P3 is live: about 1 day including the
   inverted SQL test, an adversarial test that the kill switch off leaves a null snapshot, the independent review, and the guardrail
   sequencing in 5.2. Recommended **after launch** (P2 under the triage rule) unless the owner rules otherwise.
5. **Owner steps:** apply M1, then M2 (dev first), run the purge statement monthly (calendar item), run 3.4 weekly for the first month.

Total author effort about 2 days across three PRs, plus owner time; M1 is the only part worth doing before submission.

## 10. Owner decisions (three)

1. **Retention of reports about deleted accounts: which option and period?** Option 2 (set null + username snapshot, 12 months), or
   Option 1 (set null, no username), or status quo. Also whether to send the wording in 4.6 to whoever advises on privacy.
   **needs-owner/legal.**
2. **Approve handled-status schema A** (`status` open/actioned/no_action + `handled_at`, partial index, service role only, manual
   updates by you), and say how you want the existing backlog treated (3.3).
3. **Timing:** do M1 before App Store submission and M2 after launch (recommended), or both before, or both after.

## 11. Recommendation

Build M1 (handled status, schema A) before submission: half a day, additive, no code path, and it turns the 24-hour sentence into a
number you can read. Take Option 2 for retention, but only as a post-launch Tier C change (P4+P5) behind its own flag, and only after
the privacy-policy wording in 4.6 and the retention period have your and legal's sign-off, because the current policy says the
opposite today. Until then, keep reading reports daily (nothing is lost before you act), and do not change the policy text ahead of the
migration being ready.
