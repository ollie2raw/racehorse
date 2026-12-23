/**
 * Devtool config for the accessibility audit (tools/a11y-audit/audit.spec.ts). Not run by CI: the main config's testDir is ./e2e.
 * Run against a dev server you started yourself, so a stale server on :5173 cannot answer for it:
 *   A11Y_BASE_URL=http://localhost:5461 npx playwright test -c tools/a11y-audit/playwright.config.ts
 * Findings land in A11Y_OUT (default ../.a11y-audit-out, untracked).
 */
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  testMatch: /(audit|flows|shots)\.spec\.ts/,
  timeout: 120_000,
  workers: 1,
  retries: 0,
  reporter: 'list',
  use: {
    baseURL: process.env.A11Y_BASE_URL ?? 'http://localhost:5461',
    storageState: { cookies: [], origins: [{ origin: process.env.A11Y_BASE_URL ?? 'http://localhost:5461', localStorage: [{ name: 'hasSeenWelcome', value: '1' }] }] },
  },
});
