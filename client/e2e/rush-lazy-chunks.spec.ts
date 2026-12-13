import { expect, test, type Page, type Route } from '@playwright/test';

/**
 * Puzzle Rush lazy chunks: the run view (PuzzleRushActiveRun) and the
 * leaderboard (PuzzleRushLeaderboardScreen) are separate async chunks. When one
 * fails to download, the player must see the in-screen "This screen didn't load"
 * panel with Try again / Back / Reload app. Some browsers cache a failed
 * dynamic import(), so Try again may not recover in place; Reload app (a
 * cache-busted reload) is the guaranteed recovery once the network is back.
 * The Rush APIs are route-mocked (no backend); the chunk requests are aborted
 * with page.route on the Vite module URL.
 */

const RUN = {
  id: 'run-e2e-1',
  userId: 'e2e-user-1',
  username: 'e2e',
  status: 'in_progress',
  startedAt: '2026-08-20T10:00:00.000Z',
  endedAt: null,
  totalScore: 0,
  puzzlesSolved: 0,
  clientReportedScore: 0,
  invalidatedReason: null,
  configVersion: 1,
};

const STAGES = [
  { key: 'warm_up', label: 'Warm-Up', fromOrdinal: 1, toOrdinal: 3, maxPointsPerPuzzle: 100, puzzleCount: 3 },
  { key: 'building', label: 'Building', fromOrdinal: 4, toOrdinal: 8, maxPointsPerPuzzle: 250, puzzleCount: 5 },
  { key: 'master', label: 'Master', fromOrdinal: 9, toOrdinal: 15, maxPointsPerPuzzle: 500, puzzleCount: 7 },
];

const PUZZLE = {
  ordinal: 1,
  puzzleId: 'pool-1',
  startingBoard: { mainLine: [], leftEnd: 0, rightEnd: 0, leftEndIsDouble: false, rightEndIsDouble: false, hubDoubles: [] },
  startingHand: [{ low: 1, high: 2 }],
  maxMoves: 1,
  puzzleType: 'one_turn_high_score',
  tier: 'quick_line',
  dealSize: 14,
  targetScore: 999,
  maxPoints: 100,
  stageKey: 'warm_up',
  stageLabel: 'Warm-Up',
  isStageStart: true,
};

// The client calls the API cross-origin with credentials, so the mock must echo
// the origin and answer the preflight explicitly.
const json = (route: Route, status: number, body: unknown) =>
  route.fulfill({
    status,
    contentType: 'application/json',
    headers: {
      'access-control-allow-origin': route.request().headers()['origin'] ?? '*',
      'access-control-allow-credentials': 'true',
      'access-control-allow-headers':
        route.request().headers()['access-control-request-headers'] ?? 'authorization,content-type',
      'access-control-allow-methods': 'GET,POST,OPTIONS',
    },
    body: JSON.stringify(body),
  });

async function mockRush(page: Page) {
  await page.route('**/api/puzzle-rush/**', async (route) => {
    const url = route.request().url();
    if (route.request().method() === 'OPTIONS') return json(route, 204, {});
    if (url.includes('/today')) {
      return json(route, 200, {
        ok: true, runDate: '2026-08-20', personalBest: null, streakDays: 0, playedToday: false, officialRunComplete: false,
      });
    }
    if (url.includes('/start')) {
      return json(route, 200, {
        ok: true, replayed: false, run: RUN, puzzles: [PUZZLE], stages: STAGES,
        selection: { requested: 15, served: 1, shortfall: true, fallbackCount: 0 },
        config: { version: 1, baseSeconds: 90, maxSeconds: 300, minBonusSeconds: 1, maxBonusSeconds: 5, puzzlesPerRun: 15 },
      });
    }
    if (url.includes('/leaderboard')) return json(route, 200, { ok: true, entries: [], rows: [], me: null });
    if (url.includes('/report')) return json(route, 200, { ok: true, recorded: { ordinal: 1, puzzleId: 'pool-1' } });
    if (url.includes('/complete')) {
      return json(route, 200, { ok: true, replayed: false, run: { ...RUN, status: 'completed', totalScore: 321, puzzlesSolved: 2 } });
    }
    return json(route, 404, { error: 'unmocked' });
  });
}

/** Aborts every request for a lazy chunk until `allow()` is called. Returns the number of aborted requests. */
async function blockChunk(page: Page, chunk: RegExp) {
  let blocked = true;
  let aborted = 0;
  await page.route(chunk, (route) => {
    if (blocked) {
      aborted += 1;
      return route.abort('failed');
    }
    return route.continue();
  });
  return { allow: () => { blocked = false; }, aborted: () => aborted };
}

async function openRushHub(page: Page) {
  await page.addInitScript(() => {
    window.localStorage.setItem('hasSeenWelcome', '1');
    window.localStorage.setItem('racehorse_e2e_user_id', '00000000-0000-4000-8000-0000000000f1');
    window.localStorage.setItem('racehorse_e2e_bearer', 'e2e-daily-fritz');
  });
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await page
    .getByRole('region', { name: /Daily Puzzle/ })
    .getByRole('button', { name: /play|continue|view results/i })
    .click();
  await expect(page.locator('[data-ui="rush-start-button"]')).toBeEnabled({ timeout: 15_000 });
}

const RUN_VIEW = '.puzzle-rush-root, [data-ui="rush-results"], [data-ui="rush-complete-error"]';

