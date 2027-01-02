# App Store Connect: final paste-ready text pack (iOS 1.0)

Written 2026-12-25. Docs only, Tier A. Assembled from `docs/ops/app-privacy-crosscheck-2026-12-24.md`, `docs/ops/app-review-multiplayer-plan.md`,
`docs/ops/submission-day-runbook.md` (section 8 to 12), `docs/ops/ios-legal-values-pack.md`, `docs/ops/app-store-readiness.md` and
`docs/ops/app-store-candidate/store-listing-final.md`, checked against `client/src/legal/legalContent.mjs` and `client/.env.ios.example`.
**Nothing was entered in App Store Connect, no build, simulator, device or live page was used to write this.** Public file: the only
address in it is the public support address; every private value is a `<TOKEN>` the owner types into App Store Connect only.

Where this file and an older doc disagree, this file is the later, narrower statement; the sources stay the evidence. It is the **one source** for the review notes
(section 5) and the demo accounts (sections 8 and 9). Screen labels were re-read in the client source at `cc6a79cb` (2027-01-01): inside screens in the app have no top menu, only a Home button, so every path below starts at Home.

Marking used throughout: **Apple limit from memory, confirm in App Store Connect** (every limit and every Apple field or category name below).
**Verified in code** = read in the repo at the commit this PR is based on. **Not verified** = not walked on a device, not read on Apple's screen.

## 0. Field status table

Counts were measured by script (section 11) on the exact text in the fenced blocks. Limits: Apple limit from memory, confirm in App Store Connect.

