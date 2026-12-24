# App Review: how a lone reviewer reaches multiplayer (second demo device plan)

Status: plan, written 2026-12-24 (Tier A, docs only). Owner ruling 2026-12-24: the reviewer reaches multiplayer through a **second demo
device signed in as a second test account**. No code change. Nothing was entered in App Store Connect, no account was created, no
build, simulator, server or database was touched to write this. Public file: no credentials, emails, usernames or account ids; every
such value below is a `<TOKEN>` the owner fills in privately.

Sources read in this change (repo at `21cc2dd2`): `docs/ops/app-store-readiness.md` (sections 4 and 5),
`docs/ops/app-store-candidate/app-review-notes.md`, `docs/ops/launch-gate-audit-2026-12-24.md`, `docs/LAUNCH_V1.md` section 2c,
`docs/quick-match-fritz-backfill-design.md` and `-implementation.md`, and the code named in each table.

Marking: **verified in code** = read in the file named at `21cc2dd2`. **not verified** = from memory, from a doc not re-checked, or never
run on a device. Anything about Apple's own rules is from memory: **not verified, confirm in App Store Connect and the current App
Store Review Guidelines**.

## 0. Findings that change the older notes

1. **There is still no bot back-fill in the ranked queue** (verified in code). `server/src/matchmaking/` refuses synthetic and `sim:`
   players (`forbiddenQueuePlayer.ts`, `queueService.ts` `synthetic_forbidden`); the matchmaker only pairs two humans
   (`pairing.ts` `findPairs`). `seatSyntheticBotInRoom` (`server/src/multiplayer/botSeating.ts`) exists but is used for scheduled
   tournament bots, not for Quick Match.
2. **A client-only "Play Fritz instead (unrated)" offer exists, but it is OFF in the iOS build.** `VITE_ENABLE_QUICKMATCH_FRITZ_OFFER=false`
   in `client/.env.ios.example`, gate `client/src/config/quickMatchFritzOffer.ts`. So in the build App Review sees, a lone Quick Match
   searcher gets no offer while searching; they get the timeout screen after 90 s (section 1.3). Turning the flag on needs a new build
   and its own two-device pass: not proposed here (it would change the tested artefact after the device pass).
3. **The 90 s timeout screen's "Play Fritz instead" button is NOT the unrated practice game.** It only navigates to the normal Fritz
   setup (`MatchmakingScreen.tsx`, `props.onNavigate?.('botSetup')`), and a signed-in Fritz game can be rated
   (`docs/quick-match-fritz-backfill-design.md` section 2). The review notes must not call it "unrated".
4. **A second device does not make multiplayer unattended.** Quick Match needs both accounts searching at the same moment; a friend
   challenge expires after 60 s and needs a human tap on the other side; a private room code is created per room and must be given to
   the other player. So "keep B signed in" means **someone attends device B during the review window** (section 2.4). Plan for that, or
   use the fallback wording in section 3.

## 1. The plan: what the reviewer can do alone, what needs a second player

### 1.1 Fully exercisable by one reviewer, one device, account A

All verified present in code per `app-store-readiness.md` section 5 and `app-review-notes.md` section 5; **none walked signed in on a
physical iPhone yet** (device pass starts 2027-01-11 per `docs/LAUNCH_V1.md`).

| Flow | Entry | Needs |
|---|---|---|
| Play vs Fritz (four difficulties), Ghost Mode | Single Player | Account A for rating and history; the game itself runs on device |
| Daily Fritz (best of three, leaderboard) | Home card | Account A, server awake (results are server verified) |
| Puzzle Rush ("Daily Puzzles" card) | Home | Account A, server awake |
| Learn, How to Play, The Lab, guided first match | Learn | Nothing beyond the app |
| Social: feed, friends, leaderboards, player profile, Report and Block | Social | Account A, server awake |
| Settings, sound, haptics, Delete account | Settings | Use a throw-away account C for delete, never A |

