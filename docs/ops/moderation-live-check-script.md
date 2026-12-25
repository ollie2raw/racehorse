# Moderation live check: the two-account script (owner-run, once)

Written 2026-12-25. Tier A (docs only). This is the runnable form of `docs/ops/moderation-live-check.md` (requirement map) and
`docs/ops/moderation-verification-pack.md` (14-item table, SQL, block semantics). Where they disagree with this page about a label or a
click path, this page was written from the client code at its base commit and wins; the differences are listed in section 11.

Nothing here was run. Every expected result is read from the code and is **not verified** until you run it and mark PASS or FAIL.
Never put a password, email address, user id, token or screenshot in this repository or in a PR.

Placeholders used below: `<DEMO_ACCOUNT_A_EMAIL>`, `<DEMO_ACCOUNT_B_EMAIL>`, `<DEMO_HANDLE_A>`, `<DEMO_HANDLE_B>`, `<SUPPORT_ADDRESS>`
(the address printed on `/support`), `<REPORT_ID>`, `<RUN_DATE>`.

## 0. Rules, abort criteria, setup

**Abort immediately** (stop, write down where you stopped, tell engineering) if any of these happens:

1. Any step would involve an account that is not A or B (a friend, a reviewer, a real player). Never report, block, befriend or message
   a real user. If a real user shows up in Quick Match, cancel.
2. A or B turns out to be an App Review account. Review accounts are different accounts and are never used here.
3. A statement in section 8 would touch more than one row or is not shown in this page. Run only the statements printed here.
4. A step shows a real person's data you did not expect (for example a feed item from a stranger is fine, tapping Report on it is not).
5. A sign-in or database prompt asks for credentials you do not have. Stop and ask; do not start a login flow you were not given.

**Accounts.** Create A and B through the app (website or TestFlight build), email and password, an inbox you control for each. Choose
handles that pass the username policy: lowercase letters, numbers and underscores, at least 3 characters, and **not** starting with
`racehorse`, `admin`, `moderator` or `official` (those prefixes are reserved, see section 5). Use `qa_mod_a` and `qa_mod_b` (section 0a). Write the handles in your password manager, not in the repo.

**Devices.** Phone 1 signed in as A. Phone 2, or the website in a private window, signed in as B. Wake the server first: open
`<server URL>/healthz` until it returns 200 (`docs/ops/app-store-candidate/app-review-notes.md` section 3).

**Database.** Supabase SQL editor, production project, default dashboard role, one statement per paste. Every statement is a read-only
`select` except the one marked **OWNER-RUN WRITE** in section 8. You never open a database from a script.

**Baseline (write down before step 1):** date `<RUN_DATE>`, build ("website" or TestFlight build number), tester, and:

```sql
select (select count(*) from public.user_reports) as reports,
       (select count(*) from public.user_blocks)  as blocks
limit 1;
```

**Run order.** Sections are numbered by topic. Run them in this order: 1, 2, 3, 8 (read, optional mark), 4, 5, 8 (read again), 9,
10 (cleanup, record). Section 8 is read before 5 because deleting B removes the reports about B (section 11, note 6).

## 0a. Demo and review account handles (what the username policy accepts)

Read from `client/src/auth/usernamePolicy.ts` and `supabase/migrations/2026-10-12_username_policy.sql` (the two lists are kept equal by
`usernamePolicy.test.ts`). The sign-up form lowercases and trims the handle first; the checks then run in this order and the first hit wins:

1. **Reserved exact words:** admin, administrator, admins, mod, mods, moderator, moderators, support, help, helpdesk, staff, team, official,
   system, sysadmin, root, owner, developer, dev, security, abuse, postmaster, webmaster, noreply, no_reply, racehorse, racehorse_support,
   racehorse_team, racehorse_official, racehorse_admin, playracehorse, fritz, fritz_bot, fritzbot, fritz_ai, fritzai, fritz_official,
   player, guest, anonymous, unknown, null, undefined, deleted, deleted_user.
