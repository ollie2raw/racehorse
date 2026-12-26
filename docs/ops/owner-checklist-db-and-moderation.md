# Owner checklist: review-jobs cascade, moderation migrations, live moderation check

One ordered list for the owner (launch items O7 and E2 in `docs/LAUNCH_V1.md`). **Only step 1.2 (the username policy migration) is known to be applied to production, owner-verified by read-only SELECT 2026-12-26 (policy function, profiles trigger, signup function uses the policy); nothing else here is known to be applied.**
Run it in order. Every SQL step is run by you in the Supabase SQL editor of the production project; engineering never touches it.
For each step: what to do, how to verify it, and what to do if it is wrong. Stop at the first thing that does not match.

Files: moderation SQL in `docs/ops/moderation-rollout/` (`preflight.sql`, `verify.sql`, `smoke.sql`, `README.md`); the cascade
migration `supabase/migrations/2026-12-17_review_completion_jobs_user_cascade.sql` and its rollback
`supabase/rollbacks/2026-12-17_review_completion_jobs_user_cascade.sql`; the live check `docs/ops/app-store-candidate/production-test-accounts.md`.

## Before you start

| # | Do | Verify |
|---|---|---|
| 0.1 | Pick a quiet time (no tournament event running; the next event times are in `docs/ops/tournament-launch/launch-day-checklist.md`). Have the Supabase project's **backups** page open and note the latest backup time (this also settles launch item O5: if there is no backup, say so before going on) | A dated backup is listed, or you have written down that there is none |
| 0.2 | Keep a text file for the outputs below (timestamps and fingerprints are needed twice) | |

## Part 1: moderation migrations (database first, code second)

Full reasoning is in `docs/ops/moderation-rollout/README.md`. The new server fails closed if the tables are missing, so the
database must go first.

| # | Do | Verify | If it is wrong |
|---|---|---|---|
| 1.1 | Run `moderation-rollout/preflight.sql` (read-only). Save the output | P1 all null or 0; P2 all true. Save the P0 timestamp and the P4 fingerprint. P3 lists existing usernames the new policy would refuse: read it, nothing changes them | If P1 is not null/0, something is already applied: stop and ask engineering |
| 1.2 | **Done (applied in production, owner-verified by read-only SELECT 2026-12-26: policy function, profiles trigger, signup function uses the policy).** Only if it must be redone: run `supabase/migrations/2026-10-12_username_policy.sql` as its own run | The editor reports success | Re-running is safe (idempotent); a hard error: stop |
| 1.3 | Run `supabase/migrations/2026-10-12_user_reports_and_blocks.sql` as its own run | The editor reports success | Same |
| 1.4 | Run `moderation-rollout/verify.sql` with P0's timestamp pasted into V2 | V1 all true; V2 fingerprint equals P4; V3 `reserved / prohibited / null / syntax`; V4 two rows, RLS on, 0 policies; V5 no rows; V6 the listed constraints and indexes; V7 four foreign keys to `auth.users` with `confdeltype = c`; V8 all false; V9 `hard_fail_count = 0`; V10 equals P5 | Any mismatch: stop. Rollback before the code deploy is in the README ("Rollback") |
| 1.5 | Run `moderation-rollout/smoke.sql` | It ends with `moderation smoke passed (rolling back)` (it writes inside a transaction and rolls back) | Any other result: stop |

## Part 2: review jobs cascade (launch item E2)

What it fixes: deleting an account currently leaves that user's `review_completion_jobs` rows behind (with the reviewed game's
data) because the foreign key is `ON DELETE SET NULL`; the weekly Security posture check flags it. Tested on a scratch database
built from the real migrations, with rollback (PR "fix(db): review_completion_jobs.user_id cascades on account deletion").

