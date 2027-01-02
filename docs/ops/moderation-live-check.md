# Moderation live check, by App Review requirement (Guideline 1.2)

Written 2026-12-24. Tier A (docs only). Owner-run, on the live app, with throwaway test accounts. This page is the requirement-keyed
index and the parts the existing material lacks (surface list, filter test, contact consistency, evidence). It does not repeat the
step tables; it points at them:

- `docs/ops/moderation-verification-pack.md`: prerequisites (section 1), the 14-item check (section 2), block semantics (section 3),
  report flow (section 4), handled-status statements (section 4a), support mailbox test (section 5), cleanup (section 8).
- `docs/ops/moderation-rollout/owner-verification-kit.sql` and `owner-live-check-script.md`: the six schema grids.
- `docs/ops/app-store-candidate/production-test-accounts.md`: where to record PASS/FAIL.

Never put a password, email address, user id, token or screenshot in this repo or in a PR. Nothing here was run: every status below is
**not verified** until you run it and record the result.

## 0. Rules for the run

- Accounts: two throwaway accounts, A and B (and C for item 10), made through the app as in pack section 1 (P1 to P6). They are not
  the App Review accounts.
- Database: the Supabase SQL editor, production project, default dashboard role. Every statement in this page is a read-only `select`
  with a `limit`, except the one marked **OWNER-RUN WRITE** in section 3. One statement per paste.
- Write down before starting: date, build ("website" or TestFlight build number), tester, and the count query from pack section 1.

## 1. Requirement map

| 1.2 requirement | What the app does | Where you prove it | Status |
|---|---|---|---|
| Filter objectionable content | Username policy (reserved names, slurs, profanity) enforced by a database trigger, mirrored in the client. No free text between players | Section 4 | not verified |
| Report mechanism | Report on a player profile and in a live match; four fixed reasons; no typed text | Section 2 and pack items 1 to 3a, 14 | not verified |
| Block mechanism | Block on a profile; takes effect on friends, invites, Quick Match, private rooms, activity feed | Pack items 4 to 12 | not verified |
| Timely response (24 hours) | One Sentry message per report; owner reads `user_reports` daily | Section 3 | not verified; no named reader or schedule yet |
| Published contact | Support email on `/support`, `/privacy`, `/terms` | Section 5 | not verified (mailbox delivery) |

## 2. Player-visible surfaces and how to report from each

Enumerated from the code at the base commit of this PR. The only text one player authors and another sees is the **username**.
There is no chat, no direct message, no bio, no avatar upload and no room name; reactions are six preset emotes. Tournaments, guest play
and spectating are off in the iOS build.

| Surface where another player's username appears | Report path | Check on the run |
|---|---|---|
| Public profile (`/players/<name>`) | Report and Block on the profile (hidden on your own) | Pack items 1 to 3a, 13 |
| Find Players (Friends screen), activity feed, Social leaderboard (there is no search field) | Each opens the profile, where Report and Block are | A opens B's profile from each of the four entry points; record that Report and Block are reachable |
| Live match | Reactions menu (Open reactions), the link "Report <username>" (real signed-in opponents only; not Fritz, guests or bots) | Pack item 14 |
| Daily Fritz leaderboard and Puzzle Rush leaderboard | Rows show a username and have no link to the profile. Report is reachable by finding the player through Social search | Record "no direct link" as observed; see owner decision 1 |
| Emotes (preset only) | Nothing typed can be sent; abuse is reported through the match Report | Confirm no text field exists in the reactions menu |

Evidence to capture for each row is listed in section 6.

## 3. Where reports land and how to act within 24 hours

Reports are rows in `public.user_reports` (reporter, reported, category, source, time). Only the service role and the dashboard can read
them. A Sentry message "[moderation] new player report" is sent for each new report, rate-limited per category
(`server/src/moderation/reportAlert.ts`). The email rule that turns it into mail is an owner step
(`docs/ops/moderation-rollout/README.md`).

**Read new reports:**

```sql
select r.id, r.created_at, now() - r.created_at as age,
       (now() - r.created_at) > interval '24 hours' as overdue,
       r.category, r.source, pr.username as reported_username
from public.user_reports r
left join public.profiles pr on pr.id = r.reported_user_id
order by r.created_at desc
limit 50;
```

Expected during the check: the report from pack item 3a appears within a minute, `reported_username` is account B, `category` is
`harassment`, `source` is `profile`. Note the Sentry message arrival time.

**Act.** The only tools today are manual: contact the player by their account email, or remove the account in the Supabase dashboard
(Authentication, Users). There is no in-app suspend or username-removal action. For the check, record which action you would take and
the elapsed time from the report to your reading it; the aim is under 24 hours.