2. **Reserved prefixes** (the handle may not start with): `racehorse`, `admin`, `moderator`, `official`.
3. **Prohibited terms** (slurs and profanity, matched anywhere in the handle; slurs also with underscores removed). Not listed here.
4. **Syntax:** only `a-z`, `0-9` and `_`, at least 3 characters. No upper case after lowercasing, no `-`, `.`, `@` or spaces. There is no upper length
   limit in the policy functions (not verified elsewhere).

Allowed: any handle that passes all four, for example `review_demo_a`. Checked with the policy function itself (copied to a scratch file and run
read-only, not in the app):

| Candidate | Result | Why |
|---|---|---|
| `review_demo_a`, `review_demo_b`, `review_demo_c` | accepted | lowercase, digits and underscores, 13 characters, no reserved word or prefix, no listed term |
| `qa_mod_a`, `qa_mod_b`, `qa_mod_c`, `qa_mod_a_2`, `qa_mod_b_2`, `qa_filter_ok` | accepted | `mod` is only reserved as the whole word or `moderator` prefix; `qa_` is not a reserved prefix |
| `racehorse_test_a`, `racehorse_qa_a`, `racehorse_review`, `racehorse_review_b` (the old suggestions) | **rejected: reserved** | prefix `racehorse` |
| `adminqa1`, `officialtest` | rejected: reserved | prefixes `admin`, `official` |
| `shitake_fan` | rejected: not allowed | contains a listed term |
| `ab`, `Review_Demo_A` typed raw, `review-demo-a` | rejected: syntax | too short, upper case (the form lowercases it first, so it would be accepted as `review_demo_a`), hyphen |

**Convention.** App Review accounts: A `review_demo_a` (given to App Review), B `review_demo_b` (never given out), throw-away C
`review_demo_c` (to test Delete account). Moderation-check accounts (this script): A `qa_mod_a`, B `qa_mod_b`, optional C `qa_mod_c`;
if a handle is taken, add `_2`. Control name for section 4.5: `qa_filter_ok`. The two groups never share an account. Handles are names
only; passwords and emails stay in the password manager.

## 1. A and B become friends

Needed for the private-lobby review path and so that block has a friendship to remove.

| # | Do (exact clicks) | Expected | PASS/FAIL |
|---|---|---|---|
| 1.1 | On A: bottom tab or top nav **Social** (route `/social`). In the top-left button row tap **Find Players** (on a narrow screen: the right rail link **View All Friends**). This opens **Friends** (`/friends`) | Page titled **Friends** with an "Add by username…" field and an **Add** button | |
| 1.2 | Type `<DEMO_HANDLE_B>` in "Add by username…", tap **Add** (or press Enter) | Field clears; no error. A leading `@` is accepted | |
| 1.3 | On B: **Social**, **Find Players**. Under **Requests** see `@<DEMO_HANDLE_A>`. Tap **Accept** | B sees A under **Your Friends** | |
| 1.4 | On A: reopen **Friends** (it caches for about 15 seconds; leave and re-enter) | B listed under **Your Friends** with Online or Offline status and **Invite** and **Remove** buttons | |

Evidence: `S1-friends-list-A`, `S1-friends-list-B`.

## 2. A reports B from every v1 surface that shows B's name

The report dialog is the same everywhere: the prompt "Why are you reporting `<DEMO_HANDLE_B>`?", exactly four buttons (**Inappropriate
username**, **Harassment / abusive behavior**, **Cheating**, **Other**), a **Cancel** link, no text box. After a choice the toast is
"Report sent. Thanks for letting us know." One report row exists per reporter, target and **category**, so a second report in the same
category shows the same toast but writes no new row. To get one row per surface where possible, each surface below is assigned a category.

There is **no player search screen** in the app: no search field exists in Social. Players are reached through the entry points below.

