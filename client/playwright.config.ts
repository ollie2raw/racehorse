import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, devices } from '@playwright/test';
// @ts-expect-error — build script module, not part of the app's TS program.
import { wideTextEnabled } from './scripts/wideText.mjs';

const clientDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(clientDir, '..');
// The reachability harness runs on its own port with a guaranteed-fresh dev
// server (reuseExistingServer:false below). A stale server on :5173 — one left
// running from before a postcss.config.js / breakpoint change — silently serves
// unresolved `@media (--phone)` etc. and makes the whole matrix a lie. Isolating
// the port + forcing a rebuild is the fix.
const REACHABILITY = !!process.env.REACHABILITY || !!process.env.REACHABILITY_AUTHED;
const MOBILE_VISUAL = !!process.env.MOBILE_VISUAL;
// Tournament journeys (Phase 3E): the real app against the e2e-only fake
// tournament backend (e2e/tournament-backend) on its own ports — no game
// server, no Supabase. `TOURNAMENT_E2E=1 npx playwright test`.
const TOURNAMENT_E2E = !!process.env.TOURNAMENT_E2E;
const TOURNAMENT_E2E_BACKEND_PORT = 3277;
// RH_WIDE_TEXT=1 (local only) draws page text about 7% wider (scripts/wideText.mjs). It gets its own port and a fresh client server, so a
// normal server is never reused by a wide run, or the other way round.
const WIDE_TEXT = wideTextEnabled();
const CLIENT_PORT = TOURNAMENT_E2E ? 5277 : MOBILE_VISUAL ? 5244 : REACHABILITY ? 5233 : WIDE_TEXT ? 5255 : 5173;
const baseURL = process.env.PLAYWRIGHT_BASE_URL ?? `http://localhost:${CLIENT_PORT}`;
const PHONE = { width: 390, height: 844 } as const;

// The first-visit welcome modal (useAppSessionUi → welcomeOpen) renders a
// full-screen backdrop that intercepts pointer events until dismissed. Every
// spec that isn't specifically exercising it wants it pre-dismissed; seed the
// `hasSeenWelcome` flag into the default context's storage. Specs that build
// their own `browser.newContext()` seed it themselves (see
// helpers/multiplayerMatch.ts). `welcome-modal.spec.ts` opts back out.
const WELCOME_DISMISSED = {
  cookies: [],
  origins: [
    {
      origin: `http://localhost:${CLIENT_PORT}`,
      localStorage: [{ name: 'hasSeenWelcome', value: '1' }],
    },
  ],
};

const CI = !!process.env.CI;

// Quarantine policy (docs/CODE_HEALTH_2026-12.md section 4c). A spec whose describe or test carries `{ tag: '@quarantine' }` is
// excluded from the blocking run, and `npm run e2e:quarantine` (E2E_QUARANTINE=only) runs only those, with retries 0, in the
// non-blocking CI job. Quarantine lasts at most 7 days per spec.
const QUARANTINE_ONLY = process.env.E2E_QUARANTINE === 'only';

// CI_SPEED_SCOPING.md §4 (Playwright worker parallelization, 2026-09-18):
// grouped by real, audited shared-state coupling on the CI runner -- not a
// blind numeric split. Every file below was individually checked (an
// exhaustive 23-spec pass, not just the two files originally suspected) for
// touching server-side state that isn't safely per-test: Daily Fritz's
// date-keyed in-memory store (dailyFritzMemoryStore.ts), or a shared-IP
// rate limit. Two real misclassifications were caught and corrected before
// this config existed: `fritz-play-to-completion.spec.ts` was wrongly
// grouped as touching the Daily Fritz store (it's Play vs Fritz -- kept
// serial anyway, for its own reason, below); `mobile-390.spec.ts` was
// missed entirely (its 'daily fritz setup'/'daily fritz in-game' tests
// really do start a Daily Fritz attempt). See CI_SPEED_SCOPING.md §4 for
// the full per-file reasoning, including `routing.spec.ts` and
// `spectator-mode.spec.ts`, deliberately left in the parallel group as an
// open, not-yet-decided question rather than silently guessed either way.
//
// Only the CI runner's worker budget changes here -- local dev runs stay at
// the previous workers:1 behavior (matches the existing `retries` CI-gating
// pattern below), since the state-coupling risk this split manages is
// specific to CI's shared runner IP and shared server process, not a local
// machine.
const DF_SERIAL_DESKTOP_SPECS = [
  'daily-fritz-v2.spec.ts',
  'daily-fritz-server-restore.spec.ts',
  'daily-fritz-render-loop.spec.ts',
  'desktop-shell-regressions.spec.ts',
  // Not Daily-Fritz-store-coupled (confirmed) -- grouped serial only
  // because it's the suite's single slowest file (real played-out
  // matches); whether it could safely move to the parallel group instead
  // is an open question for a later pass, not settled by this split.
  'fritz-play-to-completion.spec.ts',
];
const MULTIPLAYER_SPECS = ['multiplayer-chaos.spec.ts', 'multiplayer-in-match-reconnect.spec.ts'];

