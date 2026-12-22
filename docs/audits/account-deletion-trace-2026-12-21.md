# Account deletion: end-to-end trace (read-only, 2026-12-21)

Question: when a player deletes their account in the app, what happens, does the in-app path exist and work as Apple expects (App Store Review Guideline 5.1.1(v)),
and what are the gaps. Method: reading the code in this repo and the existing tests. **Nothing was run against production, and nothing was fixed.**

## The path
1. **Where the player finds it.** Settings (in the global navigation, `GlobalNav.tsx`), section "Delete account" (`client/src/screens/SettingsScreen.tsx:257`). The section warns "This erases your profile, your handle, your friends, and your rating history. It cannot be undone, and the handle becomes available for someone else to take." Tapping **Delete account** opens a field "Type your username (...) to confirm"; the red **Delete my account** button stays disabled until the typed text equals the username (case-insensitive); **Cancel** backs out.
2. **Client call.** `client/src/auth/deleteAccount.ts`: `DELETE /api/account` with the typed text. Anything other than an explicit `ok: true` is shown as an error and the player stays signed in (so they can retry).
3. **Server.** `server/src/account/routes.ts`: requires a signed-in session; looks up the profile; checks the typed text again against the username (400 "Type your username exactly to confirm deletion." if wrong); then calls the Supabase admin API to delete the **auth user** (not just the profile). It is rate limited (`accountDeleteLimit`, `server/src/index.ts:482`). Test: `server/src/account/deleteAccountRoute.test.ts`.
4. **Database.** Every table that belongs to a player hangs off `auth.users` with `ON DELETE CASCADE`, so deleting the auth user erases: sign-in (email and password), profile and username, friends, game history and ratings (`ranked_games.player_id`), Daily Fritz and Puzzle Rush runs, ghost profiles, and (moderation) reports filed, reports about the player and blocks in both directions. A CI check (`checkCascadeDeleteCompleteness`, weekly "Security posture" workflow) fails if a new non-cascading foreign key appears that is not on the written exceptions list (`supabase/cascade-delete-allowlist.json`).
5. **After success.** The app signs the player out and shows the Home screen with the sign-in prompt (`App.tsx` `handleDeleteAccount`, then `handleSignOut`: clears multiplayer and recovery state, ends the session, resets analytics on the device).

## Does it exist and work as Apple expects?
| Apple expectation (5.1.1(v)) | Finding |
|---|---|
| Account creation in the app implies deletion offered in the app | **Yes.** Accounts are created in the app (email and password); deletion is in the same app: Settings, Delete account. Guest play is off in the iOS build. |
| Easy to find | Yes: one tap from the main navigation into Settings; clearly labelled "Irreversible / Delete account". Not tested on a device (see DEVICE_PASS flow 11). |
| Deletes the account and associated data, not just deactivates | **Yes** for data in our database: the auth user is deleted and everything cascades. Some data deliberately survives (below) and is disclosed. |
| No requirement to call, email or visit a website | Yes: fully in-app. |
| A confirmation step is allowed | Yes: typed username, checked on both client and server. |
| Sign in with Apple token revocation | Not applicable: the app has no Sign in with Apple (`docs/LAUNCH_V1.md:137`). If it is ever added, revocation must be added. |
| Works | The route has a server test, the UI path exists, but **it has never been run against production or on a phone**: it is the first thing on the owner's live check (flow 11, and the cleanup of the moderation check). Treat "works" as unproven until then. |

## What survives deletion (by design, and what the privacy text says)
- `ranked_games` rows where the deleted player was the **opponent** (a bare id with no foreign key), so the other player's rating history stays correct; the deleted player appears as an unknown player.
- `matches.winner_user_id` / `loser_user_id`, `fritz_challenges.opponent_user_id`, `daily_fritz_events.user_id`, `fritz_challenge_events.user_id`: set to null (the written exceptions list). The telemetry event rows lose their link to the person.
- Activity-feed entries in other players' feeds that already show the old username.
- **PostHog and Sentry records and provider logs are not removed by in-app deletion.** The privacy text says so (`legalContent.mjs`, "Deleting your account").

## Gaps (reported, not fixed)
1. **E2, `review_completion_jobs` (open, owner approval pending).** Its foreign key is `SET NULL` in production (owner's row-9a query, 2026-12-21). Deleting an account does succeed, but the player's review job rows (which carry the game being reviewed) stay behind with no owner, which contradicts the privacy text ("your game history ... removed") until `docs/ops/e2-owner-steps.md` is applied. The weekly security check flags exactly this table. Orphans from earlier deletions also stay until the owner decides (step 5 of that doc).
2. **PostHog person records are keyed by the account id and not deleted.** The client calls `identify(userId)` (`client/src/lib/analytics.ts`, `useAuth.ts:1053`); the delete route never calls PostHog. The privacy text discloses retention, which satisfies the letter of the policy, but Apple reviewers and privacy regulators can still ask for deletion of such records; a decision for the owner: accept the disclosure, or add a server-side PostHog deletion request (a code change; not made).
3. **The Settings text does not mention what survives** (opponent history, telemetry rows without a link, PostHog/Sentry); only the privacy page does. A one-line "see Privacy Policy for what is kept" in the section note would align them. Copy change, not made.
4. **After deleting, device-local data is not wiped.** Sign-out resets analytics and multiplayer state but nothing in `handleDeleteAccount` clears local storage keys such as the Daily Fritz local save and last-room code; they are keyed or harmless but remain on the phone until the app is removed. Not verified in detail.
5. **Deleting during a live match or while queued is not traced** (the socket stays connected until sign-out closes it; what the opponent sees was not checked).
6. **A failure of the admin delete** (for example a new non-cascading foreign key) returns "Unable to delete your account." and the player stays signed in; the weekly cascade check is the guard, and its last run flagged only E2's table.
7. **Never run in production.** The first real run is owner step 5.2 of the moderation live check; do it with a throw-away account (not the App Review demo account).

## Not verified
Anything on production or a real device; whether Apple's reviewers will accept the PostHog disclosure; the exact behaviour mid-match; that the live database has the same cascade rules as the repo (the owner's `V7`/block 5 grid in `docs/ops/moderation-rollout/owner-verification-kit.sql` proves the moderation tables only; the weekly workflow covers the rest).
