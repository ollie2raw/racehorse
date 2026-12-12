import { expect, test, type Page, type Route } from '@playwright/test';

/**
 * Puzzle Rush: a failed /complete must not lose the finished run. Everything
 * the run touches is route-mocked (no backend, no Supabase fixture), and the
 * single mocked puzzle has no legal move, so the run ends on its own. /complete fails
 * first (ambiguous: the request may have landed), then the retry returns the
 * server's stored result as `replayed: true`.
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

type Step = 'fail' | 'ok' | 'slow-ok' | 'late-ok' | 'conflict';

async function mockRush(page: Page, completeStatuses: Step[]) {
  const completeBodies: unknown[] = [];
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
    if (url.includes('/report')) return json(route, 200, { ok: true, recorded: { ordinal: 1, puzzleId: 'pool-1' } });
    if (url.includes('/complete')) {
      completeBodies.push(route.request().postDataJSON());
      const step = completeStatuses[Math.min(completeBodies.length - 1, completeStatuses.length - 1)];
      if (step === 'fail') return route.abort('failed');
      if (step === 'conflict') return json(route, 409, { error: 'This older run cannot be verified. Start a new run.' });
      // slow-ok: the retry is visibly in flight for a moment.
      if (step === 'slow-ok') await new Promise((resolve) => setTimeout(resolve, 1500));
      // late-ok: answered only after the client's 15s request timeout, i.e. the
      // first request "landed" but the client already gave up on it.
      if (step === 'late-ok') await new Promise((resolve) => setTimeout(resolve, 16_500));
      // A late answer to an already-aborted request may reject; that is the point.
      return json(route, 200, {
        ok: true,
        replayed: true,
        run: { ...RUN, status: 'completed', totalScore: 321, puzzlesSolved: 2 },
      }).catch(() => undefined);
    }
    return json(route, 404, { error: 'unmocked' });
  });
  return completeBodies;
}

async function openRushAndStart(page: Page) {
  await page.addInitScript(() => {
    window.localStorage.setItem('hasSeenWelcome', '1');
    window.localStorage.setItem('racehorse_e2e_user_id', '00000000-0000-4000-8000-0000000000f1');
    window.localStorage.setItem('racehorse_e2e_bearer', 'e2e-daily-fritz');
  });
}

async function startRun(page: Page) {
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await page
    .getByRole('region', { name: /Daily Puzzle/ })
    .getByRole('button', { name: /play|continue|view results/i })
    .click();
  const start = page.locator('.df-pvf-start-btn');
  await expect(start).toBeEnabled({ timeout: 15_000 });
  await start.click();
  // The single mocked puzzle has no legal move, so it auto-fails and the run
  // ends by itself (out of puzzles); no play or "End run" click is needed.
}

test.describe('Puzzle Rush completion retry', () => {
  test('a failed /complete offers Retry, shows Saving, then the stored result', async ({ page }) => {
    test.setTimeout(90_000);
    await openRushAndStart(page);
    // The 3 automatic retries (2s/5s/12s) consume the extra 'fail' steps so the
    // manual Retry click below cannot race an auto-retry; slow-ok is only reachable by it.
    const bodies = await mockRush(page, ['fail', 'fail', 'fail', 'fail', 'slow-ok']);
    await startRun(page);

    const error = page.locator('[data-ui="rush-complete-error"]');
    await expect(error).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('Run finished, not saved')).toBeVisible();
    await expect(page.getByText(/only counts if it reaches the server soon enough/)).toBeVisible();
    // Auto-retries are spent: from here only the manual click can send the next request.
    await expect(page.locator('[data-ui="rush-complete-exhausted"]')).toBeVisible({ timeout: 45_000 });
    const retry = page.locator('[data-ui="rush-complete-retry"]');
    await expect(retry).toBeEnabled();
    await expect(page.locator('[data-ui="rush-final-score"]')).not.toContainText('321');

    await retry.click();
    // In flight: the block stays, the button is disabled and says Saving.
    await expect(error).toBeVisible();
    await expect(retry).toBeDisabled();
    await expect(retry).toContainText('Saving');
    await expect(error).toHaveCount(0, { timeout: 15_000 });
    await expect(page.locator('[data-ui="rush-final-score"]')).toContainText('321', { timeout: 15_000 });
    await expect(page.getByText('Run complete')).toBeVisible();
    expect(bodies).toHaveLength(5);
    for (const body of bodies) expect(body).toEqual(bodies[0]);
  });

  test('a first attempt that lands after the client timeout is recovered by Retry', async ({ page }) => {
    test.setTimeout(120_000);
    await openRushAndStart(page);
    const bodies = await mockRush(page, ['late-ok', 'fail', 'fail', 'fail', 'ok']);
    await startRun(page);

    const error = page.locator('[data-ui="rush-complete-error"]');
    await expect(error).toBeVisible({ timeout: 40_000 });
    await expect(error).toContainText(/timed out/i);
    // Wait until the 3 auto-retries (answered 'fail') are spent, so the manual
    // click is the only thing that can send the recovering request.
    await expect(page.locator('[data-ui="rush-complete-exhausted"]')).toBeVisible({ timeout: 60_000 });
    await page.locator('[data-ui="rush-complete-retry"]').click();
    await expect(error).toHaveCount(0, { timeout: 15_000 });
    await expect(page.locator('[data-ui="rush-final-score"]')).toContainText('321');
    expect(bodies).toHaveLength(5);
    for (const body of bodies) expect(body).toEqual(bodies[0]);
  });

  test('a definitive 409 offers no Retry, only the way back', async ({ page }) => {
    await openRushAndStart(page);
    await mockRush(page, ['conflict']);
    await startRun(page);

    const error = page.locator('[data-ui="rush-complete-error"]');
    await expect(error).toBeVisible({ timeout: 15_000 });
    await expect(error).toContainText('server rejected this run');
    await expect(page.locator('[data-ui="rush-complete-retry"]')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /back to hub/i })).toBeVisible();
  });
});
