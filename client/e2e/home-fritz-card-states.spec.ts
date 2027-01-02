/**
 * Home Daily Fritz card states (route-mocked). Reuses the mobile fixture's dev-auth seeding and overrides only
 * GET /api/daily-fritz/today (the last-registered route wins). The card must say what the Fritz hub says:
 * an abandoned set is Locked, a finished-but-unverified set is "not ranked" with no Placement/Streak, a failed
 * request is "Status unavailable" with Retry (never Play). The failed-refresh-keeps-the-answer case is vitest-only:
 * Home refetches only at the Pacific rollover, which a fixed-clock fixture cannot cross.
 */
import { expect, test, type Page } from '@playwright/test';
import { installMobileFixture, loadMobileFixture } from './fixtures/mobile/loader';
import { waitForMobileVisualStability } from './fixtures/mobile/visualHarness';

const VIEWPORTS = [
  { width: 844, height: 390 },
  { width: 390, height: 844 },
] as const;

// The mobile fixture pins the browser clock, so "today" is the fixture's Pacific day, not the machine's.
function pacificToday(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(loadMobileFixture('home/not-played').clock));
}

function today(over: Record<string, unknown> = {}) {
  return {
    ok: true, run_date: pacificToday(), fritz_tier: 'elite', deal_size: 7, winning_score: 60, attempt_status: 'none',
    current_game_number: null, streak: 3, result: null, set_result: null, rank: null, leaderboard_preview: [], ...over,
  };
}

const completedSet = { version: 2, format: 'best_of_3', playerGamesWon: 2, fritzGamesWon: 0, totalPointDiff: 30, games: [], setWinner: 'player' };

async function openHome(page: Page, respond: (n: number) => { status: number; body: unknown }) {
  await installMobileFixture(page, 'home/not-played');
  let n = 0;
  await page.route((url) => url.pathname === '/api/daily-fritz/today', (route) => {
    n += 1;
    const { status, body } = respond(n);
    return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  });
  await page.goto('/');
  await waitForMobileVisualStability(page);
}


/**
 * Proves the click really landed on the Fritz hub: the URL is the hub's, Home's card is gone, and the hub's own
 * init-failure screen (/today is still failing) is on screen. Retries inside the hub may take a few seconds.
 */
async function expectFritzHubReached(page: Page) {
  await expect(page).toHaveURL(/\/daily-fritz(\/|\?|$)/, { timeout: 20_000 });
  await expect(page.locator('.df-fritz-loading-root, .df-pvf-root').first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole('heading', { name: 'Couldn’t load Daily Fritz' })).toBeVisible({ timeout: 45_000 });
  await expect(page.locator('.df-fritz-loading-eyebrow')).toContainText('DAILY FRITZ');
  await expect(page.getByRole('region', { name: /^Daily Fritz/ })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: "Today's Race" })).toHaveCount(0);
}

const fritzCard = (page: Page) => page.getByRole('region', { name: /^Daily Fritz/ });

async function expectReachableWithoutOverflow(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  const button = fritzCard(page).getByRole('button').first();
  await button.scrollIntoViewIfNeeded();
  const box = await button.boundingBox();
  const vp = page.viewportSize()!;
  expect(box).not.toBeNull();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(vp.width + 1);
  expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(box!.y + box!.height).toBeLessThanOrEqual(vp.height + 1);
}