| Field | Chars / limit | Status |
|---|---|---|
| Name | 18 / 30 | needs owner input (availability is only known at "New App") |
| Subtitle | 23 / 30 | READY |
| Promotional text | 124 / 170 | READY |
| Description | 1,436 / 4000 | READY (the "YOUR DATA" paragraph is true today; no part depends on #844) |
| Keywords | 100 / 100 | READY (exactly at the limit: confirm the count on screen) |
| What's New | 36 / 4000 | READY |
| Support URL, Marketing URL | n/a | READY (support mailbox owner-confirmed 2026-12-24) |
| Privacy Policy URL, Terms URL | n/a | depends on #844 legal copy merge (URL is fixed; the text behind it changes, and the policy effective date must be bumped on web and iOS together after it merges) |
| Copyright | n/a | needs owner input (year and seller name) |
| Category | n/a | needs owner input (confirm) |
| Price and availability | n/a | needs owner input |
| App Privacy answers | table, section 3 | depends on #844 legal copy merge (answers are true now; the policy sentences they must match change in #844) plus owner re-check of PostHog and Sentry IP settings |
| Age rating | section 4 | needs owner input (read Apple's current questionnaire on screen; UGC wording risk) |
| Export compliance | section 7 | READY (confirm question text on screen) |
| Content rights | section 7 | needs owner input (audio, icon, fonts licences) |
| Advertising identifier | section 7 | READY |
| Review notes | 3,028 before tokens / 4000 | needs owner input (tokens, contact, device B) |
| Demo account and contact block | section 8 | needs owner input |

## 1. Rules this text follows

- Truthful to the iOS build (`client/.env.ios.example`: tournaments, guest play, game review, the Quick Match Fritz offer and the onboarding funnel are all `false`). Nothing about those, nothing post-launch.
- Free to play, no purchases, no ads. No accessibility claim (no "VoiceOver playable"). No competitor or brand names (Guideline 2.3.7 from memory). No emoji.
- "Fritz" is the dominoes engine; the four tiers as shipped are Rookie, Standard, Elite, Master (`client/src/bot/PlayVsFritz.tsx`).
- Ranked play is Quick Match only; a private room is also rated when both players have accounts (`server/src/realtime/gameOverPersistence.ts`; corrected 2027-01-01).

## 2. Listing fields (paste exactly)

### 2.1 Name (limit 30, Apple limit from memory, confirm in App Store Connect)

```
Racehorse Dominoes
```
18 characters. Status: needs owner input (check availability at "New App"; fallback names within 30 are the owner's call).

### 2.2 Subtitle (limit 30)

```
Daily dominoes strategy
```
23 characters. Status: READY.

### 2.3 Promotional text (limit 170; editable after approval without a new build, Apple behaviour from memory)

```
A new Daily Fritz set and a new puzzle every day, ranked online matches, and a coached first game. Race to the target score.
```
124 characters. Status: READY.

### 2.4 Description (limit 4000)

```
Racehorse Dominoes is a strategy dominoes game built around a race to the target score. Every move is a decision: what to play, what to hold, and when to draw.

PLAY EVERY DAY
Daily Fritz is a best-of-three set against our dominoes engine, Fritz. Everyone gets the same set each day, and the day's results appear on the leaderboard. Puzzle Rush gives you a fresh set of dominoes puzzles to solve against the clock, in three stages.

PLAY FRITZ ANYTIME
Choose a difficulty from Rookie to Master and play a full game against Fritz at your own pace, with a 7 or 14 tile hand. Ghost Mode lets you race a ghost built from how you play.

PLAY PEOPLE
Quick Match pairs you with another player online for a ranked game. Start a private room and share the room code to play a friend, then play the rematch.

NEW TO THE GAME?
Learn starts with a coached game where every move is explained, plus How to Play and practice drills.

SOCIAL
Add friends, follow the leaderboards and view player profiles, rating history and stats. You can block and report players from their profile, and report a player during a match.

YOUR DATA
Create an account with an email address and password, and delete your account and its data from Settings. Racehorse Dominoes is free to play, with no ads and no purchases.

An internet connection is required. Landscape only.

Terms of Use: https://playracehorse.com/terms
Privacy Policy: https://playracehorse.com/privacy
```
1,436 characters. Status: READY. Only change from `store-listing-final.md`: "has no ads and no purchases" became "is free to play, with no ads and no purchases".
Claim evidence is the table in `store-listing-final.md` section 3 (verified in code 2026-12-20; no signed-in iOS screen has been seen, so
"verified in code, not on a device"). Deliberately absent: tournaments, guest play, chat (preset emotes only), Journey, spectating, invite deep links, game review.

### 2.5 Keywords (limit 100, comma separated, no spaces after commas)

```
puzzle,daily,multiplayer,board game,fritz,ranked,brain,tiles,online,friends,dominos,rush,ghost,learn
```
100 characters. Status: READY. `dominoes` and `strategy` are not repeated (the name, subtitle and category are already indexed; from memory).

### 2.6 What's New (limit 4000)

```
First release of Racehorse Dominoes.
```
36 characters. Status: READY.

### 2.7 URLs, copyright, category, price

| Field | Value | Status |
|---|---|---|
| Support URL | `https://playracehorse.com/support` | READY. The page names `support@playracehorse.com`; owner confirmed the mailbox receives mail 2026-12-24 |
| Marketing URL | `https://playracehorse.com` | READY |
| Privacy Policy URL | `https://playracehorse.com/privacy` | depends on #844 legal copy merge: the URL is stable, but App Review and App Privacy compare against the deployed text, so merge #844 (owner reads the wording first) and deploy before pressing Submit |
| Terms of Use (description footer; EULA field if offered) | `https://playracehorse.com/terms` | READY |
| Copyright | `<YEAR> <SELLER_NAME>` (Apple adds no symbol; the seller name must equal the Apple account seller name: an individual enrolment shows the personal name, confirmed by the owner 2026-12-24) | needs owner input: year (the older draft says 2026, the release year is likely 2027) |
| Primary category | Games, sub-category Board | needs owner input (confirm) |
| Secondary category | Games, sub-category Strategy | needs owner input (confirm) |
| Price | Free; no in-app purchases (no Paid Apps Agreement needed, `docs/LAUNCH_V1.md` R8) | READY |
| Availability, release mode | countries per owner; manual release recommended | needs owner input |

## 3. App Privacy (App Store Connect > App Privacy)

First question, "Do you or your third-party partners collect data from this app?": **Yes**. For every collected type: **Linked to the user: Yes; Used for tracking: No.**
Category and purpose names are from memory of Apple's form: **confirm on screen**. Source: `app-privacy-crosscheck-2026-12-24.md` sections 2 and 3, which found manifest, policy and answers in agreement for every data type the code collects.

| Apple category > type | Collect | Linked to identity | Tracking | Purposes to tick | Evidence (code and docs) |
|---|---|---|---|---|---|
| Contact Info > Email Address | Yes | Yes | No | App Functionality | Supabase Auth sign-up, sign-in, reset: `client/src/auth/useAuth.ts`; manifest `EmailAddress`; policy "Your email address and password" |
| Identifiers > User ID | Yes | Yes | No | App Functionality, Analytics | account id; PostHog identify at sign-in `client/src/lib/analytics.ts`; manifest `UserID`; the random PostHog id is treated as User ID |
| User Content > Gameplay Content | Yes | Yes | No | App Functionality | games, ratings, Daily Fritz and Puzzle Rush runs, ghost profiles stored server side (`server/src`); manifest `GameplayContent` |
| User Content > Other User Content | Yes | Yes | No | App Functionality | friends, activity feed, reports, blocks: `server/src/social`, `server/src/moderation/routes.ts`; username is public to other players; manifest `OtherUserContent` |
| Usage Data > Product Interaction | Yes | Yes | No | Analytics | PostHog events `session_start`, `game_opened`, `game_completed`, `share_initiated` (`analytics.ts`), autocapture off; manifest `ProductInteraction` |
| Diagnostics > Crash Data | Yes | Yes (conservative) | No | App Functionality | Sentry client `client/src/main.tsx` (no `setUser`), server `server/src/index.ts` (can carry an account id as context); manifest `CrashData` |
| Diagnostics > Performance Data | Yes | Yes (conservative) | No | App Functionality | Sentry traces and the own speed beacon (`docs/ops/rum-beacon.md`, no identifier); manifest `PerformanceData` |
| Diagnostics > Other Diagnostic Data | Yes | Yes (conservative) | No | App Functionality | device and OS context on Sentry events; manifest `OtherDiagnosticData` |
| Location > Coarse Location | **No** | | | | removed from the manifest in #764; true only while PostHog "Discard client IP data" is on, GeoIP is paused, Sentry "Prevent Storing of IP Addresses" is on, and the iOS build uses `VITE_LEGAL_POSTHOG_LOCATION=discarded` (owner-reported 2026-12-23, not visible from the repo) |
| Location > Precise Location | No | | | | no location plugin or permission key; tripwire in `client/scripts/privacyManifest.test.ts` |
| Identifiers > Device ID | No | | | | the analytics id is random per install and is declared as User ID |
| Name, Phone Number, Physical Address, Other Contact Info | No | | | | not collected (username is a handle, not a Name) |
| Health and Fitness, Financial Info, Sensitive Info, Body | No | | | | not collected |
| Contacts, Photos or Videos, Audio Data, Surroundings | No | | | | no such plugin or `NS*UsageDescription` key in `Info.plist` |
| User Content > Emails or Text Messages, Customer Support, Other | No | | | | no free-text between players (preset emotes only); reports carry four fixed reasons and no typed text |
| Browsing History, Search History | No | | | | not collected |
| Purchases, Advertising Data, Other Usage Data | No | | | | no StoreKit, ad or attribution SDK (`client/package.json`, `CapApp-SPM/Package.swift`) |
| Used for tracking (app level) | **No** | | | | `NSPrivacyTracking` false, `NSPrivacyTrackingDomains` empty in `client/ios/App/App/PrivacyInfo.xcprivacy`; no ATT prompt |

Expected "Data Linked to You" preview: Contact Info, Identifiers, User Content, Usage Data, Diagnostics. The plist has 8 collected-data entries and this table has 8 Yes rows.

Conditions that keep these answers true (re-check on submission day, not once):
1. PostHog and Sentry IP settings as in the Coarse Location row; the iOS archive built with `VITE_LEGAL_POSTHOG_LOCATION=discarded`. Otherwise restore Coarse Location in the manifest and answer Yes.
2. `VITE_ONBOARDING_FUNNEL=false` and `VITE_ENABLE_GUEST_PLAY=false` in the store build.
3. Xcode Organizer "Generate Privacy Report" from the signed archive lists the same categories (needs the owner and a signed archive; not done).
4. #844 merged and deployed so the policy sentences about analytics, cookies and rate-limit logging match the code (G2, G3, G4 in the cross-check), with one new `VITE_LEGAL_POLICY_EFFECTIVE_DATE` set on web and iOS together. Until it merges the policy is slightly narrower than the code in those three places; the App Privacy answers themselves do not change.

Known residuals the owner may be asked about (all disclosed in the policy): in-app deletion does not remove the PostHog person record or provider logs; provider request logs keep IP addresses and no Apple category fits (disclosed, not declared).

## 4. Age rating questionnaire (expected result 4+)

Apple's questionnaire wording changes; nobody here has seen today's form. Read each question on screen, answer from this table, and stop on any new question. Sources: `ios-legal-values-pack.md` section 3, `app-store-readiness.md` section 10.

| Question topic | Answer | Rationale (code and copy) |
|---|---|---|
| Cartoon or fantasy violence, realistic violence, graphic violence | None | a dominoes game, no such assets |
| Horror or fear themes | None | none in code or copy |
| Sexual content or nudity; profanity or crude humour | None | none; no free text between players |
| Alcohol, tobacco, drug references or use | None | none |
| Medical or treatment information; health, wellness | None | none |
| Simulated gambling | None | no wagering, stakes, currency, loot boxes or prizes; ratings and streaks are points |
| Real-money gambling; contests | None | no money, no purchases; tournaments are off in this build and prize-free |
| Loot boxes | None | no purchases or random paid rewards |
| Unrestricted web access | No | no in-app browser; Privacy, Terms and Support are in-app reading pages |
| Messaging or chat between users | No | preset emotes only (`client/src/match/liveMatchScreenTypes.ts`, `onSendRoomEmote(emote: RoomReactionEmote)`), no free text |
| **User-generated content** | **Usernames only, with report, block and filter (owner ruling 2026-12-26; supersedes the earlier flat No)** | the only player-authored text another player sees is a username; Report and Block exist (`client/src/moderation/PlayerSafetyActions.tsx`, `server/src/moderation/routes.ts`). Usernames are the only such content, and the filter, Report and Block are the safeguards. **Confirm Apple's wording at submission:** answer the on-screen question to match this description (if it asks whether usernames count, they do, with those safeguards), and write down what the screen said |
| Parental controls, age assurance | None | account minimum is 13 (`VITE_LEGAL_MINIMUM_AGE`, `legalConfig.mjs`); confirm 13 matches any age-assurance question |
| Made for Kids | Do not tick | not a Kids-category app |

A 4+ rating with a 13+ account policy is allowed (Apple rule from memory, confirm in App Store Connect).

## 5. Review notes (limit 4000, Apple limit from memory, confirm in App Store Connect)

Paste after replacing each `<TOKEN>`. The reviewer is steered to the **private lobby only**; the owner tends device B during the review window (`app-review-multiplayer-plan.md`, owner rulings 2026-12-24). Compared with the plan's block this text removes "First to 60 points; the game is untimed" because the lobby's score target and timing were not checked here, and says the game counts toward both demo ratings, as the server does and the join panel now states.

```
Racehorse Dominoes is a strategy dominoes game. iPhone, landscape only, internet required. Sign-in is email and password only (no third-party sign-in), so Sign in with Apple does not apply. Free to play: no in-app purchases, no ads, no device permissions requested.

SIGN IN
Use the demo account in the fields above. The game server may be asleep when first opened: if the first screen or Find Match says "Waking up game server", please wait up to one minute once. It then stays awake.

WHAT TO TRY (one device is enough)
1. Home: Daily Fritz and Puzzle Rush cards. Every other screen has a Home button to come back.
2. Single Player > Play vs Fritz: choose a difficulty and play a game against the engine. Single Player > Ghost Mode.
3. Daily Fritz: best-of-three set against Fritz; leaderboard.
4. Puzzle Rush (its card on Home): solve dominoes puzzles against the clock.
5. Learn: Guided Match (a coached game), How to Play, The Lab (practice drills).
6. Social: activity feed, Find Players (friends), View Leaderboard, a player profile.

HOW TO TEST MULTIPLAYER (needs a second player)
Online play is 1v1 between two people. We keep a second demo account (display name <DEMO_ACCOUNT_B_DISPLAY_NAME>, already your friend) signed in on a second device that we are tending during the review period. Please use a private room:
1. Home > Multiplayer > Private. If you see Connect to Server, tap it. Then tap Create lobby.
2. Tap Invite a friend, then Challenge next to <DEMO_ACCOUNT_B_DISPLAY_NAME>. The invite stays open for 60 seconds; our second device accepts it.
3. When both players show, tap Start Match. The result counts toward the ratings of the two demo accounts only.
4. If the invite is not accepted in time, tap Challenge again, or read us the room code shown in the lobby (Contact: <SUPPORT_CONTACT_EMAIL> or Resolution Center) and we will join it with the second account (Join lobby, enter the code, Join).
Please do not use Quick Match for this: ranked matches need two people searching at the same moment, and if you try it you may see "No opponent found" after 90 seconds. Everything in WHAT TO TRY above works with one device. If you still cannot reach a second player, please contact <SUPPORT_CONTACT_EMAIL> or reply in Resolution Center and we will join a private room with you right away.

USER SAFETY (Guideline 1.2)
There is no free-text chat; players communicate only with preset emotes. Report and Block are on every other player's profile (Social > a player); during a live match a player can be reported. Reports use four fixed reasons and contain no typed text.

ACCOUNT DELETION (Guideline 5.1.1(v))
Home > account button (top right) > Settings > Delete account, type the username, then Delete my account. Please use a new account for this; the demo account is needed for the review.

NOT IN THIS VERSION
Tournaments, guest play and spectating are switched off and have no entry point.

PRIVACY
Policy: https://playracehorse.com/privacy. App Privacy answers match the privacy manifest in the build.
```

3,028 characters before tokens are replaced; each token is replaced by a value of similar length, so re-count after replacing. Status: needs owner input.

Claims to confirm before pasting (none was walked on a device):
- "It then stays awake": true only while the `/ping` monitor and the warm-up routine hold (plan section 2.3).
- "our second device accepts it": true only while the owner tends device B (plan section 2.4).
- "we will join a private room with you right away": the owner is reachable during the window.
- Report, Block, preset-emote and four-reason statements: verified in code (`moderationTypes.ts`, `PlayerSafetyActions.tsx`), not on a device; the 14-item live moderation check (`docs/ops/production-test-accounts.md` list) has no recorded run.
- The private lobby game is rated between two accounts: read in the server code 2027-01-01, confirm in the two-device pass.

Fallback if device B is unavailable: do not change the notes to promise more; the one-device path works alone, and multiplayer is on request through the contact line (plan section 3.3). Do not tell the reviewer to create a second account on the same device.

## 6. Reviewer instructions in one page (for the owner and for any attached note)

Solo modes, one device, account A:
1. Sign in with the demo credentials; wait up to one minute on first open if "Waking up game server" shows.
2. Home > Daily Fritz (best of three, leaderboard) and Puzzle Rush (Warm-Up, Building and Master stages).
3. Single Player > Play vs Fritz (Rookie, Standard, Elite, Master; 7 or 14 tile hand) and Ghost Mode.
4. Learn > Guided Match, How to Play, The Lab.
5. Social > feed, Find Players, View Leaderboard, a player profile with Report and Block.
6. Home > account button > Settings > Sound and Haptics; Delete account only with a throw-away account C, never A.

Multiplayer, private lobby only: Home > Multiplayer > Private > Create lobby > Invite a friend > Challenge next to account B; the owner accepts on device B within 60 seconds; the reviewer taps Start Match; or Join lobby with the room code read out. Quick Match is not a reviewer path.

## 7. Export compliance, content rights, advertising identifier

| Question | Answer | Basis | Status |
|---|---|---|---|
| Does the app use encryption (export compliance) | `ITSAppUsesNonExemptEncryption` is `false` in `client/ios/App/App/Info.plist`, checked by `check:ios-preupload`. The app uses only the encryption built into iOS (HTTPS/TLS); no custom cryptography. If App Store Connect still asks, answer that it uses only standard encryption exempt from the documentation requirement; read the exact wording on screen. Not a legal opinion | `testflight-first-build.md` 5c; Apple wording from memory | READY (confirm question text on screen) |
| Content rights: does the app contain, show or access third-party content | The code shows no third-party content feed. Answer after the owner confirms that the audio samples, icon and brand artwork, and self-hosted fonts (`docs/ops/fonts-self-hosted.md`) are owned or licensed for this use. If any is not, answer Yes and hold the rights documents | licences unverified | needs owner input |
| Advertising identifier (IDFA) | No: no ad or attribution SDK, no ATT prompt, `NSPrivacyTracking` false | `app-store-readiness.md` section 2 | READY |
| Sign in with Apple | Not applicable: email and password only, no third-party sign-in (`useAuth.ts` has only `signUp` and `signInWithPassword`) | notes text above | READY |

## 8. Demo account and contact block (placeholders only)

Real values live in the owner's password manager and are typed into App Store Connect only: never in this repo, an issue, a PR, a chat or a screenshot.

| Field | Value |
|---|---|
| Sign-in required | Yes |
| User name | `<DEMO_ACCOUNT_A_EMAIL>` |
| Password | `<DEMO_ACCOUNT_A_PASSWORD>` |
| Contact first / last name | `<OWNER_FIRST_NAME>` `<OWNER_LAST_NAME>` |
| Contact phone | `<OWNER_PHONE>` (a number answered during the review window) |
| Contact e-mail | `<SUPPORT_CONTACT_EMAIL>` (the mailbox the public support page names: `support@playracehorse.com`; owner to confirm this is the one to give Apple) |
| Account B display name (inside the notes only) | `<DEMO_ACCOUNT_B_DISPLAY_NAME>` |
| Attachment | none (optionally a short screen recording of a two-device private-lobby game; allowed types and size: confirm in App Store Connect) |

Account B's credentials are never entered in App Store Connect and never given to Apple. Account C (throw-away for Delete account) is mentioned nowhere in the form.

## 9. What the owner must do before pasting

Tick these in the owner checklist, not here.

1. Create production accounts A (given to review), B (second device, never given out), C (throw-away for Delete account): email and password, 13 or older, inboxes you control, no real personal data in display names or avatars. Make A and B **friends** (A sends, B accepts) and confirm each sees the other. Keep A and B out of the moderation test accounts, with no report or block between them.
2. Play a few games on A and B so Home, Social and the rating screen are populated; sign in on a fresh install the day before and on submission day.
3. Prepare device B per `app-review-multiplayer-plan.md` section 2.2 (the exact build, Auto-Lock Never, Low Power Mode off, Do Not Disturb on, on charger, app foregrounded on Multiplayer). Play one real two-iPhone private-lobby game (invite and room-code fallback) before submitting.
4. Server awake: keep the `/ping` monitor on; run the `/healthz` warm-up routine 30 minutes before each attended block (plan section 2.3). No paid upgrade (owner spend ruling).
5. Confirm the contact wording: name, phone, and that `<SUPPORT_CONTACT_EMAIL>` is `support@playracehorse.com` and is attended; the mailbox that receives reports is attended and a named owner acts inside the stated 24 hours.
6. Run the 14-item live moderation check (Report and Block on iOS); it has no recorded run.
7. Read and approve #844 (legal copy), merge and deploy it, then set `VITE_LEGAL_POLICY_EFFECTIVE_DATE` to one new date in the Vercel env and the git-ignored `client/.env.ios` together. Set the other four legal values per `ios-legal-values-pack.md` (seller name `Oliver Javad Morid` is owner-confirmed 2026-12-24; the live pages still show the older name until the Vercel value is updated). Keep `VITE_ONBOARDING_FUNNEL=false`.
8. Re-check in the PostHog and Sentry dashboards that IP discard, paused GeoIP and IP prevention are on; build the iOS archive with `VITE_LEGAL_POSTHOG_LOCATION=discarded`. Otherwise restore Coarse Location (manifest and App Privacy) and use `derived`.
9. Generate the Privacy Report from the signed archive and compare it with the section 3 table.
10. Confirm content rights (audio, icon, fonts) before answering that question.
11. Confirm name availability at "New App", category, copyright year, countries and manual release; replace the placeholder screenshots with a real signed-in simulator or device set (`simulator-screenshot-pass.md`).
12. On the day, read every Apple question on screen (age rating, App Privacy, export compliance) and stop on any wording that differs from this file. Confirm each limit in the section 0 table in App Store Connect.
13. After pasting, replace every `<TOKEN>` in the notes and re-count the notes length. Do not edit A, the notes, the build or the metadata while the app is In Review unless Apple asks.

## 10. Not verified here

- Anything in App Store Connect: field limits, category names, questionnaire wording, whether the notes can be edited mid-review, attachment rules.
- Any signed-in iOS screen, any physical device, the two-device lobby flow, the invite card on device B, the lobby's score target and the "Rated Match" text in a live game.
- PostHog and Sentry settings, Supabase and Render dashboards, the deployed pages (the text compared is the repo source, and #844 is open).
- Licences for audio, icon and fonts; that the app name is free; the live moderation check.

## 11. Re-measure the counts

```sh
node -e '
const fs=require("fs");const t=fs.readFileSync(process.argv[1],"utf8");
const b=[...t.matchAll(/```\n([\s\S]*?)\n```/g)].map(m=>m[1]);
for (const x of b) console.log(String(x.length).padStart(5), x.split("\n")[0].slice(0,50));' docs/ops/app-store-connect-final-drafts.md
```
