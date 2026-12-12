/**
 * Truthful Home, signed in (route-mocked): the Daily Puzzle card reads today's Puzzle Rush state off the daily-summary the
 * Home screen already loads. Reuses the mobile fixture's dev-auth seeding (no server, no Supabase), then overrides only
 * GET /api/home/daily-summary (the last-registered route wins).
 */
import { expect, test, type Page } from '@playwright/test';
import { installMobileFixture, loadMobileFixture } from './fixtures/mobile/loader';
import { waitForMobileVisualStability } from './fixtures/mobile/visualHarness';

type SummaryBody = Record<string, unknown> & { week: Array<Record<string, unknown>> };

function baseSummary(): SummaryBody {
  const doc = loadMobileFixture('home/not-played');
  const found = doc.apiResponses.find((r) => r.method === 'GET' && r.path === '/api/home/daily-summary');
  if (!found) throw new Error('fixture has no daily-summary');
  return JSON.parse(JSON.stringify(found.body)) as SummaryBody;
}

async function openHome(page: Page, body: SummaryBody) {
  await installMobileFixture(page, 'home/not-played');
  await page.route((url) => url.pathname === '/api/home/daily-summary', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) }));
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  await waitForMobileVisualStability(page);
}

test.describe('a signed-in player, route-mocked daily summary', () => {
  test('today puzzleCompleted=true shows the finished Daily Puzzle card with View Results', async ({ page }) => {
    const body = baseSummary();
    body.week = body.week.map((d) => (d.isToday ? { ...d, puzzleCompleted: true } : d));
    await openHome(page, body);
    const card = page.getByRole('region', { name: 'Daily Puzzle completed results' });
    await expect(card).toBeVisible({ timeout: 20_000 });
    await expect(card.getByRole('button', { name: /View Results/ })).toBeVisible();
    await expect(card.getByText('Not played yet today')).toHaveCount(0);
  });

  test('today puzzleCompleted=false still says Not played yet today and offers Play', async ({ page }) => {
    await openHome(page, baseSummary());
    const card = page.getByRole('region', { name: /^Daily Puzzle/ });
    await expect(card.getByText('Not played yet today')).toBeVisible({ timeout: 20_000 });
    await expect(card.getByRole('button', { name: /Play|Continue/ })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Daily Puzzle completed results' })).toHaveCount(0);
  });

  test('a degraded summary (completion_history_unavailable) claims neither a finished puzzle nor a zeroed streak', async ({ page }) => {
    const body = baseSummary();
    body.warning = 'completion_history_unavailable';
    body.week = body.week.map((d) => ({ ...d, fritzCompleted: false, puzzleCompleted: false, complete: false }));
    body.weeklyCompletedCount = 0;
    body.currentStreakCount = 0;
    await openHome(page, body);
    const card = page.getByRole('region', { name: /^Daily Puzzle/ });
    await expect(card.getByText('Status unavailable')).toBeVisible({ timeout: 20_000 });
    await expect(card.getByText('Not played yet today')).toHaveCount(0);
    const strip = page.getByRole('region', { name: 'Daily streak status' });
    await expect(strip).toContainText(/Streak unavailable/i);
    await expect(strip).not.toContainText('/ 7 Days');
  });
});
