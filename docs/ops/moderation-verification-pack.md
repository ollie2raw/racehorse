# Moderation verification pack (owner, before App Review and launch)

Written 2026-12-23. Tier A (docs only). One page for the owner to prove, on production, that reporting and blocking work (App Review
guideline 1.2), and to prepare the reviewer accounts. It consolidates and extends, and does not replace:
`docs/ops/app-store-candidate/production-test-accounts.md` (the 14 items), `docs/ops/moderation-rollout/owner-live-check-script.md`
and `owner-verification-kit.sql` (the six schema grids), `docs/ops/owner-checklist-db-and-moderation.md` (apply order) and
`docs/ops/app-store-candidate/app-review-notes.md`. Linked from `docs/OWNER_ACTIONS.md` row 7. Never put a password, email address,
user id or token in this repo or in a PR.

Status words used in every table: **ready** (nothing more is needed to run it), **needs-owner** (only you can do or confirm it),
**needs-code** (a gap in the product; see section 7).

Not verified by whoever wrote this pack: anything on production, any physical iPhone, the support mailbox, Sentry rules, the Apple
account. Everything below is read from the repo at the commit this PR is based on.

## 0. Before you start (gate)

The moderation migrations must already be applied and the moderation code deployed. Order and checks: `docs/ops/owner-checklist-db-and-moderation.md`
Parts 1 and 3 (`docs/OWNER_ACTIONS.md` notes the tables exist in production as of 2026-12-21; the grids in `owner-verification-kit.sql`
prove the rest). If you have not run the six grids, run them first. Status: **needs-owner**.

## 1. Prerequisites

| # | Prerequisite | Detail | Status |
|---|---|---|---|
| P1 | Two throwaway accounts, **A** and **B**, created through the app UI | Sign up in the production app (website or TestFlight build), email and password. Handles: `qa_mod_a` and `qa_mod_b` (if taken, `qa_mod_a_2` and `qa_mod_b_2`; they must pass the username policy). Convention: the `qa_mod_` handles are for this check only | needs-owner |
| P2 | Each account has an inbox you control | Plus-addressing on your own mailbox is fine. Never a reviewer's, a friend's or a stranger's address | needs-owner |
| P3 | A third account **C** (only for item 10) | Same rules, handle `qa_mod_c`. If you will not create it, mark item 10 "skipped" and say so | needs-owner |
| P4 | Never reused for review | A and B (and C) are deleted at cleanup (section 8). The App Review accounts are different accounts (`review_demo_a`, `review_demo_b`; section 6). A blocked or reported reviewer account breaks the reviewer's flow | needs-owner |
| P5 | Where credentials are noted | Your password manager only (one folder named for this check). Not the repo, not a PR, not chat, not a screenshot. Paste back to engineering only "PASS/FAIL per item" | needs-owner |
| P6 | Two devices | Phone 1 signed in as A. Phone 2, or the website in a private window, signed in as B | needs-owner |
| P7 | Server awake | Open `<server URL>/healthz` (see `docs/ops/app-store-candidate/app-review-notes.md` section 3 for the check) and wait for 200 | needs-owner |
| P8 | A note of the run | Date, build (TestFlight build number or "website"), tester | needs-owner |

**Supabase SQL editor rule.** Every query below is a read-only `select` with a `limit`. Run it in the production project's SQL editor
as the **dashboard role** (the default `postgres` role, which sees the server-only tables; the app's own roles cannot read them by
design). Run one statement per paste: the editor shows only the last grid. Replace the angle-bracket handles with the handles you
created. The queries join on `public.profiles.username` so you never handle an id. Never run an `update`, `delete` or `insert`
here; the test rows leave with the accounts at cleanup.

Two helper queries to run once **before** item 1 and once after cleanup (the counts must match):

```sql
select (select count(*) from public.user_reports) as reports,
       (select count(*) from public.user_blocks)  as blocks
limit 1;
```
Expected shape: one row, two integers. Write them down.

## 2. The 14-item live check

