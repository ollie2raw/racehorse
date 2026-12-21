import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, devices } from '@playwright/test';
import { CLIENT_PORT, GAME_URL, STUB_URL } from '../../mp-playtest/ports';

/**
 * A REAL two-player match for the polish audit: the multiplayer playtest suite's supervisor (fake in-memory Supabase plus the real game
 * server on loopback) and the real client, two signed-in accounts in two browser contexts. Not part of CI.
 *   TOUR_OUT=/some/dir npx playwright test -c tooling/polish-tour/playwright.real-match.config.ts
 */
const here = path.dirname(fileURLToPath(import.meta.url));
const clientDir = path.resolve(here, '../..');

export default defineConfig({
  testDir: here,
  testMatch: /z-fritz-offer\.tour\.ts/,
  outputDir: path.join(process.env.TOUR_OUT ?? path.join(here, '.out'), 'test-results-real'),
  workers: 1,
  retries: 0,
  timeout: 15 * 60_000,
  reporter: 'list',
  use: { ...devices['iPhone 12'], baseURL: `http://localhost:${CLIENT_PORT}`, trace: 'off', screenshot: 'off' },
  webServer: [
    { command: 'node --import tsx mp-playtest/supervisor.mts', cwd: clientDir, url: 'http://127.0.0.1:3393/health', reuseExistingServer: false, timeout: 120_000 },
    {
      command: `npm run dev -- --port ${CLIENT_PORT} --strictPort`,
      cwd: clientDir,
      url: `http://localhost:${CLIENT_PORT}`,
      reuseExistingServer: false,
      timeout: 90_000,
      env: {
        ...process.env,
        VITE_SERVER_URL: GAME_URL.replace('127.0.0.1', 'localhost'),
        VITE_SUPABASE_URL: STUB_URL,
        VITE_SUPABASE_ANON_KEY: 'local-playtest-anon-key',
        VITE_ENABLE_GUEST_PLAY: 'true', // as in the playtest suite; it has no effect on the in-match layout
        VITE_ENABLE_TOURNAMENTS: 'false',
        VITE_ENABLE_REVIEW: 'false',
        VITE_ENABLE_QUICKMATCH_FRITZ_OFFER: process.env.TOUR_OFFER === '0' ? 'false' : 'true', // TOUR_OFFER=0 for the before shots
        VITE_POSTHOG_KEY: '',
        VITE_POSTHOG_HOST: '',
        VITE_SENTRY_DSN: '',
      },
    },
  ],
});
