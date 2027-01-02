# Moderation migrations — production rollout

Owner-run. Migration 1 (username policy) is applied in production, owner-verified by
read-only SELECT 2026-12-26 (policy function, profiles trigger, signup function uses
the policy). Migration 2: its tables exist in production (owner query 2026-12-21); its policies, grants and friends trigger are not confirmed (run `verify.sql`).
Both migrations are applied and tested on the dev project.

| Order | Migration | What it adds |
|---|---|---|
| 1 | `supabase/migrations/2026-10-12_username_policy.sql` | `username_policy_violation()`, the `profiles_username_policy` trigger, and the policy check in `handle_new_user()` |
| 2 | `supabase/migrations/2026-10-12_user_reports_and_blocks.sql` | `user_reports`, `user_blocks` (RLS on, no policies, no client grants, cascade from `auth.users`), and the `friends_refuse_blocked_pair` trigger |

No other migration is part of this rollout.

## Order: database first, code second

1. Apply both migrations while the current production server and client
   (`71f313ce`) keep serving.
2. Verify the database (`verify.sql`, then `smoke.sql`).
3. Merge and deploy the code (`fix/app-store-launch-foundations`).

**Why the database must go first.** The new server fails *closed*: if it can't
read `user_blocks`, it refuses new friend requests, friend invites, Quick Match
joins for signed-in players, and new private-room seats with a generic
"unavailable" answer. Deployed before the tables exist, it would refuse those
for every signed-in player. With the tables in place first, the new server
starts against a complete schema.

**Why the old code is unaffected by the migrations (checked on dev).**

| Old (`71f313ce`) path | Effect of the migrations |
|---|---|
| Signup (client → Supabase Auth → `handle_new_user`) | Unchanged for allowed handles. A reserved/offensive handle now gets the `user_…` placeholder, and the existing "choose a username" prompt appears, exactly as for a taken handle |
| Rename (client PATCHes its own `profiles` row under RLS) | Allowed names unchanged. A denied name is refused by the trigger (the old client shows the raw `username_not_allowed` message; the new client shows readable copy) |
| Rating updates (`commit_glicko_game_update` RPC) and every other profile write | Untouched: the trigger fires only when `username` is set or changed |
| Existing usernames | Never modified. Names that would fail the new policy keep working; preflight P3 lists them for review |
| Friend requests (client inserts into `friends` under RLS) | Unchanged: the new trigger only refuses rows between a blocked pair, and no blocks can exist until the new code ships (no client grants, no old route writes them) |
| Existing friendships | Untouched (the trigger checks inserts and acceptances only) |
| Account deletion (`DELETE /api/account` → auth user delete) | Unchanged; the new tables cascade from `auth.users` (Guardrail #6 holds) |
| RPCs / views | None depend on the new objects; nothing existing is dropped or altered except `handle_new_user()` (same body plus one condition) |

## Blocking semantics (for reviewers and operators)

**New interaction → fail closed. Restoring an existing authorised game →
always allowed.** If block state can't be read, a new interaction is refused
with a generic answer that reveals neither a block nor the failure:

| Interaction | Blocked | Block state unreadable |
|---|---|---|
| Friend request (client → `friends`, or `/api/social/friends/request`) | DB trigger refuses: "You can’t send a friend request to this player." | The trigger runs inside the insert, so it can't be skipped; the server route answers 503 "Friend requests are unavailable right now" |
| Friend invite (`friend:invite`) | `recipient_unreachable` (same as an offline friend) | `invite_unavailable`; nothing delivered |
| Quick Match | Never paired (blocks read at `queue:join`) | Join refused with `queue_unavailable` ("Try again in a moment"); player not queued, so no loop |
| New private-room seat | "Room not found." (same as a wrong code), including rooms restored after a restart | Same refusal |
| Global activity feed (signed in) | Blocked players' items hidden | Feed shows its error/retry state instead of unfiltered activity |
| Reclaiming a seat you already hold (reconnect, resync, second tab) | Allowed, no lookup | Allowed |

Tournament bracket assignments are not covered yet: see the hard gate in
`../tournament-launch/README.md`.

## Procedure

1. **Preflight** — run `preflight.sql` (read-only). Keep the output:
   - P1 all null / 0 (nothing exists yet), P2 all true.
   - P3: names that would fail the new policy (informational; nothing changes them).
   - P0 timestamp and P4 fingerprint: needed by V2.
2. **Apply** — in the SQL editor, run migration 1, then migration 2, each as
   its own run. Both are idempotent (`create … if not exists`,
   `create or replace`, `drop trigger if exists`).
3. **Verify** — run `verify.sql` (read-only) with P0's timestamp pasted into
   V2. Expected:
   - V1 all true; V2 fingerprint equals P4; V3 `reserved / prohibited / null / syntax`.
   - V4 two rows, RLS on, 0 policies; V5 no rows.
   - V6: constraints `user_reports_category_check`, `_not_self`,
     `_once_per_category`, `_pkey`, `_source_check`, two FKs;
     `user_blocks_not_self`, `_pkey`, two FKs. Indexes: `user_blocks_blocked_idx`,
     `user_blocks_pkey`, `user_reports_once_per_category`, `user_reports_pkey`,
     `user_reports_reported_created_idx`, `user_reports_reporter_created_idx`.
   - After M1 (`2026-12-23_user_reports_handled_status.sql`) is applied, V6 instead shows 13 constraints (adds `user_reports_status_check`,
     `user_reports_handled_consistency`) and 7 indexes (adds `user_reports_open_idx`).
   - V7 four FKs to `auth.users`, `confdeltype = c`; V8 all false;
     V9 `hard_fail_count = 0`; V10 equals P5.
4. **Smoke** — run `smoke.sql`. It writes throwaway rows inside a transaction
   and rolls back; expect `moderation smoke passed (rolling back)`.
5. **Deploy the code** once 1–4 pass.

## Rollback

Before the code deploy, the migrations can be reverted by dropping the
`friends_refuse_blocked_pair` and `profiles_username_policy` triggers, the new
functions and the two tables, and restoring `handle_new_user()` from
`2026-08-26_signup_profile_username_from_metadata.sql`. After the new code is
live, keep the tables: the server refuses new social interactions without them.

## Daily: read new reports

What to do with a report: [moderation-response-runbook.md](../moderation-response-runbook.md).

New reports also arrive as one Sentry message each ("[moderation] new player report", carrying only the report id and the
category; first report per category, then at most one per category every 10 minutes, so a burst is summarised by its first).
The message is a prompt, not the record: once a day, read the table, because the rate limit can hide later reports in a burst.
In the Supabase SQL editor (read-only):

```sql
select id, created_at, category, source, reporter_user_id, reported_user_id
from public.user_reports
where created_at > now() - interval '1 day'
order by created_at desc;
```

For each row look up the reported player (`select username from public.profiles where id = '<reported_user_id>'`), open their
profile, decide, and act within the response time promised in the Terms. A weekly count:
`select category, count(*) from public.user_reports where created_at > now() - interval '7 days' group by 1;`.
If no Sentry message arrives for a report you file yourself, the alert is not reaching you: see the steps below.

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