### 1.2 Needs a second player (account B on the owner's device)

| Flow | Entry (verified in code) | What B must do |
|---|---|---|
| Quick Match (ranked 1v1, first to 60, 7-tile, untimed) | Home > Multiplayer, "Find Match" (`MatchmakingScreen.tsx`) | Be searching in Quick Match at the same time (2.4) |
| Friend challenge | Social > Friends > "Invite" or "Challenge" next to a friend (`FriendsScreen.tsx`, `friend:invite`) | Be online, app in the foreground, tap accept within 60 s (`FRIEND_CHALLENGE_EXPIRY_MS`) |
| Private lobby by code | Multiplayer lobby: "Create lobby" tab (shows a Room code, "Copy invite link") and "Join lobby" tab ("ROOM CODE" field) (`PrivateMatchLobbyControlPanel.tsx`) | Create the lobby and tell A the code, or join the code A made. Unrated ("No Rating Impact" in the join panel) |
| In-match emotes, Report in a live match | Live match | A live match, so B |

### 1.3 What a lone reviewer sees in Quick Match today (verified in code)

1. Idle screen: "Find Match" ("Sign in to find a match." if signed out). If the socket is not up yet: "Connecting…", then after the slow-connect
   threshold "Waking up game server… The game server is starting up. This can take up to 60 seconds." with a "Retry now" button.
2. Searching: "Looking for opponent…" with an elapsed clock and a rating-range track. The rating window is the one in
   `server/src/matchmaking/pairing.ts` `ratingWindowMsAt`, mirrored in `client/src/matchmaking/ratingWindowSchedule.ts`: **0-15 s +-150,
   15-30 s +-300, 30-60 s +-500, 60 s and later: any rating** (the older "100/200/300" numbers in the Fritz back-fill design doc are stale).
   Two players pair when their rating difference is inside the tighter of the two windows, so after A has waited 60 s any searching B matches.
3. After **90 s** (`QUEUE_TIMEOUT_AFTER_MS` in `queueService.ts`) the server sends `queue:timeout` and the client shows "No opponent found. No opponent
   joined within the wait window. Search again, or play a practice game against Fritz now." with "Search again" and "Play Fritz instead" (see
   finding 3: that button opens ordinary Fritz setup).
4. If a pairing is offered, both players must seat within 30 s (`OFFER_SEAT_DEADLINE_MS`, `ticketBook.ts`) or the offer is aborted and the other
   player is re-queued. **A reviewer who sits on the match-found screen can strand B.**

### 1.4 Rated side effects (state it, do not hide it)

Quick Match is ranked. A demo-account game writes a rating row on A and B like any other (the demo accounts' ratings move; nothing else is
affected). Idle forfeit applies to rated Quick Match rooms (`IDLE_FORFEIT_ENABLED`: warning at 2:00, forfeit at 3:00 of inaction per
`envSchema.ts`): **device B must make its moves**, or A is awarded a forfeit win and B takes the loss. The owner decides whether that is
acceptable; the private lobby path avoids rating effects entirely.

## 2. Second-demo-device recipe (owner)

### 2.1 What is possible

| Option for account B | Works? | Notes |
|---|---|---|
| **Physical iPhone** with the same App Store or TestFlight build, signed in as B | **Yes, recommended** | The only option that matches the reviewer's own client. The app is iPhone-only and landscape-only (`TARGETED_DEVICE_FAMILY = 1`, per the readiness doc, not re-read today) |
| iPad running the iPhone app in compatibility mode | Possible, **not verified** | The app targets iPhone only; do not rely on it without a try |
| Mac with the website `https://playracehorse.com` in a browser, signed in as B | Possible, **not verified** | Same server and same Socket.IO events, so Quick Match and lobbies should pair across web and native; the earlier plan (`app-review-notes.md` section 2) names this as an alternative. Test once with a real iPhone as A before relying on it. A sleeping laptop drops the socket |
| Xcode Simulator signed in as B | Can serve as **B only** | A Simulator can never be the reviewer's device (Apple's reviewers use their own devices; not verified) and cannot receive the real App Store build; it would need a development build pointed at production. Not a primary path; the Mac must stay awake |
| A second reviewer-facing demo account on the reviewer's own device | **No** | One device, one session: Quick Match and invites need a different live socket |

