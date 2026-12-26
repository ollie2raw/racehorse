# iOS-mode bundle growth check (2026-12-24)

Question: the TestFlight dry run (`docs/ops/testflight-first-build.md`, PR #837) saw `checkBundleRatchet.mjs` report growth on the iOS-mode
build (`BotMatchScreen` 258.4 to 271.1 kB and a new 263.2 kB chunk named `module`). Is the growth real, or an artefact of the shared
`node_modules` on the build machine?

## Method

- Throwaway clone of the public remote (`git clone --no-local`, no local-only state) at `21cc2dd2` (origin/main at the time), outside the repo.
- `npm ci`, then `npm run build -w @racehorse/game-core`, as the CI `Bundle` job does. Node was v25.4.0 locally; CI uses 24 (not matched).
- Web build exactly as the CI step (`npm run build --prefix client`, inert `VITE_LEGAL_*` values), then `node scripts/checkBundleRatchet.mjs`.
- iOS-mode build exactly as the CI step "iOS bundle excludes the hidden surfaces" (`npx vite build --mode ios --outDir dist-ios`, same inert
  values), then `node scripts/checkIosBundleSurfaces.mjs`. The owner's `client/.env.ios` was not read or used; `npm run build:ios` was not run
  (it needs real production values).
- Clone, install and outputs deleted afterwards.

## Numbers

| Build | BotMatchScreen (bytes) | kB (1 kB = 1024 B) | Chunk named `module` |
|---|---|---|---|
| Baseline `client/bundle-ratchet-baseline.json` | 264,588 | 258.4 | none |
| Clean install, web build (CI-equivalent) | 264,588 | 258.4 | none |
| Clean install, iOS mode (`--mode ios`) | 277,574 | 271.1 | none |
| Dry run on the build machine, iOS mode | not recorded | 271.1 | 263.2 kB |

Ratchet on the clean web build: OK (3497.4 kB total JS, 371.6 kB gzip initial JS across 6 chunks). iOS surfaces check: OK (895 iOS modules).

## Verdict

> Update 2026-12-25: point 3 below holds only for an inert-values build. With the real `.env.ios` and a clean `npm ci`, a ~270 kB `module` chunk (PostHog) appears; see the dry-run 2 evidence in `testflight-first-build.md`.

1. The baseline is for the web build, and a clean install reproduces it byte for byte. The ratchet is healthy.
2. The BotMatchScreen growth (258.4 to 271.1 kB) is real but is not install drift: a clean `npm ci` iOS-mode build gives the same 271.1 kB.
   It is the cost of `--mode ios` versus the web build, and CI never ratchets iOS-mode sizes (it only runs the surfaces check on it). Comparing an
   iOS build to the web baseline is not a like-for-like check, so the dry run's "growth" is not a regression against any gate.
3. The extra 263.2 kB `module` chunk did NOT reproduce on a clean install in either mode (no chunk starting `module`, no file named `module.*`
   in `client/src` or `packages`). It came from something specific to the dry-run machine. The shared install there differs from the lockfile:
   a read-only version comparison of the main checkout's `node_modules` against origin/main's `package-lock.json` found 5 of 894 packages at
   other versions (`dompurify` 3.4.17 vs 3.5.2, `engine.io-client` 6.6.6 vs 6.6.9, `engine.io` 6.6.11 vs 6.6.13, `socket.io-adapter` 2.5.8 vs
   2.5.9, `ws` 8.21.0 vs 8.23.4) and 76 lockfile packages absent (many are platform-optional, not individually checked). The dry run was also
   on a branch behind origin/main. Which of these produced the `module` chunk was not tested (that needs installing into a scratch tree).

## What the owner should do before archiving

- Archive from a clean checkout of the release commit with a fresh `npm ci` (not the shared `node_modules`), Node 24 to match CI.
- Expect, in an iOS-mode build made with the real `client/.env.ios`: `BotMatchScreen` about 278 kB (278,103 B, 271.6 KiB; checked 2026-12-25 on `0661faab`) and a chunk named `module` of about 270 kB (the PostHog browser library). The inert-values build in this check saw no `module` chunk, which is why this page first said to stop if one appeared; that advice is superseded by the dry-run 2 evidence in `testflight-first-build.md`. A `module` chunk is expected, not a stop.
- Do not read iOS-mode sizes against `bundle-ratchet-baseline.json`.

## Not verified

- The cause of the `module` chunk (not reproduced); the cause of the iOS-mode vs web size difference (not investigated).
- `npm run build:ios` itself (real values needed), the prerender step in iOS mode, and Node 24 (local Node was 25.4.0).
- The dry run's exact commit and install state.