| # | Surface where B's name appears | Exact path on A | Report action | Expected row |
|---|---|---|---|---|
| 2a | Friends list | **Social**, **Find Players**, tap B's row (a preview card opens), tap **View Full Profile**. Page header reads **Player Profile**. Under the identity block tap **Report** | **Inappropriate username** | row 1, `inappropriate_username`, `profile` |
| 2b | Activity feed | B first finishes a game against Fritz (Single Player) so B has activity. On A: **Social**, filter **All Activity**, tap B's feed row (opens B's profile). **Report** | **Harassment / abusive behavior** | row 2, `harassment`, `profile` |
| 2c | Social right rail, **Online Now** | B stays on Home (online) and is a friend. On A: **Social**, in **Online Now** tap B's chip. **Report**, then choose **Cancel** | none (confirm the four choices, no text box) | no row |
| 2d | Social right rail, **Suggested Rivals** | If B is listed, tap B. If not listed, write "not shown" (a rival list depends on rated games) | none | no row |
| 2e | Leaderboard screen (rated: tabs **Global**, **Friends**, **Weekly**, **By Mode**) | **Social**, right rail **View Leaderboard**. If B is listed, tap B's row (it opens the profile). A new account with no rated games may not be listed: write "B not listed (no rated games)" | none | no row |
| 2f | Direct profile link | In a browser signed in as A open `/players/<DEMO_HANDLE_B>` (or use B's **Share invite link** from B's own profile). **Report** | **Other** | row 3, `other`, `profile` |
| 2g | Live match (source `live_match`) | A: **Multiplayer**, **Private**, create a room, read the code to B; B joins; each plays at least one move. In the match tap the reactions button (**Open reactions**), then the link **Report `<DEMO_HANDLE_B>`**, choose **Cheating** | **Cheating** | row 4, `cheating`, `live_match` |
| 2h | Daily Fritz leaderboard and Puzzle Rush leaderboard | B completes Daily Fritz game 1 (and one Puzzle Rush run). On A: open the Daily Fritz leaderboard (`/daily-fritz/leaderboard`; the in-app button label is not verified) and the Puzzle Rush leaderboard | none. Rows show B's name with **no link to the profile** (observed in code, not on device). The report path is through the profile (2a, 2f) | no row |
| 2i | Emotes | In the match reactions menu | none. Only six preset reactions exist; no text field | no row |

Nothing else shows B's name: there is no chat, direct message, bio, avatar upload, room name or typed text between players. Tournaments
are off in the iOS build. Spectating is off for iOS. (Code review, not verified on a device.)

Then run section 8.1 (the read) and confirm exactly four rows for the A to B pair: three `profile` and one `live_match`.

Evidence: `S2a-report-panel-friends-profile`, `S2b-report-panel-feed`, `S2c-report-panel-online-now`, `S2d-report-panel-rivals`,
`S2e-report-panel-leaderboard`, `S2f-report-panel-direct-link`, `S2g-report-panel-live-match`, `S2h-report-toast`,
`S2i-daily-leaderboard-no-link`.

## 3. A blocks B

| # | Do | Expected | PASS/FAIL |
|---|---|---|---|
| 3.1 | On A: B's profile (any path from section 2). Tap **Block** | A panel: "Block `<DEMO_HANDLE_B>`? You won't be friends, neither of you can send the other friend requests or invites, and you won't be matched together in Quick Match. You can unblock later." with **Block** and **Cancel** | |
| 3.2 | Tap **Block** in the panel | Toast "`<DEMO_HANDLE_B>` is blocked." The button now reads **Unblock**. If neither Block nor Unblock is shown, the block list could not be loaded: that is a FAIL to record | |

Effects, one row per surface (blocker is A, blocked is B). Check each on the device named.

