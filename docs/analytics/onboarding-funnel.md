# Onboarding funnel (analytics spec)

Status: built behind the build-time flag `VITE_ONBOARDING_FUNNEL` (default off, exactly `"true"` turns it on). Rollback is the flag off and a rebuild.
Built only on the existing PostHog integration (`client/src/lib/analytics.ts`). No new vendor, no session replay, no autocapture.
The owner builds the PostHog insights by hand from the definitions below; nothing here calls the PostHog API.

## Privacy posture

PostHog IP discard on, GeoIP transformation off, `autocapture: false`, session recording off (pinned in code). Events carry no user id, email,
username, display name, IP, free text, game contents, hand tiles or scores. Every event carries `platform` (web or ios) as a PostHog super
property already registered by `analytics.ts`, plus `app_version` (first 12 characters of the build commit, added by the helper).
The privacy policy text lives in `client/src/legal/legalContent.mjs` ("Product analytics (PostHog): named events such as a game being opened or
completed, the share button being tapped, and steps in a tournament, with details like the mode and date ... whether you are on the website or
the iOS app ... basic device information"). There is no consent banner in the app; analytics runs whenever a PostHog key is built in, and
posthog-js honours its own opt-out.

## Events the funnel reuses (already shipped, unchanged)

| Funnel step | Existing event | Notes |
| --- | --- | --- |
| App open | `session_start` | once per page load; first ever per person is "first load" |
| Game started | `game_opened` (`mode`) | "first" is computed in PostHog (first occurrence per person) |
| Game completed | `game_completed` (`mode`) | same |
| Daily Fritz started/completed | `game_opened` / `game_completed` with `mode = daily_fritz` | |

## New events (flag on only)

All de-duplicated per page session inside `trackFunnel`. Properties are the complete allow-list; anything else is dropped.

| Event | Properties | Fires |
| --- | --- | --- |
| `onb_how_to_play_started` | `step_count` (number), `app_version` | How to Play lesson mounted (`LearnHowToPlayRacehorse`) |
| `onb_how_to_play_completed` | `step_count`, `app_version` | the lesson reaches its final step |
| `onb_guided_match_tapped` | `app_version` | "Play Guided Match" tapped on the final step |
| `onb_signup_submitted` | `from_guest` (boolean), `app_version` | "Create account" submitted in the auth modal |
| `onb_signup_completed` | `from_guest`, `verification_pending` (boolean), `app_version` | the sign-up call returned without an error (before email verification if required) |

Meaning of the steps: `onb_how_to_play_completed` means the player reached the final step (the progress dots can jump ahead), not that every
step was read. De-duplication is per page load, so a retry or a revisit in the same load is not counted twice; across loads PostHog sees
repeats, so build funnels on unique persons (the default), which counts people, not attempts.

Not wired, on purpose: `welcome_shown` / `welcome_cta` (the WelcomeModal is parked, `WELCOME_MODAL_VISIBLE = false`, so there is nothing to
measure). `return_next_day` is computed in PostHog from `session_start`, never client-side.

## Insights to build by hand

1. Funnel "First run to first game": `session_start` (first time for the person) -> `onb_how_to_play_started` -> `onb_how_to_play_completed` -> `onb_guided_match_tapped` -> `game_opened` -> `game_completed`. Conversion window 7 days, ordered steps. Break down by `platform`.
2. Funnel "Daily Fritz first run": `session_start` -> `game_opened` (`mode = daily_fritz`) -> `game_completed` (`mode = daily_fritz`).
3. Funnel "Sign-up": `onb_signup_submitted` -> `onb_signup_completed`. Break down by `from_guest`.
4. Retention: first-time event `session_start`, returning event `session_start`, daily, 7 days (this is the second-day return).
5. Version check: any of the above broken down by `app_version`.

## Policy wording to ship BEFORE enabling the flag

Legal copy is an owner read, so `client/src/legal/legalContent.mjs` is not edited in this PR. Proposed replacement for the "Product analytics
(PostHog)" bullet's opening sentence:

> Product analytics (PostHog): named events such as a game being opened or completed, the share button being tapped, steps in a tournament, and steps in learning to play, starting the guided match and creating an account, with details like the mode and date and the app version.

Add a note beside it that the sign-up events record only that sign-up was submitted or completed, whether you were a guest, and whether
verification was pending, never your email, username or password. After the legal edit: check `GUEST_COLLECTION_BLOCKS`, and run
`legalReleaseGuard` and the prerender step.

## Owner decisions

1. Approve and apply the policy wording above before turning the flag on. Until then the flag stays off, and must not be on in a store build.
2. There is no consent control. If one is wanted (for example for the EU), it is a separate piece of work.