// Device-pass preflight (docs/DEVICE_PASS.md, docs/ops/webkit-device-pass-preflight.md): the specs that stand in for a DEVICE_PASS flow, run in WebKit (the engine
// of the iPhone) at iPhone landscape sizes. Off unless PW_WEBKIT=1 (the informational workflow webkit-preflight.yml sets it and runs only these two projects);
// the normal chromium jobs never see them. Each entry says which flow it covers.
const DEVICE_PASS_PREFLIGHT_SPECS = [
  'self-hosted-fonts.spec.ts', // flow 1 / 12: the real fonts load (WebKit font handling differs)
  'truthful-home-signed-out.spec.ts', // flow 1: Home signed out
  'truthful-home-signed-in.spec.ts', // flow 1: Home signed in (relaunch)
  'home-first-regular-game.spec.ts', // flow 1: new-player Home
  'drag-to-place.spec.ts', // flow 2: dragging tiles
  'fritz-end-card.spec.ts', // flow 2: result card
  'first-game-hints.spec.ts', // flow 2: first-game hints
  'daily-fritz-render-loop.spec.ts', // flow 3: Daily Fritz starts and stays mounted
  'daily-fritz-hud-clearance.spec.ts', // flow 3: Daily Fritz HUD geometry
  'puzzle-rush-play-to-completion.spec.ts', // flow 4: Puzzle Rush
  'puzzle-rush-complete-retry.spec.ts', // flow 4
  'private-lobby-short-landscape.spec.ts', // flow 6: private lobby, Leave Room in landscape
  'lobby-and-game-over-clarity.spec.ts', // flow 6: lobby and game over
  'opponent-disconnect-banner.spec.ts', // flow 8: the opponent-left banner
  'failure-states.spec.ts', // flows 1 / 7: offline, asleep server, errors
  'compact-landscape-layout.spec.ts', // flow 12: landscape layout and safe areas
  'tight-screens-geometry.spec.ts', // flow 12: tight screens
  'tiny-text-and-targets.spec.ts', // flow 12: text and touch targets
  'touch-targets-menus.spec.ts', // flow 12: menus
  'compact-touch-targets.spec.ts', // flow 12: touch targets
  'series-result-fit.spec.ts', // flow 12: result fits
];
// Cases left out of the WebKit projects, each with its reason (docs/ops/webkit-device-pass-preflight.md lists them as "still needs a real device" or as a finding):
//  - touch drags use a Chromium-only protocol session (drag-to-place), "mobile WebKit" has no mouse wheel;
//  - the two board-control cases that resize to desktop and tablet-portrait sizes (not iPhone sizes);
//  - the lobby "You" marker case: a REAL WebKit-only layout difference (marker 9 px past the card edge), listed as a finding, not hidden.
const WEBKIT_SKIP = /a touch drag places the tile|a sideways touch drag does not pick a tile up|board controls keep their whole hit area next to the emote button, (desktop|tablet portrait)/;
const WEBKIT_PREFLIGHT = process.env.PW_WEBKIT === '1';
// The preflight's runner is ~3x slower than the Chromium jobs: tests that pass in 20-31 s there hit the 30 s default (puzzle-rush-complete-retry,
// tight-screens-geometry, truthful-home-signed-out, the 667 LiveMatchScreen case: a pass in one shard, a timeout in another). Specs that set their own timeout keep it.
const WEBKIT_TEST_TIMEOUT = 90_000;
const specRegex = (files: string[]) => new RegExp(`(^|[\\\\/])(${files.map((f) => f.replace(/\./g, '\\.')).join('|')})$`);

