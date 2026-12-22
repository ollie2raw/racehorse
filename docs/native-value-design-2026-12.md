# Giving the iOS app more native value (App Review guideline 4.2): design only (2026-12-22)

Status: **design, nothing built, no native code written.** Question from `docs/ops/app-store-submission-kit.md`: the app is a Capacitor shell around the web app, so a reviewer could ask what the app adds over the website. This page designs two small additions, a **daily reminder** (local notification) and a **native share sheet**, and says what each costs.

## 1. What native value the app already has (so the gap is not overstated)
- A **custom native plugin**: `packages/capacitor-keychain-storage` (Swift) keeps the sign-in session in the iOS Keychain (`capacitorAuthStorage.ts`). The website cannot do this.
- Haptics (`@capacitor/haptics`) with a Settings switch; landscape-only native layout with safe areas; no browser chrome; the web build is bundled on the device; features not ready are hidden on native only.
(Correction: the submission kit first listed Preferences for the session; it is the Keychain. Fixed in the same pull request as this page.)
What is missing is anything the user would call a feature: nothing the app does for them when it is closed, and no native sheet.

## 2. Option A: native share sheet (smallest)
- **What:** the existing "Share Result" button (Daily Fritz, Puzzle Rush, ghost) calls the iOS share sheet through `@capacitor/share` on native, and keeps the Web Share API and the copy fallback on the web (`client/src/lib/shareOrCopy.ts` is the one place to change). Whether `navigator.share` works inside a WKWebView on iOS 16.4+ I could not verify from the repo *(memory: not reliable in embedded web views)*; the plugin removes the doubt.
- **Permission prompt:** none. **Privacy manifest and App Privacy answers:** no change expected (a share sheet collects nothing); the plugin's own privacy manifest, if it ships one, must be merged: check at `cap sync` time. **Apple settings:** none. **Entitlements:** none.
- **Dependency:** one official Capacitor plugin (`@capacitor/share` 8.x to match Capacitor 8.5), added to `client/package.json` and, through `npx cap sync ios`, to `client/ios/App/CapApp-SPM/Package.swift`. JS cost about 1 to 3 kB loaded only on native (dynamic import); native binary growth small.
- **Effort:** about half a day plus a device check of the sheet (AirDrop, Messages). **Rollback:** revert the change; no flag needed, or a build flag `VITE_ENABLE_NATIVE_SHARE` (default off) if the owner wants it switchable.

## 3. Option B: daily reminder as a local notification
- **What:** a Settings switch "Daily Fritz reminder" with a time picker (default 6 pm local). When switched on the app asks for notification permission (the system prompt; ask **only** after the player taps the switch, never at launch) and schedules a local notification such as "Today's Daily Fritz is ready." through `@capacitor/local-notifications`. Entirely on the device: no server, no push, no account data.
- **Scheduling facts:** iOS cannot run our code at notification time, so the app cannot know whether today's set is already played. Design: schedule the next 7 days; when the app opens or the player finishes today's set, cancel today's pending notification and re-arm the rest. If the player does not open the app for 7 days the reminders stop, which is the honest and quiet behaviour.
- **Permission prompt:** yes, the system alert for notifications. **Info.plist:** no usage-description key is needed for notifications (unlike camera or location); **no push entitlement and no "Push Notifications" capability** are needed for local notifications; no background modes.
- **Privacy manifest and App Privacy answers:** the notification content and schedule never leave the phone, so "Data Collected" does not change. The plugin's own privacy manifest (required-reason APIs such as UserDefaults) must be checked at `cap sync` time and merged if it declares anything the app manifest does not (`client/ios/App/App/PrivacyInfo.xcprivacy` already declares UserDefaults reason CA92.1).
- **Apple settings the owner must do:** none in App Store Connect or the Developer portal for local notifications. Update the **review notes** to say the reminder is optional, off by default, and where it is (Settings). Re-check the age rating questionnaire (no change expected).
- **Review risk:** low if opt-in, specific and never promotional (Apple's rules on notifications, *memory*: 4.5.4, apps should not require push and should not use notifications for ads without opt-in). Keep copy factual; no streak shaming; no "we miss you" messages.
- **Web:** hidden (no notifications on the website); native only through the existing `Capacitor.isNativePlatform()` gate. Behind `VITE_ENABLE_DAILY_REMINDER` (default off) so the build with the code can ship dark.
- **Dependency and size:** one official plugin (`@capacitor/local-notifications` 8.x); JS about 2 to 4 kB plus the Settings control (about 1 kB), loaded on native only; native binary growth small.
- **Effort:** about 2 to 3 days: plugin and scheduling logic, a Settings row with states (off, asking, denied: show how to enable in iOS Settings, on), unit tests with a faked plugin, a two-phone device pass for the permission flow and for rescheduling after finishing a set. **Rollback:** the flag off, then remove the plugin in a later build; scheduled notifications are cancelled when the switch is turned off.

## 4. Risk to the 2027-01-15 freeze
Both options add a native dependency, which means a **new signed build** and a device pass, in the week the device pass already happens (2027-01-11).
- Option A: low risk, cheap; fits before the freeze if the plugin lands by about 2027-01-04.
- Option B: medium risk. It adds a permission flow that nobody has tried on a device and is not needed for launch. Recommendation: **do not do B before 1.0 ships unless the owner wants extra insurance on 4.2**; it fits a 1.1. If B is wanted anyway, build it flag-off and land it before the build used for the device pass, or not at all; no native changes after 2027-01-11 except P0 fixes (`docs/OWNER_CHECKLIST_2026-12-21.md`, code freeze).
- Doing nothing is defensible: the Keychain plugin, haptics, the native layout and the interactive game are already more than a website in a frame; the review notes should state them plainly (`docs/ops/app-store-submission-kit.md` section 3).

## 5. Recommendation
1. Do **A** (native share sheet) before the freeze if the owner wants any native addition: about half a day, no permission, no privacy change.
2. Put **B** (reminder) on the 1.1 list; keep this design.
3. In both cases mention the real native pieces (Keychain plugin, haptics, landscape native layout) in the App Review notes.

## 6. Not verified
Anything on a device; Apple's current wording of 4.2 and the notification rules (see the submission kit's note on sources); whether the plugins' own privacy manifests need merging; plugin version compatibility beyond "8.x for Capacitor 8.5".
