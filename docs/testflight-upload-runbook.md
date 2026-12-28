# TestFlight upload runbook (the 30-minute checklist)

For the first TestFlight upload (target 2026-12-30, hard stop 2027-01-08) and every one after it. This is the short, ordered checklist.
The long reference is [ops/testflight-first-build.md](ops/testflight-first-build.md): it holds the identifiers table, the full list of upload
errors, the demo-account steps and the two-iPhone recording checklist. Where this page and the project files disagree, the project files win.

Public repo rules: this page lists variable **names** only. Never paste a password, Apple ID, email address, team ID, certificate, key or any
`VITE_*` value into a commit, PR, issue or doc. Nothing here is run against App Store Connect by an agent: every step marked
**OWNER STEP** is done by the owner, by hand, in Xcode or App Store Connect.

**Evidence labels.** **[repo]** was read from the file named. **[Apple, unverified]** is Apple behaviour or menu wording from memory:
nothing in this runbook has been run in Xcode or App Store Connect, and Apple's pages were not re-fetched. If a screen differs, trust the
screen and fix this page afterwards.

## Time budget (a first upload, enrolment already done)

| Part | Minutes | Who |
|---|---|---|
| 1 Preflight on the Mac | 8 | agent or owner (step 1.1 to 1.7) |
| 2 Signing and Keychain entitlement | 4 | OWNER STEP |
| 3 Privacy manifest and App Privacy | 3 | owner reads, agent prepared |
| 4 Archive, validate, upload | 8 | OWNER STEP |
| 5 Processing (mostly waiting; do 6 meanwhile) | 10 to 30, in parallel | Apple |
| 6 Internal testers | 5 | OWNER STEP |
| 7 Tag the upload | 1 | OWNER STEP |

## 1. Preflight (nothing here needs Apple)

Run from the repo checkout on the Mac that will archive. Use absolute paths; `REPO` below is your checkout.

1. **Node 24** (`.nvmrc`): `eval "$(fnm env)"; fnm use 24; node --version` must start with `v24`. [repo]
2. **Version and build number.** Current values live in `client/ios/App/App.xcodeproj/project.pbxproj`: `MARKETING_VERSION` (the
   version, `1.0`) and `CURRENT_PROJECT_VERSION` (the build number, `1`), each set in both Debug and Release. [repo] Apple wants every
   upload of one version to have a build number higher than any earlier upload, even one that failed processing. [Apple, unverified]
   - **First upload:** leave `1.0 (1)`.
   - **Every later upload:** raise `CURRENT_PROJECT_VERSION` in both configurations (Xcode: project navigator > **App** project > target
     **App** > **General** > **Identity** > **Build**, which edits both), commit the bump through a PR, and merge it **before** archiving, so
     the archive comes from `main`.
   - The preflight script compares the build against the last **upload tag** `ios-<version>-<build>` (step 7). No such tag yet means
     "first upload" and prints a warning, not a failure. App Store Connect is the only true record of earlier uploads: check the build list
     there if the tags may be out of date.