| # | Do | Verify | If it is wrong |
|---|---|---|---|
| 2.1 | Read-only. Current state: `select conname, confdeltype from pg_constraint where conrelid = 'public.review_completion_jobs'::regclass and contype = 'f';` | One row, `review_completion_jobs_user_id_fkey`, `confdeltype = n` | If it is already `c`, skip to 2.4 |
| 2.2 | Read-only. How many already-orphaned rows: `select count(*), min(created_at), max(created_at) from public.review_completion_jobs where user_id is null;` | Write the count down. The migration does **not** touch these rows | Just record it; see 2.5 |
| 2.3 | Run `supabase/migrations/2026-12-17_review_completion_jobs_user_cascade.sql` | Success, in well under a second (one small table). It also briefly locks `auth.users`, so it gives up after 3 seconds rather than make sign-ins wait | An error mentioning a **lock timeout**: nothing changed; run it again in a minute. The error "must have exactly one foreign key": stop and send it to engineering (an unexpected extra foreign key exists). To undo at any time: run the file in `supabase/rollbacks/` (restores `SET NULL`, changes no rows) |
| 2.4 | Re-run the query in 2.1 | `confdeltype = c` | If still `n`, run 2.3 again (it is safe to repeat), then stop and ask |
| 2.5 | **Decision (yours):** the orphaned rows from 2.2 hold game data from accounts that were already deleted. Deleting them is `delete from public.review_completion_jobs where user_id is null;`. Do it only if 2.2 shows rows and you agree; engineering has not run or tested that statement against production | After it: the 2.2 query returns 0 | It cannot be undone: take the 0.1 backup note into account first |
| 2.6 | Later, when the weekly **Security posture** workflow next runs (or run it by hand from the GitHub Actions tab) | The `cascade-delete-completeness` job shows 0 findings. Its last run (2026-12-15) had exactly one, `review_completion_jobs(user_id)`, out of 38 foreign keys | If it still reports `review_completion_jobs`, send engineering the run link. If it reports a *different* table, that is a separate pre-existing finding (not caused by this migration): note its name and tell engineering |

## Part 3: deploy the code (not part of this checklist's SQL)

The moderation code goes out only after Part 1 passes. This needs your explicit go-ahead to engineering (merging and deploying are
yours to approve; engineering does not do either on its own). Wait for the deploy to finish and the health check to be green.

| # | Do | Verify |
|---|---|---|
| 3.1 | Approve the merge and deploy of the moderation code (README step 5, branch noted there) | `https://racehorse.onrender.com/health` answers 200; the app loads and a Quick Match still starts |

## Part 4: the 14-item live moderation check

Use `docs/ops/app-store-candidate/production-test-accounts.md`. Two throwaway accounts you control (handles `qa_mod_a` and
`qa_mod_b` or similar; passwords only in your password manager). Two devices, or one phone plus the website in a private window.

| # | Do | Verify |
|---|---|---|
| 4.0 | Before creating anything, read-only: `select (select count(*) from public.user_reports) as reports, (select count(*) from public.user_blocks) as blocks;`. Write both numbers down | Two numbers recorded |
| 4.1 | Create accounts A and B and confirm both can sign in | Both reach Home |
| 4.2 | Work through items 1 to 14 of the table in `production-test-accounts.md`, in order, writing PASS or FAIL beside each | 14 PASS. Items 6, 8 and 9 (friend request refused, never paired in Quick Match, "Room not found.") are the ones Apple's reviewers would hit |
| 4.3 | In the SQL editor (read-only): `select count(*) from public.user_reports;` | Up to two more than the 4.0 number (the reports from items 1 and 14). Pick **different categories** for the two: a repeat of the same reporter, target and category is ignored by design, so the count rises by only one |
| 4.4 | Any FAIL: stop, do not submit to Apple, send engineering the item number and what you saw | |

## Part 5: clean up