for (const viewport of VIEWPORTS) {
  test.describe(`Home Daily Fritz card at ${viewport.width}x${viewport.height}`, () => {
    test.use({ viewport });

    test('an abandoned attempt is Locked today, not "Not played yet today"', async ({ page }) => {
      await openHome(page, () => ({ status: 200, body: today({ attempt_status: 'abandoned', next_action: 'locked' }) }));
      const card = fritzCard(page);
      await expect(card.getByText('Locked today')).toBeVisible({ timeout: 20_000 });
      await expect(card.getByText('Not played yet today')).toHaveCount(0);
      await expect(card.getByRole('button', { name: /View Daily Fritz/ })).toBeVisible();
      await expectReachableWithoutOverflow(page);
    });

    for (const verification_status of ['pending_verification', 'legacy_unverified']) {
      test(`a finished set with verification ${verification_status} is Not on leaderboard but keeps its Fritz streak; no Placement`, async ({ page }) => {
        await openHome(page, () => ({
          status: 200,
          body: today({ attempt_status: 'completed', next_action: 'view_results', verification_status, set_result: completedSet, streak: 3, rank: null }),
        }));
        const card = fritzCard(page);
        await expect(card.getByText('Not on leaderboard', { exact: true })).toBeVisible({ timeout: 20_000 });
        await expect(card.getByText('Saved locally — not ranked')).toHaveCount(0);
        await expect(card.getByText('Placement')).toHaveCount(0);
        await expect(card.getByText('Fritz streak')).toBeVisible();
        await expect(card.getByText('Win', { exact: true })).toBeVisible();
        await expect(card.getByRole('button', { name: /View Results/ })).toBeVisible();
        await expectReachableWithoutOverflow(page);
      });
    }

    for (const verification_status of ['rejected']) {
      test(`a finished set with verification ${verification_status} is saved, not ranked: no Placement, no Fritz streak, outcome shown`, async ({ page }) => {
        await openHome(page, () => ({
          status: 200,
          body: today({ attempt_status: 'completed', next_action: 'view_results', verification_status, set_result: completedSet, streak: 3, rank: null }),
        }));
        const card = fritzCard(page);
        await expect(card.getByText('Saved locally — not ranked')).toBeVisible({ timeout: 20_000 });
        await expect(card.getByText('Placement')).toHaveCount(0);
        await expect(card.getByText('Fritz streak')).toHaveCount(0);
        await expect(card.getByText('Win', { exact: true })).toBeVisible();
        await expect(card.getByRole('button', { name: /View Results/ })).toBeVisible();
        await expectReachableWithoutOverflow(page);
      });
    }

    test('a verified finished set keeps Placement and Streak', async ({ page }) => {
      await openHome(page, () => ({
        status: 200,
        body: today({ attempt_status: 'completed', next_action: 'view_results', verification_status: 'verified', set_result: completedSet, streak: 3, rank: 4 }),
      }));
      const card = fritzCard(page);
      await expect(card.getByText('Placement')).toBeVisible({ timeout: 20_000 });
      await expect(card.getByText('Fritz streak')).toBeVisible();
      await expect(card.getByRole('button', { name: /View Results/ })).toBeVisible();
      await expectReachableWithoutOverflow(page);
    });

    // A 401 is handled app-wide by opening the sign-in dialog over Home (covered below); 409/500 leave the card to the player.
    // The server's HTTP 429 body: the card says to wait a moment (not that the status is broken), and Retry is still offered.
    test('a 429 on /today says to wait a moment, with Retry, and fits', async ({ page }) => {
      await openHome(page, () => ({ status: 429, body: { error: 'Too many requests. Please slow down.' } }));
      const card = fritzCard(page);
      await expect(card.getByText('Busy. Wait a moment')).toBeVisible({ timeout: 20_000 });
      await expect(card.getByText('Status unavailable')).toHaveCount(0);
      await expect(card.getByRole('button', { name: 'Retry' })).toBeVisible();
      await expectReachableWithoutOverflow(page);
    });

for (const status of [409, 500]) {
      test(`a ${status} on /today is Status unavailable; the primary CTA opens the hub and Retry only refreshes`, async ({ page }) => {
        // Not request-counted: React StrictMode's dev double effect fires the load twice.
        let healthy = false;
        let todayCalls = 0;
        await openHome(page, () => { todayCalls += 1; return healthy ? { status: 200, body: today() } : { status, body: { ok: false, error: 'nope' } }; });
        const card = fritzCard(page);
        await expect(card.getByText('Status unavailable')).toBeVisible({ timeout: 20_000 });
        await expect(card.getByRole('button', { name: /^Play/ })).toHaveCount(0);
        await expectReachableWithoutOverflow(page);
        const retry = card.getByRole('button', { name: 'Retry' });
        await retry.scrollIntoViewIfNeeded();
        const box = await retry.boundingBox();
        expect(box!.height).toBeGreaterThanOrEqual(44);
        expect(box!.x + box!.width).toBeLessThanOrEqual(page.viewportSize()!.width + 1);

        // Retry refreshes in place: no navigation.
        healthy = true;
        const before = page.url();
        await retry.click();
        await expect(card.getByText('Not played yet today')).toBeVisible({ timeout: 20_000 });
        expect(page.url()).toBe(before);
        expect(todayCalls).toBeGreaterThanOrEqual(2);
      });

      test(`a ${status} on /today: "Open Daily Fritz" still reaches the Fritz hub`, async ({ page }) => {
        test.setTimeout(120_000);
        await openHome(page, () => ({ status, body: { ok: false, error: 'nope' } }));
        const card = fritzCard(page);
        await expect(card.getByText('Status unavailable')).toBeVisible({ timeout: 20_000 });
        await card.getByRole('button', { name: /Open Daily Fritz/ }).click();
        await expectFritzHubReached(page);
      });
    }

    test('a 401 on /today opens the Sign in dialog; once dismissed the card is unavailable, still reaches the hub, and Retry recovers', async ({ page }) => {
      let healthy = false;
      await openHome(page, () => (healthy ? { status: 200, body: today() } : { status: 401, body: { ok: false, error: 'Sign in to continue.' } }));
      const dialog = page.getByRole('dialog', { name: 'Sign in' });
      await expect(dialog).toBeVisible({ timeout: 20_000 });
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);

      const card = fritzCard(page);
      await expect(card.getByText('Status unavailable')).toBeVisible();
      await expect(card.getByRole('button', { name: /^Play/ })).toHaveCount(0);
      const retry = card.getByRole('button', { name: 'Retry' });
      await retry.scrollIntoViewIfNeeded();
      const box = await retry.boundingBox();
      expect(box!.height).toBeGreaterThanOrEqual(44);
      expect(box!.y).toBeGreaterThanOrEqual(0);
      expect(box!.y + box!.height).toBeLessThanOrEqual(page.viewportSize()!.height + 1);
      expect(box!.x + box!.width).toBeLessThanOrEqual(page.viewportSize()!.width + 1);

      // Retry recovers in place once the session is good again.
      healthy = true;
      await retry.click();
      await expect(card.getByText('Not played yet today')).toBeVisible({ timeout: 20_000 });
      await expect(card.getByRole('button', { name: /^Play/ })).toBeVisible();
    });

    test('a 401 on /today: after dismissing Sign in, "Open Daily Fritz" still navigates to the hub', async ({ page }) => {
      test.setTimeout(120_000);
      await openHome(page, () => ({ status: 401, body: { ok: false, error: 'Sign in to continue.' } }));
      await expect(page.getByRole('dialog', { name: 'Sign in' })).toBeVisible({ timeout: 20_000 });
      await page.keyboard.press('Escape');
      await fritzCard(page).getByRole('button', { name: /Open Daily Fritz/ }).click();
      await expectFritzHubReached(page);
    });
  });
}

test.describe('Home Daily Fritz card, signed out', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('says Play (the header owns Sign In), never "Not played yet today"', async ({ page }) => {
    await page.addInitScript(() => window.localStorage.setItem('hasSeenWelcome', '1'));
    await page.route((url) => url.pathname.startsWith('/api/'), (route) =>
      route.fulfill({ status: 401, json: { ok: false, error: 'Sign in to continue.' } }));
    await page.goto('/');
    const card = fritzCard(page);
    await expect(card.getByRole('button', { name: /^Play( as guest)?\b/ })).toBeVisible({ timeout: 20_000 });
    await expect(card.getByRole('button', { name: /sign in/i })).toHaveCount(0);
    await expect(card.getByText('Not played yet today')).toHaveCount(0);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
});