export default defineConfig({
  testDir: './e2e',
  // Home is the first approved mobile visual baseline. Keep snapshots stable
  // across host OSes and grouped by screen/state instead of Playwright's
  // platform-suffixed default path.
  snapshotPathTemplate: '{testDir}/screenshots/{arg}{ext}',
  // Aborts the run if the client dev server is serving stale config (issue
  // #119) — see e2e/globalSetup.ts.
  globalSetup: './e2e/globalSetup.ts',
  fullyParallel: CI,
  forbidOnly: CI,
  // The quarantine run reports a flake as a failure: retrying would hide exactly what it exists to show.
  retries: QUARANTINE_ONLY ? 0 : CI ? 1 : 0,
  grep: QUARANTINE_ONLY ? /@quarantine/ : undefined,
  grepInvert: QUARANTINE_ONLY ? undefined : /@quarantine/,
  // Total worker budget for CI; each project below caps itself under this
  // via its own `workers` (Playwright limits a project's workers to
  // min(project.workers, this total) — CI_SPEED_SCOPING.md §4).
  workers: CI ? 4 : 1,
  reporter: CI ? 'github' : 'list',
  use: {
    baseURL,
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    storageState: WELCOME_DISMISSED,
    // The browser's time zone and locale are fixed, not the machine's: a spec that reads a date or a time of day (a Today / Tomorrow label, a
    // formatted time) must give the same answer on a developer's laptop and on the UTC CI runner. UTC and en-US are what CI already gets, so
    // this changes nothing there; a project that needs another zone sets `timezoneId` itself (the mobile fixtures, the tournament journeys).
    timezoneId: 'UTC',
    locale: 'en-US',
  },
  projects: TOURNAMENT_E2E ? [
    {
      name: 'chromium-tournament-e2e',
      testMatch: /tournament-e2e-.*\.spec\.ts/,
      workers: 1,
      use: { ...devices['Desktop Chrome'], timezoneId: 'America/New_York' },
    },
  ] : [
    ...(MOBILE_VISUAL ? [{
      name: 'chromium-mobile-visual',
      testMatch: ['mobile-landscape-visual.spec.ts', 'mobile-shell-contract.spec.ts', 'home-visual-conformance.spec.ts', 'solo-visual-conformance.spec.ts', 'learn-visual-conformance.spec.ts', 'board-routing-visual.spec.ts'],
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 844, height: 390 },
        deviceScaleFactor: 1,
        timezoneId: 'America/Los_Angeles',
        reducedMotion: 'reduce' as const,
      },
    }] : []),
    // Daily-Fritz-store-coupled mobile test -- see DF_SERIAL_DESKTOP_SPECS'
    // comment above. Split out of the general chromium-mobile project
    // (below) specifically so it can stay workers:1 while
    // mobile-390-hub-containment.spec.ts (not DF-coupled) parallelizes.
    {
      name: 'chromium-mobile-df-serial',
      testMatch: ['mobile-390.spec.ts'],
      workers: 1,
      use: {
        ...devices['Pixel 5'],
        viewport: PHONE,
      },
    },
    {
      name: 'chromium-mobile',
      testMatch: /mobile-390.*\.spec\.ts/,
      testIgnore: ['mobile-390.spec.ts'],
      use: {
        ...devices['Pixel 5'],
        viewport: PHONE,
      },
    },
    ...(WEBKIT_PREFLIGHT
      ? [
          {
            name: 'webkit-iphone-844',
            testMatch: specRegex(DEVICE_PASS_PREFLIGHT_SPECS),
            timeout: WEBKIT_TEST_TIMEOUT,
            grepInvert: WEBKIT_SKIP,
            use: { ...devices['iPhone 14 landscape'] },
          },
          {
            name: 'webkit-iphone-667',
            testMatch: specRegex(DEVICE_PASS_PREFLIGHT_SPECS),
            timeout: WEBKIT_TEST_TIMEOUT,
            grepInvert: WEBKIT_SKIP,
            use: { ...devices['iPhone 12'], viewport: { width: 667, height: 375 }, screen: { width: 667, height: 375 } },
          },
        ]
      : []),
    // WebKit is verified locally; CI only installs Chromium. Local runs stay
    // serial regardless (workers:1 above), so no DF-serial/parallel split is
    // needed here -- this project is unaffected by the CI worker change.
    ...(!CI
      ? [
          {
            name: 'webkit-short-landscape',
            testMatch: /private-lobby-short-landscape\.spec\.ts/,
            use: { ...devices['iPhone 12'] },
          },
          {
            name: 'webkit-mobile',
            testMatch: /mobile-390.*\.spec\.ts/,
            use: {
              ...devices['iPhone 12'],
              viewport: PHONE,
            },
          },
        ]
      : []),
    {
      name: 'chromium-df-serial',
      testMatch: DF_SERIAL_DESKTOP_SPECS,
      workers: 1,
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'chromium-multiplayer',
      testMatch: MULTIPLAYER_SPECS,
      // Parallelize the two files against each other, but at a lower cap
      // than the general pool -- these are the specs most likely to
      // legitimately burst requests (chaos/reconnect scenarios), so this
      // keeps shared-IP rate-limit headroom (CI_SPEED_SCOPING.md §4 point 2).
      // multiplayer-in-match-reconnect.spec.ts already self-serializes its
      // own tests (`test.describe.configure({ mode: 'serial' })`); this
      // only governs whether the two FILES can run concurrently with each
      // other.
      workers: 2,
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'chromium',
      testIgnore: [
        /tournament-e2e-.*\.spec\.ts/,
        /mobile-landscape-visual\.spec\.ts/,
        /mobile-shell-contract\.spec\.ts/,
        /solo-visual-conformance\.spec\.ts/,
        /learn-visual-conformance\.spec\.ts/,
        /board-routing-visual\.spec\.ts/,
        /mobile-390.*\.spec\.ts/,
        /mobile-reachability\.spec\.ts/,
        ...DF_SERIAL_DESKTOP_SPECS,
        ...MULTIPLAYER_SPECS,
      ],
      use: { ...devices['Desktop Chrome'] },
    },
    // Repo-wide mobile reachability harness (tap targets + h-overflow across
    // 21 routes × 3 viewports). Sets its own viewport per test. Opt-in via
    // REACHABILITY=1 (npm run e2e:reachability) so it stays out of the blocking
    // `e2e` gate until its matrix is green. See docs/breakpoints.md.
    ...(process.env.REACHABILITY && !process.env.REACHABILITY_AUTHED
      ? [
          {
            name: 'mobile-reachability',
            testMatch: /mobile-reachability\.spec\.ts/,
            use: { ...devices['Desktop Chrome'] },
            // Each test settles, then measures twice 500ms apart; live-socket
            // routes can burn the full settle cap. 90s keeps well clear.
            timeout: 90_000,
          },
        ]
      : []),
    // Authenticated reachability pass (issue #116) — same matrix, signed in via
    // the .auth/daily-fritz-qa.json fixture so /friends, /stats, /settings etc.
    // render real content. Local-only, informational; auto-skips without a
    // fixture. `npm run e2e:reachability:authed`.
    ...(process.env.REACHABILITY_AUTHED
      ? [
          {
            name: 'mobile-reachability-authed',
            testMatch: /mobile-reachability\.spec\.ts/,
            use: { ...devices['Desktop Chrome'] },
            timeout: 90_000,
          },
        ]
      : []),
  ],
  webServer: process.env.PLAYWRIGHT_SKIP_WEBSERVER
    ? undefined
    : TOURNAMENT_E2E
    ? [
        {
          command: 'npx tsx e2e/tournament-backend/fakeTournamentBackend.ts',
          cwd: clientDir,
          url: `http://127.0.0.1:${TOURNAMENT_E2E_BACKEND_PORT}/ping`,
          reuseExistingServer: false,
          timeout: 60_000,
          env: { ...process.env, TOURNAMENT_E2E_BACKEND_PORT: String(TOURNAMENT_E2E_BACKEND_PORT) },
        },
        {
          command: `npm run dev -- --port ${CLIENT_PORT} --strictPort`,
          cwd: clientDir,
          url: `http://localhost:${CLIENT_PORT}`,
          reuseExistingServer: false,
          timeout: 60_000,
          env: {
            ...process.env,
            VITE_SERVER_URL: `http://localhost:${TOURNAMENT_E2E_BACKEND_PORT}`,
            VITE_ENABLE_TOURNAMENTS: 'true',
            // No Supabase and no PostHog: the e2e sign-in and the capture seam stand in.
            VITE_SUPABASE_URL: '',
            VITE_SUPABASE_ANON_KEY: '',
            VITE_POSTHOG_KEY: '',
            VITE_E2E_ANALYTICS_CAPTURE: '1',
          },
        },
      ]
    : [
        {
          command: 'npm run dev',
          cwd: path.join(repoRoot, 'server'),
          url: 'http://127.0.0.1:3001/ping',
          reuseExistingServer: !process.env.CI,
          timeout: 120_000,
          // The game server logs to stdout. Playwright discards it by default, which left CI-only multiplayer failures
          // with no server-side evidence at all; pipe it in CI so the log carries the server's own error.
          stdout: process.env.CI ? 'pipe' : 'ignore',
          env: {
            ...process.env,
            // Unlock winningScore=5 so rematch/leave protocol proof can finish in E2E.
            MP_PRIVATE_CERT_MODE: '1',
            E2E_INSPECT: '1',
            // Explicit opt-in for the `Bearer e2e-daily-fritz` identity shim (refused on hosted runtimes and production Supabase).
            E2E_AUTH_SHIM: '1',
            // Every spec and worker reaches this server from one IP, and the production limit (10 room:create per minute per IP) throttled
            // the lobby specs: the server answered `rate_limited`, the client ignores that event, and no retry inside the window could help.
            // No e2e spec asserts the limiter (it has server unit tests), so lift it for the server this config launches.
            LIMIT_ROOM_CREATE_MAX: '1000',
            DAILY_FRITZ_MEMORY_STORE: '1',
            DAILY_FRITZ_TEST_FIXTURES_ENABLED: 'true',
            NODE_ENV: process.env.NODE_ENV === 'production' ? 'development' : (process.env.NODE_ENV ?? 'development'),
          },
        },
        {
          command: `npm run dev -- --port ${CLIENT_PORT} --strictPort`,
          cwd: clientDir,
          url: `http://localhost:${CLIENT_PORT}`,
          // Reachability always builds fresh — never inherit a stale server's
          // unresolved custom-media. Other projects keep the reuse convenience.
          reuseExistingServer: REACHABILITY || MOBILE_VISUAL || WIDE_TEXT ? false : !process.env.CI,
          timeout: 60_000,
          env: {
            ...process.env,
            VITE_SERVER_URL: 'http://localhost:3001',
            // Guest play is off in every shipped build. It only ever changes how an ANONYMOUS user is treated, and no
            // other spec seeds one, so turning it on for the e2e dev server lets guest-play.spec.ts exercise the guest UI.
            VITE_ENABLE_GUEST_PLAY: 'true',
            // Quick Match "Play Fritz instead (unrated)" is off in every shipped build until a device pass; the e2e dev server turns it on so the state spec can see it.
            VITE_ENABLE_QUICKMATCH_FRITZ_OFFER: 'true',
            // journey-premium-*.spec.ts run anonymously and need to reach
            // Journey content, which is otherwise gated to the admin
            // account (see isAdminUser.ts) — never set outside this
            // Playwright-launched dev server.
            VITE_E2E_ADMIN_BYPASS: MOBILE_VISUAL ? '0' : '1',
            ...(MOBILE_VISUAL ? { VITE_ADMIN_EMAIL: 'mobile-visual-admin@racehorse.test' } : {}),
          },
        },
      ],
});