// Chromium keeps a failed dynamic import() of a URL in its module map, so in-place "Try again" may send no new
// request and fail the same way. "Reload app" (cache-busted reload) is the guaranteed recovery path.
test.describe('Puzzle Rush lazy chunk failure and recovery', () => {
  test('a failed run chunk shows the panel with Try again and Back', async ({ page }) => {
    test.setTimeout(60_000);
    await mockRush(page);
    const gate = await blockChunk(page, /PuzzleRushActiveRun/);
    await openRushHub(page);

    await page.locator('[data-ui="rush-start-button"]').click();
    const panel = page.locator('[data-ui="rush-chunk-failed"]');
    await expect(panel).toBeVisible({ timeout: 15_000 });
    await expect(panel).toContainText("This screen didn't load");
    await expect(page.locator('[data-ui="rush-chunk-retry"]')).toHaveText('Try again');
    await expect(page.locator('[data-ui="rush-chunk-back"]')).toHaveText('Back');
    expect(gate.aborted()).toBeGreaterThan(0);

    // Still offline: Try again fails again and keeps the panel (no blank screen, no crash).
    await page.locator('[data-ui="rush-chunk-retry"]').click();
    await expect(panel).toBeVisible({ timeout: 15_000 });
  });

  test('Back from the failed run panel returns to the hub', async ({ page }) => {
    test.setTimeout(60_000);
    await mockRush(page);
    await blockChunk(page, /PuzzleRushActiveRun/);
    await openRushHub(page);
    await page.locator('[data-ui="rush-start-button"]').click();
    await expect(page.locator('[data-ui="rush-chunk-failed"]')).toBeVisible({ timeout: 15_000 });
    await page.locator('[data-ui="rush-chunk-back"]').click();
    await expect(page.locator('[data-ui="rush-chunk-failed"]')).toHaveCount(0);
    await expect(page.locator('[data-ui="rush-start-button"]')).toBeVisible();
  });

  test('a failed leaderboard chunk shows the panel with Try again and Back', async ({ page }) => {
    test.setTimeout(60_000);
    await mockRush(page);
    const gate = await blockChunk(page, /PuzzleRushLeaderboardScreen/);
    await openRushHub(page);

    await page.getByRole('button', { name: /View Leaderboard/ }).click();
    const panel = page.locator('[data-ui="rush-chunk-failed"]');
    await expect(panel).toBeVisible({ timeout: 15_000 });
    await expect(panel).toContainText("This screen didn't load");
    await expect(page.locator('[data-ui="rush-chunk-retry"]')).toBeVisible();
    await expect(page.locator('[data-ui="rush-chunk-back"]')).toBeVisible();
    expect(gate.aborted()).toBeGreaterThan(0);
  });

  test('run chunk: Try again after the network is back keeps a usable panel (may not recover in place)', async ({ page }) => {
    test.setTimeout(60_000);
    await mockRush(page);
    const gate = await blockChunk(page, /PuzzleRushActiveRun/);
    await openRushHub(page);
    await page.locator('[data-ui="rush-start-button"]').click();
    const panel = page.locator('[data-ui="rush-chunk-failed"]');
    await expect(panel).toBeVisible({ timeout: 15_000 });
    gate.allow();
    await page.locator('[data-ui="rush-chunk-retry"]').click();
    // Either it recovered, or the panel remains with Reload app offered.
    await expect(page.locator(`${RUN_VIEW}, [data-ui="rush-chunk-reload"]`).first()).toBeVisible({ timeout: 10_000 });
  });

  test('run chunk: Reload app recovers once the network is back', async ({ page }) => {
    test.setTimeout(60_000);
    await mockRush(page);
    const gate = await blockChunk(page, /PuzzleRushActiveRun/);
    await openRushHub(page);
    await page.locator('[data-ui="rush-start-button"]').click();
    await expect(page.locator('[data-ui="rush-chunk-failed"]')).toBeVisible({ timeout: 15_000 });
    gate.allow();
    await page.locator('[data-ui="rush-chunk-reload"]').click();
    // The reload lands on the hub again; starting a run now fetches a fresh chunk.
    await expect(page.locator('[data-ui="rush-start-button"]')).toBeEnabled({ timeout: 20_000 });
    await page.locator('[data-ui="rush-start-button"]').click();
    await expect(page.locator(RUN_VIEW).first()).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('[data-ui="rush-chunk-failed"]')).toHaveCount(0);
  });

  test('leaderboard chunk: Reload app recovers once the network is back', async ({ page }) => {
    test.setTimeout(60_000);
    await mockRush(page);
    const gate = await blockChunk(page, /PuzzleRushLeaderboardScreen/);
    await openRushHub(page);
    await page.getByRole('button', { name: /View Leaderboard/ }).click();
    const panel = page.locator('[data-ui="rush-chunk-failed"]');
    await expect(panel).toBeVisible({ timeout: 15_000 });
    gate.allow();
    await page.locator('[data-ui="rush-chunk-reload"]').click();
    await expect(page.locator('[data-ui="rush-start-button"]')).toBeEnabled({ timeout: 20_000 });
    await page.getByRole('button', { name: /View Leaderboard/ }).click();
    await expect(page.locator('[class*="dfl-"], [class*="leaderboard"]').first()).toBeVisible({ timeout: 15_000 });
    await page.waitForTimeout(1500);
    await expect(panel).toHaveCount(0);
  });
});
