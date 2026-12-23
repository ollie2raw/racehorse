# iOS build dry run, 2026-12-23

Evidence log for the first iOS build path, run on a Mac before the owner opens Xcode. Nothing was signed, archived or uploaded; no Apple
credentials were used. Public repo: this page lists variable **names** and public legal values only.

## Environment

macOS (Darwin 27.0.0), Xcode 27.2 (27B52) at `/Applications/Xcode.app`, Node 25.4.0, npm 11.7.0, Capacitor CLI/iOS 8.5.2,
`@capacitor/share` 8.0.4, repo base `origin/main` at `e828f22a`.

## Method

A throwaway, git-ignored `client/.env.ios` (checked with `git check-ignore`; deleted afterwards) held the five `VITE_LEGAL_*` values from
[ios-legal-values-pack.md](ios-legal-values-pack.md), `VITE_NATIVE_SHARE_SHEET=true` and the four `VITE_ENABLE_*` flags set to `false`.
The guard needs three more values, so the dry run used **well-formed dummies that work nothing**: a Supabase "anon" token built locally
with the production project ref and no valid signature, a made-up `phc_` key and a made-up Sentry DSN of the right shape. The real build
needs the real public values for `VITE_SUPABASE_ANON_KEY`, `VITE_POSTHOG_KEY` and `VITE_SENTRY_DSN` (owner step, section 5a of the
runbook). `VITE_SERVER_URL` and `VITE_SUPABASE_URL` are fixed by the guard.

## Results

| Step | Command | Result |
|---|---|---|
| Legal guard, real values | `node scripts/legalReleaseGuard.mjs ios` | passes (`Release legal configuration passed.`) |
| Legal guard, placeholders (`.env.ios.example`) | same | exit 1, nine named problems |
| Env guard | `node scripts/iosReleaseGuard.mjs env` | passes |
| Full build | `npm --prefix client run build:ios` | exit 0: `tsc -b`, `vite build --mode ios` (about 26 s), prerender of 20 routes, source maps removed, bundle guard (`182 files scanned, production origins only, no service-role key`) |
| Capacitor sync | last step of `build:ios` | web build copied to `ios/App/App/public`; four plugins found (haptics, preferences, share, Keychain) and written to `Package.swift` |
| Simulator build, no signing | `xcodebuild -project client/ios/App/App.xcodeproj -scheme App -sdk iphonesimulator -configuration Debug CODE_SIGNING_ALLOWED=NO build` (derived data under a temp dir) | first run FAILED (below); after the fix `** BUILD SUCCEEDED **`, `SharePlugin.swift` compiled for arm64 and x86_64, `SharePlugin.o` linked, web assets present in `App.app/public` |

## Failures and fixes

1. **`Package.swift` did not list `@capacitor/share`.** The committed file predated the dependency, so the first Xcode build would have
   shipped without the plugin until `cap sync` rewrote it. Fixed by committing the regenerated file with `CapacitorShare`.
2. **Xcode refused to build: `The package product 'RacehorseCapacitorKeychainStorage-product' requires minimum platform version 16.4 for
   the iOS platform, but this target supports 16.0`.** `cap sync ios` regenerates `CapApp-SPM/Package.swift` on every run and writes only the
   major version (`.iOS(.v16)`) from the Xcode deployment target (16.4). This would have hit the owner on the very first build, and again
   after every sync. Fixed with `client/scripts/pinIosSpmPlatform.mjs`, the last step of `build:ios` (after `cap sync ios`; the script resolves symlinks so it cannot silently skip), which pins the platform
   to the exact `IPHONEOS_DEPLOYMENT_TARGET` and fails loudly if the template changes. Pinned by `client/scripts/pinIosSpmPlatform.test.ts`
   (two of its tests fail on the old committed file, all pass after).
3. **Dry-run only, not a repo defect:** the shared `node_modules` of an older checkout had no `@capacitor/share`, and symlinked plugin
   folders made `cap sync` write wrong relative paths for haptics and preferences. A normal `npm ci` checkout does not have either problem.
   The committed `Package.swift` keeps the canonical paths.

## Proven

- The legal guard passes with the legal-pack values and fails with placeholders.
- `build:ios` completes end to end and its sync step runs, now including the platform pin.
- The native share sheet plugin compiles and links in an unsigned Debug simulator build on Xcode 27.2.

## Not proven

- Real production values (the three public keys above): only well-formed dummies were used.
- Release configuration, archive, signing, Validate App, upload, TestFlight processing: not attempted.
- Running the app: nothing was launched. An unsigned build has no Keychain entitlement, so sign-in cannot be tested from it (see
  [ios-testflight-readiness.md](ios-testflight-readiness.md)).
- Device builds (arm64 device SDK) and the share sheet's behaviour on a phone.
- `npm ci` from a clean clone (the dry run reused an existing install).
