# App Review demo accounts (the notes text has moved)

**Do not paste review notes from this page.** The one source is [app-store-connect-final-drafts.md](../app-store-connect-final-drafts.md):
section 5 (notes), section 8 (fields), section 9 (what to do first). Reviewer multiplayer is the **private lobby only** (owner ruling 2026-12-24).
This page keeps the demo-account handles and the "what must be running" table that other docs point to.

## 2. Demo-account plan

The reviewer has one device, and multiplayer needs two people. The reviewer uses a private lobby, not Quick Match: there is no bot back-fill (searched
`server/src/multiplayer` and `server/src/rooms` on 2026-12-20: none), so a reviewer alone finds nobody. Everything else in the app
works with one account. Plan:

| Account | Handle (suggested; check free at sign-up) | Used for |
|---|---|---|
| A (given to App Review) | `review_demo_a` | Every single-player screen, Daily Fritz, Puzzle Rush, Learn, Social, Settings, report/block |
| B (never given out) | `review_demo_b` | The owner keeps it signed in on a second device (or the website in a private window) during review, so the reviewer can invite it or share a room code. **A and B must be friends** |
| C (throw-away, **not** given out) | created by the owner | To test Delete account without destroying A (reviewers do press it) |

Rules for the accounts:

1. Create them in the production app (email and password, 13+), with inboxes the owner controls (`review@…` aliases on the
   domain once the mailbox exists: [zoho-mailbox-guide.md](zoho-mailbox-guide.md)). Never a personal address, never a stranger's.
2. Play a few games on A first (a Fritz game, Daily Fritz game 1, one Puzzle Rush run) so Home, Social and rating screens are not empty.
   An empty profile reads as broken.
3. A and B must **not** be the accounts used for the moderation check ([production-test-accounts.md](production-test-accounts.md)); a
   blocked or reported demo account breaks the reviewer's flow. If they were reused, unblock and delete test reports first.
4. Re-test sign-in for A on a **fresh install** the day before submitting, and again on submission day. Reset the password only if
   needed, and update App Store Connect when you do.
5. Do not delete or change A while the app is "In Review".

## 3. What must be running while the app is in review

| Dependency | Why | How to confirm (no credentials needed) |
|---|---|---|
| Game server (Render) awake | Every signed-in screen, Daily Fritz, multiplayer. **A sleeping free-tier server answers in 30-60 s**; a reviewer will read that as a hang (Guideline 2.1) | `curl -s -o /dev/null -w '%{http_code} %{time_total}s\n' <server URL>/healthz` returns 200 in under 2 s; keep the `/ping` monitor on ([hosting-cost-plan.md](../hosting-cost-plan.md) B7) or run an always-on instance for the review window |
| Supabase project not paused | Sign-in and profile data | A sign-in from a fresh install succeeds |
| `https://playracehorse.com/privacy`, `/terms`, `/support` | Listed on the record; the app also reads them in-app | each returns 200 (all three did on 2026-12-20) |
| Support mailbox | Apple may email the support address | send a test from an outside address, reply arrives |
| Account B signed in on a second device | Multiplayer test | owner step, hours of the review window |
| Daily Fritz set for today | The hub needs the day's set | open Daily Fritz while signed in as A |

## 4. Notes block to paste

Moved: [final drafts section 5](../app-store-connect-final-drafts.md). The older block offered Quick Match to the reviewer and was removed.

## 5. Claims in the notes

Moved: [final drafts section 5](../app-store-connect-final-drafts.md), "Claims to confirm before pasting". Earlier versions of this page are in git history.
