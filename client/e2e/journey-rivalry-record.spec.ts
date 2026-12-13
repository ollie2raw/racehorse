import { test, expect, type Page } from '@playwright/test';

/**
 * Journey rivalry record: the "Your record vs Dot" block on a match stage's mission sheet, driven by the
 * local attempt log (guest namespace). Attempts are seeded before load; no gameplay is involved.
 */

const PROGRESS_KEY = 'rh_journey_progress_v1';
const ATTEMPT_PREFIX = 'rh_journey_attempts_v1:guest:a:';
const SEED_SENTINEL = 'e2e_rivalry_seeded';

const VIEWPORTS = [
  { width: 844, height: 390 },
  { width: 667, height: 375 },
  { width: 390, height: 844 },
] as const;

type Outcome = 'won' | 'lost' | 'abandoned' | 'in_progress';
interface Seed {
  id: string;
  nodeId: string;
  outcome: Outcome;
  /** minutes after a fixed base; sets the order. */
  at: number;
}

const BASE = Date.parse('2026-02-01T12:00:00.000Z');
const iso = (minutes: number) => new Date(BASE + minutes * 60_000).toISOString();

function attemptRecord(seed: Seed) {
  const finished = seed.outcome !== 'in_progress';
  return {
    attemptId: seed.id,
    nodeId: seed.nodeId,
    kind: 'match',
    outcome: seed.outcome,
    startedAt: iso(seed.at),
    endedAt: finished ? iso(seed.at + 5) : null,
    ownerId: finished ? null : 'jpg_e2e_other_page',
    heartbeatAt: finished ? null : Date.now(),
    detail: { rival: seed.nodeId === 'ch1-n02' ? 'Dot' : 'Marlow' },
  };
}

/** Seeds progress and attempts only when not already seeded, so a reload keeps what the app holds. */
async function seed(page: Page, attempts: Seed[]) {
  const progress = {
    version: 2,
    activeChapterId: 'ch1-fritz-trail',
    chapters: {
      'ch1-fritz-trail': { layoutVersion: 2, completedNodeIds: ['ch1-n07'], lastVisitedNodeId: null, completedAt: null, completionCelebrated: false },
    },
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
  const entries = attempts.map((a) => [`${ATTEMPT_PREFIX}${a.id}`, JSON.stringify(attemptRecord(a))]);
  await page.addInitScript(
    ([progressKey, progressValue, sentinel, rows]) => {
      if (!window.localStorage.getItem(sentinel)) {
        window.localStorage.setItem(sentinel, '1');
        window.localStorage.setItem(progressKey, progressValue);
        for (const [key, value] of rows) window.localStorage.setItem(key, value);
      }
    },
    [PROGRESS_KEY, JSON.stringify(progress), SEED_SENTINEL, entries] as [string, string, string, string[][]],
  );
}

async function openDotSheet(page: Page) {
  await page.goto('/journey');
  const node = page.getByLabel('Dot’s Table, Current');
  await expect(node).toBeVisible({ timeout: 20_000 });
  await node.click();
  await expect(page.locator('.rh-jt-mission-panel')).toBeVisible();
  await expect(page.locator('.rh-jt-mission__record-label')).toBeVisible();
}

const sheet = (page: Page) => page.locator('.rh-jt-mission-panel');
const chips = (page: Page) => page.locator('[aria-label^="Last results, newest first:"]');

async function chipLetters(page: Page): Promise<string[]> {
  const group = chips(page);
  const texts = await group.locator('> *').allTextContents();
  return texts.map((t) => t.trim()).filter(Boolean);
}

async function expectFitsViewport(page: Page) {
  const viewport = page.viewportSize()!;
  const panel = sheet(page);
  const box = await panel.boundingBox();
  expect(box, 'sheet has a box').not.toBeNull();
  expect(box!.x).toBeGreaterThanOrEqual(-0.5);
  expect(box!.y).toBeGreaterThanOrEqual(-0.5);
  expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width + 0.5);
  expect(box!.y + box!.height).toBeLessThanOrEqual(viewport.height + 0.5);

  const cta = page.locator('.rh-jt-mission__cta');
  await cta.scrollIntoViewIfNeeded();
  const ctaBox = await cta.boundingBox();
  expect(ctaBox, 'cta has a box').not.toBeNull();
  expect(ctaBox!.y).toBeGreaterThanOrEqual(-0.5);
  expect(ctaBox!.y + ctaBox!.height).toBeLessThanOrEqual(viewport.height + 0.5);
  expect(ctaBox!.x).toBeGreaterThanOrEqual(-0.5);
  expect(ctaBox!.x + ctaBox!.width).toBeLessThanOrEqual(viewport.width + 0.5);

  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, 'no horizontal page overflow').toBeLessThanOrEqual(0);
}

async function expectNoDrawWording(page: Page) {
  const text = (await sheet(page).innerText()).toLowerCase();
  expect(text).not.toContain('draw');
}

