# App Privacy answers for App Store Connect (iOS 1.0)

Line by line, cross-checked on 2026-12-20 against three sources that must agree: the **privacy manifest**
(`client/ios/App/App/PrivacyInfo.xcprivacy`, parsed with `plistlib`, not read by eye), the **live privacy policy**
(`https://playracehorse.com/privacy`, effective 2026-10-14, fetched 2026-12-20), and what the code and providers do
(`client/src/lib/analytics.ts`, `client/src/main.tsx`, `client/src/rum/`, `docs/ops/rum-beacon.md`, `server/`). Nothing was entered in
App Store Connect and no manifest, policy or setting was changed. The standing rule from
[posthog-location-decision.md](posthog-location-decision.md) applies: manifest, App Store answers and policy change together.

## 1. Mismatches found (decide these before answering)

| # | Mismatch | Evidence | Recommended resolution | Who |
|---|---|---|---|---|
| M1 | Coarse Location was declared while the live policy says PostHog is set to discard IP addresses. **RESOLVED 2026-12-23 (owner-reported):** the owner confirmed PostHog IP discard on, GeoIP paused and Sentry IP prevention on, and #764 dropped `CoarseLocation` from the manifest, so `main` no longer declares it; re-check the settings before each release. Original text: PR #764 was to drop `CoarseLocation` from the manifest once the owner steps below were confirmed. The policy says "PostHog is set to discard IP addresses, so analytics does not work out your location." One of the two is wrong. The PostHog and Sentry project settings that decide it cannot be read from the repo (the client sets no IP option: `analytics.ts` `person_profiles: 'always'`, `autocapture: false`) | manifest parse below; policy section "Analytics and location" | Owner turns on PostHog "Discard client IP data" **and** Sentry "Prevent Storing of IP Addresses", verifies no `$geoip_*` on a fresh event, then one PR drops `CoarseLocation` from the manifest and this answer set. If either cannot be confirmed, keep Coarse Location and change the policy sentence instead (Option A in the decision doc). **Never submit with the two disagreeing** | Owner (settings), then engineering PR |
| M2 | **RESOLVED in this change (manifest, answers and policy now agree).** Friends, activity-feed entries, reports and blocks were in the policy but not in the manifest. The policy lists them as collected and linked; the manifest has no `OtherUserContent` entry | policy "Friends and social activity", "Reports and blocks" | Declared **User Content > Other User Content**, linked, not tracking, purpose App Functionality, in the manifest and in this answer set (both in this change). Conservative and honest; a missing declaration is the riskier error | Engineering PR, then owner |
| M3 | **RESOLVED by self-hosting the fonts (nothing is requested from Google; pinned by `e2e/self-hosted-fonts.spec.ts` and `client/scripts/selfHostedFonts.test.ts`).** Was: Google Fonts received the player's IP address (both families load from `fonts.googleapis.com` / `fonts.gstatic.com` in the iOS app; the policy discloses it). Apple asks you to disclose data collected by third-party partners. IP address has no category of its own; if treated as a device identifier or location it is a gap | `client/index.html`; native-surface-audit §3; policy "Service providers" | Cheapest honest fix is self-hosting both fonts (SIL OFL), which removes the transfer and the question (deferred in the audit; it is code, so a product PR). Until then, answer as below and say so | Engineering (deferred), owner decides |
| M4 | **The PostHog on-device id** (random, stored on the device, linked to the account when signed in) is declared as User ID. Apple's "Device ID" means a device-level identifier; a random app-generated id linked to an account is normally User ID, but the choice is a judgement | `analytics.ts`; policy "Product analytics" | Keep as User ID (already declared). Not a blocker; note it in the owner log | Owner |
| M5 | **Speed beacon vs the open item in the owner checklist.** `apple-owner-checklist.md` §D asks whether the beacon needs Analytics as a purpose for Performance Data. Apple's definition of App Functionality explicitly includes "minimizing app crashes, improving scalability and performance", so the beacon fits the **existing** Performance Data entry with purpose App Functionality. It carries no identifier, and the type is declared linked anyway because server Sentry can include the account id | `rum-beacon.md`; `rum/` has no user id; policy "Speed measurements" | No change; closes the checklist item | none |
| M6 | **Provider logs keep IP addresses** (Render, Vercel, Supabase; the policy says so). Apple's rule excludes data only held transiently for real-time processing; retained request logs are arguably collected. The policy discloses it; no category fits cleanly | policy "Logs" | Leave as is, as the manifest has no matching type; keep the policy wording. Revisit if Apple asks | Owner |

The policy and manifest otherwise agree: email, user id, gameplay, product interaction, crash/performance/other diagnostics.

## 2. The manifest as shipped (parsed 2026-12-20)

```
NSPrivacyTracking = false      NSPrivacyTrackingDomains = []
Accessed API: UserDefaults, reason CA92.1
EmailAddress     linked  tracking=no  [AppFunctionality]
UserID           linked  tracking=no  [AppFunctionality, Analytics]
GameplayContent  linked  tracking=no  [AppFunctionality]
OtherUserContent linked  tracking=no  [AppFunctionality]   <- added for M2
ProductInteraction linked tracking=no [Analytics]
CrashData        linked  tracking=no  [AppFunctionality]
PerformanceData  linked  tracking=no  [AppFunctionality]
OtherDiagnosticData linked tracking=no [AppFunctionality]
```

Re-run: `python3 -c "import plistlib;d=plistlib.load(open('client/ios/App/App/PrivacyInfo.xcprivacy','rb'));print(d)"`.

## 3. Answers, category by category