3. **Env file, names only.** `REPO/client/.env.ios` (git-ignored; copy from `client/.env.ios.example`). It must set these 11 names, none
   empty and none still a `<placeholder>`:
   `VITE_LEGAL_LEGAL_ENTITY_NAME`, `VITE_LEGAL_SUPPORT_EMAIL`, `VITE_LEGAL_MINIMUM_AGE`, `VITE_LEGAL_POLICY_EFFECTIVE_DATE`,
   `VITE_LEGAL_POSTHOG_LOCATION`, `VITE_SERVER_URL`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_POSTHOG_KEY`, `VITE_SENTRY_DSN`,
   `VITE_ENABLE_TOURNAMENTS`. [repo: `client/scripts/iosPreUploadCheck.mjs`]
   - `VITE_ENABLE_TOURNAMENTS` must be exactly `false` (owner ruling 2026-12-26: tournaments stay dark until after launch).
   - `VITE_LEGAL_POSTHOG_LOCATION` is `discarded` (PostHog IP discard on, verified by the owner 2026-12-23; `OWNER_ACTIONS.md` rows 1 and 2).
   - The other `VITE_ENABLE_*` and `VITE_GUEST_PLAY_FUNNEL` and `VITE_ONBOARDING_FUNNEL` names stay `false` for 1.0.
     `VITE_NATIVE_SHARE_SHEET=true` for the first build (owner ruling 2026-12-23; `ops/native-share-sheet-owner-steps.md`).
   - No `localhost`, loopback or LAN address in any value. Only public, client-safe values belong in this file: never the Supabase
     service-role key or the admin secret.
4. **Build the web bundle and sync:** `npm --prefix REPO/client run build:ios`. It runs the legal and iOS guards, `tsc -b`, the Vite build,
   prerender, the bundle guard, `cap sync ios` and the Swift platform pin. A guard refusal names the bad variable: fix `client/.env.ios`,
   never the guard. The sync must list **four** plugins (haptics, preferences, share, Keychain). [repo: `ops/testflight-first-build.md` 5b]
5. **Offline project check:** `npm --prefix REPO/client run check:ios-preupload`. Read-only, names only. It covers version/build
   consistency, bundle id, `Info.plist`, the privacy manifest being in the App target, no dev configuration, and the env guards. [repo]
6. **Preflight script:** `bash REPO/scripts/testflightPreflight.sh`. Read-only. It exits non-zero and prints `FAIL` lines if any of these is
   wrong: on `main` and clean (and equal to `origin/main`), build number higher than the last `ios-*` tag, the 11 env names present
   (names printed, never values), no localhost or LAN URL in any `VITE_*` value, tournaments flag exactly `false`, and the iOS bundle
   check passes against `client/dist` (so it must run **after** step 4). That check is the web baseline plus a small documented iOS-only
   allowance (`BotMatchScreen` and the PostHog `module` chunk), printed as INFO; it is not the web ratchet, which an iOS build would always
   fail (do not read iOS sizes against `bundle-ratchet-baseline.json`). The web gate is CI. Any `FAIL`: stop, fix, run again. Do not archive on a failure.
   (If step 4 left the tree dirty, for example a changed `client/ios/App/CapApp-SPM/Package.swift`, the script fails on purpose: see
   `ops/testflight-first-build.md` 5b about a stale install.)
7. **Disk and Xcode.** At least 10 GiB free for an archive [repo: lane rule is 5.5 GiB for lanes; the archive itself needs more headroom,
   unmeasured]. A release (not beta) Xcode recent enough for Apple's current upload rule. [Apple, unverified]

## 2. Signing and the Keychain entitlement  (OWNER STEP)

1. `open REPO/client/ios/App/App.xcodeproj`. Wait for Swift packages to resolve (Capacitor, Preferences, Haptics, Share, and the in-repo
   `packages/capacitor-keychain-storage`). [repo]
2. Project navigator > **App** project > target **App** > **Signing & Capabilities** > tick **Automatically manage signing** > **Team**:
   pick your team. Xcode registers the App ID `com.racehorse.dominoes` and creates the profile. Sign in under Xcode > Settings > Accounts
   first if the team is missing. Enter the Apple ID and password only into Xcode. [Apple, unverified: menu wording]
3. **Confirm the Keychain entitlement.** On the same tab, check that a **Keychain Sharing** style entry or the entitlements file reference
   shows `App/App.entitlements` with `keychain-access-groups` (`$(AppIdentifierPrefix)com.racehorse.dominoes`). In the target's **Build
   Settings**, search "entitlements": **Code Signing Entitlements** must read `App/App.entitlements` for Debug and Release. Do not add
   any other capability (no push, no Sign in with Apple, no associated domains). [repo: `client/ios/App/App/App.entitlements`,
   `ops/testflight-first-build.md` "Keychain entitlement"]
   Why it matters: without a signed entitlement the session cannot be stored, so the app falls back to signed-out after every relaunch.
   You cannot prove the entitlement from Xcode alone; the real proof is step 5.4 below.
4. `DEVELOPMENT_TEAM` is not set in `project.pbxproj` on `main` today (0 matches, checked 2026-12-28), although the owner ruled on
   2026-12-23 that it is committed. Picking the team in step 2 makes Xcode write it. Afterwards `git status` will show a changed
   `project.pbxproj`: tell the agent, who commits that one line through a PR (ideally merged to `main` before archiving, so the archive is
   from `main`). The preflight in section 1 runs before this change; if you re-run it with only that line dirty it fails on the git checks
   by design. Better: pick the team once, merge that one line, and then do section 1 on the clean result.

## 3. Privacy manifest and App Privacy answers  (owner reads; answers are entered by the OWNER in App Store Connect)

The manifest is `client/ios/App/App/PrivacyInfo.xcprivacy` (in the App target's Resources) and the App Privacy answers must say the same
thing. [repo]

| Manifest says | App Privacy (App Store Connect > the app > **App Privacy**) must match |
|---|---|
| Tracking: no; no tracking domains | "No, we do not use data to track you" |
| Collected types: Email Address, User ID, Gameplay Content, Other User Content, Product Interaction, Crash Data, Performance Data, Other Diagnostic Data | Each declared as collected; the purposes are App Functionality and Analytics as the manifest lists them |
| No location type | No location declared (relies on PostHog "Discard client IP data" and Sentry "Prevent Storing of IP Addresses" both being **on**) |
| Required-reason API: UserDefaults, reason `CA92.1` | Nothing to enter; it must appear in the Privacy Report (step 4.3) |

Authoritative answers and the reasoning: [ops/app-store-candidate/app-privacy-answers.md](ops/app-store-candidate/app-privacy-answers.md) and
[ops/app-privacy-crosscheck-2026-12-24.md](ops/app-privacy-crosscheck-2026-12-24.md). If the Privacy Report (4.3) lists a type or a
location the manifest does not, stop: change the manifest and the answers together, never one alone.

## 4. Archive, validate, upload  (OWNER STEP)

1. Xcode toolbar: scheme **App**, destination **Any iOS Device (arm64)**. Check **Product > Scheme > Edit Scheme... > Archive > Build
   Configuration** is **Release**. [repo: no shared scheme is committed]
2. **Product > Archive.** The Organizer opens (Window > Organizer, **Archives** tab) with the new archive. [Apple, unverified: menu wording]
3. In the Organizer select the archive, right-click > **Generate Privacy Report**. Compare it with the table in section 3.
4. Click **Validate App** > App Store Connect > automatic signing > Validate. Fix every error. Copy every `ITMS-` warning into the upload
   log (`ops/app-store-candidate/testflight-candidate.md`). Do not bypass validation.
5. Click **Distribute App** > **App Store Connect** > **Upload** > automatic signing > **Upload**. [Apple, unverified: menu wording]
6. Export compliance: `Info.plist` sets `ITSAppUsesNonExemptEncryption` to false [repo], so the encryption question should not appear. If
   it does, answer from what the screen asks; HTTPS only counts as the standard exempt case. Not a legal opinion. [Apple, unverified]

## 5. What to verify while Apple processes the build  (OWNER STEP, reads only)

App Store Connect > **Apps** > Racehorse Dominoes > **TestFlight** tab (the first time, the app record must exist: see
`ops/testflight-first-build.md` section 3). [Apple, unverified: menu wording]

1. The build appears as **Processing**, then a version and build number matching what you set (`1.0 (1)`). Typical wait 10 to 30
   minutes; a missing build after an hour is a reason to check the email on the account for `ITMS-` notices and the **Activity** tab.
2. No **Missing Compliance** warning (see 4.6) and no **Invalid Binary** status. Copy any `ITMS-` text verbatim into the upload log.
3. The build row shows the Racehorse icon (not a blank square) and the right version and build number.
4. **First install on a phone** (section 6 first): sign in, force-quit, relaunch, and confirm you are **still signed in**. That is the
   proof that the Keychain entitlement works on a team-signed build. A signed-out relaunch is a blocker: abort list item 4.
5. Native share sheet: did the first Xcode build compile with it? Say yes or no (OWNER_ACTIONS row 12).

## 6. Internal testers  (OWNER STEP)

1. App Store Connect > **Users and Access** > add each tester by their Apple ID (typed only there, never in the repo). Internal testers
   must be members of the team. [Apple, unverified]
2. **TestFlight** tab > **Internal Testing** > the **+** button > create a group (for example "Owner") > add the testers > add the build.
   Internal testing needs no Beta App Review. [repo: `ops/testflight-first-build.md` section 6; Apple, unverified]
3. **Test Information** (TestFlight tab): a one-sentence beta description (a strategy dominoes game, internal test) and your feedback
   contact, typed only in App Store Connect.
4. On each iPhone: install **TestFlight** from the App Store, sign in with the invited Apple ID, open the invite, **Install**. Test only
   from TestFlight (an unsigned build cannot use the Keychain).
5. The device pass (12 flows on two iPhones, with recordings) is [DEVICE_PASS.md](DEVICE_PASS.md).

## 7. Tag the upload  (OWNER STEP, or the agent on your word)

After a successful upload, record it so the next preflight knows: `git tag ios-<version>-<build>` on the commit you archived (for example
`ios-1.0-1`), then `git push origin ios-1.0-1`. The preflight script reads these tags. Add the build to the upload log in
`ops/app-store-candidate/testflight-candidate.md`.

## 8. Rollback and abort list

Stop and do not upload (or stop using the build) if any of these is true. Nothing here deletes data or touches the server.

1. **Preflight prints any FAIL**, or `check:ios-preupload` fails. Fix the file it names, run both again. Never edit a guard to pass.
2. **Validate App reports an error**, or an `ITMS-` message you cannot explain. Do not upload; log it; fix in the project.
3. **The Privacy Report shows a data type or a location the manifest and your App Privacy answers do not.** Stop; change the manifest and
   the answers together.
4. **Sign-in does not survive force-quit and relaunch on a TestFlight install.** Treat as a P0 (Keychain entitlement or signing): stop
   adding testers, expire the build (below), report with the exact symptom. Do not ship a signed-out-after-restart build.
5. **The app talks to a non-production server, or a debug banner or localhost URL appears.** Expire the build; the env file was wrong.
6. **Tournaments appear in the app.** Expire the build; `VITE_ENABLE_TOURNAMENTS` was not `false`.
7. **Wrong build uploaded** (wrong commit, dirty tree): do not delete anything; raise the build number, rebuild from clean `main` and upload
   again. A build number is never reused, even for a build you discard. [Apple, unverified]

**How to stop a bad build reaching testers** (OWNER STEP): App Store Connect > TestFlight > the build > **Expire Build** (wording
[Apple, unverified]), or remove the build from the Internal Testing group. A TestFlight build is internal only until you submit it for
review, and App Review submission is a separate decision: uploading to TestFlight cannot publish the app. The server is unaffected by any
of this; there is nothing to roll back server-side because the upload changes no production setting.

## Not verified

No Xcode or App Store Connect access was available when this was written; every **[Apple, unverified]** line is from memory. The
preflight script was run only against fake env files and a scratch clone (names and failure paths), never against the real `client/.env.ios`
or a real archive. Whether the Keychain entitlement is accepted by Apple's provisioning for this bundle id is the open question that step
5.4 answers on a real device. The 10 GiB archive headroom figure is a guess.
