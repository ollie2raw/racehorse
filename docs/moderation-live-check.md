# Moderation live check (launch gate, App Review Guideline 1.2)

Tier A. Prepared 2026-12-28. This page covers the launch-gate row "moderation live check": the App Store UGC answer is "usernames only,
with report, block and filter" (`docs/LAUNCH_V1.md` R3, R10, O7). It has two halves: an automated, signed-out check that anyone can
dispatch, and the signed-in steps only the owner can do. Nothing here has been run against production: every result cell below is blank.

The long form of the owner steps (the 14-item list, SQL grids, block semantics, evidence to capture) already exists in
`docs/ops/moderation-live-check.md` and `docs/ops/moderation-verification-pack.md`. This page does not replace them: it adds the
automated half and a single results table.

## 1. The automated check

Workflow `Live moderation surface check` (`.github/workflows/moderation-live-check.yml`, script
`client/tooling/moderation-live-check/moderationLiveCheck.mjs`). `workflow_dispatch` only: no schedule, not part of CI Gate.

Dispatch (read-only against the public site; the owner or the coordinator runs it, not the author lane):

    gh workflow run "Live moderation surface check" --repo ollie2raw/racehorse --ref main

Optional input `base_url` (default `https://playracehorse.com`). Read the result in the job summary. The workflow exists on `main`
only after this PR merges; before that, dispatch it with `--ref ci/moderation-live-check`.

What it does, from the GitHub runner, as a signed-out visitor: GET requests for the site and its scripts, and headless Chromium
opening `/terms`, `/support`, `/privacy` and the sign-up form. It never signs in, never types into or submits a form, never sends a
report, uses no credentials or secrets and writes nothing.

| Area | What a PASS proves | What it does NOT prove |
|---|---|---|
| Bundle: report, block, username filter | The deployed scripts contain the report prompt, reasons and confirmation, the block confirmation and toasts, and the username policy messages | That the buttons render, that the calls succeed, that the server accepts them |
| Legal pages | `/terms`, `/support`, `/privacy` render signed out and carry the no-tolerance sentence, the 24-hour aim, the Reporting and blocking section, and the reports-and-blocks disclosure | That anyone reads the mailbox or acts within 24 hours |
| Contact consistency | The same support address appears on the three pages and is not a build placeholder | That mail is delivered (pack section 5) |
| Sign-up surface | The form has a username field and names the Terms and Privacy Policy | That the filter rejects anything: that needs a submit |
| Needs sign-in | Listed as UNREACHABLE, never attempted | Everything in section 2 below |

Result meaning: FAIL fails the run (exit 1). UNREACHABLE never fails it. A green run is evidence for the shipped client and the
public wording only; the gate is still open until section 2 is filled in.

## 2. What the owner does by hand (signed-in test accounts)

Use two throwaway accounts, A and B, made through the app (`docs/ops/moderation-verification-pack.md` section 1). Never use an App
Review account, and never put a password, email address, user id, token or screenshot in the repo or a PR. Write down the date, the
build (website or TestFlight number) and the tester before starting.

| # | Step | Expected | Result (PASS / FAIL) | Date | Notes |
|---|---|---|---|---|---|
| 1 | As A, open B's profile | Report and Block are shown; on your own profile they are hidden | | | |
| 2 | Tap Report | Four reasons (inappropriate username, harassment / abusive behavior, cheating, other), no text box | | | |
| 3 | Choose Harassment | Toast "Report sent. Thanks for letting us know." | | | |
| 4 | Read the report in `user_reports` (read-only `select`, pack section 2 and `docs/ops/moderation-live-check.md` section 3) | One new row within a minute: reported user B, category harassment, source profile; the Sentry message arrived | | | |
| 5 | Tap Block, then confirm | Confirmation text, then "B is blocked." and the button reads Unblock | | | |
| 6 | As B, send A a friend request | Refused | | | |
| 7 | As B, try to join A's private room by code | "Room not found." | | | |
| 8 | As A, tap Unblock | "B is unblocked." and Block is shown again | | | |
| 9 | Start a live match between A and B, open the reactions menu | The link "Report <username>" is shown for a real opponent; no text field exists in the menu | | | |
| 10 | Filter: on the sign-up form of a fresh test account try `adminqa1` | "That username is reserved. Try another one." | | | |
| 11 | Filter: try `shitake_fan` (a mushroom containing a listed term; shows the substring rule) | "That username isn't allowed. Try another one." | | | |
| 12 | Filter: try `ab`, then `qa_filter_ok` | The syntax message, then the account is created (control) | | | |
| 13 | Open `/support`, `/privacy`, `/terms` on the site and the in-app legal pages | Same support address on all three; the Terms state no tolerance for objectionable content; the 24-hour aim is on Terms and Support | | | |
| 14 | Send a test mail to the support address and get a reply (pack section 5) | Arrives and is answered | | | |

Then clean up the test accounts and reports (pack section 8). Do not run any write against the reports table during the check.

## 3. Summary table (fill in)

| Part | Run by | Date | Build or commit | Result | Evidence location (outside the repo) |
|---|---|---|---|---|---|
| Automated signed-out check | owner or coordinator (dispatch) | | | | job summary link |
| Owner steps 1 to 14 | owner | | | | |
| Mailbox and 24-hour reader (O6, E4) | owner | | | | |

If any row fails, do not submit to Apple. Class the failure under the launch triage rule (`docs/LAUNCH_V1.md` section 6) and add a
confirmed blocker to section 2 of that file with its reproduction.

## 4. Not verified by the author of this page

Everything on production, any physical device, the live pages, the Sentry rule, the mailbox, App Store Connect fields, and whether
the moderation migrations are applied. The workflow was not dispatched on GitHub by the author.