**Review process.** The owner reads `user_reports` daily (owner-reported, 2026-12-24). Steps: [moderation-response-runbook.md](moderation-response-runbook.md).

**Mark handled (OWNER-RUN WRITE).** The handled-status migration is applied (owner-reported and owner-verified 2026-12-23,
`columns_present` = 2; not independently verified by engineering), so the "mark handled" and "measure the 24-hour aim" statements in
pack section 4a are usable and the aim is measurable from the database. The exact statements are in pack section 4a and
`docs/ops/reports-handled-status-owner-steps.md`. Do not run any write against the test reports during the check; they leave with the
test accounts at cleanup.

## 4. Objectionable-content filter, with a harmless test string

The filter runs where a username is set: sign-up and the username prompt (client message), and the database trigger on
`public.profiles` (rejects with `username_not_allowed`). You do not need to type anything offensive. On the sign-up form of a fresh
test account, try these, one at a time, and record the message shown:

| Try as username | Why it is a safe test | Expected |
|---|---|---|
| `adminqa1` | Starts with a reserved prefix; no offensive meaning | "That username is reserved. Try another one." |
| `officialtest` | Reserved prefix | Same |
| `shitake_fan` | A misspelled mushroom that contains a listed profanity term; shows the rule is substring-based | "That username isn't allowed. Try another one." |
| `ab` | Too short | The syntax message |
| `qa_filter_ok` (if free) | Control: must be accepted | Account created |

Then confirm there is no other free-text surface: reactions menu (six presets), friend search (only searches), report dialog (four
choices). Status: not verified. The lists live in `client/src/auth/usernamePolicy.ts`; a client test diffs them against the migration
(`usernamePolicy.test.ts`). Do not record the full word lists in any ticket or PR.

Also read-only in the database: the policy function exists (the schema grids in `owner-verification-kit.sql`, block 3, cover the
functions and triggers).

## 5. Published contact path matches the legal pages

The address is one configuration value (`VITE_LEGAL_SUPPORT_EMAIL`), used by `/support`, `/privacy` and `/terms`
(`client/src/legal/legalContent.mjs`), so the three pages cannot disagree in the build. Check on the live site and in the app:

| Check | Expected | Status |
|---|---|---|
| Open `/support`, `/privacy`, `/terms` on the website | The same address on all three | not verified |
| Open the same three pages inside the iOS build (the in-app legal pages; menu location not verified) | The same address, same effective date | not verified |
| `/support` "Reporting and blocking" and Terms "How to treat other players" | Both state that reports get a 24-hour aim, that you are not told the outcome, and the Terms state no tolerance for objectionable content | not verified on live (text locked by `client/src/legal/termsModeration.test.ts`) |
| The App Store Connect Support URL | `https://playracehorse.com/support` | not verified |
| App Privacy answer for user content | "Other User Content" declared, matching `app-privacy-answers.md` | not verified |
| Mailbox delivery and reply | Pack section 5, steps S1 to S5 | not verified |

Note for the owner: `/support` says there is no guaranteed reply time for ordinary questions and the 24-hour aim for player
reports. Apple's reviewer will read both; do not change one without the other.

## 6. Evidence to capture

Keep it all outside the repository (a folder in your password manager vault or a private drive folder named for this check).

1. Screenshots: the Report dialog (four choices, no text box), the confirmation, the Block confirm and the "is blocked" state, the
   refused friend request, "Room not found.", each filter rejection from section 4, and `/support`, `/privacy`, `/terms` on web and iOS.
2. SQL grids (screenshot or pasted text, handles only, never ids): the six schema grids, the report read from section 3, Q-REPORT, Q-BLOCK
   and Q-FRIEND from pack section 2, and the before and after count queries.
3. The Sentry message and, if set, the email, with arrival time.
4. The support-mailbox delivery test (headers not needed; a screenshot of arrival and of the reply).
5. A one-page note: date, build, tester, PASS/FAIL per pack item 1 to 14, per section 4 row, and per section 5 row.

Send engineering only "PASS/FAIL per item" and the failing item numbers.

## 7. After the run

Clean up per pack section 8. If any item fails, do not submit to Apple; the failing item is classed under the launch triage rule
(`docs/LAUNCH_V1.md` section 6) and, if confirmed, added to section 2 of that file with its reproduction.

## 8. Not verified by the author of this page

Anything on production, any physical device, the live pages, the Sentry rule, the support mailbox, App Store Connect fields, and
whether the migrations are applied. This page was written from the repository at the base commit of its PR.