| # | Surface | Do | Expected | PASS/FAIL |
|---|---|---|---|---|
| 3a | Friend list, A | **Friends**, re-enter | B is gone; no pending request either way | |
| 3b | Friend list, B | **Friends**, re-enter (about 15 s cache) | A is gone. B is not told anything | |
| 3c | Friend request, B to A | B: **Friends**, "Add by username…", `<DEMO_HANDLE_A>`, **Add** | Error line "You can't send a friend request to this player." The same text appears if A tries B, so B cannot tell who blocked | |
| 3d | Friend request, A to B | A: same with `<DEMO_HANDLE_B>` | Same error text | |
| 3e | "Search" | There is no search. Adding by username for a blocked player gives the section 3c error, not "User not found." | as stated | |
| 3f | Game invites | B can only invite accepted friends, and A is no longer one. The server answers a non-friend like an offline friend (`recipient_unreachable`). On B open **Friends**: A has no **Invite** button because A is not listed. Record "no path" | no invite reaches A | |
| 3g | Private room code | A creates a private room and reads out the code. B: **Multiplayer**, **Private**, "ROOM CODE", join | B sees "Room not found." (same as a wrong code) | |
| 3h | Quick Match | A and B: **Multiplayer**, Quick Match, both search for 90 seconds, nobody else searching. Cancel both | Never paired | |
| 3i | Activity feed | B finishes another Fritz game. On A: **Social**, **All Activity**, reload | B's new items do not appear for A (hidden in the client). **Friends** filter shows nothing from B. B still sees A's activity | |
| 3j | Social right rail, A | Look at **Suggested Rivals** and the top-ranked list | Not filtered by blocks in the code: B may still appear if ranked or suggested. Record what you see; this is behaviour to note, not a PASS criterion (see section 10, P2) | |
| 3k | Leaderboards | A: Leaderboard screen tabs, Daily Fritz and Puzzle Rush leaderboards | **Blocked players are not hidden from leaderboards.** No leaderboard code reads the block list. This matches the Terms, which promise only the feed, friend requests, invites and matches. Record B's row if present | |
| 3l | Profiles | A opens B's profile; B opens A's profile | Both still open. For A, **Unblock** is shown and **Add friend** and **Challenge** are hidden. For B, nothing indicates a block; tapping add friend gives the 3c error | |

Run section 8.2 and confirm 1 block row (blocker A, blocked B) and 0 friend rows.

Evidence: `S3a-block-confirm`, `S3b-blocked-toast`, `S3c-friends-list-A-after`, `S3c-friends-list-B-after`, `S3d-friend-request-refused`,
`S3e-room-not-found`, `S3f-feed-A-after`, `S3g-sql-q-block-friend`.

**Unblock for step 5.** A: B's profile, **Unblock** (toast "`<DEMO_HANDLE_B>` is unblocked."). The friendship is not restored. Repeat
section 1 so A and B are friends again.

## 4. Username filter, harmless strings

Test on the sign-up form **while signed out** (a private window), and again as a rename on A. No account is created for a rejected name:
the check runs before any account call. Fill in any email and a password of 6 or more characters, type the username, press **Create
account**. The username field placeholder is "your_username".

| # | Try as username | Why it is safe | Expected message (exact) | PASS/FAIL |
|---|---|---|---|---|
| 4.1 | `adminqa1` | Reserved prefix `admin`, no offensive meaning | That username is reserved. Try another one. | |
| 4.2 | `officialtest` | Reserved prefix `official` | That username is reserved. Try another one. | |
| 4.3 | `shitake_fan` | A mushroom fan; contains a listed profanity term, proving the match is by substring | That username isn't allowed. Try another one. (the apostrophe in the app is a typographic one) | |
| 4.4 | `ab` | Too short | Username must be at least 3 characters and use lowercase letters, numbers, and underscores only. | |
| 4.5 | `qa_filter_ok` (control, optional) | Must be accepted. It creates a third account C, deleted at cleanup | Account created | |

Rename path (as A): account menu (the button labelled **Account menu**, top right), **Settings**, section **Handle**, field
**Username**, type each of 4.1 to 4.4, tap **Save username**. Expected: the same message under the field and the handle stays
`<DEMO_HANDLE_A>`. Do not use 4.5 here.

The database also enforces the policy (rejection `username_not_allowed`); that is covered by the schema grids, not by this script. Do not
copy the full word lists anywhere.