| # | Do | Verify |
|---|---|---|
| 5.1 | A unblocks B if still blocked; remove the friendship | Friends lists are empty |
| 5.2 | Delete both accounts in the app: Settings, Delete account, type the username, confirm. **This is also the first production test of account deletion (App Review guideline 5.1.1(v))** | Signing in with each email now fails |
| 5.3 | Read-only, the 4.0 query again | The same two numbers as at 4.0: the test reports and blocks went with the accounts (cascade from `auth.users`, verified in Part 1 as V7). If higher, delete the leftover test rows by hand per the moderation runbook |
| 5.4 | Read-only: `select count(*) from public.review_completion_jobs where user_id is null;` | Same number as step 2.2 (or 0 if you ran 2.5). Deleting the test accounts must not add to it: any review jobs they had are deleted with them (only provable if A or B finished a reviewable game, which this check does not require) |

Record: run date, build, who ran it, and each result, in the table in `production-test-accounts.md`.

## Daily: read new reports

New reports also arrive as one Sentry message each (PR #591, merged:
"[moderation] new player report", only the report id and category; the first report per category, then at most one per category
every 10 minutes). The message is a prompt, not the record: once a day, read the table, because the rate limit can hide later reports in a burst.
In the Supabase SQL editor (read-only):

```sql
select id, created_at, category, source, reporter_user_id, reported_user_id
from public.user_reports
where created_at > now() - interval '1 day'
order by created_at desc;
```

For each row look up the reported player (`select username from public.profiles where id = '<reported_user_id>'`), open their profile,
decide, and act within the response time in the Terms (24 hours aim). A weekly count:
`select category, count(*) from public.user_reports where created_at > now() - interval '7 days' group by 1;`.
If no Sentry message arrives for a report you file yourself in step 4.2, the alert is not reaching you: see the steps below.

### Turn the Sentry message into an email (do this once, in Sentry)

The server sends the message only when its Sentry is enabled, which means the production server with `SENTRY_DSN` set (events from a
laptop or a test server are never sent). Each message is its own Sentry issue (the fingerprint contains the report id), so a rule that
fires on "a new issue" emails every message that is sent. Wording below is how Sentry's alert screen reads as I know it; if a label
differs slightly, the three parts that matter are the *condition*, the *tag filter* and the *action*.

1. Open Sentry, choose the project that receives the game server's errors (the one whose DSN is `SENTRY_DSN` on the Render service),
   then **Alerts** → **Create Alert** → **Issues** → **Set conditions**.
2. **Environment:** `production`.
3. **When** (condition): **A new issue is created**.
4. **If** (filter): add **The event's tags match** → tag `moderation_alert` → **equals** → `new_report`. (This keeps ordinary errors out of this alert.)
5. **Then** (action): **Send a notification to** → **Member** → choose yourself → **Delivery method: Email**. Set **Perform actions at most once every** to **5 minutes**.
6. **Alert name:** `New player report` → **Save Rule**.
7. **Test the rule:** on the saved rule's page use **Send Test Notification**; the email should arrive within a minute. Then do the real
   test: file a report from your test account (live check item 1 in `docs/ops/app-store-candidate/production-test-accounts.md`); an email
   titled `[moderation] new player report` should arrive within a few minutes. The email contains only the report id and the
   category: read the report itself in the SQL editor with the daily query above.
8. **If no email arrives:** (a) Sentry → your user **Settings → Notifications** → make sure **Issue Alerts** are on for email; (b) check the
   email is not in spam; (c) check the server is the production one and `SENTRY_DSN` is set on Render; (d) the first report of a category in
   a 10-minute window is sent and later ones in that window are held back by design, so wait out the window and file another;
   (e) in Sentry → **Issues**, search `moderation_alert:new_report` to see whether the message arrived at all.

## What this checklist does not cover

Turning on the review service flags, the Render plan, backups beyond step 0.1, and the Apple steps (see `docs/LAUNCH_V1.md`).
The scratch-database test harness (`server/scripts/setupIdentityAuditDb.sh`) needed two local workarounds when this was written
(byte-order globbing `LC_ALL=C`, and an `auth.users.is_anonymous` column the repo's auth fixture lacks); that is a test-harness
issue, not a production one.