Report categories are fixed (`client/src/moderation/moderationTypes.ts:7-9`): Inappropriate username, Harassment / abusive behavior,
Cheating, Other. Report sources are `profile` or `live_match` (`server/src/moderation/moderationPolicy.ts`). Block removes any friendship
and pending request between the pair in the same step (`server/src/moderation/blockStore.ts`, `createBlock`).

Reusable queries (replace handles; each returns the shape given):

- **Q-REPORT** (reports filed by A against B):
```sql
select r.category, r.source, r.created_at, pa.username as reporter, pb.username as reported
from public.user_reports r
join public.profiles pa on pa.id = r.reporter_user_id
join public.profiles pb on pb.id = r.reported_user_id
where pa.username = '<handle A>' and pb.username = '<handle B>'
order by r.created_at desc
limit 10;
```
- **Q-BLOCK** (blocks between the pair, either direction):
```sql
select b.created_at, pa.username as blocker, pb.username as blocked
from public.user_blocks b
join public.profiles pa on pa.id = b.blocker_user_id
join public.profiles pb on pb.id = b.blocked_user_id
where pa.username in ('<handle A>', '<handle B>') and pb.username in ('<handle A>', '<handle B>')
limit 10;
```
- **Q-FRIEND** (friendship or pending request between the pair, either direction; `status` is `pending` or `accepted`):
```sql
select f.status, f.created_at, pu.username as requester, pf.username as recipient
from public.friends f
join public.profiles pu on pu.id = f.user_id
join public.profiles pf on pf.id = f.friend_user_id
where pu.username in ('<handle A>', '<handle B>') and pf.username in ('<handle A>', '<handle B>')
limit 10;
```

