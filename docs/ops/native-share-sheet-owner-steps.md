# Native share sheet: owner steps

What it is: with the build-time flag `VITE_NATIVE_SHARE_SHEET=true`, the Share Result button in the iOS app opens the real iOS share sheet through
the Capacitor Share plugin (`@capacitor/share`). The text is exactly what the Daily Fritz card already builds (see `VITE_DAILY_FRITZ_SHARE_CARD`).
No permission prompt, no new data, nothing is sent to a server. On the web the flag does nothing.

**Not verified: the native compile.** The JavaScript side is unit-tested with the plugin mocked. Nothing has been built in Xcode with this plugin
yet, so the first real Xcode build is the first proof that it compiles and that the sheet opens on a device.

## Steps

1. Pull the PR branch (or main after it merges) and run `npm ci` at the repo root. This installs `@capacitor/share`.
   If `package-lock.json` in the PR lacks the new package, run `npm install --package-lock-only --workspace client @capacitor/share@^8.0.4`
   and commit the lockfile first.
2. Build the web bundle with the flag on, then sync iOS:
   `VITE_NATIVE_SHARE_SHEET=true npm run build --prefix client` (with your usual release env), then `npx cap sync ios` from `client/`.
   `cap sync` regenerates `client/ios/App/CapApp-SPM/Package.swift` so it lists `CapacitorShare`. Commit that generated change if it differs.
3. Open the project in Xcode, let Swift Package Manager resolve, build to a device or simulator. Expect no new permission strings in `Info.plist`.
4. On the Daily Fritz result card tap Share Result: the iOS share sheet should open with the card text. Cancel it: nothing is copied and no toast shows (treated as dismissed; iOS rejects with "Share canceled"). A real plugin error still copies. Turn on airplane mode: it still works, nothing goes to a server.
5. This is first seen in the TestFlight build: set the flag in the build environment used for that archive.

## Rollback

Unset `VITE_NATIVE_SHARE_SHEET` and rebuild. Behaviour returns to the Web Share / copy path used today. The native plugin stays installed but is never called.

## Privacy manifest

Checked against the packed `@capacitor/share@8.0.4` tarball: it ships no `PrivacyInfo.xcprivacy`, and `SharePlugin.swift` only builds and presents a
`UIActivityViewController`. A grep for `UserDefaults`, `stat(`, file creation/modification dates, `systemUptime`, `volumeAvailableCapacity`,
`FileManager`, `URLResourceKey` and `activeInputModes` finds nothing. So no new `NSPrivacyAccessedAPITypes` entry is needed and the app's
`client/ios/App/App/PrivacyInfo.xcprivacy` is unchanged. The plugin collects no data. Re-check if the plugin version changes.
