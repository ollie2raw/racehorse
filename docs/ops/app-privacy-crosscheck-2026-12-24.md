# Privacy cross-check: policy, Terms, manifest, App Privacy answers and the code (2026-12-24)

Docs only, Tier A. Written against `origin/main` `8b61167c`. Method: read the code and the documents listed below; **nothing was run, no
dashboard was opened, no live page was fetched, nothing was entered in App Store Connect.** "MATCH" means the code, the policy sentence and the
manifest agree as read here. Apple's category names and purpose names are quoted **from memory, confirm in App Store Connect**.

Sources read: `client/src/legal/legalContent.mjs` (the one source of the Privacy Policy, Terms and Support text; the prerender script and
`LegalPage.tsx` both import it), `client/src/legal/legalConfig.mjs`, `client/ios/App/App/PrivacyInfo.xcprivacy`,
`docs/ops/app-store-readiness.md` section 2, `docs/ops/ios-legal-values-pack.md`, `docs/ops/app-store-candidate/app-privacy-answers.md`,
`posthog-location-decision.md`, `m1-posthog-sentry-settings.md`, `docs/analytics/onboarding-funnel.md`,
`docs/audits/user-data-after-deletion-2026-12-22.md`, `docs/ops/rum-beacon.md`, `client/src/lib/analytics.ts`, `client/src/main.tsx`,
`client/package.json`, `client/ios/App/CapApp-SPM/Package.swift`, `server/src/index.ts`, `sentryScrubbers.ts`, `logger.ts`, `rateLimit.ts`,
`account/routes.ts`, and the report and RUM migrations.

## 1. Result in one paragraph

The manifest, the policy and the drafted App Privacy answers **agree on every data type the code collects**, and there is no Apple category
the code collects that the manifest omits. The open items are wording and bookkeeping: (G1) three documents still say the Coarse Location
decision is open or that `main` still declares it, but #764 removed it; (G2) the policy does not yet contain the sentence the onboarding funnel
needs, so that flag must stay off; (G3) the policy says the server uses IP addresses "in memory" while the server also writes the address to its
application log when it refuses a request for rate limiting; (G4) PostHog on the web uses a browser cookie as well as local storage (from the
library default, unverified in a browser) and the policy says only "an identifier on your device"; (G5) in-app deletion does not remove the
PostHog person record; the policy discloses that, and App Review may still ask. Every one of these is cheap; none needs a code change except
possibly G5 (optional).

## 2. Data inventory matrix

Columns: where collected, linked to identity, used for tracking (Apple's meaning: combining with third-party data for ads, or sharing with data
brokers; **none** here), the policy sentence, the manifest entry (`NSPrivacyCollectedDataType...`), verdict.