| # | Step (exact clicks) | Expected UI result | Expected server / DB effect | Read-only check | Status |
|---|---|---|---|---|---|
| 1 | On A: Social, **Find Players** (the Friends screen; there is no search field), open B (View Full Profile)'s profile (route `/players/<handle B>`). Tap **Report** (`PlayerSafetyActions.tsx`, rendered by `PublicProfileScreen.tsx:107`) | A report panel opens | None yet (nothing is written until a category is chosen) | none | needs-owner |
| 2 | Read the list in the panel | Exactly four choices: Inappropriate username, Harassment / abusive behavior, Cheating, Other | None | none | needs-owner |
| 3 | Look for any place to type text | None. No text field anywhere in the report flow | None | none | needs-owner |
| 3a | Choose **Harassment / abusive behavior**. Then repeat the same choice once more | Toast "Report sent. Thanks for letting us know." both times (the second is accepted quietly) | `POST /api/moderation/reports` (`routes.ts:45`) inserts one row; the repeat is ignored (`unique (reporter_user_id, reported_user_id, category)`). A Sentry message "[moderation] new player report" is sent (id and category only, `reportAlert.ts`) | Q-REPORT. Expect **1 row**: `category = harassment`, `source = profile`, `created_at` just now, `reporter = <handle A>`, `reported = <handle B>`. Still 1 row after the repeat | needs-owner |
| 4 | First make A and B friends (A sends a request from B's profile, B accepts under Friends). Then on A: B's profile, **Block**, confirm | Confirm panel, then toast "`<handle B>` is blocked." and the button reads **Unblock** | `POST /api/moderation/blocks/:userId` inserts into `user_blocks` and deletes the `friends` row for the pair | Q-BLOCK: **1 row**, `blocker = <handle A>`, `blocked = <handle B>`. Q-FRIEND: **0 rows** (run it once before blocking to see 1 row, `status = accepted`) | needs-owner |
| 5 | On both A and B: open Friends | Neither lists the other; no pending request either way | Same as item 4 (rows deleted) | Q-FRIEND: 0 rows | needs-owner |
| 6 | On B: open A's profile (or the add-friend field) and send a friend request | Refused: "You can't send a friend request to this player." (identical whichever side blocked; `server/src/social/socialFriends.ts:12-24`). The database also refuses a direct insert (trigger `friends_refuse_blocked_pair`, error code 42501) | No `friends` row is created | Q-FRIEND: 0 rows | needs-owner |
| 7 | On B: try to invite A to a game from a friend list or profile, if the app still lets B target A | A receives nothing. B sees the same answer as for an offline friend (`recipient_unreachable`, `registerFriendInviteHandlers.ts:105-107`). If the UI offers no way for B to target A, record "no path" (that is a pass) | None (in-memory socket event) | none | needs-owner |
| 8 | On A and B at the same time: Quick Match (nobody else searching). Wait 90 seconds | They are never paired (`matchmaking/pairing.ts:26-27,54`). Cancel both | None (in-memory queue) | none | needs-owner |
| 9 | On A: Multiplayer, Private, create a room, read the code to B. On B: join with the code | B sees "Room not found." (same as a wrong code; `privateRoomSeatBlocks.ts:34`) | None | none | needs-owner |
| 10 | (Needs C.) A and C are in a private-room match. On A: airplane mode on 10 seconds, then off | A reclaims the seat it already held and the game continues (existing seats never consult blocks: `blockStore.ts` comment on `blockStatus`) | None | none | needs-owner |
| 11 | On B: finish any game (Play vs Fritz is enough, so it reaches the global feed). On A: open Social, the global activity feed | B's activity does not appear for A (`ActivityFeedPanel.tsx:208-237`, `blockedFeed.ts`). The filter is client-side | None. The feed is hidden by the client from `GET /api/moderation/blocks`; the data is still in the shared feed | none | needs-owner |
| 12 | On A: B's profile, **Unblock**. Then repeat item 6 (B sends A a request) and item 8 | Toast "`<handle B>` is unblocked." Friend request is allowed; Quick Match can pair them | `DELETE /api/moderation/blocks/:userId` removes the block row. The friendship is **not** restored (only a new request) | Q-BLOCK: **0 rows**. Q-FRIEND after the repeated request: **1 row**, `status = pending`, `requester = <handle B>`, `recipient = <handle A>` | needs-owner |
| 13 | Open another player's profile, then your own | Block and Report visible on others; absent on your own (`PublicProfileScreen.tsx:105-113`, only when not `isCurrentUser`) | None | none | needs-owner |
| 14 | In a live match against another real account (A vs B or C): reactions menu (Open reactions), the link **Report `<username>`** (`LiveMatchScreen.tsx:845-851`). Choose **Cheating** (a category different from item 3a, so a second row exists) | The same four choices, no text, toast or confirmation shown. Not offered against Fritz, a guest or a bot (`reportableOpponent.ts`) | `source = live_match` row inserted | Q-REPORT: **2 rows now**: the item 3a row and a `category = cheating`, `source = live_match` row. (Use the reporter and reported pair that played the match; swap the handles if A reported C.) | needs-owner |

After items 1 to 14, run the count query from section 1 again: `reports` is **2 higher** than your starting number (items 3a and 14,
different categories) and `blocks` is **equal** (block removed at item 12). Any FAIL: stop, do not submit to Apple, send engineering the
item number and what you saw. Items 6, 8 and 9 are the ones Apple's reviewers would hit.

Also confirm the **alert**: item 3a should produce a Sentry message titled "[moderation] new player report" (and an email if the Sentry
rule from `docs/ops/moderation-rollout/README.md` "Turn the Sentry message into an email" exists). If neither arrives, the 24-hour aim in
section 4 is not operational. Status: **needs-owner**.

## 3. Block and unblock semantics, as the code behaves

Verified by reading the code (not by running production). Block lookup failure **fails closed** for new interactions and never strands an
existing seat.

| Interaction | Behaviour when blocked (either direction) | Code |
|---|---|---|
| Friend request (route or direct insert) | Refused, 403 with neutral message; the direct client insert is also refused by the database trigger | `server/src/social/socialFriends.ts:12-24`; `supabase/migrations/2026-10-12_user_reports_and_blocks.sql` (`friends_refuse_blocked_pair`) |
| Existing friendship / pending request | Deleted at the moment of the block | `server/src/moderation/blockStore.ts` (`createBlock`) |
| Invite / challenge to a game (`friend:invite`) | Not delivered; the inviter gets `recipient_unreachable` (same as offline); lookup failure gives `invite_unavailable` | `server/src/social/registerFriendInviteHandlers.ts:105-111` |
| Challenge button on the profile | Hidden (`canInteract={Boolean(user) && !blocked}`) for the blocker | `client/src/social/PublicProfileScreen.tsx:97-100` |
| Direct messages | **No DM exists.** There is no free-text channel at all: match chat was removed and only preset emotes remain | `server/src/multiplayer/registerRoomEmoteHandlers.ts:55-62` |
| Emotes in a **tournament** room | Filtered between blocked pairs (tournaments are off in the iOS build) | `registerRoomEmoteHandlers.ts:68-76` |
| Quick Match | Never paired (block list read at `queue:join`; lookup failure refuses the join) | `server/src/matchmaking/index.ts:190-222`, `pairing.ts:26-27,54` |
| New seat in a private room | "Room not found." | `server/src/moderation/privateRoomSeatBlocks.ts:25-37` |
| Reclaiming a seat already held | Allowed, no lookup | `blockStore.ts` (`blockStatus` doc comment) |
| Global activity feed (signed in) | Blocked players' items hidden for the blocker, client-side; shows the error/retry state if the block list cannot load | `client/src/social/ActivityFeedPanel.tsx:208-237` |
| **Leaderboards** | **Not filtered.** Blocked players still appear on public leaderboards for the blocker | no block reference in any leaderboard code (grep of `client/src` for `blockedUserIds` finds only the feed and profile). Neither the Terms text (`client/src/legal/legalContent.mjs:270`) nor the review notes promise leaderboard hiding. Gap G4: only a decision, not a defect |
| **Profile visibility** | The blocked player's profile is still viewable by the blocker (needed so Unblock is reachable). Add-friend and Challenge are hidden. The blocked player is never told | `PublicProfileScreen.tsx:97-113`; list endpoint returns only the caller's own blocks (`routes.ts:90-99`) |
| Unblock | Removes the block only; the friendship is not restored; new requests, invites, matching work again | `blockStore.ts` (`deleteBlock`) |
| Reports | Cannot be filed against yourself (400), at most 20 per rolling 24 hours (429), one row per reporter, target and category. An unknown target id is answered as success (`MODERATION_NEUTRAL_UNKNOWN_TARGET`, default on) | `routes.ts:45-88`; `moderationPolicy.ts` |

## 4. Report flow, end to end

| Stage | What happens | Where | Status |
|---|---|---|---|
| File | Player taps Report (profile, or reactions menu in a live match), picks one of four fixed reasons; no text | `PlayerSafetyActions.tsx`; `LiveMatchScreen.tsx:845` | ready |
| Land | One row in `public.user_reports` (columns `id, reporter_user_id, reported_user_id, category, source, created_at`). No free text, no email, no status column. Service role only: no client can read it | `supabase/migrations/2026-10-12_user_reports_and_blocks.sql` | ready |
| Notify | One Sentry message per report: "[moderation] new player report", tags `moderation_alert=new_report` and the category; first per category, then at most one per category every 10 minutes (the rest are held back by design) | `server/src/moderation/reportAlert.ts` | ready in code. The Sentry email rule is **needs-owner** (`docs/ops/moderation-rollout/README.md`, steps 1 to 8; `docs/LAUNCH_V1.md:28` records it as an owner step) |
| Read | You read open reports in the SQL editor, oldest first (statement in section 4a, needs the handled-status migration; before it is applied use the old daily read: `select id, created_at, category, source, reporter_user_id, reported_user_id from public.user_reports where created_at > now() - interval '1 day' order by created_at desc limit 100;`). Look up the player with `select username from public.profiles where id = '<reported_user_id>' limit 1;` | `docs/ops/moderation-rollout/README.md` "Daily: read new reports" | needs-owner (no admin view by ruling; G1 closed as manual) |
| Act | The only tools today are manual: contact the player, or remove the account in the Supabase dashboard (Authentication, Users). There is no in-app suspend, ban or username-removal action in the server code | none | manual by ruling; handled marks per section 4a (G2 closed once the migration is applied) |
| Respond | Reporter sees a confirmation only; nobody is told what action was taken | `legalContent.mjs:270,420` | ready |

**Response-time promise (quoted).** `client/src/legal/legalContent.mjs:270` (Terms, conduct): "We review every report and aim to act on it within 24 hours. You will see a confirmation that your report was sent, but we do not tell you what action we took against another player, and we cannot promise a particular outcome." Same sentence at `:420` (Support, Reporting and blocking). Locked by `client/src/legal/termsModeration.test.ts:13-15,35-37`.

**Is it operationalised?** Partly. The alert exists in code; nothing in the repo schedules a daily read, defines who covers when you are away, or records handling. **needs-owner:** decide who reads reports and when (a recurring calendar item is enough), and set the Sentry email rule. `docs/LAUNCH_V1.md:120` already names this owner follow-up.

## 4a. Handled status: the owner statements (need the migration `2026-12-23_user_reports_handled_status.sql`)

Status: the migration is **applied** (owner-reported and owner-verified 2026-12-23, `columns_present` = 2; not independently verified); these statements need its columns. Run in the Supabase SQL editor, one statement per paste. No handle or id is ever written into the repo. Full apply steps:
`docs/ops/reports-handled-status-owner-steps.md`.

**Open reports, oldest first (daily):**
```sql
select r.id, r.created_at, now() - r.created_at as age,
       (now() - r.created_at) > interval '24 hours' as overdue,
       r.category, r.source, pr.username as reported_username
from public.user_reports r
left join public.profiles pr on pr.id = r.reported_user_id
where r.status = 'open'
order by r.created_at asc
limit 50;
```

**Mark one report handled** (`actioned` if you did something, `no_action` if not; one row back means it worked, zero rows means it was already handled):
```sql
update public.user_reports
   set status = 'actioned',   -- or 'no_action'
       handled_at = now()
 where id = '<report id from the list above>'
   and status = 'open'
returning id, status, handled_at;
```

**Measure the 24-hour aim** (one row of counts; use the same apply timestamp literal as the backlog statement):
```sql
select count(*)                                                                                       as reports,
       count(*) filter (where status <> 'open' and handled_at - created_at <= interval '24 hours')   as handled_within_24h,
       count(*) filter (where status <> 'open' and handled_at - created_at >  interval '24 hours')   as handled_late,
       count(*) filter (where status = 'open'  and now() - created_at >  interval '24 hours')        as open_overdue,
       count(*) filter (where status = 'open'  and now() - created_at <= interval '24 hours')        as open_in_window,
       max(case when status = 'open' then now() - created_at end)                                    as oldest_open_age
from public.user_reports
where created_at >= now() - interval '30 days'
  and created_at >= '<migration apply time>'
  and (handled_at is null or handled_at >= created_at);
```
The aim is being kept when `handled_late` and `open_overdue` are both 0.

**One-time backlog statement (owner ruling: the backlog is stamped reviewed).** Run it ONCE, right after the migration, NOT inside the
migration. It records that you reviewed every report that existed at the moment of the migration. Use the apply time you noted in step 3
of the owner steps, written with an explicit offset, for example `'2026-12-23 18:30:00+00'`. Reports filed after that time stay open.
```sql
update public.user_reports
   set status = 'no_action', handled_at = now()
 where status = 'open'
   and created_at < '<migration apply time>'
returning id;
```
Expect one row per existing report. Reports handled this way are excluded from the measurement by the `created_at >= '<migration apply time>'` filter (the same timestamp literal).

## 5. Support mailbox delivery test

The published support address is the `VITE_LEGAL_SUPPORT_EMAIL` value shown on `/privacy`, `/terms` and `/support`
(`docs/ops/ios-legal-values-pack.md` row `VITE_LEGAL_SUPPORT_EMAIL`). Delivery is **unverified**
(`docs/ops/ios-legal-values-pack.md:85`; `docs/DEVICE_PASS.md` row 16). The Terms and the report flow tell players to use it.

| Step | Do | Expected | Status |
|---|---|---|---|
| S1 | From a personal mail account that is not the account the mailbox forwards to, write to the published support address with the subject "Delivery test" and today's date | The message arrives in the inbox that owns the mailbox within a few minutes (check Spam too) | needs-owner |
| S2 | Reply from that mailbox | The reply arrives at the personal account; note the From address shown (a forwarding setup shows your personal address unless "send as" is configured; `support-and-smtp-runbook.md` section 1) | needs-owner |
| S3 | Check whether an auto-reply exists | None is configured in the repo. If you want an acknowledgement, set it in the mail provider; otherwise note "manual only" | needs-owner |
| S4 | Duplicate DMARC record: confirm only **one** DMARC TXT record remains at Namecheap (`docs/DEVICE_PASS.md` row 16; `docs/OWNER_ACTIONS.md` row 7) | One record | needs-owner |
| S5 | Who reads it and how often, during review (Apple may email the support address) | Written in your calendar | needs-owner |

## 6. App Review demo-account checklist

Plan and decision: `docs/ops/app-store-candidate/app-review-notes.md` section 2 and `docs/ops/app-store-readiness.md` decision 3 (keep
account B signed in on a second device during review; no code change).

| # | Item | Detail | Status |
|---|---|---|---|
| R1 | Reviewer account **A** | Handle `review_demo_a` (check free). Created in the production app through the UI, an inbox you control. Given to App Review | needs-owner |
| R2 | Reviewer account **B** | Handle `review_demo_b`. **Never given out.** Signed in on a second device (or website in a private window) for the whole review window, so the reviewer can invite it (A and B are friends) or share a room code | needs-owner |
| R3 | Throw-away account **C** | Created by you to test **Delete account** without destroying A (reviewers press it) | needs-owner |
| R4 | App Store Connect, version page, **App Review Information**: field names only | **Sign-in required**; **User name**; **Password**; **Contact first name**, **Contact last name**, **Contact phone number**, **Contact email**; **Notes**; **Attachment** (none). Type the values into App Store Connect only. The Notes text to paste is in `../app-store-connect-final-drafts.md` section 5 | needs-owner |
| R5 | Account deletion path (for the Notes and for your own test) | Settings, the "Irreversible / Delete account" section, tap Delete account, type the username, confirm (`client/src/screens/SettingsScreen.tsx:257-310`; the username match is case-insensitive). Server: `DELETE /api/account` checks the typed username again, anonymises old match logs, then deletes the auth user (`server/src/account/routes.ts:84-120`); reports, blocks and friends cascade with it. First production run is unverified; do it with account C | ready in code; run is needs-owner |
| R6 | Pre-warm A | Fresh install on a real iPhone, sign in as A, dismiss anything shown on first launch, confirm you land on **Home**. Play a Fritz game, Daily Fritz game 1 and one Puzzle Rush run so Home, Social and the rating screens are not empty. To seed a **rating** on A, finish a rated game (rating only moves in a rated multiplayer match: play A against B once); if that is more than you want, the single-player screens still read as populated. Note the in-code welcome flag `hasSeenWelcome` has no UI consumer (`client/src/auth/useAppSessionUi.ts:51`), so there should be no first-run modal; confirm on the device | needs-owner |
| R7 | Pre-warm B | Sign in on the second device, finish its first-run the same way, leave it on Home with the screen kept awake and charging | needs-owner |
| R8 | Server awake | `/healthz` returns 200 in under 2 seconds (the check is in `app-review-notes.md` section 3); keep the `/ping` monitor or an always-on instance during review | needs-owner (`docs/OWNER_ACTIONS.md` rows 3 and 4) |
| R9 | A and B must not have been used for the moderation check | If they were: unblock, then delete the test reports (the counts in section 1 must match) | needs-owner |
| R10 | Between review rounds, reset | A: not blocked, not reported, not friends with anyone you will block; sign in again on a fresh install and re-check Home. B: still signed in and online. Account C: recreate if the reviewer deleted a demo account. Update the password in App Store Connect only if you changed it. Re-test sign-in the day before submitting and on submission day. Do not delete or edit A while the app is "In Review" | needs-owner |
| R11 | Support mailbox | Section 5 passed | needs-owner |

Check for blocks and reports against A and B at any time (shape: zero rows is correct):
```sql
select 'block' as kind, b.created_at, pa.username as actor, pb.username as other
from public.user_blocks b
join public.profiles pa on pa.id = b.blocker_user_id
join public.profiles pb on pb.id = b.blocked_user_id
where pa.username in ('<review A>', '<review B>') or pb.username in ('<review A>', '<review B>')
union all
select 'report', r.created_at, pa.username, pb.username
from public.user_reports r
join public.profiles pa on pa.id = r.reporter_user_id
join public.profiles pb on pb.id = r.reported_user_id
where pa.username in ('<review A>', '<review B>') or pb.username in ('<review A>', '<review B>')
limit 20;
```
Expected: no rows before submission. Run as the dashboard role.

## 7. Gaps and statuses at a glance

| Area | Status |
|---|---|
| Moderation code (report, block, unblock, enforcement) | ready in code; production run **needs-owner** |
| Migrations applied and six grids true | needs-owner (section 0) |
| 14-item live check | needs-owner (never run; recorded none) |
| Sentry email rule for new reports | needs-owner |
| Daily report read and 24-hour aim | needs-owner (no schedule, no cover) |
| Support mailbox delivery, auto-reply, DMARC | needs-owner |
| Reviewer accounts A, B, C and App Store Connect fields | needs-owner |
| Account deletion run on production | needs-owner |

Code gaps found (none is a P0 by itself; if you want any fixed, say so and it is classed under the launch triage rule):

- **G1, needs-code: no moderation admin view or action tool.** Reports can only be read as raw rows in the SQL editor, and acting means
  contacting the player or deleting the account in the Supabase dashboard. There is no endpoint that lists reports (by design:
  `routes.ts:35-37`) and no suspend, ban or "remove username" function in `server/src`.
- **G2, closed (migration applied, owner-verified 2026-12-23): `user_reports` now has handled/resolved columns.** `supabase/migrations/2026-12-23_user_reports_handled_status.sql`
  adds `status` and `handled_at`; steps in `docs/ops/reports-handled-status-owner-steps.md`. The "act within 24 hours" aim is measurable with section 4a.
- **G3, needs-code: reports about an account vanish when that account is deleted** (`reported_user_id ... on delete cascade`). An offender
  who deletes their account removes the evidence. Read reports daily so nothing is lost before you act.
- **G4, decision, not a defect: leaderboards and profile pages do not hide a blocked player** (section 3). The Terms promise only the
  feed, friend requests, invites and matches.
- **G5, needs-code (minor): the activity-feed block filter is client-side.** The shared feed data still carries the blocked player's items.
- **G6, observation: in-match Report appears only against a real signed-in opponent** (`reportableOpponent.ts`), so item 14 cannot be run
  against Fritz.

## 8. Cleanup

1. A unblocks B if still blocked; remove any friendship (section 3 shows unblock does not restore it).
2. Delete each test account in the app: Settings, Delete account, type the username, confirm (this is also the first production test of
   account deletion; row R5).
3. Confirm signing in with each email now fails.
4. Run the count query from section 1: `reports` and `blocks` are the numbers you wrote down. If higher, tell engineering; do not delete rows by
   hand without a decision (the cascade is meant to remove them: `verify.sql` V7).
5. Record: run date, build, tester, and PASS/FAIL for items 1 to 14 in the table in `production-test-accounts.md` (local note only; never
   the accounts).

## 9. Owner decisions (resolved)

1. **Who reads reports and when:** the owner reads `user_reports` daily (owner-reported). The Sentry email rule remains an owner step.
2. **Handled columns and admin view:** the handled-status migration is applied (owner-verified 2026-12-23, owner-reported). Handling is
   currently a manual routine in the SQL editor (owner-reported); an admin view is not part of this runbook (G1).
3. **Leaderboards:** rows on the Daily Fritz and Puzzle Rush leaderboards do not link to profiles, so Report and Block are not one tap away
   there. Adding profile links is a post-launch decision made by the owner on 2026-12-24. Hiding blocked players from leaderboards stays as
   the Terms describe (G4).
