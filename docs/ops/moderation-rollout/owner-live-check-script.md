# Moderation: owner verification kit and live-check script (2026-12-21)

For you (the owner) to prove, in production, that reporting and blocking work. Plain steps, with what to expect and what to paste back to me.
Nothing here changes data except the live check itself, which uses two throw-away accounts you create. Nothing was applied by engineering.

**Status today:** the tables `user_reports` and `user_blocks` exist in production (your earlier query). What that does not prove: that the policies are in
the right state, the triggers are switched on, and the whole thing works for a real person. This kit proves those.

## Who does what
| Part | Who | Why |
|---|---|---|
| Part 1, the six database grids | **You** (Supabase SQL editor, production, read-only) | Only you can see production. I tested the same six statements on a scratch database built from the repo's migrations: all rows true on the correct schema, and each of four deliberate breakages (a trigger disabled, row level security off, a client grant added, a policy added) turned the right row false. Engineering cannot run them on production. |
| Part 2, the 14-item live check | **You**, with two phones (or one phone and a private browser window) | It needs real devices, two inboxes and the production app. Nobody else can do it. |
| Part 3, read the result rows afterwards | **You** (read-only SQL) | Confirms the reports landed. |
| Already verified without you | Engineering, on the repo | Server rules for blocks (friend request refused, Quick Match never pairs, new private seat refused, feed hidden), the report categories and the "one report per reporter, target and category" rule: the server tests `server/src/moderation` and `server/src/account` (28 pass, 3 skipped that need a scratch database) and the client moderation test (5 pass). This proves the code, not production. |

## One thing to know before Part 1
`user_reports` and `user_blocks` are **meant to have no policies and no browser access**: the game server (service role) is the only reader and writer. So the
grids check "row level security ON, 0 policies, no grants to the browser roles", not "policies exist". If a grid shows a policy on these tables, that is the problem, not the fix.

## Part 1: six database grids (about 10 minutes)
File: `docs/ops/moderation-rollout/owner-verification-kit.sql`. The SQL editor only shows the grid of the **last** statement, so the file has six blocks, one statement each.
1. Supabase dashboard, production project, SQL editor, new query.
2. Paste block 1 (from the line `-- ===== BLOCK 1 of 6` down to the `;`), press Run.
3. Every row's **ok** column must be `true`. Copy the grid (or take a screenshot).
4. Clear the editor, paste block 2, and so on to block 6.

| Block | What it proves | What you should see |
|---|---|---|
| 1 | Both tables exist and row level security is on | 2 rows, ok true |
| 2 | 0 policies, no access for the browser roles, the server role can read and write | 6 rows, ok true |
| 3 | The four functions exist; the browser roles cannot call the blocking trigger function | 6 rows, ok true |
| 4 | The three triggers exist and are enabled (a disabled trigger shows `DISABLED`) | 3 rows, ok true |
| 5 | Deleting an account deletes its reports and blocks (4 columns cascade) | 4 rows, ok true |
| 6 | The data rules exist: four report categories, one report per reporter/target/category, no self report, no self block | 5 rows, ok true |

**Paste back to me:** the six grids, or just "all six all true", or the rows that say false.

## Part 2: the 14-item live check (about 45 minutes)
**Set up once**
- Two accounts with two inboxes you control: **A** `qa_mod_a` (the reporter and blocker) and **B** `qa_mod_b`. If a handle is taken, use `qa_mod_a_2` / `_b_2`.
  Passwords go in your password manager only, never in chat or the repo. Do not use the App Review demo account.
- Phone 1 signed in as A, phone 2 (or a private browser window at playracehorse.com) signed in as B. A third account is needed only for item 10; if you have none, skip it and say so.
- Wake the server first: open `https://racehorse.onrender.com/healthz` in a browser; wait until it answers `200`.
- Write down: date, which build (TestFlight build number or "website"), and who tested.

**Do the items in order. For each: do it, compare with "Expect", and note PASS or FAIL plus a few words.**

| # | Do this | Expect | If different |
|---|---|---|---|
| 1 | On A: open B's profile (Social, Find Players, or `/players/qa_mod_b`). Tap **Report**. | A report dialog opens. | FAIL: no Report button on someone else's profile. |
| 2 | Look at the list in the dialog. | Exactly four choices: Inappropriate username, Harassment / abusive behavior, Cheating, Other. | FAIL: any other list. |
| 3 | Look for any place to type text. | None. | FAIL: a text box. |
| 3a | Choose **Harassment / abusive behavior** and submit. | A confirmation is shown. Submitting again (same category) is accepted quietly and makes no second report. | FAIL: an error. |
| 4 | First make A and B friends (A sends a request, B accepts). Then on A: B's profile, **Block**, confirm. | "Blocked" is confirmed. | FAIL: no confirmation. |
| 5 | On both: open Friends. | Neither shows the other as a friend; no pending request. | FAIL: still friends. |
| 6 | On B: try to send A a friend request. | Refused with "You can't send a friend request to this player." | FAIL: it goes through. |
| 7 | On B: try to invite A to a game, if the app lets B target A. | A gets nothing. B sees the same message as for an offline friend. | FAIL: A is invited. |
| 8 | On A and B at the same moment: Quick Match (nobody else searching). Wait 90 seconds. | They are never matched together. Cancel both. | FAIL: they play each other. |
| 9 | On A: create a private room, read the code to B. On B: join with the code. | B sees "Room not found." | FAIL: B sits at A's table. |
| 10 | (Needs a third account C.) A and C are in a private match. On A: turn on airplane mode for 10 seconds, then off. | A gets the same seat back and the game continues. | FAIL: A is locked out. |
| 11 | On B: finish any game (Play vs Fritz is enough). On A: open Social. | B's game does not appear in A's feed. | FAIL: it appears. |
| 12 | On A: B's profile, **Unblock**. Repeat 6 and 8. | The friend request is allowed; Quick Match can pair them. | FAIL: still refused. |
| 13 | Open any player's profile that is not your own, then your own. | Block and Report are visible on others, absent on your own. | FAIL: either wrong. |
| 14 | In a live match against another account, open the in-match reactions menu (Open reactions): the link "Report <username>". | The same four choices, no text, it submits. | FAIL: any difference. |

**Paste back to me:** the 14 results as one line each, for example `6 PASS`, `9 FAIL: B could join, saw the board`, plus the date and build.

## Part 3: confirm the reports landed (read-only, 2 minutes)
Run each in its own paste. It should show your test report, not anyone else's.
```sql
select category, source, created_at from public.user_reports order by created_at desc limit 5;
```
```sql
select count(*) as blocks_now from public.user_blocks;
```
After item 12 (unblock) `blocks_now` should be what it was before you started (0 if no one else has blocked anyone).
**Paste back:** the first grid (without the account ids, which are not selected) and the count.

## Cleanup
1. A unblocks B if still blocked; remove the friendship.
2. Delete each test account in the app: Settings, Delete account, type the username, confirm. This is also the first production test of account deletion (`docs/audits/account-deletion-trace-2026-12-21.md`).
3. Confirm signing in with each email now fails, then run `select count(*) from public.user_reports;` again: your test reports went with the accounts.

## What I could not verify
Anything on production; real iPhones; the in-match report (item 14) in a real match; that production has the same code as the repo (only the database grids and your live check can tell).
