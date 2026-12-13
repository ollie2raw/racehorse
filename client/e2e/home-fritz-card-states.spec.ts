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
    current_game_number: null, streak: 5, result: null, set_result: null, rank: null, leaderboard_preview: [], ...over,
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

    for (const verification_status of ['rejected', 'pending_verification', 'legacy_unverified']) {
      test(`a finished set with verification ${verification_status} is saved, not ranked: no Placement, no Streak`, async ({ page }) => {
        await openHome(page, () => ({
          status: 200,
          body: today({ attempt_status: 'completed', next_action: 'view_results', verification_status, set_result: completedSet, streak: 7, rank: null }),
        }));
        const card = fritzCard(page);
        await expect(card.getByText('Result saved locally — not ranked')).toBeVisible({ timeout: 20_000 });
        await expect(card.getByText('Placement')).toHaveCount(0);
        await expect(card.getByText('Streak')).toHaveCount(0);
        await expect(card.getByRole('button', { name: /View Results/ })).toBeVisible();
        await expectReachableWithoutOverflow(page);
      });
    }

    test('a verified finished set keeps Placement and Streak', async ({ page }) => {
      await openHome(page, () => ({
        status: 200,
        body: today({ attempt_status: 'completed', next_action: 'view_results', verification_status: 'verified', set_result: completedSet, streak: 7, rank: 4 }),
      }));
      const card = fritzCard(page);
      await expect(card.getByText('Placement')).toBeVisible({ timeout: 20_000 });
      await expect(card.getByText('Streak')).toBeVisible();
      await expect(card.getByRole('button', { name: /View Results/ })).toBeVisible();
      await expectReachableWithoutOverflow(page);
    });

    // A 401 is handled app-wide by opening the sign-in dialog over Home (covered below); 409/500 leave the card to the player.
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
        await openHome(page, () => ({ status, body: { ok: false, error: 'nope' } }));
        const card = fritzCard(page);
        await expect(card.getByText('Status unavailable')).toBeVisible({ timeout: 20_000 });
        await card.getByRole('button', { name: /Open Daily Fritz/ }).click();
        await expect(page.getByRole('heading', { name: "Today's Race" })).toHaveCount(0, { timeout: 20_000 });
      });
    }

    test('a 401 on /today is Status unavailable and the app opens the sign-in dialog (no Play claim)', async ({ page }) => {
      await openHome(page, () => ({ status: 401, body: { ok: false, error: 'Sign in to continue.' } }));
      await expect(page.getByRole('dialog', { name: 'Sign in' })).toBeVisible({ timeout: 20_000 });
      await expect(fritzCard(page).getByText('Status unavailable')).toBeVisible();
      await expect(fritzCard(page).getByRole('button', { name: /^Play/ })).toHaveCount(0);
    });
  });
}

test.describe('Home Daily Fritz card, signed out', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('says Sign in to play, never "Not played yet today"', async ({ page }) => {
    await page.addInitScript(() => window.localStorage.setItem('hasSeenWelcome', '1'));
    await page.route((url) => url.pathname.startsWith('/api/'), (route) =>
      route.fulfill({ status: 401, json: { ok: false, error: 'Sign in to continue.' } }));
    await page.goto('/');
    const card = fritzCard(page);
    await expect(card.getByRole('button', { name: /Sign in to play|Play as guest/ })).toBeVisible({ timeout: 20_000 });
    await expect(card.getByText('Not played yet today')).toHaveCount(0);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
});
