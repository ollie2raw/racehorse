# Racehorse Dominoes 1.0 (2) · Oliver’s internal TestFlight checklist

**Owner’s Mac only.** This handoff is for testing Home on an iPhone. The cloud run did not build, sign or upload an app. Keep the signed 1.0 (1) archive and any signing material intact.

## 1 · Choose the source before starting

Oliver chose **Home first** for 1.0 (2). Archive the [#942 merge](https://github.com/ollie2raw/racehorse/commit/4be8907d5125e56cd34187aca6a7d266251b55e4) exactly. Keep #937 out even if it merges while you work.

In App Store Connect → My Apps → Racehorse Dominoes, confirm the app record uses the explicit identifier `com.playracehorse.dominoes`. Check TestFlight → iOS → Build Uploads for prior submissions, including failed or expired ones. Review internal group automatic distribution and restrict it to the intended testers before upload. Confirm your Apple Developer team owns that explicit App ID and your Xcode account has distribution access.

**Expect** version 1.0 build 2 is unused and higher than every prior 1.0 upload. **Stop** if it is taken, you cannot confirm the team and ID, or the source choice is unresolved. Do not silently renumber or use a wildcard.

## 2 · Pull and verify a clean main

From the existing Racehorse repo root in Terminal, run these commands one at a time. Stop at the first error.

```sh
git remote get-url origin
git status --porcelain=v1 --untracked-files=all
```

**Expect** origin points to ollie2raw/racehorse and status prints nothing. **Stop** for any changes. Preserve local signing edits and untracked work. Do not reset or clean them away.

```sh
git switch main
git pull --ff-only origin main
git status --porcelain=v1 --untracked-files=all
git rev-parse HEAD
git rev-parse origin/main
git merge-base --is-ancestor 4be8907d5125e56cd34187aca6a7d266251b55e4 HEAD && echo "Home included"
```

**Expect** clean status, identical main SHAs and “Home included”. **Stop** on divergence or a missing commit. Then pin the tested source before installing packages. This uses the same clean checkout.

```sh
git switch --detach 4be8907d5125e56cd34187aca6a7d266251b55e4
git rev-parse HEAD
git status --porcelain=v1 --untracked-files=all
```

**Expect** exactly `4be8907d5125e56cd34187aca6a7d266251b55e4`, clean status and detached HEAD. Record that SHA. **Stop** for any mismatch or failed CI on this commit. Do not pull or change branches again during the archive. Keep local signing edits safe when returning to main.

## 3 · Set up the toolchain and release inputs

Use a stable Xcode supported for uploads by Apple. In Xcode → Settings → Accounts select the correct team. From the repo root with nvm installed, run:

```sh
nvm install 24
nvm use 24
node --version
xcodebuild -version
npm ci
npm run build -w @racehorse/game-core
git status --short
```

**Expect** Node v24.x, the intended Xcode, a successful locked install and core build, and clean Git status. **Stop** on a different toolchain, installation error, or modified lockfile. If using another version manager, select Node 24 there.

Use the existing ignored `client/.env.ios` from the signed build. If absent, create it from `client/.env.ios.example` following [the repository values guide](https://github.com/ollie2raw/racehorse/blob/4be8907d5125e56cd34187aca6a7d266251b55e4/docs/ops/ios-values-guide.md). Confirm approved legal and public production client settings locally, no shell overrides, no dev URLs, no debug bypasses and tournaments off. Leave other release flags as approved. Never paste configuration into chat or Git.

```sh
git check-ignore client/.env.ios
test -s client/.env.ios && echo "iOS configuration present"
```

**Expect** the ignored path and confirmation. **Stop** on missing or unapproved values. Never put server secrets or service-role keys in the app.

## 4 · Build, sync and verify the four plugins

```sh
npm --prefix client run build:ios
git diff --exit-code HEAD -- client/ios/App/CapApp-SPM/Package.swift
grep -E 'iOS\(|CapacitorHaptics|CapacitorPreferences|CapacitorShare|RacehorseCapacitorKeychainStorage' client/ios/App/CapApp-SPM/Package.swift
test -s client/ios/App/App/public/index.html && echo "Bundled web entry present"
git status --short
```

**Expect** the legal, environment and bundle guards pass. The script builds in iOS mode, runs `cap sync ios` and restores the iOS 16.4 Swift package pin. Check the **sync output itself** lists all four iOS plugins — @capacitor/haptics, @capacitor/preferences, @capacitor/share and @racehorse/capacitor-keychain-storage. Expect no Package.swift diff, all four products, the 16.4 pin and the bundled entry. Review any status changes.

**Stop** for missing plugins, a changed package manifest, stale web files or a failed guard. Fix the inputs and repeat the root install and guarded build. Do not run a separate plain sync afterward because it can reset the platform pin.

## 5 · Set signing and build 2

```sh
open client/ios/App/App.xcodeproj
```

Select project **App** → target **App** → General → Identity. Keep Version **1.0**, set Build **2**. In Build Settings confirm Current Project Version is 2 for both Debug and Release. Under Signing & Capabilities select the correct paid team, automatic signing and `com.playracehorse.dominoes`. Keep `App/App.entitlements` and the app’s Keychain group. Let Swift packages resolve. Check scheme App → Edit Scheme → Archive → Release. Release Debug Information Format should be **DWARF with dSYM File**. Keep iPhone, landscape and iOS 16.4. Save, then run from the root:

```sh
npm --prefix client run check:ios-preupload
git diff --stat
```

**Expect** 1.0 (2), no FAIL lines, no unresolved warnings, only understood local build/signing edits. **Stop** on a signing error, unexpected team, profile, capability or flag, or a different build number. The offline check cannot confirm App Store Connect history or signing. Keep owner-specific changes local.

## 6 · Archive and inspect the actual app

In Xcode select scheme **App** and **Any iOS Device (arm64)**. Choose Product → Archive. In Window → Organizer → Archives select the newly dated Racehorse archive. Generate Privacy Report and compare the app and SDK declarations with the approved privacy disclosures. Right-click the archive → Show in Finder. In Terminal type `ARCHIVE=` then drag the .xcarchive from Finder onto that line and press Return. Run:

```sh
APP="$ARCHIVE/Products/Applications/App.app"
for key in CFBundleIdentifier CFBundleShortVersionString CFBundleVersion CFBundleExecutable; do
  /usr/libexec/PlistBuddy -c "Print :$key" "$APP/Info.plist"
done
codesign --verify --deep --strict --verbose=2 "$APP"
codesign -d --entitlements :- "$APP"
test -s "$APP/public/index.html" && echo "Archived web entry present"
```

**Expect** the correct bundle ID, 1.0, 2, App, valid signature, the team-prefixed application ID and Keychain access group, and bundled web files. **Stop** if archive identity, privacy report, signing or assets are wrong. If the app filename differs, inspect the archive and set APP to its actual .app path before proceeding.

## 7 · Match symbols before validation

```sh
find "$ARCHIVE/dSYMs" -name '*.dSYM' -print
for name in App Capacitor Cordova; do
  if [ "$name" = App ]; then
    bin="$APP/App"
    sym="$ARCHIVE/dSYMs/App.app.dSYM"
  else
    bin="$APP/Frameworks/$name.framework/$name"
    sym="$ARCHIVE/dSYMs/$name.framework.dSYM"
  fi
  echo "Checking $name"
  if [ ! -f "$bin" ]; then echo "No separate binary: $bin"; continue; fi
  xcrun dwarfdump --uuid "$bin"
  xcrun dwarfdump --uuid "$sym"
done
```

**Expect** each shipped binary’s arm64 UUID matches the arm64 UUID in its dSYM. File paths differ. The App executable and App.app.dSYM are mandatory. Check Capacitor.framework.dSYM and Cordova.framework.dSYM individually when those frameworks are embedded. If a framework is absent, confirm static linkage or absence in the archive and build log before marking its standalone dSYM inapplicable. Check other embedded frameworks the same way.

**Stop** on a missing or mismatched UUID, an unexplained absent framework or a symbol warning. Check the exact resolved Swift package version (the Home baseline pins capacitor-swift-pm 8.5.2) and its matching vendor symbols. A Release setting alone cannot regenerate missing symbols for a prebuilt framework. Obtain matching symbols or resolve the dependency issue and rearchive. Never rename an unrelated dSYM. Preserve the archive and matching symbols.

## 8 · Validate without uploading

Organizer → Archives → select the verified 1.0 (2) → **Validate App**. Use App Store Connect validation, the intended team and automatic signing. Keep symbol inclusion enabled where offered. Disable automatic version/build management if offered. Review the signing summary and run Validate.

**Expect** validation succeeds for 1.0 (2). Save the report and record ITMS notices. **Stop** on errors, unexplained warnings, missing symbols or number changes. Validation alone does not upload a build.

## 9 · Upload only for internal TestFlight

Organizer → **Distribute App** → **TestFlight Internal Only**. Depending on Xcode, the internal-only option can appear in the custom App Store Connect upload flow. Require an explicit internal-only selection and confirmation in the summary. Include symbols, keep 1.0 (2), verify the team and bundle ID and click **Upload** once.

**Expect** upload successful and the build appears in App Store Connect → My Apps → Racehorse Dominoes → TestFlight → iOS as Processing. **Stop** if there is only a general distribution option, the summary permits external distribution, or a symbol upload warning appears. If Apple already received the upload, record the status before any retry. Do not reuse an accepted build number. Do not submit for App Review or Beta App Review, enable public links or invite external testers.

## 10 · Confirm internal access and stop

After processing, check the build is marked **Internal Only**. Resolve any compliance prompt against the actual build. In TestFlight → Internal Testing select the intended internal group and add 1.0 (2) if it was not automatically assigned. Confirm only approved internal testers have access.

**Expect** the intended iPhone sees 1.0 (2) in TestFlight. **Stop** at internal availability. No public release. On the physical phone, install and confirm the build number, then test signed-out and signed-in Home in landscape, both Play targets, Guided, How to Play, streak accuracy, cutouts and the four lit iOS modes. Record device model, iOS version, build, source SHA and any issue. Physical acceptance remains open until Oliver reports the result.