### 2.2 Prepare device B (once, the day before)

1. Install the exact build under review (TestFlight before submission, the App Store or TestFlight build during review).
2. Sign in as account B (`<DEMO_ACCOUNT_B_EMAIL>`, value from the password manager only). Finish first run: welcome, guided first match, one
   Fritz game, so no tutorial gate or empty state appears when B is needed.
3. Make A and B **friends** in advance (A sends, B accepts) so the friend-challenge path works with one tap. Confirm each sees the other.
4. Settings (iOS) on device B: Auto-Lock **Never**; Low Power Mode **off**; Do Not Disturb on (no banners over the game; Focus mode
   exceptions: none); Wi-Fi on and stable, Wi-Fi Assist or cellular as fallback; background app refresh is irrelevant because the app must stay
   **foreground**; notifications are not requested by the app (no permission prompts per the readiness doc, not re-checked).
5. Keep it on its charger, screen up, brightness low, the app open on the Multiplayer screen, display name visible.
6. The Quick Match socket is only live while the app is foreground; an iOS lock, an incoming call or a Control Centre pull can drop it. Test
   "lock and unlock then Find Match" once (not verified).

### 2.3 The free-tier Render server (guideline 2.1 risk)

The game server is on a free Render instance that sleeps when idle. The existing docs say a cold wake takes **30-60 s** (not measured by
me; `app-review-notes.md` section 3, `launch-gate-audit` risk 2) and the app already shows "Waking up game server… up to 60 seconds".
Free mitigations only. Owner ruling 2026-12-24 (spend gate): no paid upgrades until the code is best and the product is marketing-ready, so the wake policy is the existing `/ping` monitor plus the manual warm-up below, nothing paid:

1. **Keep the existing UptimeRobot `/ping` monitor on** (`docs/ops/hosting-cost-plan.md` row B7, owner step). The server's own 10-minute
   self-ping (`server/src/index.ts`, `processInterval('self-ping')`) cannot keep an already sleeping instance awake, so it is not a substitute.
