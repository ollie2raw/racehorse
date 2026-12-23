import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, devices } from '@playwright/test';

/**
 * App Store screenshot capture (docs/ops/app-store-screenshots/README.md), same server and client setup as tooling/polish-tour. NOT part of CI: it lives outside client/e2e, nothing in the
 * workflows or package.json scripts runs it. Run from client/:
 *
 *   npx playwright test -c tooling/store-screenshots/playwright.config.ts store   (PNGs go to docs/ops/app-store-screenshots; STORE_OUT, STORE_SETS, STORE_ONLY override)
 *
 * It starts the same local game server the e2e suite uses (in-memory Daily Fritz store, the `Bearer e2e-daily-fritz` sign-in shim, no
 * Supabase) and a client dev server on its own port with the iOS-build flags (tournaments, guest play and review off), then adds the
 * `rh-native` class and landscape safe areas in the page, which is what the installed app does once Capacitor reports a native platform.
 */
const here = path.dirname(fileURLToPath(import.meta.url));
const clientDir = path.resolve(here, '../..');
const repoRoot = path.resolve(clientDir, '..');
const CLIENT_PORT = 5391;

export default defineConfig({
  testDir: here,
  testMatch: /.*\.tour\.ts/,
  outputDir: path.join(process.env.TOUR_OUT ?? path.join(os.tmpdir(), 'store-screenshots-run'), 'test-results'),
  workers: 1,
  retries: 0,
  timeout: 20 * 60_000,
  reporter: 'list',
  use: { ...devices['Desktop Chrome'], baseURL: `http://localhost:${CLIENT_PORT}`, trace: 'off', screenshot: 'off', navigationTimeout: 30_000, actionTimeout: 15_000 },
  webServer: [
    {
      command: 'npm run dev',
      cwd: path.join(repoRoot, 'server'),
      url: 'http://127.0.0.1:3001/ping',
      reuseExistingServer: true,
      timeout: 120_000,
      stdout: 'ignore',
      env: {
        ...process.env,
        MP_PRIVATE_CERT_MODE: '1',
        E2E_INSPECT: '1',
        E2E_AUTH_SHIM: '1',
        LIMIT_ROOM_CREATE_MAX: process.env.TOUR_ROOM_CREATE_MAX ?? '1000',
        DAILY_FRITZ_MEMORY_STORE: '1',
        DAILY_FRITZ_TEST_FIXTURES_ENABLED: 'true',
        NODE_ENV: 'development',
      },
    },
    {
      // TOUR_PROD=1 serves a production build (the measurements need real bundle behaviour, not the dev server's unbundled modules).
      command: process.env.TOUR_PROD
        ? `npx vite build --mode ios --outDir ${path.join(process.env.TOUR_OUT ?? path.join(os.tmpdir(), 'store-screenshots-run'), 'dist')} --emptyOutDir && npx vite preview --outDir ${path.join(process.env.TOUR_OUT ?? path.join(os.tmpdir(), 'store-screenshots-run'), 'dist')} --port ${CLIENT_PORT} --strictPort`
        : `npm run dev -- --port ${CLIENT_PORT} --strictPort`,
      cwd: clientDir,
      url: `http://localhost:${CLIENT_PORT}`,
      reuseExistingServer: false,
      timeout: 240_000,
      env: {
        ...process.env,
        VITE_SERVER_URL: 'http://localhost:3001',
        VITE_ENABLE_TOURNAMENTS: 'false',
        VITE_ENABLE_GUEST_PLAY: 'false',
        VITE_ENABLE_REVIEW: 'false',
        VITE_SUPABASE_URL: '',
        VITE_SUPABASE_ANON_KEY: '',
        VITE_POSTHOG_KEY: '',
        VITE_SENTRY_DSN: '',
      },
    },
  ],
});