| # | Data | Where collected (file) | Linked | Tracking | Policy sentence (section) | Manifest entry | Verdict |
|---|---|---|---|---|---|---|---|
| 1 | Email address, password hash | Supabase Auth: `client/src/auth/useAuth.ts` (sign-up, sign-in, reset). Password never seen by us | Yes | No | "Your email address and password. The password is stored only in hashed form by our sign-in provider" (What we collect) | `EmailAddress`, linked, AppFunctionality | MATCH |
| 2a | Profile visibility (owner ruling 2026-12-26: disclosed in wording only, no server change before launch) | any signed-in viewer can see another player's profile: stats, recent opponents and presence | n/a | n/a | policy and review notes must say so in words | Covered by the same `UserID` / `OtherUserContent` reading as row 2 |
| 2 | Username (public handle) | `profiles` via Supabase; shown to other players | Yes | No | "Your username, which other players can see" | Covered by `UserID` / `OtherUserContent` (Apple has no "username" type; it is not a Name) | MATCH (judgement, see 5.4) |
| 3 | Account id (user id) | Supabase; PostHog `identify` at sign-in (`useAuth.ts:1058`, `analytics.ts`) | Yes | No | "when you sign in, it is linked to your account id" | `UserID`, linked, AppFunctionality + Analytics | MATCH |
| 4 | Games, ratings, Daily Fritz and Puzzle Rush runs, ghost profiles, move records | server stores (`server/src`), Supabase tables | Yes | No | "Games, ratings and match history: ..." | `GameplayContent`, linked, AppFunctionality | MATCH |
| 5 | Friends, activity-feed entries, reports, blocks | `server/src/social`, `server/src/moderation/routes.ts` | Yes | No | "Friends and social activity", "Reports and blocks" (fixed categories, no typed text) | `OtherUserContent`, linked, AppFunctionality | MATCH |
| 6 | Tournament history | server tournament tables | Yes | No | "Tournament history, if you take part in tournaments" | `GameplayContent` (covered). Tournaments are off in the iOS build (`VITE_ENABLE_TOURNAMENTS=false`) | MATCH |
| 7 | Product analytics events (`session_start`, `game_opened`, `game_completed`, `share_initiated`, tournament events; funnel events behind flags) | `client/src/lib/analytics.ts`; PostHog, `autocapture: false`, recording and heatmaps and exceptions pinned off | Yes after sign-in (anonymous before) | No | "Product analytics (PostHog): named events such as ..." | `ProductInteraction`, linked, Analytics | MATCH for the four shipped events; **GAP for the funnel events (G2)** |
| 8 | PostHog device id | `analytics.ts` (posthog-js persistence; default is local storage plus a cookie, from memory of the library, unverified) | Yes after sign-in | No | "PostHog stores an analytics identifier on your device" | `UserID` (Apple "Device ID" is a device-level id; a random app id is treated as User ID, see 5.4) | MATCH, with G4 (cookie wording) |
| 9 | Device context on PostHog events (platform, OS, browser, screen size, page, referrer) | PostHog defaults plus `register({ platform })` | Yes after sign-in | No | "whether you are on the website or the iOS app, and basic device information: operating system, browser or app, screen size, the page you were on and the page that sent you there" | `ProductInteraction` (no separate Apple type for this) | MATCH |
| 10 | Approximate location from IP (PostHog) | PostHog project setting, not the client (`analytics.ts` sets no IP option) | n/a | No | build-time: `VITE_LEGAL_POSTHOG_LOCATION=discarded` gives "PostHog is set to discard IP addresses, so analytics does not work out your location."; any other value gives the "may work out an approximate location" sentence | **Not declared** (removed by #764 after the owner confirmed IP discard, GeoIP off and a clean test event) | MATCH **only while the build value is `discarded` and the setting stays on** (UNKNOWN from the repo, see 6) |
| 11 | Client crash and performance data (Sentry browser SDK) | `client/src/main.tsx`: production only, 10% traces, `setUser` never called, auth-URL fragments redacted | No account tag | No | "Diagnostics (Sentry): ... Error reports from the app are not tagged with your account." | `CrashData`, `PerformanceData`, `OtherDiagnosticData`, all declared linked (conservative) | MATCH |
| 12 | Server crash and performance data (Sentry node SDK) | `server/src/index.ts`: 20% traces, `sentryBeforeSend` removes tokens, passwords, email keys, admin headers. Some `captureException` calls attach a user id as context (for example the Fritz disconnect context in `index.ts`) | Can include account id | No | "Error reports from the game server can include your account id, and may include your IP address; passwords, sign-in tokens and email fields are filtered out" | same three types, linked | MATCH (policy is the conservative statement; the older doc that called it "unproven" is out of date for the account id, see 5.3) |
| 13 | Speed measurements (own beacon) | `client/src/rum/`, `server/src/rum/`; sampled per page load (default 25%), no identifier, nothing stored on device, hourly totals, groups under 5 held back, rows deleted after 12 months | No | No | the long "Speed measurements" paragraph | `PerformanceData`, AppFunctionality | MATCH |
| 14 | Request logs with IP (Render, Vercel, Supabase auth logs) | provider side | Not by us | No | "Logs: our hosting providers keep standard request logs, which include IP addresses, and our sign-in provider keeps authentication logs." | none (no Apple category; mismatch M6 in `app-privacy-answers.md`) | MATCH (disclosed; no category fits) |
| 15 | IP in our own application log on a refused request | `server/src/rateLimit.ts` writes the client address and forwarding headers to the pino log on a rate-limit rejection, except for the speed beacon routes (`logClientAddress: false`) | Not linked to an account | No | "The game server also uses IP addresses briefly, in memory, to limit abusive request rates." | none | **GAP G3** (wording) |
| 16 | On-device storage | Keychain via `@racehorse/capacitor-keychain-storage` (session), `@capacitor/preferences` (UserDefaults; manifest reason CA92.1), `localStorage` (preferences, recovery state, review outbox, last room code, return path, onboarding flags) | n/a | No | "On your device we store your sign-in session, preferences such as sound, the analytics identifier, and what is needed to recover an interrupted match." | `NSPrivacyAccessedAPICategoryUserDefaults` with CA92.1 | MATCH |
| 17 | Share sheet | `@capacitor/share` through `client/src/lib/shareOrCopy.ts`; user-initiated, text only, nothing sent to us | n/a | No | not needed (only the tap is an analytics event, `share_initiated`) | none needed | MATCH |
| 18 | Haptics | `@capacitor/haptics` | n/a | No | none needed | none needed | MATCH |
| 19 | Location, contacts, camera, microphone, photos, push, purchases, ads | none (no plugin, no permission key; tripwire in `client/scripts/privacyManifest.test.ts`) | n/a | n/a | "Racehorse does not ask for or collect your precise location from your device." | none | MATCH |
| 20 | Cookies | no `document.cookie` in `client/src`; the only cookie source found is posthog-js on the web (row 8). Supabase session is local storage on the web, Keychain on iOS | n/a | No | not mentioned | n/a | G4 (web only) |
| 21 | Fonts | self-hosted (`docs/ops/fonts-self-hosted.md`), no request to Google | n/a | n/a | the header of `legalContent.mjs` says self-hosted; the policy no longer names Google | none | MATCH. `docs/LAUNCH_V1.md` section 1 still lists "Self-hosted fonts. Deferred" and says the policy mentions Google (G1) |
| 22 | Guest accounts | off in the iOS build (`VITE_ENABLE_GUEST_PLAY=false`); the guest paragraphs appear only when `guestPlayDisclosed()` is true | Yes (anonymous id) | No | `GUEST_COLLECTION_BLOCKS`, `GUEST_RETENTION_BLOCK` | none extra (same data types) | MATCH while off. Turning it on needs the policy date bumped on web and iOS together |

Tracking: no ad or attribution SDK is in `client/package.json` or `CapApp-SPM/Package.swift`; `NSPrivacyTracking` is false and
`NSPrivacyTrackingDomains` is empty. The policy section "No ads, no tracking, no data sales" says the same. MATCH.

## 3. Proposed App Privacy answers (paste into App Store Connect; owner to confirm)

Entry: App Privacy, "Do you or your third-party partners collect data from this app?" Yes. For every row below: **Linked to the user: Yes;
Used for tracking: No.** Category and purpose names are from memory of Apple's current form: confirm on screen.

| Apple category > type | Collect | Purposes to tick | Manifest key |
|---|---|---|---|
| Contact Info > Email Address | Yes | App Functionality | `EmailAddress` |
| Identifiers > User ID | Yes | App Functionality, Analytics | `UserID` |
| User Content > Gameplay Content | Yes | App Functionality | `GameplayContent` |
| User Content > Other User Content | Yes | App Functionality | `OtherUserContent` |
| Usage Data > Product Interaction | Yes | Analytics | `ProductInteraction` |
| Diagnostics > Crash Data | Yes | App Functionality | `CrashData` |
| Diagnostics > Performance Data | Yes | App Functionality | `PerformanceData` |
| Diagnostics > Other Diagnostic Data | Yes | App Functionality | `OtherDiagnosticData` |
| Location > Coarse Location | **No**, valid only while PostHog IP discard and Sentry IP prevention stay on and the iOS build uses `VITE_LEGAL_POSTHOG_LOCATION=discarded` | | not declared |
| Identifiers > Device ID | No (the random analytics id is treated as User ID) | | |
| Everything else (Name, Phone, Address, Health, Financial, Contacts, Precise Location, Photos, Audio, Messages, Browsing or Search History, Purchases, Advertising Data, Other Usage Data, Sensitive Info, Surroundings, Body) | No | | |

Cross-check results: each Yes row has exactly one manifest entry with the same linked, tracking and purposes values (read from the plist);
each No row has no manifest entry; the plist has 8 collected-data entries, this table has 8 Yes rows. The expected "Data Linked to You"
preview is: Contact Info, Identifiers, User Content, Usage Data, Diagnostics. **Before pressing Submit**, the Privacy Report from a signed
archive must show the same list (needs the owner and a signed archive; not done).

## 4. Account deletion (guideline 5.1.1(v)) against `server/src/account/routes.ts`

`DELETE /api/account` (requires auth, typed username must match, optional re-authentication and a per-user throttle behind a mode switch)
runs `anonymise_deleted_user(uuid)` (best effort, before and after), then deletes the Supabase auth user; every table keyed to the account
cascades. The client wipes device storage afterwards (`deviceDataWipe.ts`).

| Policy sentence (Deleting your account) | Code and schema | Verdict |
|---|---|---|
| Removes sign-in (email, password) | auth user deleted | MATCH |
| Removes profile and username; the username becomes available | `profiles` cascades | MATCH |
| Removes friends, game history, ratings, Daily Fritz and Puzzle Rush runs, ghost profiles | cascades per `docs/audits/user-data-after-deletion-2026-12-22.md` | MATCH (repo-derived, live schema not checked) |
| Removes reports you filed, reports about you, blocks both ways | `user_reports` and `user_blocks` FKs cascade on both columns | MATCH |
| Survives unlinked: shared match results, id removed or no longer points to an account, you appear as an unknown player | `matches` ids are nulled; `ranked_games.opponent_id` keeps an id with no account behind it (by design); archived match logs are rewritten by `anonymise_deleted_user` to a placeholder id and "Deleted player" **if the 2026-12-22 migration is applied and `ANONYMISE_ON_ACCOUNT_DELETE` is not `false`** | MATCH in code; **UNKNOWN in production** until the owner confirms the migration is applied (owner steps doc) |
| Activity-feed entries in others' feeds may still show the username | `activity_feed.metadata.opponent_username` stays | MATCH (disclosed) |
| PostHog, Sentry and provider logs are not removed by in-app deletion | no call to either vendor in the deletion path | MATCH (disclosed); see G5 |
| "Deletion happens straight away and cannot be undone" | synchronous auth-user delete; the second anonymise pass runs after the response | MATCH |

Residuals the policy does not name and the audit lists: `verified_single_player_matches.opponent_user_id` (text id of a ghost's owner in other
players' rows) and `room_live_session*` rows (reaped after 7 days). Both hold an id, not a name. The policy sentence "your account id is removed
from shared match results, or no longer points to any account" covers them in substance; backups and point-in-time copies keep old values until
they age out and the policy does not say so (see 5, G6).

## 5. Retention, children, third parties

### 5.1 Retention statement against reality

Policy: "Account and game data is kept while you have an account, and removed when you delete it ... Analytics records, diagnostic records and
provider logs are kept for the retention periods of the services that hold them."

| Data | Reality | Verdict |
|---|---|---|
| `user_reports`, `user_blocks` | no scheduled deletion exists in the repo; rows live until the reporter or the reported account is deleted (cascade) | MATCH with the generic sentence. There is no stated period, which Apple does not require. Note for the owner: deleting the reporting account also erases the report about the other player |
| Speed measurement totals | rows in `rum_hourly` deleted after 12 months by a daily job gated by `RUM_SUPABASE_APPEND_ENABLED` or `RUM_RETENTION_ENABLED` (`server/src/envSchema.ts`) | MATCH, but only if one of those two flags is on whenever rows exist; the schema text says so. Not verified on Render |
| Guest accounts | deleted after 30 days idle, but only when guest play is on (policy paragraph appears with it) | MATCH |
| PostHog, Sentry, provider logs | "retention periods of the services that hold them"; the actual plan settings are not visible from the repo | UNKNOWN (owner can read them; not required to state) |
| Backups | not mentioned in the policy; Supabase backup status is itself unverified (`LAUNCH_V1.md` O5) | G6 |

### 5.2 Children and age

`VITE_LEGAL_MINIMUM_AGE` is the only source (`legalConfig.mjs`); the policy ("Children") and the Terms ("Who can use Racehorse") both read it,
and `ios-legal-values-pack.md` sets it to 13 with the live pages saying 13. The CI-equivalent build in the lane rules also uses 13. The release
guard rejects a missing or non-numeric value. The age-rating answers are 4+ with Made for Kids not ticked; a 4+ rating with a 13+ account
policy is allowed (Apple's rule, from memory, confirm). Apple's age-rating form has changed recently and may ask age-assurance questions:
read it on screen. Verdict: MATCH, one value, three consumers.

### 5.3 Third parties and where they are

| Provider | Role | Data | Location per repo | Policy | Verdict |
|---|---|---|---|---|---|
| Supabase | database and auth | all account and game data | region not in the repo | listed; "some ... outside your country, including in the United States" | MATCH; region UNKNOWN |
| Render | game server and its logs | request logs, application log (G3) | region not in the repo | listed | MATCH; region UNKNOWN |
| Vercel | website and its request logs | web visitors only (the iOS app bundles the site) | not in the repo | listed | MATCH |
| PostHog | analytics | rows 7 to 10 | default host `https://us.i.posthog.com` (US cloud), `analytics.ts` | listed; US named generically | MATCH |
| Sentry | diagnostics | rows 11, 12 | the example iOS env shows an `ingest.us.sentry.io` DSN shape | listed | MATCH (US, from the example value; the real DSN was not read) |

IP statement against `VITE_LEGAL_POSTHOG_LOCATION`: the policy sentence "PostHog is set to discard IP addresses ..." is generated only when the
value is exactly `discarded`; any other value generates the "may work out an approximate location" sentence and the manifest would then need
Coarse Location back. The owner confirmed the dashboard settings in #764 (the PR text; not re-verifiable here). The code cannot detect a later
change to the PostHog or Sentry settings, so this stays an owner-held fact: re-check it before each release and after any PostHog or Sentry
project change. Sentry's own IP handling (browser events are ingested with the connection address unless the project refuses it) is the least
certain part; it was part of the same owner confirmation.

## 6. Policy sentence needed BEFORE `VITE_ONBOARDING_FUNNEL` goes on (owner ruling)

Current sentence in `legalContent.mjs` (What we collect, Automatically): "Product analytics (PostHog): named events such as a game being
opened or completed, the share button being tapped, and steps in a tournament, with details like the mode and date. ..." It says nothing about
how-to-play, the guided match or sign-up. The funnel events (`onb_how_to_play_started`, `onb_how_to_play_completed`, `onb_guided_match_tapped`,
`onb_signup_submitted`, `onb_signup_completed`) carry only step count, a guest flag, a verification-pending flag and a 12-character app version
(allow-list in `client/src/onboardingFunnel/trackFunnel.ts`, enforced at runtime). "Such as" is loose enough to be arguable but the owner ruling
is to ship the words first. **The wording does not exist in the policy today**; it exists only as a proposal in `docs/analytics/onboarding-funnel.md`:

> Product analytics (PostHog): named events such as a game being opened or completed, the share button being tapped, steps in a tournament, and steps in learning to play, starting the guided match and creating an account, with details like the mode and date and the app version.

plus a note that the sign-up events record only that sign-up was submitted or completed, whether you were a guest, and whether verification
was pending, never your email, username or password. Needed with it: bump `VITE_LEGAL_POLICY_EFFECTIVE_DATE` on web and iOS together (otherwise
the app and the site disagree), check `GUEST_COLLECTION_BLOCKS`, run the legal release guard and the prerender step. No manifest or App Privacy
change is needed: the events are Product Interaction, Analytics, already declared. The funnel doc also states analytics runs without a consent
banner; the owner decision on consent for the EU is separate and not decided here.

## 7. Gaps, smallest fix, tier

| ID | Gap | Smallest fix | Tier |
|---|---|---|---|
| G1 | Stale statements about Coarse Location and fonts: `posthog-location-decision.md` ("current state: undecided", "the manifest declares CoarseLocation"), `app-privacy-answers.md` M1 ("until it merges, `main` still declares it") and its checklist, `app-store-readiness.md` section 2 row and its owner decision 1, `ios-legal-values-pack.md` row for `VITE_LEGAL_POSTHOG_LOCATION` ("confirm after owner finishes"), and `LAUNCH_V1.md` O8 and the "Self-hosted fonts. Deferred" line. The manifest on `main` no longer declares it (#764) | edit those lines to say resolved by #764 with the owner-held settings to re-check each release | A (docs) |
| G2 | Funnel sentence not in the policy (section 6) | apply the proposed sentence and note, bump the effective date on web and iOS together; keep the flag off until then | B (copy); owner reads legal copy first |
| G3 | Policy says IP addresses are used "in memory" for rate limits; the server also writes the address to its application log when it refuses a request (not for the speed beacon routes) | reword to "...briefly, in memory, to limit abusive request rates, and may write it to our server logs when a request is refused" | B (copy). The alternative, stop logging the address, is server code, Tier C-adjacent, not recommended for launch |
| G4 | Web only: posthog-js uses a cookie by default as well as local storage (from the library default, not checked in a browser); the policy says only "an identifier on your device" and mentions no cookies | say "in local storage or a cookie on the website" in the PostHog bullet, or pin `persistence: 'localStorage'` (code, bundle bytes, and it would change the PostHog id for existing visitors) | B for the wording |
| G5 | In-app deletion does not delete the PostHog person; the policy discloses it, but an App Review reader may ask for deletion of analytics data | keep the disclosure (it is truthful and Apple permits a stated third-party retention); optional later: a PostHog person-delete call from the server | disclosure: none; call: C (account deletion path) |
| G6 | Policy does not say that database backups age out after deletion (the audit lists it) | add one clause to "Deleting your account", after the owner confirms what backups exist (`LAUNCH_V1.md` O5) | B (copy) |
| G7 | Older note says the server Sentry account id in reports is "unproven"; some `captureException` calls do attach a user id as context, so the policy sentence is right | correct the note in `app-privacy-answers.md` section 4 and `app-store-readiness.md` | A (docs) |
| G8 | Account-deletion promise about archived match logs depends on the 2026-12-22 migration being applied in production | owner confirms with the owner steps doc; the policy is accurate only after | owner step |

## 7a. PR 2 to-do (tracked 2026-12-26; owner: confirm after #844 merges)

G2, G3 and G4 stay open until a second privacy-copy change ("PR 2", Tier B, one new effective date on web and iOS together). #844 (the Privacy
Policy wording change) does not close them. PR 2 closes:

- [ ] G2: the funnel-events sentence (the funnel flag stays off until this lands).
- [ ] G3: the rate-limit log wording.
- [ ] G4: the cookie wording in the PostHog bullet, or the persistence pin.
- [ ] G6: the backups clause, once the owner confirms what backups exist (O5).
- [ ] Analytics wording: the client sends a `from_guest` property on sign-up events even when guest play is off; reconcile it with the policy (send it only when guest play is on, or name it).
- [ ] Analytics wording: the page-leave event is not among the events the policy names; name it or stop sending it.
- [ ] The Block wording in the Terms (about lines 273, 411, 420 of `client/src/legal/legalContent.mjs`) was fixed inside #844 (checked 2026-12-26 against its head); no work left here, re-check after merge.

Who closes it: a copy lane writes PR 2; the owner reads the legal copy first and confirms the effective date. Owner: confirm this list after #844 merges.

## 8. Not verified

- Anything in App Store Connect, the Privacy Report, a signed archive, or Apple's current questionnaire wording.
- PostHog and Sentry project settings, their retention periods and regions; Supabase and Render regions; Vercel logs.
- Any live page or endpoint (no network access was used). The text compared is the source in the repo, not the deployed pages.
- The cookie behaviour of posthog-js in a browser (G4) and whether Sentry's browser events carry an address when the project setting is off.
- That the 2026-12-22 deletion migration and the user-reports migrations are applied in production.
- That `ios` builds use `VITE_LEGAL_POSTHOG_LOCATION=discarded` (the real `client/.env.ios` is git-ignored and was not read).

## 9. Owner decisions (three)

1. Re-confirm, in the PostHog and Sentry dashboards, that IP discard (PostHog) and IP prevention (Sentry) are still on, and set
   `VITE_LEGAL_POSTHOG_LOCATION=discarded` for the iOS archive only on that basis; otherwise restore Coarse Location in the manifest and the App
   Privacy answers and use `derived`.
2. Approve the privacy copy changes G2, G3, G4 (and G6 once backups are known) as one Tier B change with one new effective date on web and iOS;
   until then the funnel flag stays off and must not be on in a store build.
3. Decide whether to accept the PostHog-person residual after deletion (G5) as disclosed, or ask for the optional server-side delete later.
