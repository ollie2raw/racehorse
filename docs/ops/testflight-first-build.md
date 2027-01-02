# TestFlight: the first build (owner runbook)

Written 2026-12-23, the day Apple Developer enrolment was verified. This is the one page to follow for the first upload. It
stitches together facts that already live in [ios-release-build.md](ios-release-build.md), [ios-values-guide.md](ios-values-guide.md),
[app-store-candidate/testflight-candidate.md](app-store-candidate/testflight-candidate.md) and
[app-store-candidate/apple-owner-checklist.md](app-store-candidate/apple-owner-checklist.md); where they disagree, the project files win.

Public repo rules: never put a password, Apple ID, email address, certificate or any `VITE_*` value into a commit, PR, issue
or doc. This page lists variable **names** only.

**Evidence labels.** Each fact is tagged **[repo]** (read from the files named, on 2026-12-23) or **[Apple, unverified]** (Apple behaviour
from memory or older repo docs; nothing here was run in Xcode or App Store Connect, and Apple's pages were not re-fetched). Check every
**[Apple, unverified]** line against what the screen actually shows.

## 1. Prerequisites checklist

- [ ] **Apple Developer Program membership active** (verified 2026-12-23). Check developer.apple.com/account, Membership details.
      [Apple, unverified]
- [ ] **Accept any banner agreements** at developer.apple.com/account and in App Store Connect > Business. A free app needs no tax or
      bank details. The **Paid Apps Agreement** is only for paid apps and in-app purchases; Racehorse has none (`docs/LAUNCH_V1.md` R8),
      so leave it. [Apple, unverified]
- [ ] **A Mac with the repo**, clean tree on the commit to ship: `git status` clean, then `npm ci` at the repo root. Node 24 (`.nvmrc`; install it with nvm or fnm if `node --version` says otherwise). [repo: `testflight-candidate.md` step 1]
- [ ] **Xcode**: a release (not beta) Xcode new enough for Apple's current upload rule. The last Xcode recorded in the repo is 27.x
      (`apple-handoff.md`, `LAUNCH_V1.md` section 5). Confirm in Xcode > About Xcode that it is not a beta: App Store Connect rejects
      beta-SDK uploads. [Apple, unverified: the exact minimum Xcode/SDK for 2027 uploads; check developer.apple.com/news/upcoming-requirements]
- [ ] **Signed in to Xcode** with the owner Apple ID: Xcode > Settings > Accounts > **+** > Apple ID. The team then appears in the list.
      (Apple ID signed in to Xcode was "none" as of 2026-10-18, `apple-handoff.md`.)
- [ ] **`client/.env.ios` filled in** (section 5). The build refuses to run without it. This needs nothing from Apple.
- [ ] **Production server awake** for the TestFlight session: `https://racehorse.onrender.com/healthz` answers 200 quickly. A sleeping
      free instance takes 30 to 60 seconds and looks like a hang (`OWNER_ACTIONS.md` row 3).
- [ ] **Two iPhones** for the device pass, iOS 16.4 or later (`project.pbxproj` `IPHONEOS_DEPLOYMENT_TARGET = 16.4`).

## 2. Identifiers and version numbers (as in the project)

| Item | Value | Source |
|---|---|---|
| Bundle identifier | `com.playracehorse.dominoes` (one target, App, both Debug and Release) | `project.pbxproj` lines 320 and 343; `capacitor.config.ts` `appId` |
| Home-screen label | `Racehorse` | `Info.plist` `CFBundleDisplayName` |
| Capacitor app name | `Racehorse Dominoes` | `capacitor.config.ts` `appName` |
| Store name to enter | `Racehorse Dominoes` (30 characters or fewer; pick another if taken) | `apple-owner-checklist.md` C |
| Version (`CFBundleShortVersionString`) | `1.0` = `MARKETING_VERSION` | `project.pbxproj` lines 314 and 336 |
| Build (`CFBundleVersion`) | `1` = `CURRENT_PROJECT_VERSION` | `project.pbxproj` lines 307 and 329 |
| Devices / orientation / minimum iOS | iPhone only (`TARGETED_DEVICE_FAMILY = 1`), landscape only, iOS 16.4 | `project.pbxproj`, `Info.plist` |
| Signing style | `CODE_SIGN_STYLE = Automatic`; `DEVELOPMENT_TEAM` is set in the App target Debug and Release (committed 2026-12-28) | `project.pbxproj` |

**Rules [Apple, unverified but standard]:** the version must stay the same or rise; every upload of the same version needs a **higher
build number than any earlier upload**, even one that failed processing or was deleted. A reused build number is rejected.

**How to bump** (there is no script; see needs-code in section 8): Xcode > project navigator > **App** project > target **App** >
General > Identity: **Version** and **Build**. Xcode edits both build configurations at once. Or edit both `CURRENT_PROJECT_VERSION`
lines in `client/ios/App/App.xcodeproj/project.pbxproj`. First upload: leave `1.0 (1)`. Next upload: `1.0 (2)`, and so on. Record each
in the upload log in `testflight-candidate.md`. Commit the bump on a branch; do not leave it only on your Mac.

## 3. App Store Connect: create the app record

appstoreconnect.apple.com > Apps > **+** > New App. [Apple, unverified: field names move between releases]

| Field | Enter |
|---|---|
| Platforms | iOS |
| Name | `Racehorse Dominoes` |
| Primary language | English (U.S.) |
| Bundle ID | `com.playracehorse.dominoes` (it appears in the dropdown once registered; with automatic signing Xcode registers it on first signing, or register an explicit App ID under Certificates, Identifiers & Profiles. No capabilities.) |
| SKU | `racehorse-dominoes-ios` (internal, never shown, cannot change later) |
| User access | Full access |

**Leave blank for now** (not needed for TestFlight internal testing): Pricing (free; set before submission), App Privacy answers,
age rating, screenshots, description, keywords, support and marketing URLs, review information, version release choice. These are
submission work: [app-store-candidate/apple-owner-checklist.md](app-store-candidate/apple-owner-checklist.md) sections C and D and
[app-store-readiness.md](app-store-readiness.md). Note the TestFlight "Test Information" page may ask for a feedback email and
contact details (section 6). [Apple, unverified]

## 4. Signing in Xcode

1. `open /path/to/repo/client/ios/App/App.xcodeproj` (the repo path is yours). Wait for Swift packages to resolve: Capacitor 8.x
   (`@capacitor/ios ^8.5.2`), CapacitorPreferences, CapacitorHaptics, CapacitorShare, and the in-repo
   `packages/capacitor-keychain-storage` (`client/ios/App/CapApp-SPM/Package.swift`). [repo]
2. Target **App** > Signing & Capabilities > tick **Automatically manage signing** (already the project default) > **Team**: pick the
   owner's team. Xcode registers the App ID and creates the certificate and profile. [Apple, unverified]
3. **Capabilities to add: none.** `client/ios/App/App/App.entitlements` exists and declares `keychain-access-groups` (see "Keychain
   entitlement" below); keep it. There is no push, no Sign in
   with Apple (sign-in is email and password only, no OAuth in the code, `LAUNCH_V1.md` R7), no associated domains, no
   `UIBackgroundModes`, no `NS*UsageDescription` keys in `Info.plist`. **Do not add any capability** in the Capabilities tab. [repo]
4. The sign-in session is stored by the in-repo Keychain plugin. It only works in a **team-signed** build; an unsigned or ad-hoc build
   fails closed to signed out (`testflight-qa-checklist.md`). So test only from TestFlight. [repo]
5. `DEVELOPMENT_TEAM` is already committed in `project.pbxproj` (owner ruling 2026-12-23; a team ID is an identifier, not a credential).
   Confirm Xcode shows your team selected and leaves `project.pbxproj` unchanged.

## 5. Build the web bundle, sync, archive, upload

### 5a. Supply the values (names only; the values stay on your Mac)

`cp client/.env.ios.example client/.env.ios` (git-ignored; never commit). Fill in, in the order the guard checks
([ios-values-guide.md](ios-values-guide.md) explains where to find each):

| Names | Kind |
|---|---|
| `VITE_LEGAL_LEGAL_ENTITY_NAME`, `VITE_LEGAL_SUPPORT_EMAIL`, `VITE_LEGAL_MINIMUM_AGE`, `VITE_LEGAL_POLICY_EFFECTIVE_DATE`, `VITE_LEGAL_POSTHOG_LOCATION` | Owner decisions. The support address must really receive mail |
| `VITE_SERVER_URL` | Fixed by the guard (production server) |
| `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` | Production project, anon key only, never service-role |
| `VITE_POSTHOG_KEY`, `VITE_SENTRY_DSN` | Production keys; both required by the guard |
| `VITE_ENABLE_TOURNAMENTS` | Must be written `true` or `false`; recommended `false` |
| `VITE_ENABLE_REVIEW`, `VITE_ENABLE_GUEST_PLAY`, `VITE_ENABLE_QUICKMATCH_FRITZ_OFFER` | Leave `false` for 1.0 |

Optional: `VITE_NATIVE_SHARE_SHEET=true` only if you want the native share sheet in this build
([native-share-sheet-owner-steps.md](native-share-sheet-owner-steps.md); the native compile is unproven, so the first Xcode build is also
that test). Leave `VITE_RUM_SAMPLE_RATE` unset. The guard refuses debug switches and any secret-looking name. [repo: `.env.ios.example`,
`ios-values-guide.md`]

### 5b. Build and sync

**Use Node 24** (the version CI runs; `.nvmrc` says 24). Check `node --version` starts with `v24` before `npm ci`. The Mac used for both dry runs has only Node 25.4, so the owner should install Node 24 (nvm or fnm) before the real archive; a Node 24 build has not been run.

```sh
npm --prefix /path/to/repo/client run build:ios
```

This is the repo script (`client/package.json` `build:ios`): legal guard, env guard, `tsc -b`, `vite build --mode ios`, prerender, delete
source maps, bundle guard, `cap sync ios`, then `pinIosSpmPlatform.mjs` (re-pins the Swift package platform to iOS 16.4, which `cap sync` resets). It must end with the sync succeeding, and the sync must list **four** plugins (haptics, preferences, share, Keychain). Afterwards `git -C /path/to/repo diff --stat client/ios/App/CapApp-SPM/Package.swift` must print nothing: if it shows `CapacitorShare` removed, the install is stale (run `npm ci` at the repo root, then build again), because an archive made from that file ships without the share plugin (found in the 2026-12-24 dry run, below). A guard refusal names the bad value: fix
`client/.env.ios`, never the guard. **It has been run end to end only with dummy keys** ([dry-run log](ios-build-dry-run-2026-12-23.md)), so expect to fix a value or two. [repo]

### 5b-2. Offline pre-upload check (run before every archive)

```sh
npm --prefix /path/to/repo/client run check:ios-preupload
```

`client/scripts/iosPreUploadCheck.mjs` is read-only: no network, no Apple account, no writes. It prints PASS, WARN or FAIL per line and exits 1
on any FAIL. It never prints an env value, only variable names. It checks:

| Check | What it reads |
|---|---|
| Version and build | `MARKETING_VERSION` and `CURRENT_PROJECT_VERSION` are one well-formed value in every configuration |
| Bundle id | `com.playracehorse.dominoes` in Xcode and in `capacitor.config.ts` |
| `Info.plist` | version, build and id come from the Xcode settings; display name; launch storyboard; `ITSAppUsesNonExemptEncryption` false; landscape only; no empty `NS*UsageDescription`; no App Transport Security exceptions |
| Privacy manifest | present, in the App target Resources, tracking false, UserDefaults `CA92.1`, collected data types present |
| No dev configuration | no Release configuration inherits `debug.xcconfig` (`CAPACITOR_DEBUG = true`); no `server.url` (including the shorthand form) and no cleartext setting; Capacitor logging `none`; no localhost or LAN URL in the iOS files |
| Env (as Vite resolves it for `--mode ios`: `.env`, `.env.local`, `.env.ios`, `.env.ios.local`, plus any `VITE_*` in your shell; usually just `client/.env.ios`) | the 11 required variable names are set; `legalReleaseGuard` would pass (legal values and the speed-measurement sample rate, as the real guard does); `iosReleaseGuard` env step would pass (names only if it refuses) |

It cannot check: that the build number is higher than your last upload (only App Store Connect knows), signing, the Privacy Report,
Validate App, or the built `dist/` (that is `build:ios`'s bundle step). A green run is necessary, not sufficient.
It is not part of CI (CI has no `.env.ios`); CI runs its unit test, `client/scripts/iosPreUploadCheck.test.ts`.

### 5c. Archive and upload

1. In Xcode, set the **Build** number (section 2). Scheme **App**, destination **Any iOS Device (arm64)**. Edit Scheme > Archive >
   Build Configuration is **Release**. [repo: no shared scheme is committed; the default App scheme archives Release]
2. **Product > Archive.** The Organizer opens with the archive.
3. Organizer > the archive > right-click **Generate Privacy Report**; compare with `client/ios/App/App/PrivacyInfo.xcprivacy`. The manifest on `main` (2026-12-24) declares **no** location data type; its
   header comment says that relies on PostHog "Discard client IP data" and Sentry "Prevent Storing of IP Addresses" both being on
   (`m1-posthog-sentry-settings.md`). If either is off, Coarse Location must be declared again, in the manifest and App Privacy together.
   `ios-release-build.md` still describes the older state; the manifest file wins. [repo]
4. **Validate App** first (App Store Connect, automatic signing). Fix every error; copy every `ITMS-` warning into the upload log.
5. **Distribute App > App Store Connect > Upload** (the TestFlight and App Store option) > automatic signing > Upload.
   [Apple, unverified: menu wording]
6. **Export compliance:** the project sets `ITSAppUsesNonExemptEncryption = NO` in `Info.plist` [repo], which means the app uses only the
   encryption built into iOS (HTTPS/TLS) and no custom cryptography (a SHA-256 hash is used; `ios-release-build.md`). With the key present,
   App Store Connect should not ask the encryption question per build. If it does ask: "Does your app use encryption?" is answered per the
   standard rule that HTTPS-only counts as exempt. [Apple, unverified; confirm on screen. Not a legal opinion.]

## 6. TestFlight

1. **Processing wait.** The build shows "Processing" in App Store Connect > the app > TestFlight, often 10 to 30 minutes
   (`testflight-candidate.md`). Apple may email `ITMS-` notices to the account email after upload; log them. [Apple, unverified for timing]
2. **Missing compliance prompt:** if the build shows "Missing Compliance", open it and answer; with the plist key this should not appear.
3. **Test Information** (TestFlight tab): beta app description (one sentence: a strategy dominoes game, internal test), feedback email and
   contact details (owner-supplied; type them only there). [Apple, unverified]
4. **Internal testers:** App Store Connect > Users and Access > add each tester's Apple ID email (owner action; the email is typed only in
   App Store Connect, never in the repo). Then TestFlight > Internal Testing > **+** group (e.g. "Owner") > add testers > add the build.
   Internal testing needs no Beta App Review. [repo: `testflight-candidate.md`, `DEVICE_PASS.md` §1; Apple, unverified]
5. **On each phone:** install the TestFlight app, sign in with the invited Apple ID, accept, Install. Test only from TestFlight.
6. **What to test:** the 12 flows in [../DEVICE_PASS.md](../DEVICE_PASS.md) with [app-store-candidate/device-matrix.md](app-store-candidate/device-matrix.md)
   for results. Short version for the first install: (1) install, launch, sign up, force-quit, relaunch, still signed in; (2) Play vs
   Fritz to a result; (3) Daily Fritz; (4) Puzzle Rush; (5) Quick Match and a private room between the two phones; (6) airplane mode
   10 seconds mid-match; (7) background and lock mid-match; (8) sign out and switch account; (9) report, block, Delete account on a
   throwaway; (10) both landscape directions, safe areas, keyboard. The icon, label `Racehorse` and navy launch with no white flash.
   Quick checklist: [app-store-candidate/testflight-qa-checklist.md](app-store-candidate/testflight-qa-checklist.md).

### Common upload errors

| Symptom | Likely cause and fix |
|---|---|
| Build number rejected or "already used" | Reused `CFBundleVersion` for this version. Raise **Build** (section 2), archive again |
| Icon error (alpha or wrong size; ITMS-90717 style) | The icon must be 1024x1024, opaque, no alpha. The committed file is 1024x1024 RGB 8-bit (checked), and it is now the Racehorse R mark (brass-and-ivory R on `--bg-obsidian` #04070c, made with `generateBrandAssets.mjs` from the existing `icon-512.png` art; previews in `docs/polish-audit/fixes/app-icon/`). Xcode Validate App on the icon is not yet run (needs the archive) |
| Privacy manifest / required-reason API warning (ITMS-91053 style) | The App target declares `UserDefaults` with `CA92.1` in `PrivacyInfo.xcprivacy` (Capacitor Preferences). Compare the Privacy Report; do not remove declarations to silence a warning |
| "Invalid Bundle" / bundle ID not found | The App ID is not registered, or the record's Bundle ID differs. Both must be `com.playracehorse.dominoes` |
| No signing identity / "No account for team" | Not signed in to Xcode, or team not selected (sections 1 and 4) |
| Beta SDK / unsupported Xcode | Use a release Xcode current enough for Apple's rule (section 1) |
| Missing `Info.plist` key complaints (e.g. an `NS...UsageDescription`) | None should be needed: the app requests no permission. If Apple names one, find which API is linked before adding text |
| Upload succeeds but nothing appears | Wait; check the owner's email for `ITMS-` notices; check the App Store Connect > Activity tab. [Apple, unverified] |

**Never bypass validation.** Any error or `ITMS-` warning: stop, log it, fix it in the project (`testflight-candidate.md`).

## 7. Demo accounts for App Review (no credentials in the repo)

Plan and rules: [app-store-candidate/app-review-notes.md](app-store-candidate/app-review-notes.md) §2 and
[app-store-readiness.md](app-store-readiness.md) §4. This is the owner's step list; do it after the device pass, before submission.

1. In the **production** app (TestFlight build on a phone, or the production website), use the app's own **Sign up** screen (email and
   password; email sign-in is the only method). The server and Supabase are the production ones, so there is nothing to do in the
   Supabase dashboard; do not create users there or touch the database.
2. Create three accounts with inboxes you control (alias addresses on your own domain are fine; never a personal or reviewer address).
   Suggested handles (check they are free): A `review_demo_a` (given to App Review), B `review_demo_b` (never given out),
   C a throwaway (for testing Delete account). Confirm each email if the sign-up asks.
3. Use a password manager for every password. Never type one into the repo, a chat, an issue or a PR.
4. Play a few games on A first (a Fritz game, Daily Fritz game 1, one Puzzle Rush run) so Home, Social and ratings are not empty.
5. Keep A and B **separate from the moderation test accounts** (`production-test-accounts.md`); a blocked demo account breaks review.
6. **Where to type A's login:** App Store Connect > the app > the version page > **App Review Information** > tick Sign-in required, type
   the user name and password there only. Paste the notes block from `app-store-connect-final-drafts.md` section 5 into Notes. [Apple, unverified: field names]
7. **Multiplayer needs two people** (no bot back-fill in Quick Match, `app-review-notes.md` §2). During the review window keep account
   **B signed in on a second device** (an iPhone, or the website in a private window), and the server awake. Say so in the notes.
8. Test A's sign-in on a **fresh install** the day before submitting and on submission day. Do not change A while "In Review".

## 8. Who does what, and what is ready

Status: **ready** = nothing more to do; **needs-owner** = only the owner can; **needs-code** = a repo change is still required.

| What the agent prepares | Status | Owner clicks | Status |
|---|---|---|---|
| This runbook, `ios-release-build.md`, `ios-values-guide.md`, `device-matrix.md`, `DEVICE_PASS.md` | ready | Open Xcode, sign in with the Apple ID, select the team (sections 1, 4) | needs-owner |
| `build:ios` script with env, legal and bundle guards, then `cap sync ios` and the SPM platform pin | ready (dry-run complete with dummy keys, [ios-build-dry-run-2026-12-23.md](ios-build-dry-run-2026-12-23.md); never run with the real keys) | Create `client/.env.ios` and type the `VITE_*` values (5a) | needs-owner |
| Bundle ID `com.playracehorse.dominoes`, automatic signing style, iOS 16.4, iPhone landscape only | ready | Register the App ID (or let Xcode) and create the App Store Connect record (3) | needs-owner |
| `ITSAppUsesNonExemptEncryption = NO` in `Info.plist` | ready | Answer the encryption question only if asked (5c) | needs-owner |
| `PrivacyInfo.xcprivacy` (UserDefaults `CA92.1`, collected data types) in the App target | ready | Confirm PostHog "Discard client IP data" and Sentry "Prevent Storing of IP Addresses" are both on (the manifest declares no location, see 5c step 3; if either is off, Coarse Location must be declared again); App Privacy answers later | needs-owner |
| `App.entitlements` holds only the Keychain access group; no usage-description keys, no background modes | ready (nothing to add) | Do not add capabilities | ready |
| `DEVELOPMENT_TEAM` in `project.pbxproj` | done: committed 2026-12-28 (owner ruling 2026-12-23) | Confirm the team shows in Xcode | done |
| App icon: 1024x1024 opaque RGB PNG in the catalog | **done in code**: the R mark replaced the stock placeholder; `iosProjectSettings.test.ts` pins 1024x1024, no alpha, flat obsidian corners, mark inside the central 80%, and not-the-Capacitor-hash | Look at it on a device and run Validate App in Organizer (not verifiable without Xcode) | needs-owner (device check only) |
| Launch screen: plain navy `LaunchScreen.storyboard` | ready (a mark on it is optional) | Decide whether to add a splash mark | needs-owner |
| Version `1.0` and build `1` | ready for the first upload | Raise Build before every later upload; record in the upload log | needs-owner |
| Build-number bump helper | **needs-code**: no script exists; the bump is manual in Xcode (nice to have, P2) | none | ready |
| A shared Xcode scheme | **needs-code** (optional): none committed; Xcode's default App scheme archives Release, so not blocking | none | ready |
| Native share sheet (`@capacitor/share`) compile | **done in code**: compiles in an unsigned Debug simulator build on Xcode 27.2 (dry run); `Package.swift` now links it; device and Release builds unproven | Report whether the first build compiled (`OWNER_ACTIONS.md` row 12) | needs-owner |
| Archive, Validate, Upload (5c) | needs-owner | Product > Archive, Organizer > Validate App, Distribute App > Upload | needs-owner |
| Upload log in `testflight-candidate.md` | ready (blank) | Paste each date, build, validate result, `ITMS-` text | needs-owner |
| Internal tester group and Test Information | needs-owner | Add testers by Apple ID email in App Store Connect; create the group; add the build (6) | needs-owner |
| Device pass flows, report template | ready | Run it on two iPhones from 2027-01-11 (`DEVICE_PASS.md`) | needs-owner |
| Demo account plan and review notes block | ready | Create accounts A, B, C in the app; type A's login into App Review Information only (7) | needs-owner |

## 9. Two-iPhone recording checklist (launch gate, 12 flows)

The gate and flows are in [../DEVICE_PASS.md](../DEVICE_PASS.md) (owner ruling 2026-12-24: no launch until all 12 flows pass on two
iPhones, each with a screen recording). This is the housekeeping around it.

**Where recordings live: outside the repo.** The repo is public. Use `~/Documents/Racehorse-Device-Pass/<version>-<build>/` (for example
`1.0-1/`), one folder per TestFlight build, with subfolders `phone-A/` and `phone-B/`. Never commit, attach to a PR or issue, or paste a
recording or screenshot. They can show account names, emails in the keyboard, or room codes.

**File names:** `flow-<NN>-<phone A|B>-<YYYY-MM-DD>.mov` with `NN` zero-padded (`flow-05-A-2027-01-02.mov`). A re-run after a fix gets a
suffix: `flow-05-A-2027-01-02-rerun1.mov`. Extra clips for the D1 to D3 checks: `flow-02-A-<date>-D1-tile-sound.mov`, and so on.

**Before recording (each phone)**
- [ ] Installed from TestFlight, not Xcode; note model, iOS version and the build shown in the TestFlight app (report template, DEVICE_PASS section 4)
- [ ] Control Centre has Screen Recording; for the sound check (D1) turn the microphone off and the ringer and volume on (recording keeps system audio)
- [ ] Do Not Disturb on, low power mode off, 30% battery or more, 2 GB or more free storage
- [ ] Production server awake: `/healthz` returns 200 quickly (DEVICE_PASS section 3)
- [ ] Accounts A and B signed up and known to the owner (handles only; passwords stay in the password manager)
- [ ] Record the failure too: start recording **before** the flow starts, keep it running through the whole flow, stop after the final expected screen

**Per flow:** [ ] clip for phone A [ ] clip for phone B [ ] both clips opened and the end state is visible in each [ ] PASS or FAIL written in
[app-store-candidate/device-matrix.md](app-store-candidate/device-matrix.md) (a flow passes only if both phones pass) [ ] any failure has a
report from the DEVICE_PASS template, a P0/P1/P2 class (`docs/LAUNCH_V1.md` section 6) and, if P0, a re-run of that flow on both phones
after the fix.

**Two-phone flows (5 to 9 and the private-room parts of 6 and 8):** start both recordings, then say the time aloud or show a clock at the
start so the two clips can be lined up.

**Before sharing a clip with anyone:** the owner watches it first. Remove or trim anything showing an email, password, notification from another
app or a real person's name. Share through private storage the owner controls, never a public link.

**After the pass:** keep the folder for at least the review period of this release; note in `docs/LEAD_STATE.md` (coordinator) only the
build, the date and PASS or FAIL per flow, not the files.

## Dry-run evidence 2026-12-24

An unsigned Release archive was made on a Mac with no Apple account, signing identity, upload or login. Output went to a temp folder
outside the repo and was deleted afterwards. Public repo: variable names only; no value was read out or recorded.

| Item | Result |
|---|---|
| Tools | Xcode 27.2 (27B52), `iphoneos27.2` SDK (`DTXcode` 2720), Node 25.4.0, Capacitor 8.5.2 |
| `check:ios-preupload` | All Xcode, plist, privacy-manifest and dev-configuration checks PASS. With the owner's git-ignored `client/.env.ios` copied in, the 11-name check and the `iosReleaseGuard` env step PASS (without it, the three env checks FAIL by design). Whether the values in that file are final production values was not checked |
| `build:ios` | exit 0 in 41 s (this includes `tsc -b`, `vite build --mode ios`, prerender of 22 routes, source-map removal, bundle guard: 181 files scanned, production origins only, no service-role key; then `cap sync ios` and the SPM platform pin to 16.4) |
| Archive | `xcodebuild archive`, scheme App, Release, `generic/platform=iOS`, `CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO`: `** ARCHIVE SUCCEEDED **` in 20 s (the machine was busy with other work; one non-fatal warning: App Intents metadata extraction skipped, no AppIntents dependency) |
| Size | archive 24 MB; `App.app` 16 MB, of which `public/` (the web bundle) 15 MB in 253 files; binary arm64 only; `Frameworks/` holds Capacitor and Cordova |
| `Info.plist` as packaged | `CFBundleIdentifier` `com.playracehorse.dominoes` (the ID was changed on 2026-12-28, after this run); version `1.0`, build `1`; display name `Racehorse`; `MinimumOSVersion` 16.4; `UIDeviceFamily` [1] (iPhone); `UIRequiredDeviceCapabilities` arm64; `ITSAppUsesNonExemptEncryption` false; orientations landscape left and right only; no `NS*UsageDescription` keys, no `NSAppTransportSecurity`, no `UIBackgroundModes`. A `UISupportedInterfaceOrientations~ipad` key (landscape only) is also present; harmless for an iPhone-only target |
| Entitlements | The `.app` is "not signed at all", so there are none to read: an unsigned build proves the absence of a repo `.entitlements` file only, not what Xcode will embed when signing |
| Privacy manifest as packaged | `PrivacyInfo.xcprivacy` present in `App.app`: UserDefaults with reason `CA92.1`; collected types email address, user ID, gameplay content, other user content, product interaction (all linked, none tracking); no location type. **Superseded: `main` now declares eight types** (crash data, performance data and other diagnostic data added), see dry-run 2 below |
| Web bundle vs the ratchet | **Not the same build.** `checkBundleRatchet.mjs` (baseline from the CI-equivalent `npm run build`) reports growth on this iOS-mode build: `BotMatchScreen` 258.4 to 271.1 kB and a new 263.2 kB chunk `module`. The `--mode ios` build differs from the CI build, and this machine used an older shared install, so this is not evidence of a regression; it is also not evidence of a match. Not verified: the cause |
| Dev or local URLs in the bundle | `capacitor.config.json` in the app has no `server` and no `url`, `loggingBehavior` is `none`; no LAN address (`192.168.`, `10.0.0.`) and no tunnel host in `public/`. `localhost` and `127.0.0.1` occur only as library defaults and runtime hostname checks (the Supabase client default `http://localhost:9999`, a `new URL("http://localhost")` base, and hostname comparisons in app code); no bundled request is aimed at them. Checked by pattern search; the minified code was not read line by line |

**Found by the dry run.** The shared install used here had no `@capacitor/share`, so `cap sync` found three plugins instead of four and
rewrote `client/ios/App/CapApp-SPM/Package.swift` without `CapacitorShare`, leaving the archive without the share plugin. The build did not
fail or warn. The extra check in section 5b catches this. It is an environment fault (stale install), not a repo defect. The change was
reverted in the dry-run tree and not committed.

**Not verified (not run):** signing and any `DEVELOPMENT_TEAM`; Validate App; Distribute or upload; TestFlight processing; the Xcode
Privacy Report; entitlements of a signed build; launching the app; the native share sheet compile in an archive (its plugin was absent);
a device build with a provisioning profile; `npm ci` from a clean clone; the owner's real key values; the cause of the ratchet growth.

## Dry-run 2 evidence 2026-12-25

The first-upload path was re-run on `origin/main` `0661faab` (2026-12-25) as the owner would, from a **throwaway clone of the public
remote** (`git clone --no-local`, detached at that commit, nothing shared with any other checkout) with a fresh `npm ci`. No Apple account,
signing identity, upload or login was used. The clone, its install, the copied `client/.env.ios`, derived data and the archive were all
deleted afterwards. Variable names only; no value was read out or recorded.

| Step | Result |
|---|---|
| Tools | Xcode 27.2 (27B52). **Node 25.4.0, not 24**: Node 24 is not installed on this Mac (no nvm, fnm, volta or n) and no runtime was installed for this run. `.nvmrc` on `main` now says 24 |
| 1. `npm ci` (root) | exit 0, 903 packages added, 42 s; 4 `npm warn` lines (all `deprecated`: `inflight`, `rimraf`, `glob`, `eslint`); the audit line reports 19 vulnerabilities (not triaged here) |
| 2. Workspace builds | `game-core` and `review-engine` `tsc` builds both exit 0 (about 1 s for game-core). `build:ios` does not build them itself; `tsc -b` in the client resolved them after this step |
| 3. `check:ios-preupload` | With the owner's git-ignored `client/.env.ios` copied in (15 names set, including the 11 required): **24 of 24 lines PASS, exit 0**: version, build, bundle id, 8 `Info.plist` lines, 4 privacy-manifest lines, 5 no-dev-configuration lines, `env-names` (11), `legal-release-guard`, `ios-release-guard`. Whether the values are final production values was not checked |
| 4. `build:ios` | exit 0 in 39 s. Legal guard and env guard OK (production server, tournaments false); `tsc -b`; `vite build --mode ios` 5153 modules; prerender of 22 routes; bundle guard: **181 files scanned, production origins only, no service-role key** |
| 4b. Chunks | `BotMatchScreen` 278,103 B (278.10 kB in Vite's units, 271.6 KiB), against 277,574 B in the clean-install check of 2026-12-24 (+529 B, `main` moved). **A chunk named `module` is present: 269,559 B, one file, imported by `app-core`; its first bytes are the PostHog browser library (`browser-common`).** The 2026-12-24 growth check expected none, see "Found" below |
| 5. Plugins and `Package.swift` | `cap sync ios` ran as the last step of `build:ios` and listed **four** plugins: `@capacitor/haptics@8.0.2`, `@capacitor/preferences@8.0.1`, `@capacitor/share@8.0.4`, `@racehorse/capacitor-keychain-storage@0.1.0`. `git status --short` in the clone printed **nothing**, so `client/ios/App/CapApp-SPM/Package.swift` has no diff (it still names `CapacitorShare`). `cap sync` was not run a second time |
| 6. Archive | `xcodebuild archive -project App.xcodeproj -scheme App -configuration Release -destination 'generic/platform=iOS' CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO`, run from `client/ios/App`: `** ARCHIVE SUCCEEDED **` in 22 s (own derived-data and package folders, so the packages resolved fresh). One non-fatal warning: App Intents metadata extraction skipped (no AppIntents dependency) |
| 6b. Size | archive 24 MB, `App.app` 16 MB, of which `public/` 15 MB; `Frameworks/` holds Capacitor and Cordova |
| 6c. `Info.plist` as packaged | id `com.playracehorse.dominoes` (the ID was changed on 2026-12-28, after this run); version `1.0`, build `1`; display name `Racehorse`; `MinimumOSVersion` 16.4; `UIDeviceFamily` [1]; `ITSAppUsesNonExemptEncryption` false; orientations landscape left and right only; no `NS*UsageDescription`, no `NSAppTransportSecurity`, no `UIBackgroundModes` |
| 6d. Privacy manifest as packaged | tracking false; UserDefaults with `CA92.1`; **eight** collected types, all linked and none tracking: email address, user ID, gameplay content, other user content, product interaction, crash data, performance data, other diagnostic data |
| 6e. Native share plugin | `SharePlugin.swift` was compiled for arm64 (`CapacitorShare.build` under the Release archive intermediates) and `capacitor.config.json` in the app lists `SharePlugin` in `packageClassList` beside Haptics, Preferences and KeychainStorage. This is the first Release-configuration compile of it |
| 6f. Dev or local URLs | `capacitor.config.json` has no `server` or `url` and `loggingBehavior` is `none`. No LAN address and no tunnel host in `public/`. `http://localhost` (twice) and `http://localhost:9999` occur in the web bundle; the second is the Supabase client default seen in the earlier dry run. Pattern search only, minified code not read |
| 7. Cleanup | clone, outputs, copied `.env.ios` and derived data deleted; free disk back to 10 GiB |

**Found.**
1. **The `module` chunk is real on a clean install, and it is PostHog.** The 2026-12-24 growth check built with inert values (no
   `VITE_POSTHOG_KEY`) and saw no such chunk; this run used the owner's real names and values and a clean `npm ci`, and the chunk appears.
   So it was not stale-install drift. A likely reason is that the key switches PostHog on, so it is bundled; that cause was not tested. The
   advice in `ios-bundle-growth-check-2026-12-24.md` ("if a `module` chunk appears, stop") is wrong for a real-keys build: a `module` chunk of about 270 kB (the PostHog browser library) is expected, and `BotMatchScreen` at about 278 kB (271.6 KiB) is the current expected figure. Do not stop for either.
   Real-keys iOS sizes (about 278 kB `BotMatchScreen`, a
   270 kB `module` chunk) are the numbers to compare against next time.
2. **A clean `npm ci` fixes the share-plugin loss.** With a fresh install `cap sync` found four plugins and `Package.swift` was
   unchanged, as section 5b says it should be.
3. The dry-run 1 table above says **five** collected data types; the manifest on `main` now declares **eight**
   (crash data, performance data and other diagnostic data were added). The Privacy Report compare in 5c step 3 should expect eight.
4. `.nvmrc` on `main` is 24 (the submission-day runbook section 6.2 said 20; corrected in this PR). Section 5b of this page now says "Node 24"
   explicitly; this Mac cannot run it yet.

**Not verified (not run):** signing and any `DEVELOPMENT_TEAM`; Validate App; Distribute or upload; TestFlight processing; the Xcode
Privacy Report and the entitlements of a signed build; launching or installing the app on a simulator or a real device (the unsigned app
cannot hold a session); a build under Node 24; whether the owner's values are the final production ones; whether the `module` chunk is
the PostHog library only because a key is present; the 19 `npm audit` findings.

## Keychain entitlement (added after Sentry NODE-EXPRESS-P, error -34018)

The signed-in session lives in the iOS Keychain, which needs the `keychain-access-groups` entitlement. It is declared in
`client/ios/App/App/App.entitlements` and referenced by `CODE_SIGN_ENTITLEMENTS` for Debug and Release. Keep that file when
changing signing settings in Xcode.

- A build with no signature (the dry-run archives use `CODE_SIGNING_ALLOWED=NO`) or an ad hoc build without the entitlement has no
  Keychain access by design. The app then keeps the session in memory for that launch only: the user is signed out after a restart,
  nothing is written to Preferences, and one warning is logged per launch. This is a fallback, not a supported way to ship. Only the first Keychain call of a launch can trigger it, so a transient -34018 on that first call also falls back for the launch, while one after a successful call surfaces as an error. Sign-out still attempts the Keychain delete; a leftover legacy Preferences copy from an old install is not touched in this mode.
- A device or TestFlight build signed with the team profile gets its `application-identifier` from the provisioning profile, and the
  default access group needs no extra capability in the Apple developer portal (expected, not yet confirmed on a real build).
- Owner step: in Xcode, Signing & Capabilities for the App target, confirm the Keychain entitlement appears, then confirm on a
  TestFlight build that sign-in survives a force-quit and relaunch.

## Not verified

No Xcode or App Store Connect access was available when this was written. Everything marked **[repo]** was read from the files named on
2026-12-23. Everything marked **[Apple, unverified]**, including Apple menu wording, the current minimum Xcode, processing times and the
encryption prompt, is from memory or older repo docs and was not checked against Apple's pages. `npm run build:ios` has completed only with
dummy keys (see the dry-run log); never with real production values. Nothing was archived or uploaded.

Added 2026-12-24 with `iosPreUploadCheck.mjs`: the script and its unit test ran on a Mac checkout of `main` with no `.env.ios`, so the env
checks were exercised only against fake values in the unit test. Not verified: a run against the owner's real `.env.ios`; that the section 9
checklist items match the iOS Control Centre on the owner's iOS version; that a recording keeps system audio with the microphone off
(Apple behaviour from memory); any statement about what App Store Connect will accept.
