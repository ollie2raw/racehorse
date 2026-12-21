import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, devices } from '@playwright/test';
import { CLIENT_PORT, GAME_URL, STUB_URL } from './mp-playtest/ports';

/**
 * Multiplayer playtest suite. Entirely local: a supervisor starts a fake Supabase and the real game server on loopback
 * ports, and a Vite dev server serves the real client pointed at both. Nothing here can reach a hosted service.
 *   npm run e2e:mp-playtest --prefix client
 */
const clientDir = path.dirname(fileURLToPath(import.meta.url));
// Set MP_PLAYTEST_CLIENT_DIST to a directory built with `vite build` to serve that production bundle (no StrictMode, no dev
// transforms) with `vite preview` instead of the dev server. The build itself must bake in the same local VITE_* values below.
const prodDist = process.env.MP_PLAYTEST_CLIENT_DIST;

export default defineConfig({
  testDir: './mp-playtest',
  testMatch: /scenarios\/.*\.spec\.ts/,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 240_000,
  reporter: [['list'], ['json', { outputFile: process.env.MP_PLAYTEST_JSON ?? 'test-results/mp-playtest.json' }]],
  use: { ...devices['iPhone 12'], baseURL: `http://localhost:${CLIENT_PORT}`, trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  projects: [{ name: 'mp-playtest-iphone', use: { browserName: 'chromium', isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 } } }],
  webServer: [
    {
      command: 'node --import tsx mp-playtest/supervisor.mts',
      cwd: clientDir,
      url: 'http://127.0.0.1:3393/health',
      reuseExistingServer: false,
      timeout: 120_000,
    },
    {
      command: prodDist ? `npx vite preview --outDir ${prodDist} --port ${CLIENT_PORT} --strictPort` : `npm run dev -- --port ${CLIENT_PORT} --strictPort`,
      cwd: clientDir,
      url: `http://localhost:${CLIENT_PORT}`,
      reuseExistingServer: false,
      timeout: 90_000,
      env: {
        ...process.env,
        VITE_SERVER_URL: GAME_URL.replace('127.0.0.1', 'localhost'),
        VITE_SUPABASE_URL: STUB_URL,
        VITE_SUPABASE_ANON_KEY: 'local-playtest-anon-key',
        VITE_ENABLE_GUEST_PLAY: 'true',
        // The Quick Match "Play Fritz instead (unrated)" offer (scenario 12); off in every shipped build until a device pass.
        VITE_ENABLE_QUICKMATCH_FRITZ_OFFER: 'true',
        VITE_POSTHOG_KEY: '',
        VITE_POSTHOG_HOST: '',
        VITE_SENTRY_DSN: '',
      },
    },
  ],
});
