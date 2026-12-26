# App Store readiness: the day Apple enrolment approves

One page to work from the moment the Apple Developer account (Individual) is approved. It consolidates and re-checks the existing
candidate docs under [`app-store-candidate/`](app-store-candidate/README.md) against `origin/main` 6083adf9 (2026-12-23). Public
file: no credentials, no personal data, no production data. Nothing here was entered in App Store Connect and no build, simulator or
database was touched to write it.

Status vocabulary, used in every table: **ready** (text or evidence exists and was re-read in code today), **needs-owner** (only the
owner can do or decide it), **needs-code** (a change in the repo is required first). Enrolment itself is OWNER_ACTIONS row 1
(`docs/OWNER_ACTIONS.md`); launch gate is `docs/LAUNCH_V1.md` section 2c.

Detailed sources this page points to instead of duplicating:
[`store-listing-final.md`](app-store-candidate/store-listing-final.md),
[`app-privacy-answers.md`](app-store-candidate/app-privacy-answers.md),
[`app-review-notes.md`](app-store-candidate/app-review-notes.md),
[`screenshot-plan.md`](app-store-candidate/screenshot-plan.md),
[`native-surface-audit.md`](app-store-candidate/native-surface-audit.md),
[`apple-owner-checklist.md`](app-store-candidate/apple-owner-checklist.md).

## 1. Store metadata

| Field | Draft | Limit / chars | Status |
|---|---|---|---|
| Name | `Racehorse Dominoes` | 30 / 18 | needs-owner (availability is only knowable at "New App") |
| Subtitle | `Daily dominoes strategy` | 30 / 23 | ready |
| Promotional text | `A new Daily Fritz set and a new puzzle every day, ranked online matches, and a coached first game. Race to the target score.` | 170 / 124 | ready |
| Description | the full block in `store-listing-final.md` section 2 (every sentence mapped to code in its section 3) | 4000 | ready |
| Keywords | `puzzle,daily,multiplayer,board game,fritz,ranked,brain,tiles,online,friends,dominos,rush,ghost,learn` | 100 / 100 | ready (re-check count in App Store Connect) |
| What's New | `First release of Racehorse Dominoes.` | 4000 | ready |
| Category | Primary Games > Board; secondary Games > Strategy | | needs-owner (confirm) |
| Support URL | `https://playracehorse.com/support` | | support mailbox confirmed by the owner 2026-12-24 (`support-and-smtp-runbook.md`) |
| Marketing URL | `https://playracehorse.com` | | ready |
| Privacy Policy URL | `https://playracehorse.com/privacy` | | ready (in-app copy: `client/src/legal/legalContent.mjs`) |
| Terms URL | `https://playracehorse.com/terms` | | ready |
| Copyright | `2026 <seller name>`; must equal the seller name on the Apple account | | needs-owner |
| Price, countries, release mode | Free, no IAP; manual release recommended | | needs-owner |
| Legal values for the build | five `VITE_LEGAL_*` values in `client/.env.ios` | | needs-owner (OWNER_ACTIONS row 2); the release guard fails without them |

The listing must claim only what a non-admin reviewer can reach (Guideline 2.3). Deliberately absent: tournaments
(`VITE_ENABLE_TOURNAMENTS=false`), guest play (`VITE_ENABLE_GUEST_PLAY=false`), spectating, Journey, deep-linked invites, and game
review unless a build with `VITE_ENABLE_REVIEW=true` is submitted (`client/.env.ios.example`).

## 2. Privacy nutrition labels (App Privacy)

Rule: **linked to user = Yes, used for tracking = No for every row.** No advertising or attribution SDK, no IDFA, no ATT prompt;
`NSPrivacyTracking=false` and `NSPrivacyTrackingDomains` empty in `client/ios/App/App/PrivacyInfo.xcprivacy`. Packages checked:
`client/package.json` lines 63-68 (Capacitor core, haptics, ios, preferences, share, own keychain plugin); no ad, StoreKit, push or
location plugin.

