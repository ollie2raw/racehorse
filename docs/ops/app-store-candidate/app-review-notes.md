# App Review notes and demo-account plan (iOS 1.0)

Paste-ready for App Store Connect, version page, **App Review Information**. Written 2026-12-20. No password, phone number or personal
email is recorded here: the owner types those into App Store Connect only. Nothing was submitted.

## 1. Fields

| Field | Value |
|---|---|
| Sign-in required | Yes |
| Demo account (user name) | `<review account A: email>` (plan in §2) |
| Demo account (password) | `<typed in App Store Connect only>` |
| Contact first / last name, phone, email | `<owner>`; use a phone that is answered during US business hours |
| Notes | the block in §3 (length is checked in §6; the field allows 4000) |
| Attachment | none needed |

## 2. Demo-account plan

The reviewer has one device, and multiplayer needs two people. There is no bot back-fill in Quick Match (searched
`server/src/multiplayer` and `server/src/rooms` on 2026-12-20: none), so a reviewer alone can search forever. Everything else in the app
works with one account. Plan:

| Account | Handle (suggested; check free at sign-up) | Used for |
|---|---|---|
| A (given to App Review) | `racehorse_review` | Every single-player screen, Daily Fritz, Puzzle Rush, Learn, Social, Settings, report/block |
| B (never given out) | `racehorse_review_b` | The owner keeps it signed in on a second device (or the website in a private window) during review, so the reviewer can reach it by room code or Quick Match |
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

```
Racehorse Dominoes is a strategy dominoes game. iPhone, landscape only, internet required. Sign-in is email and password only (no third-party sign-in), so Sign in with Apple does not apply.

SIGN IN
Use the demo account in the fields above. If the first screen after launch takes a few seconds, the game server is waking up; please wait up to one minute once.

WHAT TO TRY (one device is enough)
1. Home: Daily Fritz and Daily Puzzles cards.
2. Single Player > Play vs Fritz: pick a difficulty, play a game against the engine. Single Player > Ghost Mode.
3. Daily Fritz: best-of-three set against Fritz; leaderboard.
4. Daily Puzzles opens Puzzle Rush: solve dominoes puzzles against the clock.
5. Learn: Guided Match (a coached game), How to Play, The Lab (practice drills).
6. Social: activity feed, friends, leaderboards, a player profile.

MULTIPLAYER (needs two people)
Quick Match and private rooms need a second player. We will keep a second account (racehorse_review_b) signed in during review. Multiplayer > Private > create a room and send the code, or use Quick Match while it is online. If you would rather not, everything above works alone.

USER SAFETY (Guideline 1.2)
There is no free-text chat; players communicate only with preset emotes. Report and Block are on every other player's profile (Social > a player); during a live match a player can be reported. Reports use four fixed reasons and contain no typed text.

ACCOUNT DELETION (Guideline 5.1.1(v))
Settings > Delete account, then type the username to confirm. Please use a new account for this; the demo account is needed for the review.

NOT IN THIS VERSION
Tournaments, guest play and spectating are switched off and have no entry point. The app has no in-app purchases and no ads and asks for no device permissions.

PRIVACY
Policy: https://playracehorse.com/privacy. App Privacy answers match the privacy manifest in the build.
```

## 5. Claims in the notes, checked

| Claim | Evidence |
|---|---|
| Landscape only, iPhone only | `Info.plist` orientations; `TARGETED_DEVICE_FAMILY = 1` |
| Email and password only | audit: "no third-party or social login exists in the code"; `apple-handoff.md` §4 |
| No permissions requested | `Info.plist` has no `NS*UsageDescription` keys (apple-handoff §2) |
| Block and report from a profile; report (no block) in a match; four fixed reasons, no text | `PlayerSafetyActions.tsx` (profile only), `RoomReactions` `onReport`; `moderationTypes.ts`; production-test-accounts checks 2, 3, 14 |
| Delete account path and typed confirmation | `SettingsScreen.tsx` (Delete account); apple-handoff §4 "immediate, typed-username confirmation" |
| Tournaments, guest play, spectating off | `.env.ios.example`: `VITE_ENABLE_TOURNAMENTS=false`, `VITE_ENABLE_GUEST_PLAY=false`; spectator refused by `iosReleaseGuard` |
| No IAP, no ads | no StoreKit or ad library in `client/package.json` / `Package.swift` |
| Daily Puzzles opens Puzzle Rush | native-surface-audit row `puzzleRush` ("Home 'Daily Puzzles' card") |

**Not proven:** none of these paths has been walked signed in on a physical iPhone or in the iOS build
(`docs/LAUNCH_STATUS.md`: the simulator cannot send taps). The 14-item live moderation check has no recorded run. Do both before
submitting, or the notes make promises nobody has seen kept.

## 6. Length check

The notes block above is 1,907 characters (limit 4000), measured 2026-12-20 from the repo root with:

```sh
awk '/^```/{n++; next} n==1' docs/ops/app-store-candidate/app-review-notes.md | wc -c
```