2. **Warm-up routine, 30 minutes before the review window opens and again each morning of it:**
   - `curl -s -o /dev/null -w '%{http_code} %{time_total}s\n' https://racehorse.onrender.com/healthz` (read-only GET; `/health`, `/ready`
     and `/ping` are also public and share the same rate limit). Repeat until it answers **200 in under 2 s**.
   - Then open the app on device B and load Home, Daily Fritz and Multiplayer once, so Supabase and the Daily Fritz set are warm. Do not sign in as A
     for this (keep A's history and any Daily Fritz attempt as the reviewer will find them).
   - Repeat the `/healthz` check every 30 minutes during the review window while attended.
3. **The existing warm-up flag:** `ENABLE_STARTUP_FRITZ_WARMUP` (`server/src/envSchema.ts`, `server/src/scheduled/dailyWarmup.ts`; off by default) warms
   the Daily Fritz engine on boot. It does **not** keep the instance awake. It is a Render environment change, so it is an **ask-first owner
   decision**; recommended only if the Daily Fritz first load is slow after a wake. The daily scheduled warm-up (`scheduleDailyFritzWarmup`)
   already runs while the server is up.
4. Reviewer-notes wording: wait up to one minute once on first open (included in section 3).
5. Not covered: Render's exact idle timeout (from memory about 15 minutes on the free plan: **not verified, confirm in the Render dashboard**),
   and any instance restart mid-review (a restart drops live matches; the app reconnects but an in-flight match may need re-joining).

### 2.4 During the review window: who does what on device B

Apple gives no review time slot (**not verified**: confirm in App Store Connect whether the review window is announced; the usual experience
is "within about 24-48 hours"), so "attended" means a stated stretch of hours, not a minute. Recommended:

1. **Quick Match path (primary, no code):** B sits on Multiplayer > "Find Match". When the search ends ("No opponent found") tap "Search again"
   so B is searching almost continuously. A searcher is matched as soon as the two overlap and the rating windows allow (A's window is "any"
   from 60 s; two new accounts with the default rating match at once, **not verified**). When a match-found overlay appears on B, **seat and
   play**: tap through, then make moves inside the 2-minute idle warning.
2. **Friend challenge path (secondary):** if A taps Invite or Challenge on B, B sees an invite card; accept inside 60 s.
3. **Private lobby (tertiary, only with contact):** needs a code exchanged live; only if the reviewer writes to the owner (see section 3 fallback).
4. B plays a few moves, then **may resign** to end the game quickly. A resignation or forfeit in a rated room is a normal rated loss for B
   (verified rule: rated forfeits are completed by `ratedForfeitCompletion.ts`; effect on demo ratings is acceptable per section 1.4).
5. Never block, report or delete A from B, and never use A or B for the moderation checks (`production-test-accounts.md`).

## 3. Exact text for App Store Connect (placeholders only)

**Rule:** the real e-mails and passwords live in the owner's password manager and are typed into App Store Connect only: never in this repo, an issue,
a PR, a chat or a screenshot. Replace each `<TOKEN>` there.

### 3.1 "Sign-in required" and "Demo Account" fields

| Field | Value |
|---|---|
| Sign-in required | Yes |
| User name | `<DEMO_ACCOUNT_A_EMAIL>` |
| Password | `<DEMO_ACCOUNT_A_PASSWORD>` |
| Contact first / last name | `<OWNER_FIRST_NAME>` `<OWNER_LAST_NAME>` (owner to confirm) |
| Contact phone | `<OWNER_PHONE>` (a number answered during US business hours; owner to confirm) |
| Contact e-mail | `<SUPPORT_CONTACT_EMAIL>` (the support mailbox that the public support page names; owner to confirm) |
| Attachment | none |

Account B is **never** entered in App Store Connect and its credentials are never given to Apple.

### 3.2 "Notes" field (paste after replacing tokens; measured 2,761 characters with the tokens left in, limit 4,000; re-measure after replacing tokens)

```
Racehorse Dominoes is a strategy dominoes game. iPhone, landscape only, internet required. Sign-in is email and password only (no third-party sign-in), so Sign in with Apple does not apply. No in-app purchases, no ads, no device permissions requested.

SIGN IN
Use the demo account in the fields above. The game server may be asleep when first opened: if the first screen or Find Match says "Waking up game server", please wait up to one minute once. It then stays awake.

WHAT TO TRY (one device is enough)
1. Home: Daily Fritz and Daily Puzzles cards.
2. Single Player > Play vs Fritz: choose a difficulty and play a game against the engine. Single Player > Ghost Mode.
3. Daily Fritz: best-of-three set against Fritz; leaderboard.
4. Daily Puzzles opens Puzzle Rush: solve dominoes puzzles against the clock.
5. Learn: Guided Match (a coached game), How to Play, The Lab (practice drills).
6. Social: activity feed, friends, leaderboards, a player profile.

HOW TO TEST MULTIPLAYER (needs a second player)
Online play is 1v1 between two people. We keep a second demo account (display name <DEMO_ACCOUNT_B_DISPLAY_NAME>, already your friend) signed in on a second device during the review period.
Option 1 (recommended): Home > Multiplayer > Find Match. Our second device is searching at the same time, so you are normally matched within about a minute. When the "Match found" screen appears, please stay on it; the match starts once both players are seated. First to 60 points; the game is untimed.
Option 2: Social > Friends > Invite (or Challenge) next to <DEMO_ACCOUNT_B_DISPLAY_NAME>. The invite stays open for 60 seconds.
If you see "No opponent found" after 90 seconds, tap Search again. If you still cannot reach a second player, everything listed above works with one device. Please contact <SUPPORT_CONTACT_EMAIL> or reply in Resolution Center and we will join a private room with you right away (Multiplayer > Join lobby, enter the room code we send). Note: the "Play Fritz instead" button on that screen opens a normal practice game against the engine, not a human match.

USER SAFETY (Guideline 1.2)
There is no free-text chat; players communicate only with preset emotes. Report and Block are on every other player's profile (Social > a player); during a live match a player can be reported. Reports use four fixed reasons and contain no typed text.

ACCOUNT DELETION (Guideline 5.1.1(v))
Settings > Delete account, then type the username to confirm. Please use a new account for this; the demo account is needed for the review.

NOT IN THIS VERSION
Tournaments, guest play and spectating are switched off and have no entry point.

PRIVACY
Policy: https://playracehorse.com/privacy. App Privacy answers match the privacy manifest in the build.
```

Claims in this block to confirm before pasting: "stays awake" (true only while the monitor and warm-up routine hold); "matched within about a minute" (depends
on B searching, not verified on devices); "we will join a private room right away" (owner to confirm the staffing promise; delete the sentence if
nobody will watch the mailbox and Resolution Center); the Report/Block, no-chat and preset-emote statements carry the same "not walked on a device"
caveat as `app-review-notes.md` section 5.

### 3.3 Fallback when device B is unavailable

State what is true and do not promise more:

- The reviewer can complete Play vs Fritz, Ghost Mode, Daily Fritz, Puzzle Rush, Learn, How to Play, The Lab, Social and Settings alone (section 1.1).
- Multiplayer is on request: the contact line in the notes (owner to confirm) joins a private room with the reviewer.
- Do **not** tell the reviewer to create a second account on the same device or to use another device they do not have.
- Apple's reaction (accept a feature that cannot be fully demonstrated, or ask for a video) is **not verified**; a screen recording of a two-device match
  attached in App Store Connect is the usual supplement. Confirm allowed attachment types and size in App Store Connect.

## 4. Pre-submission checklist and timeline

### 4.1 Checklist (owner, tick in the owner checklist, not here)

- [ ] Accounts A (given to review), B (second device, never given out), C (throw-away for Delete account) created in production, e-mail and password, 13+,
      inboxes the owner controls; none is a personal address.
- [ ] Each account: e-mail verified if verification is enabled (not verified whether it is; check sign-in on a fresh install), signed in once on a fresh install.
- [ ] No real personal data in any demo profile (display names, avatars, friends): nothing that identifies the owner or any real person.
- [ ] A and B are not the moderation test accounts, and no report or block exists between them (`production-test-accounts.md`).
- [ ] Moderation reachable: Report and Block work on iOS (14-item live check has no recorded run; run it first), the mailbox that receives reports
      is attended, and a named owner acts inside the stated 24 h (`LAUNCH_V1.md` R3).
- [ ] Both A and B have completed first-run, played a few games, and have a populated Home, Social and rating screen.
- [ ] A and B are friends; A can see B and the Invite/Challenge button works with B foregrounded on device B.
- [ ] Device B: build installed, signed in as B, charged and on power, Auto-Lock Never, Low Power Mode off, Do Not Disturb on, stable network,
      app on Multiplayer. Remember a restart or iOS update that removes the sign-in (re-check on the day).
- [ ] Fresh-install sign-in for A tested the day before and on submission day; password reset only if needed, App Store Connect updated.
- [ ] `/healthz` returns 200 in under 2 s; `/ping` monitor on; Supabase project not paused; privacy, terms and support pages 200.
- [ ] A two-device Quick Match and a friend challenge have each been played once between a real iPhone (A) and device B before submitting.
- [ ] Support mailbox and contact phone checked; contact fields entered in App Store Connect only.
- [ ] Who watches during the window is named: the owner on device B; Sentry (free plan, email alerts, `docs/ops/sentry-alerting-setup.md`) and
      `/healthz` uptime alert (`LAUNCH_DAY_RUNBOOK.md` section 5) go to the owner's phone; if both alerts and device B depend on one person, say so (single point of failure).
- [ ] Nothing about the account A is changed or deleted while the app is "In Review".

### 4.2 Timeline (dates from `launch-gate-audit-2026-12-24.md` section 4; the owner re-dates them)

| When | Step |
|---|---|
| By 2027-01-17 | Create A, B, C; play history; friend A-B; device B prepared (2.2) |
| 2027-01-11 to 2027-01-17 | Device pass includes the two-device Quick Match and friend challenge (also proves the plan) |
| Day before submission | Fresh-install sign-in for A and B; checklist 4.1 ticked; `/healthz` fast |
| Submission day | Enter credentials and notes in App Store Connect only; sign-in re-test; start the `/ping` monitor check |
| Review window (unknown length, not verified) | 30 minutes before each attended block: warm-up routine (2.3); device B on Multiplayer, searching; Sentry and uptime alerts on |
| After "In Review" turns to a decision | Leave A and B untouched until the decision; then rotate A's password if it is shared anywhere |

## 5. Risks and what this plan does NOT cover

1. **Attendance is the plan.** If nobody tends device B when the reviewer searches, the reviewer sees "No opponent found" after 90 s. That is a
   possible 2.1 finding. The notes' one-device fallback and the contact line reduce it but do not remove it.
2. **Cold server.** A first-open delay of 30-60 s is acceptable only if the reviewer waits; the notes ask for it, the monitor and warm-up make it rarer.
   Not measured on production for this plan; not covered: a Render restart or a Supabase pause during review.
3. **A reviewer stranding B.** An unseated match offer aborts after 30 s and re-queues B (verified); a reviewer who walks away mid-match leaves B waiting
   until forfeit rules (idle forfeit at 3:00) end the room.
4. **Rating writes on demo accounts**, and a rated forfeit loss on B if B does not move (1.4). Acceptable for demo accounts; not acceptable for real ones.
5. **No second-device proof yet.** Cross-client (web B, iOS A) pairing and "lock then Find Match" are unverified; the only evidence that counts is the
   two-iPhone pass in the device-pass window.
6. **Post-submission option only, NOT chosen:** a review-build fallback opponent (turn on `VITE_ENABLE_QUICKMATCH_FRITZ_OFFER` for the review build, or a
   server-side back-fill). Any change to what a rated queue does is **Tier C** (owner reads, never auto-merged) and changes the tested artefact after
   the device pass; use it only if App Review rejects over multiplayer completeness, as a separate PR with its own two-device pass.
7. Not covered: App Store Connect itself (field limits, attachments, whether Apple accepts a "contact us for multiplayer" fallback), Apple policy text
   (read the current guidelines before submission), anything on a physical device, Render and Supabase dashboard settings, and whether notes can be edited
   mid-review. Resolution Center replies are the only channel assumed for a live private-room code (not verified).

## Owner decisions still open (two)

1. **Who tends device B, and for how many hours per day**, and whether to promise "we will join a private room right away" in the notes (3.2) or delete that
   sentence. Without an attended device B, Quick Match for the reviewer will time out.
2. **Accept the rated side effect** (Quick Match with B writes demo ratings and a rated forfeit if B stops moving) or steer the notes to the unrated private-lobby path only.

## Decided (owner rulings, 2026-12-24)

- The second demo device is the chosen multiplayer path for the lone reviewer (no code change).
- Server wake policy: the existing `/ping` monitor plus the manual warm-up (free only); no paid option is on the table.
- Web browser floor: Safari 15.4+ and Chrome 99+ (relevant if web is used as account B).