Entry point in App Store Connect: App Privacy > Get Started. "Do you or your third-party partners collect data from this app?" **Yes**.
For every type below: **Linked to the user: Yes. Used for tracking: No.** Third-party partners that receive it (Supabase, PostHog, Sentry,
Google Fonts) act as processors for the listed purposes; none uses the data for advertising.

| App Store category > type | Collect? | Purposes to tick | Source in the build | Matches manifest? |
|---|---|---|---|---|
| Contact Info > Email Address | Yes | App Functionality | sign-up and sign-in, password reset (Supabase Auth) | Yes |
| Contact Info > Name, Phone, Physical Address, Other | No | | username is a handle, not a name (see User ID) | n/a |
| Health & Fitness, Financial Info, Sensitive Info, Contacts | No | | none in the code | n/a |
| Location > Precise Location | No | | no location API, no permission key | n/a |
| Location > Coarse Location | **No** (M1 resolved 2026-12-23, owner-reported; not declared in the manifest since #764) | | no location code (pinned by `privacyManifest.test.ts`); PostHog and Sentry IP discard are owner dashboard steps, confirm in dashboard | Fallback: keep Coarse Location (linked, Analytics), restore it in the manifest and set `VITE_LEGAL_POSTHOG_LOCATION=derived` for the iOS archive so the policy says PostHog may derive location |
| User Content > Gameplay Content | Yes | App Functionality | games, ratings, Daily Fritz and Puzzle Rush runs, move records, ghost profiles | Yes |
| User Content > Other User Content | Yes (M2) | App Functionality | friend requests and friendships, activity feed, reports, blocks | Yes (added) |
| User Content > Emails or Text Messages, Photos or Videos, Audio, Customer Support | No | | no free text between players; support is by email outside the app | n/a |
| Browsing History, Search History | No | | none | n/a |
| Identifiers > User ID | Yes | App Functionality, Analytics | account id; PostHog id linked at sign-in | Yes |
| Identifiers > Device ID | No (see M4) | | no IDFA/IDFV read; the random PostHog id is treated as User ID | n/a |
| Purchases | No | | no purchases or StoreKit | n/a |
| Usage Data > Product Interaction | Yes | Analytics | `session_start`, `game_opened`, `game_completed`, `share_initiated` | Yes |
| Usage Data > Advertising Data, Other Usage Data | No | | no ads; autocapture off | n/a |
| Diagnostics > Crash Data | Yes | App Functionality | Sentry errors | Yes |
| Diagnostics > Performance Data | Yes | App Functionality | Sentry 10% traces; speed beacon (M5) | Yes |
| Diagnostics > Other Diagnostic Data | Yes | App Functionality | device and OS context on Sentry events | Yes |
| Surroundings, Body, Other Data | No | | none | n/a |

**Tracking: No for every type.** No ATT prompt and no `NSUserTrackingUsageDescription` is needed: no advertising or attribution SDK,
no IDFA, `NSPrivacyTrackingDomains` is empty (grep of `client/package.json` and `Package.swift` for ad and attribution libraries: none).

## 4. Where each recipient fits

| Recipient | Sends | Linked? | In the manifest as |
|---|---|---|---|
| Supabase (auth, profile, game data) | email, hashed password (never visible to us), username, games, ratings, friends, reports, blocks | Yes | Email, User ID, Gameplay, (Other User Content, M2) |
| PostHog | named events (`analytics.ts` defines 15; the 11 tournament events cannot fire in the iOS build because tournaments are off, leaving `session_start`, `game_opened`, `game_completed`, `share_initiated`), `platform: ios`, device/OS/screen/page, anonymous id then account id | Yes after sign-in | User ID, Product Interaction, (Coarse Location only if the M1 fallback is used) |
| Sentry client | errors and 10% traces, release, device/OS; `setUser` is never called (grep), URL auth fragments redacted (`redactAuthUrlsInSentryEvent`) | No account tag | Crash, Performance, Other Diagnostic |
| Sentry server | errors and 20% traces (`server/src/index.ts:21`); the policy says reports can include account id and IP, but **no `Sentry.setUser` or `sendDefaultPii` was found in `server/src`, but some `captureException` calls attach a user id as context (for example the Fritz disconnect context in `server/src/index.ts`), so the policy sentence is the conservative, correct statement (2026-12-24 cross-check, #842)**; passwords, tokens, email fields scrubbed | Declared linked to be safe | Crash, Performance, Other Diagnostic |
| Own game server (speed beacon) | timings plus coarse device bands, no identifier, sampled at 25% of page loads | No | Performance Data |
| Google Fonts | nothing: removed (M3 resolved) | n/a | n/a |

## 5. Checklist before pressing Submit

- [ ] M1 resolved in all three places (PostHog/Sentry setting verified, manifest, this table, policy sentence).
- [ ] M2: the manifest edit is in the archived build, and Other User Content is entered in App Store Connect as in section 3.
- [ ] Archive, then Xcode Organizer > Generate Privacy Report: the aggregated report matches section 3.
- [ ] App Store Connect answers entered exactly as section 3; the preview "Data Linked to You" card lists: Contact Info, Identifiers, User Content, Usage Data, Diagnostics (and Location only if the M1 fallback is used).
- [ ] Privacy policy URL in the record is `https://playracehorse.com/privacy` and the page effective date is not older than the last data change.

## 6. Not verified

PostHog and Sentry project settings (no access); Apple's current wording of the category definitions (taken from memory of the
2025-26 questionnaire; confirm each tooltip in App Store Connect); whether production Supabase keeps auth logs beyond the policy's
statement.