Evidence: `S4-adminqa1`, `S4-officialtest`, `S4-shitake_fan`, `S4-ab`, optional `S4-control`.

## 5. B deletes the account, A looks

Precondition: A and B are friends again (end of section 3). Run section 8.1 first and save it, because the reports about B will vanish.

| # | Do | Expected | PASS/FAIL |
|---|---|---|---|
| 5.1 | On A: **Friends**. Note B listed | B listed | |
| 5.2 | On B: account menu, **Settings**, scroll to the red section **Irreversible**, **Delete account**. Tap **Delete account**, type `<DEMO_HANDLE_B>` where it says "Type your username (`<DEMO_HANDLE_B>`) to confirm" (case-insensitive), tap **Delete my account** | B is signed out; the screen explains data is erased. Signing in again as B fails | |
| 5.3 | On A: **Friends**, re-enter | B is no longer listed; no error | |
| 5.4 | On A: open `/players/<DEMO_HANDLE_B>` | Profile is not found (an unavailable-profile state, not B's data) | |
| 5.5 | On A: **Social** feed and Leaderboard screen, reload | B no longer appears as a profile link. B's older feed rows may linger until the shared feed refreshes: record, do not fail | |
| 5.6 | Run section 8.3 | The reports and blocks that involved B are gone (they cascade with the account). The counts equal the baseline | |

Evidence: `S5a-friends-A-before-delete`, `S5b-delete-confirm-B`, `S5c-friends-A-after`, `S5d-profile-link-A-after`, `S5e-sql-reports-after`.

## 6. Where reports land and how to act inside 24 hours

Reports are rows in `public.user_reports` (`id, reporter_user_id, reported_user_id, category, source, created_at, status, handled_at`);
only the service role and the dashboard role can read them. A Sentry message "[moderation] new player report" is sent per report (first
per category, then at most one every 10 minutes per category). The owner reads the table daily (owner-reported, 2026-12-24). The only
action tools are manual: contact the player by their account email, or remove the account in the Supabase dashboard, Authentication,
Users. The handled-status migration is applied (owner-reported and owner-verified 2026-12-23; not verified by engineering).

The statements are in section 8.

## 7. Support mailbox test

All addresses are placeholders. Delivery is not verified.

| # | Do | Expected | PASS/FAIL |
|---|---|---|---|
| 7.1 | Open `/support`, `/privacy`, `/terms` on the live site | The same support address on all three. Note it as `<SUPPORT_ADDRESS>` | |
| 7.2 | From `<DEMO_ACCOUNT_A_EMAIL>` send a message to `<SUPPORT_ADDRESS>`, subject "Moderation check `<RUN_DATE>`", body "Test message, please ignore." | The message arrives in the owner's inbox within minutes (check Spam) | |
| 7.3 | Wait for an automatic reply, if one is configured. None is configured in the repo | Auto-reply, or "manual only" recorded | |
| 7.4 | Reply by hand from the support mailbox | The reply reaches `<DEMO_ACCOUNT_A_EMAIL>`. Note the From address shown | |
| 7.5 | Compare time of 7.2 to time of 7.4 | Within the stated aim. `/support` states a 24-hour aim for player reports and no guaranteed time for ordinary questions: the result is PASS if the reply came inside 24 hours, and record the exact elapsed time either way | |
| 7.6 | Confirm only one DMARC TXT record exists at the DNS host | One record (`docs/DEVICE_PASS.md` row 16) | |

Evidence: `S7a-support-sent`, `S7b-support-reply`, optional `S7c-auto-reply`.

## 8. SQL for the owner (paste one statement at a time in the Supabase SQL editor)

Read-only except 8.5. Replace angle-bracket placeholders. These statements never expose an id outside your screen.

**8.1 Read reports, newest first (run after section 2 and before section 5):**

```sql
select r.id, r.created_at, now() - r.created_at as age,
       r.category, r.source, r.status, r.handled_at,
       pa.username as reporter, pb.username as reported
from public.user_reports r
left join public.profiles pa on pa.id = r.reporter_user_id
left join public.profiles pb on pb.id = r.reported_user_id
order by r.created_at desc
limit 50;
```

Expected for the run: four rows with `reporter` = `<DEMO_HANDLE_A>` and `reported` = `<DEMO_HANDLE_B>`: `inappropriate_username` (profile),
`harassment` (profile), `other` (profile), `cheating` (live_match). All `status` = `open`, `handled_at` empty.

**8.2 Block and friend rows for the pair (after section 3):**

```sql
select 'block' as kind, b.created_at, pa.username as actor, pb.username as other, null::text as status
from public.user_blocks b
join public.profiles pa on pa.id = b.blocker_user_id
join public.profiles pb on pb.id = b.blocked_user_id
where pa.username in ('<DEMO_HANDLE_A>', '<DEMO_HANDLE_B>') and pb.username in ('<DEMO_HANDLE_A>', '<DEMO_HANDLE_B>')
union all
select 'friend', f.created_at, pu.username, pf.username, f.status
from public.friends f
join public.profiles pu on pu.id = f.user_id
join public.profiles pf on pf.id = f.friend_user_id
where pu.username in ('<DEMO_HANDLE_A>', '<DEMO_HANDLE_B>') and pf.username in ('<DEMO_HANDLE_A>', '<DEMO_HANDLE_B>')
limit 10;
```

Expected right after the block: one `block` row (actor A, other B), no `friend` row.

**8.3 After deletion (section 5) and at cleanup:** re-run the baseline count query from section 0. `reports` and `blocks` must equal
your baseline. If higher, tell engineering; do not delete rows by hand.

**8.4 Overdue reports (the 24-hour aim, read-only):**

```sql
select r.id, r.created_at, now() - r.created_at as age, r.category, r.source, pb.username as reported
from public.user_reports r
left join public.profiles pb on pb.id = r.reported_user_id
where r.status = 'open'
  and now() - r.created_at > interval '24 hours'
order by r.created_at asc
limit 50;
```

Expected during the run: zero rows (the test reports are younger than 24 hours). In real operation any row here is a missed aim.

**8.5 OWNER-RUN WRITE (optional): mark one test report handled.** This is the daily routine exercised once. It changes one row and
nothing else; use a report id from 8.1 whose `reported` is `<DEMO_HANDLE_B>`. `docs/ops/moderation-live-check.md` section 3 says not to
write against test reports; this one statement is the deliberate exception, and it is skipped if you prefer. The row leaves with the
account at section 5.

```sql
update public.user_reports
   set status = 'actioned',   -- or 'no_action'
       handled_at = now()
 where id = '<REPORT_ID>'
   and status = 'open'
returning id, status, handled_at;
```

Expected: one row back with the new status and time. Zero rows means that report was already handled. Run 8.4 again afterwards (the row
no longer counts).

Evidence: `S6a-sql-read-reports`, `S6b-sql-overdue`, optional `S6c-sql-mark-handled-result`.

## 9. Evidence, kept outside the repository

One folder per run, outside any git checkout, named `<RUN_DATE>` (for example `~/Documents/Racehorse-Moderation-Evidence/2027-01-05`).
Files are named `<step-id>-<slug>.<ext>` exactly as in the evidence lists above, with `.png`, `.jpg`, `.heic`, `.txt`, `.pdf` or `.mov`.
No account email, handle or id in any file name. Blur or crop emails and ids in screenshots; handles of the two demo accounts are fine.
Add `S0-baseline-counts` (the count query result) and `SF-results.txt` (the PASS/FAIL table below, one line per step).

| Step | Expected evidence files | PASS/FAIL |
|---|---|---|
| 0 | `S0-baseline-counts` | |
| 1 | `S1-friends-list-A`, `S1-friends-list-B` | |
| 2 | `S2a-` to `S2i-` as listed in section 2 | |
| 3 | `S3a-` to `S3g-` as listed in section 3 | |
| 4 | `S4-adminqa1`, `S4-officialtest`, `S4-shitake_fan`, `S4-ab` | |
| 5 | `S5a-` to `S5e-` as listed in section 5 | |
| 6 | `S6a-sql-read-reports`, `S6b-sql-overdue` | |
| 7 | `S7a-support-sent`, `S7b-support-reply` | |
| Final | `SF-results` | |

An optional read-only checker lists missing and unexpected files: `node scripts/moderationEvidenceCheck.mjs <evidence-folder>`. It reads
names and sizes only, refuses a folder inside a git checkout, and does not judge PASS or FAIL.

Send engineering only "PASS/FAIL per step" and the failing step numbers.

## 10. Failure mapping (`docs/LAUNCH_V1.md` section 6 triage, App Review guideline 1.2)

Class any FAIL before anyone starts work. A confirmed P0 is added to `docs/LAUNCH_V1.md` section 2 in the PR that proves it.

| Failure | Class | Why |
|---|---|---|
| Report is unreachable from the profile, the dialog has a text box, or a report is not written (2a, 2b, 2f, 2g, 8.1) | P0 | 1.2 report mechanism (`LAUNCH_V1.md` section 2c, R3) |
| Block is unreachable, or a blocked pair can still befriend, invite, join a private room as a new seat, or be matched (3.x) | P0 | 1.2 block mechanism |
| A listed string is accepted by sign-up or rename (4.1 to 4.3) | P0 | 1.2 filtering |
| Account deletion fails or leaves B able to sign in (5.2, 5.3) | P0 | 5.1.1(v) deletion, first production run |
| The support address differs between pages or mail is not delivered (7.1, 7.2) | P0 | 1.2 published contact |
| No reader named for `user_reports`, or the alert reaches nobody (6, 8.4) | P0 | 1.2 timely response; owner step O6 |
| Reply later than 24 hours on the test (7.5), toast wording differs, wrong message text in 4.x (filter still works) | P1 if under a day and in scope | Copy and process, not a missing mechanism |
| B still visible in the feed after block (3i), or a report row lands in the wrong `source` | P1 | Block effect incomplete but the hard rules hold; client-only fix |
| Blocked player shown on leaderboards, rails or Suggested Rivals (3j, 3k); Daily Fritz and Puzzle Rush rows with no profile link (2h) | P2 | Owner-decided post-launch (2026-12-24); Terms do not promise it |
| Feed rows from a deleted player linger (5.5) | P2 | Cosmetic, cache lifetime |

Any FAIL in a P0 row: do not submit to Apple.

## 11. Cleanup, differences from older pages, and what is not verified

**Cleanup.** If you did not delete A: account menu, **Settings**, **Irreversible**, **Delete account**, type `<DEMO_HANDLE_A>`, **Delete
my account**. Delete account C if you made one. Confirm signing in with each address fails. Run the baseline count query and compare.
Do not delete rows by hand.

**Notes on differences from the older pages (code at the base commit):**

1. There is no player search; "Social, search" in the older pages means **Find Players** (the Friends screen) or a profile link.
2. The older pages suggested handles starting with `racehorse`; the policy refuses that prefix. They were replaced with the convention in
   section 0a in the same PR.
3. The in-match report control is the link **Report `<handle>`** inside the reactions popover (**Open reactions**), not a button labelled
   "Report opponent".
4. The Friends screen adds a friend straight by username (a database insert), so the refusal text comes from the database trigger
   mapped in `client/src/friends/friendsApi.ts`; the visible text is the same as the server route's.
5. The Leaderboard screen rows do link to profiles. Only the Daily Fritz and Puzzle Rush leaderboards have no link.
6. Reports about an account are deleted when that account is deleted. Read them before deleting (pack gap G3).

**Not verified by the author:** everything on production, on a device, on the live pages, the Sentry rule, the mailbox, DNS, and whether
the handled-status migration is applied. Surfaces were enumerated by reading `client/src`; a surface added later is not covered.
