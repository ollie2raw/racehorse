# Guest funnel for Daily Fritz and Puzzle Rush: design and prototype (2026-12-23)

Tier B (client only). Flag `VITE_GUEST_PLAY_FUNNEL`, **off by default**. No server, auth, rating, verifier, database or production data is touched.
Method: read from the code at `origin/main` (b8699e85). Nothing was run against production; "Not verified" at the end lists what was not tested.

## 1. The current guest journey (verified in code)

A guest here means a visitor with no session. (Anonymous Supabase sessions exist in code behind `VITE_ENABLE_GUEST_PLAY`, which is off and OUT of v1:
`docs/LAUNCH_V1.md` section 1, D4, and `docs/guest-play-design.md`.)

| Step | Screen | What the guest sees | Where |
|---|---|---|---|
| 1 | Home, signed out | Hero line, the permanent "New here? Play the guided match" entry (#706). Daily Fritz card button says "Sign in to play"; the Puzzle Rush card says "Sign in to play" and shows no status line | `client/src/screens/HomeScreen.tsx:297,343,452` |
| 2a | Daily Fritz hub | Date, "Best of 3", "Same for all", games 1 to 3 locked as set progression, one primary button "Sign in to play" that opens the auth modal, "View Leaderboard" | `client/src/dailyFritz/dailyFritzHubViewModel.ts:163-166`, `DailyFritzHubView.tsx` |
| 2b | Daily Fritz leaderboard | "Sign in to view the Daily Fritz leaderboard." with a Sign in button (it does not call the 401 endpoint) | `DailyFritzLeaderboardScreen.tsx:253,537` |
| 3a | Puzzle Rush hub | Rules line, stage preview, a personal best of a dash, streak 0, "Sign in to play" | `client/src/puzzleRush/PuzzleRushHubView.tsx` (`signedOut`), `PuzzleRushScreen.tsx:113` |
| 3b | Puzzle Rush start | Not reachable: the button opens sign-in. The server answers `/start` with 401 | `server/src/http/routes/puzzleRush.ts:89-91` |
| 4 | Daily Fritz start | Not reachable: every Daily route needs a user id; the deal is server-held and the verifier replays the transcript | `docs/guest-play-design.md` "How it works today" |

What a guest **can** do without an account: Play vs Fritz (any tier, 7 or 14 tiles), the guided match, Learn, private rooms (`docs/LAUNCH_V1.md` section 1).

**Dead ends today.**
1. The only action on both hubs is "Sign in to play". A visitor who has never played gets no taste of what they are signing in for, and no honest reason why an account is needed.
2. After a Play vs Fritz game, a signed-out visitor sees no mention of Daily Fritz or the leaderboard; the result card only invites a signed-in-as-guest player to "keep this game" (`BotPostGameCard.tsx`, `onSaveGuestGame`, which needs a real anonymous session).
3. After creating an account from a hub, the visitor stays where the modal opened (fine for the hubs), but from anywhere else the existing return path (#742, `auth/returnPath.ts`) only knows `/players/<name>` and cannot send them to a Daily hub.

## 2. What cannot be client-only (and so is not built)

* **A real guest Daily Fritz set.** The deal and the score are server authority. A local set would not be today's set, could not appear on the leaderboard and could not touch the streak.
* **A real guest Puzzle Rush run.** Puzzles come from `/start` (auth required); the client never holds the solution (types say so on purpose), so it cannot judge a solve. Bundling puzzles and answers would ship a scoring path the server does not verify, and adds bytes. **Not built; Tier C** (a sample-run endpoint, or anonymous sessions).
* **Saving a result for a guest, or merging it into an account later.** No session, no row. The copy therefore never says a practice game is saved.

## 3. Proposed funnel

Principle: show what is true, offer what exists, ask for an account only for account features (streak, leaderboard, a set the server verifies).

**Daily Fritz (signed out, flag on)**
1. Hub: the primary button stays "Sign in to play". Under it, a secondary "Try a practice game first" and one line: "Practice is a game against Fritz. It is not today's set and isn't linked to an account."
2. The button opens the existing Play vs Fritz setup (the same screen a guest can already reach). A local marker records that the practice game came from here.
3. After the game, the existing result card carries one invitation (existing `savePrompt` slot): "That was practice. It isn't linked to an account, so it won't count toward a streak or the leaderboard. Create an account to play today's Daily Fritz and keep your results." with "Create account".
4. Create account leaves the card for the setup screen (same order as the existing guest prompt), stores a return marker and opens the existing auth modal.
5. After a permanent account exists, the visitor goes to the Daily Fritz hub, once, only from the setup screen or the landing (an emailed confirmation link opens a new tab on the landing). Anywhere else the marker is discarded.

**Puzzle Rush (signed out, flag on)**
One honest line under the button, "Puzzle Rush runs are checked by the server, so playing needs an account. An account keeps your runs, streak and leaderboard place." No trial (see section 2).

**What the funnel never does:** no fake numbers (no player counts, no "today's average"), no urgency, no strength claim about Fritz on a Daily surface (the copy table is scanned by the same denylist as `dailyFritzCopy.noStrengthClaims.test.tsx`; the Daily hub file itself stays inside that scan), no claim that anything is saved.

### State machine (client)

```
hub_signed_out --tap Try--> practice_setup   [trial marker, 30 min]
practice_setup --play--> practice_result
practice_result --Create account--> auth_open [return marker = dailyFritz]
practice_result --Rematch / Home--> (marker stays until it expires or sign-in)
auth_open --permanent account--> return_applied (if on landing/setup) --> daily_hub
auth_open --dismissed--> practice_setup
any --anonymous session--> ignored (return marker kept for the real sign-in)
any --flag off--> nothing runs, nothing is read or written
```
Edge cases covered by tests: expired or tampered marker, unavailable storage, anonymous session, auth still loading, already on the target, signed-in player (never offered), a Journey trial, guided and authoring modes (no invitation).

### Copy table (single source: `client/src/guestFunnel/guestFunnelCopy.ts`)

| Key | Text |
|---|---|
| dailyTryButton | Try a practice game first |
| dailyTryNote | Practice is a game against Fritz. It is not today's set and isn't linked to an account. |
| inviteText | That was practice. It isn't linked to an account, so it won't count toward a streak or the leaderboard. Create an account to play today's Daily Fritz and keep your results. |
| inviteAction | Create account |
| rushNote | Puzzle Rush runs are checked by the server, so playing needs an account. An account keeps your runs, streak and leaderboard place. |

### Analytics (names only, existing PostHog wrapper `lib/analytics.ts`, property `surface`, no ids)
Built: `guest_funnel_try_tapped`, `guest_funnel_invite_tapped`, `guest_funnel_return_applied`.
Proposed, not built: `guest_funnel_hub_viewed`, `guest_funnel_practice_completed`, `guest_funnel_signed_up` (would join `return_applied` to the first Daily start).

## 4. Tier B (built) versus Tier C (not built)

| Built here (client only, behind the flag) | Not built; needs server, auth or a decision (Tier C) |
|---|---|
| Flag, registered in `.env.ios.example` as `false` | A real guest Daily Fritz set (server-verified, anonymous session, captcha, `profiles.is_guest` filter, SQL): `docs/guest-play-design.md` G1 to G4 |
| Practice entry and note on the Daily hub | A guest Puzzle Rush run (sample-run endpoint or anonymous session) |
| Honest invitation on the practice result card | Carrying a guest result into an account (upgrade in place or a merge rule) |
| Return to Daily Fritz after sign-up (separate marker, profile return path untouched) | Counting practice games anywhere (totals, streaks, ratings) |
| Rush hub explanatory line | Any leaderboard change; server-side funnel metrics |
| Copy table, analytics event names, tests | Privacy-policy changes (none needed: no new data is collected) |

## 5. App Review and guideline notes
* 5.1.1(v) / 5.1.1(ii): an account is required only for account-based features. The funnel makes that clearer, not stricter: a visitor can still play Play vs Fritz without an account, and now sees why Daily and Rush need one. It does not hide or weaken Delete account (unchanged; guests never see it).
* 2.3 accurate metadata: the funnel shows no feature the build lacks. It is off in the iOS build (`.env.ios.example`), so the submitted build is unchanged.
* No new data: two local markers, 30 minute expiry, no identifiers, no network call. The privacy policy text is unaffected (it is keyed to `VITE_ENABLE_GUEST_PLAY`, not this flag).
* 4.2 / completeness: nothing links to an unbuilt feature.

## 6. Risks and rollback
* **Hub geometry (phone, short landscape).** One extra 44px button plus a two-line note on the Daily hub. Checked with the hub containment and home-fit specs flag off (unchanged, they ship with the flag off) and a flag-on screenshot. If it crowds a size, drop the note (the button text is self-explanatory).
* **Misleading invitation** if a signed-out visitor plays unrelated practice games within 30 minutes: they see the same honest card; it is dismissible by playing on. Acceptable.
* **Return surprise:** a visitor who signs up from the setup screen lands on the Daily hub. Intended; it only fires from the funnel marker.
* **Bundle.** The flag is read once as a build-time constant (`GUEST_PLAY_FUNNEL_ON`), so a build without it drops the guarded code and all funnel copy (checked: no funnel string in `dist/assets`). Measured with the CI-equivalent build: total JS +1,079 B (3,589,146 to 3,590,225), mostly the optional props and branches in the hubs and result card; recorded in one labelled BASELINE commit.
* **Known behaviour.** The practice invitation shows on any signed-out Play vs Fritz result (not Journey, guided, authoring or unrated practice) within 30 minutes of tapping Try, until they sign in or the marker expires. A pending `/players/` return path (#742) takes precedence over the funnel return, so a visitor is never navigated twice.
* **Rollback:** unset `VITE_GUEST_PLAY_FUNNEL` and redeploy (the flag is a build-time constant, so a new build is what turns it off), or revert the PR. No data to clean up; two stale local markers expire by themselves.

## 7. Owner decisions
1. Turn the flag on for web (not iOS) after a phone walkthrough, or keep it prototype-only until after launch (recommended: after the device pass; this is P2 under `CLAUDE.md` launch triage).
2. Whether a Puzzle Rush sample run (Tier C) is worth a server endpoint, or the explanatory line is enough for 1.0.
3. Whether "Try a practice game first" should preselect Fritz's Daily format (7 tiles) or leave the tier choice to the visitor (built: visitor chooses, so no tier is implied for Daily).

## 8. Not verified
Real phone and iOS webview; the flag-on build in production; analytics delivery in PostHog; the VoiceOver reading order of the new button; an emailed-confirmation round trip with a real account (covered by unit tests only).
