import { expect, test } from '@playwright/test';
import { installMobileFixture } from './fixtures/mobile/loader';
import { waitForMobileVisualStability } from './fixtures/mobile/visualHarness';

const EXPECTED_PATHS = [
  '/api/daily-fritz/today',
  '/api/ghost/profile/e2e-mobile-user',
  '/api/home/daily-summary',
  '/api/progress/journey',
];

/**
 * Request budget for a cold, signed-in Home load. Home never renders friends,
 * the activity feed or rivals, so none of those may be fetched here (they still
 * load on the Friends / profile screens that show them).
 */
test('cold signed-in Home makes no social requests and stays within the request budget', async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  const fixture = await installMobileFixture(page, 'home/not-played');
  await page.goto('/');
  await waitForMobileVisualStability(page);
  const pathsSoFar = () => fixture.seenApiCalls.map((call) => call.replace(/^GET /, '').split('?')[0]);
  // Wait for the requests Home is meant to make, not for a fixed time: on a slow runner two of them had not been issued after 1.5 s
  // (the spec failed attempt 1 and passed the retry). Then let any trailing fan-out land before counting.
  await expect.poll(() => EXPECTED_PATHS.every((path) => pathsSoFar().includes(path)), { timeout: 20_000, message: 'the cold Home requests were never made' }).toBe(true);
  await page.waitForTimeout(1500);

  const paths = pathsSoFar();

  const social = paths.filter((path) => path.startsWith('/api/social/'));
  expect(social, `social requests on Home:\n${paths.join('\n')}`).toEqual([]);
  // Exact distinct paths (a Set, so React StrictMode's dev-only double effect can't matter):
  // any new request on cold Home must be added here deliberately.
  expect([...new Set(paths)].sort(), `API paths on cold Home:\n${paths.join('\n')}`).toEqual(EXPECTED_PATHS);
});