const WIN_LOSS_WIN: Seed[] = [
  { id: 'e2e_dot_1', nodeId: 'ch1-n02', outcome: 'won', at: 10 },
  { id: 'e2e_dot_2', nodeId: 'ch1-n02', outcome: 'lost', at: 20 },
  { id: 'e2e_dot_3', nodeId: 'ch1-n02', outcome: 'won', at: 30 },
];

for (const viewport of VIEWPORTS) {
  test.describe(`Journey rivalry record @ ${viewport.width}x${viewport.height}`, () => {
    test.use({ viewport });

    test('first meeting when Dot has not played you', async ({ page }) => {
      await seed(page, []);
      await openDotSheet(page);
      await expect(page.locator('.rh-jt-mission__record-label')).toHaveText('Your record vs Dot');
      await expect(sheet(page)).toContainText("First meeting. Dot hasn’t played you yet.");
      await expect(page.locator('.rh-jt-mission__cta')).not.toHaveText('Try again');
      await expectNoDrawWording(page);
      await expectFitsViewport(page);
    });

    test('2–1 record lists chips newest first and the lead hint', async ({ page }) => {
      await seed(page, WIN_LOSS_WIN);
      await openDotSheet(page);
      await expect(sheet(page)).toContainText('2–1');
      expect(await chipLetters(page)).toEqual(['W', 'L', 'W']);
      await expect(chips(page)).toHaveAttribute('aria-label', /^Last results, newest first:/);
      await expect(sheet(page)).toContainText('You lead 2–1. Beat Dot to extend it.');
      await expect(page.locator('.rh-jt-mission__cta')).not.toHaveText('Try again');
      await expectNoDrawWording(page);
      await expectFitsViewport(page);
    });

    test('loss last shows Try again and the Dot-leads hint', async ({ page }) => {
      await seed(page, [
        { id: 'e2e_dot_a', nodeId: 'ch1-n02', outcome: 'won', at: 10 },
        { id: 'e2e_dot_b', nodeId: 'ch1-n02', outcome: 'lost', at: 20 },
        { id: 'e2e_dot_c', nodeId: 'ch1-n02', outcome: 'lost', at: 30 },
      ]);
      await openDotSheet(page);
      await expect(sheet(page)).toContainText('1–2');
      expect(await chipLetters(page)).toEqual(['L', 'L', 'W']);
      await expect(sheet(page)).toContainText('Dot leads 2–1. Win to level it.');
      await expect(page.locator('.rh-jt-mission__cta')).toHaveText('Try again');
      await expectNoDrawWording(page);
      await expectFitsViewport(page);
    });

    test('abandoned, in-progress and other-rival attempts do not change the record', async ({ page }) => {
      await seed(page, [
        ...WIN_LOSS_WIN,
        { id: 'e2e_dot_ab', nodeId: 'ch1-n02', outcome: 'abandoned', at: 40 },
        { id: 'e2e_dot_ip', nodeId: 'ch1-n02', outcome: 'in_progress', at: 50 },
        { id: 'e2e_marlow_1', nodeId: 'ch1-n04', outcome: 'lost', at: 60 },
        { id: 'e2e_marlow_2', nodeId: 'ch1-n12', outcome: 'lost', at: 70 },
      ]);
      await openDotSheet(page);
      await expect(sheet(page)).toContainText('2–1');
      expect(await chipLetters(page)).toEqual(['W', 'L', 'W']);
      await expect(sheet(page)).toContainText('You lead 2–1. Beat Dot to extend it.');
      await expect(page.locator('.rh-jt-mission__cta')).not.toHaveText('Try again');
      await expectNoDrawWording(page);
    });

    test('the record survives a reload', async ({ page }) => {
      await seed(page, WIN_LOSS_WIN);
      await openDotSheet(page);
      await expect(sheet(page)).toContainText('2–1');
      await page.reload();
      await openDotSheet(page);
      await expect(sheet(page)).toContainText('2–1');
      expect(await chipLetters(page)).toEqual(['W', 'L', 'W']);
      await expect(sheet(page)).toContainText('You lead 2–1. Beat Dot to extend it.');
      await expectFitsViewport(page);
    });
  });
}

test.describe('Journey rivalry record: capped chips', () => {
  test.use({ viewport: { width: 844, height: 390 } });
  test('shows at most five chips, newest first', async ({ page }) => {
    const outcomes: Outcome[] = ['won', 'won', 'lost', 'won', 'lost', 'won', 'won']; // oldest -> newest
    await seed(
      page,
      outcomes.map((outcome, index) => ({ id: `e2e_dot_cap_${index}`, nodeId: 'ch1-n02', outcome, at: 10 + index * 10 })),
    );
    await openDotSheet(page);
    expect(await chipLetters(page)).toEqual(['W', 'W', 'L', 'W', 'L']);
    await expectFitsViewport(page);
  });
});