| Data type | Collected | Linked | Tracking | Purpose | Evidence | Status |
|---|---|---|---|---|---|---|
| Email Address | Yes | Yes | No | App Functionality | Supabase Auth: `client/src/auth/useAuth.ts:599` (signUp), `:672` (signInWithPassword), `:931` (password reset) | ready |
| User ID | Yes | Yes | No | App Functionality, Analytics | account id; PostHog identify at sign-in, `client/src/lib/analytics.ts:122` | ready |
| Gameplay Content | Yes | Yes | No | App Functionality | games, ratings, Daily Fritz and Puzzle Rush runs stored server side (`server/src`) | ready |
| Other User Content | Yes | Yes | No | App Functionality | friends, activity feed, reports, blocks: `server/src/moderation/routes.ts:45,90,101,121` | ready (manifest entry present) |
| Product Interaction | Yes | Yes | No | Analytics | PostHog events `session_start`, `game_opened`, `game_completed`, `share_initiated` (`analytics.ts:26-32`); init `analytics.ts:97-105` (`autocapture: false`, `person_profiles: 'always'`) | ready |
| Crash Data | Yes | Yes | No | App Functionality | Sentry client `client/src/main.tsx:9-18` (10% traces, URL auth fragments redacted); server `server/src/index.ts:17-22` (20% traces) | ready |
| Performance Data | Yes | Yes | No | App Functionality | Sentry traces; speed beacon (`docs/ops/rum-beacon.md`, no identifier) | ready |
| Other Diagnostic Data | Yes | Yes | No | App Functionality | device and OS context on Sentry events | ready |
| Coarse Location | No (dropped in #764; owner confirmed the PostHog and Sentry IP settings 2026-12-23, owner-reported) | | | | no location code, plugin or permission key (tripwire in `client/scripts/privacyManifest.test.ts`); re-check the dashboard settings before each release | ready |
| Precise location, contacts, photos, health, financial, purchases, search or browsing history, advertising data, free-text messages | No | | | | no such API or permission key; `Info.plist` has no `NS*UsageDescription`; chat is preset emotes only | ready |

Other SDK and recipient facts: Sentry `setUser` and `sendDefaultPii` appear nowhere in `client/src` or `server/src` (grep today), so the
policy sentence that server reports "can include account id" is correct (some `captureException` calls attach a user id as context; 2026-12-24 cross-check, #842), and declaring linked is the conservative choice. Fonts are
self-hosted (`docs/ops/fonts-self-hosted.md`), so nothing goes to Google. Provider request logs (Render, Vercel, Supabase) keep IPs; the
policy discloses it and no Apple category fits (mismatch M6 in `app-privacy-answers.md`). Export compliance: `ITSAppUsesNonExemptEncryption`
is `false` in `Info.plist:25-26` (HTTPS only), status ready.

Before pressing Submit: Xcode Organizer > Generate Privacy Report must match this table (needs-owner, needs a signed archive).
Manifest, App Store answers and policy change together.

## 3. Age rating questionnaire

Expected result **4+** with the answers below; confirm the final screen in App Store Connect (wording changes yearly: needs-owner).

| Question | Answer | Reasoning and evidence | Status |
|---|---|---|---|
| Violence (cartoon, realistic, graphic), horror | None | dominoes; no such assets | ready |
| Sexual content, profanity or crude humour, alcohol, tobacco, drugs, medical | None | none in code or copy | ready |
| Simulated or real-money gambling, contests, loot boxes | None | no wagering, stakes, currency, prizes or purchases; ratings and streaks are points; tournaments off and prize-free | ready |
| Unrestricted web access | No | no in-app browser; Privacy, Terms, Support are in-app pages (native-surface-audit section 0) | ready |
| Chat or messaging between users | No | players send preset emotes only (`client/src/match/liveMatchScreenTypes.ts:98` `onSendRoomEmote(emote: RoomReactionEmote)`) | ready |
| User-generated content | Usernames only, with report, block and filter (owner ruling 2026-12-26; not a flat No) | the only player-authored text another player sees is a username; report and block exist for it, and usernames pass a policy filter. Confirm Apple's on-screen wording at submission | ruled (wording check at submission) |
| Age assurance, parental controls | None | account policy says 13+ (`legalConfig.mjs`, `VITE_LEGAL_MINIMUM_AGE`); not a Kids-category app, do not tick Made for Kids | needs-owner: confirm the value is 13 in `.env.ios` |

## 4. Demo account plan for App Review

No credential is ever written in the repo. Plan (full version: `app-review-notes.md` section 2):

| Step | Who | Status |
|---|---|---|
| Create account A (given to review), B (kept signed in on a second device during review, never given out), C (throw-away for Delete account) in production, email and password, 13+, inboxes the owner controls | owner | needs-owner |
| Type A's login only into App Store Connect "Sign-in required" fields; never in a file, issue or PR | owner | needs-owner |
| Play a few games on A first so Home, Social and rating screens are not empty | owner | needs-owner |
| Keep A and B out of the moderation test accounts (`production-test-accounts.md`); a blocked demo account breaks review | owner | needs-owner |
| Fresh-install sign-in test the day before and on submission day | owner | needs-owner |
| Server awake during review: `/healthz` returns 200 in under 2 s (a sleeping free-tier instance takes 30-60 s and reads as a hang under Guideline 2.1) | owner | needs-owner (Render plan, OWNER_ACTIONS row 3) |
| Reviewer cannot run Quick Match alone (no bot back-fill in the matchmaker; room code with account B is the workaround) | | needs-code only if the owner wants Quick Match demonstrable solo (decision 3) |

## 5. App Review notes draft

Paste-ready block: `app-review-notes.md` section 4 (1,907 chars of 4,000). Content checks re-done today:

| Claim in the notes | Evidence | Status |
|---|---|---|
| No wagering or real money; no IAP, no ads | no StoreKit, ad or purchase package in `client/package.json` or `client/ios/App/CapApp-SPM/Package.swift` | ready |
| Sign-in: email and password only, so Sign in with Apple does not apply (Guideline 4.8) | only `signUp` and `signInWithPassword` exist, `useAuth.ts:599,672`; no OAuth call anywhere in `client/src` | ready |
| Account deletion: Settings > Delete account, typed username confirmation, immediate | UI `client/src/screens/SettingsScreen.tsx:257,310`; API `DELETE /api/account` `server/src/account/routes.ts:84`, mounted `server/src/index.ts:486-487`; copy `legalContent.mjs:142` | ready |
| Report and block: on every other player's profile; report during a live match; four fixed reasons, no typed text | `client/src/moderation/PlayerSafetyActions.tsx:22` rendered at `client/src/social/PublicProfileScreen.tsx:107`; in match `client/src/match/LiveMatchScreen.tsx:848` (report only); categories `client/src/moderation/moderationTypes.ts:7-9`; API `server/src/moderation/routes.ts:45,101,121` | ready in code; the 14-item live moderation check has no recorded run (needs-owner) |
| On device vs server | on device: Supabase session in the iOS Keychain (`capacitorAuthStorage.ts`), settings (sound, haptics) in Preferences, audio and haptics; on server: all rated and multiplayer games, Daily Fritz seeds and verification, ratings, social data. Internet required | ready |
| No permissions requested; landscape and iPhone only | `Info.plist` has no usage-description keys and lists landscape orientations (lines 56+); `TARGETED_DEVICE_FAMILY = 1` | ready |
| Features off in this build | `.env.ios.example`: tournaments, guest play, review, Quick Match Fritz offer all `false` | ready |
| Contact name, phone, email for App Review | | needs-owner |

Not proven by anyone: these paths walked signed in on a physical iPhone (`docs/LAUNCH_V1.md` device pass starts 2027-01-11).

## 6. Screenshot shot-list

Sizes, from Apple's published page (https://developer.apple.com/help/app-store-connect/reference/app-information/screenshot-specifications/,
fetched 2026-12-23; the fetch returned only part of the page verbatim, so **re-confirm the table in App Store Connect at upload**):

| Class | Landscape px | Rule on the page |
|---|---|---|
| Dynamic Island (large) | 2868 x 1320, 2796 x 1290, 2736 x 1260 | optional; scaled down to smaller sizes if the UI is consistent |
| Dynamic Island (medium) | 2622 x 1206, 2556 x 1179 | at least one screenshot required |
| Face ID (large) | 2778 x 1284, 2688 x 1242 | required only if no Dynamic Island (large) set is given |

Practical plan: capture one **2868 x 1320** set from the iPhone 18 Pro Max simulator (measured 2026-12-20), and confirm in App Store
Connect whether it satisfies the required medium class by scaling. Counts: 1 to 10 per size. Formats: PNG or JPEG, no alpha channel
(`sips -g hasAlpha`). iPad is not needed: iPhone only. Status for the size rule: needs-owner (confirm on upload). iPhone Duo sizes are
a future requirement (April 2027, iOS 27.1 SDK builds) and not relevant to a 1.0 on the current SDK.

All shots: signed in as account A, real build (Guideline 2.3.3), status bar 9:41 via `app-store-candidate/scripts/capture-store-screenshots.sh`.
No copy overlays are planned (plain captures; overlays are a later marketing decision).

| # | Screen, route | State to capture | Supports | Status |
|---|---|---|---|---|
| 1 | Home `/` | Daily Fritz and Daily Puzzles cards, streak strip, tab bar | Play every day | needs-owner (needs a signed build and history on A) |
| 2 | Play vs Fritz `/solo/fritz` | mid-hand, board and race track visible | Race to the target score | needs-owner |
| 3 | Daily Fritz `/daily-fritz` | hub with "Best of 3" and leaderboard | Daily Fritz | needs-owner |
| 4 | Puzzle Rush `/puzzle-rush` | stages Warm-Up, Building, Master | Puzzle Rush | needs-owner |
| 5 | Multiplayer `/multiplayer`, live match | match against account B, opponent name and rating | Play people | needs-owner (two devices) |
| 6 | Learn `/learn` Guided Match | a coached move with its explanation | New to the game | needs-owner |
| 7 | Social `/social`, `/players/:u` | leaderboard or profile with rating history | Social | needs-owner |

Never show: tournament or Journey screens, "coming soon" or locked cards, Delete account, error or loading states, keyboards, real
emails or usernames other than the demo handles. The simulator cannot be tapped from the command line, so navigation is by hand.

## 7. Guideline 4.2 native-value evidence

Position: the shell is a Capacitor WebView, so the minimum-functionality case rests on real native integration plus a full game that
is not a website wrapper (own engine, daily content, ranked play). Each row is a file to cite.

| Evidence | File | Status |
|---|---|---|
| Native haptics (Light, Medium, Heavy, selection) through `@capacitor/haptics`; user toggle in Settings | `client/src/utils/haptics.ts:13,45-54`, `client/src/screens/SettingsScreen.tsx:322` | ready |
| Session in the iOS Keychain through an own Capacitor plugin (survives relaunch; fresh-install marker so a reinstall does not reuse an old session) | `packages/capacitor-keychain-storage/ios/Sources/KeychainStoragePlugin/KeychainStoragePlugin.swift`, `client/src/lib/capacitorAuthStorage.ts` | ready |
| Native preferences store | `@capacitor/preferences`, `client/src/lib/capacitorAuthStorage.ts:2` | ready |
| Native iOS share sheet for results and room codes | `client/src/config/nativeShareSheet.ts`, `client/src/lib/shareOrCopy.ts` | ready |
| Game audio engine (Web Audio, unlock handling, sampled sounds) with sound setting | `client/src/audio/audioEngine.ts`, `client/src/utils/sound.ts` | ready |
| Landscape-locked, safe-area-aware native layout, custom splash and icon | `Info.plist` orientations, `client/src/**/native-landscape.css`, `client/ios/App/App/Assets.xcassets` | ready |
| Native-only surface policy (hides unfinished features, adds Privacy/Terms/Support footer) | `client/src/config/nativeAppSurface.ts` | ready |
| Daily content with server-verified results (Daily Fritz same set for everyone, Puzzle Rush) | `server/src/dailyFritz.ts`, `/api/puzzle-rush/today` | ready |
| Real-time ranked multiplayer, ratings, friends, leaderboards | `server/src/multiplayer`, `server/src/rooms` | ready |
| Push notifications, widgets, deep links, offline play | none exist (no push plugin, no `appUrlOpen`; internet required) | not claimed; do not cite |
| Signed-in behaviour on a real iPhone, 1.0 build | | needs-owner (device pass 2027-01-11) |

## 8. Summary

| Section | Ready | Needs-owner | Needs-code |
|---|---|---|---|
| 1 Metadata | subtitle, promo, description, keywords, What's New, URLs | name availability, category, copyright, support mailbox, legal env values, countries | none |
| 2 Privacy labels | 9 rows with file evidence | Privacy Report check on a signed archive | none (Coarse Location resolved, #764) |
| 3 Age rating | all questions but two | UGC wording, minimum age value | none |
| 4 Demo accounts | plan | creation, history, second device, server awake | optional Quick Match back-fill |
| 5 Review notes | block and claim checks | contact fields, 14-item moderation run | none |
| 6 Screenshots | sizes, shot-list | all seven captures, size confirm at upload | none |
| 7 Guideline 4.2 | 9 evidence rows | device-pass proof | none |

Needs-code items: (1) done: `CoarseLocation` was dropped from `client/ios/App/App/PrivacyInfo.xcprivacy` in #764 (fallback if a setting is ever turned off: restore it and set `VITE_LEGAL_POSTHOG_LOCATION=derived`); (2) optional: a way for a lone reviewer to reach a
Quick Match game. Not verified in this change: any signed-in iOS screen, the live moderation check, PostHog and Sentry project settings,
Apple's questionnaire wording today, App Store Connect itself.

## Owner decisions (at most three)

1. **Location: RESOLVED 2026-12-23 (owner-reported):** PostHog IP discard on, GeoIP paused, Sentry IP prevention on, Coarse Location dropped in #764. Keep the re-check before each release. Original step: turn on PostHog "Discard client IP data" (Project settings > General > IP data capture configuration; confirm in dashboard) and Sentry "Prevent Storing of IP Addresses" (each project: Settings > Security & Privacy; confirm in dashboard), check a real event has no `$ip` or `$geoip_*` and Sentry shows no IP, then drop Coarse Location
   (recommended; done in #764), or keep it and reword the policy. Never submit with manifest and policy disagreeing.
2. **User-generated content answer: RULED 2026-12-26:** usernames only, with report, block and filter (not a flat No). Confirm Apple's on-screen wording at submission.
3. **Reviewer path for multiplayer:** keep account B online on a second device during review (no code), or ask for a Quick Match
   fallback opponent for review builds (code, Tier C).
