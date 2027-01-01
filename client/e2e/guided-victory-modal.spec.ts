/**
 * Guided Match victory modal with the "Play a real game vs Fritz" continuation. Renders the real BotGameOverModal (and the real final
 * debrief panel) through the e2e-only harness e2e/harness/guided-victory.html. Both CTAs and the close control must be reachable inside
 * the viewport (scrolling inside the modal is allowed), tall enough to tap, and the page must not overflow sideways.
 */
import { expect, test, type Page } from '@playwright/test';

const VIEWPORTS = [
  { name: 'phone portrait', width: 390, height: 844, landscape: false },
  { name: 'small phone', width: 320, height: 640, landscape: false },
  { name: 'phone landscape', width: 844, height: 390, landscape: true },
  { name: 'short phone landscape', width: 667, height: 375, landscape: true },
] as const;

const HARNESS = '/e2e/harness/guided-victory.html';
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Guided Match complete' });

async function open(page: Page) {
  await page.route((url) => url.hostname !== 'localhost' && url.hostname !== '127.0.0.1', (route) => route.abort());
  await page.goto(HARNESS);
  await expect(dialog(page)).toBeVisible();
}

async function expectControls(page: Page, minHeight: number, label: string) {
  const vp = page.viewportSize()!;
  const controls = [
    dialog(page).getByRole('button', { name: 'Finish Lesson', exact: true }),
    dialog(page).getByRole('button', { name: 'Play a real game vs Fritz', exact: true }),
    dialog(page).getByRole('button', { name: 'Close game over dialog', exact: true }),
  ];
  for (const control of controls) {
    await control.scrollIntoViewIfNeeded();
    await expect(control).toBeVisible();
    const box = await control.boundingBox();
    expect(box, `${label}: has a box`).not.toBeNull();
    expect(box!.height, `${label}: tall enough to tap`).toBeGreaterThanOrEqual(minHeight - 0.5);
    expect(box!.x, `${label}: inside left edge`).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width, `${label}: inside right edge`).toBeLessThanOrEqual(vp.width + 0.5);
    expect(box!.y, `${label}: inside top edge`).toBeGreaterThanOrEqual(-0.5);
    expect(box!.y + box!.height, `${label}: inside bottom edge`).toBeLessThanOrEqual(vp.height + 0.5);
  }
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, `${label}: no horizontal overflow`).toBeLessThanOrEqual(0);
}

const callCounts = (page: Page) =>
  page.evaluate(() => (window as unknown as { __guidedVictory: { finish: number; realGame: number; close: number } }).__guidedVictory);

for (const vp of VIEWPORTS) {
  test.describe(vp.name, () => {
    test.use({ viewport: { width: vp.width, height: vp.height } });

    test('both CTAs and Close are reachable and tappable', async ({ page }) => {
      await open(page);
      await expectControls(page, 44, vp.name);
    });

    if (vp.landscape) {
      test('and still under .rh-native', async ({ page }) => {
        await open(page);
        await page.evaluate(() => document.documentElement.classList.add('rh-native'));
        await expectControls(page, 36, `${vp.name} .rh-native`);
      });
    }

    test('Play a real game vs Fritz and Finish Lesson call their own handlers', async ({ page }) => {
      await open(page);
      const real = dialog(page).getByRole('button', { name: 'Play a real game vs Fritz', exact: true });
      await real.scrollIntoViewIfNeeded();
      await real.click();
      expect(await callCounts(page)).toEqual({ finish: 0, realGame: 1, close: 0 });
      const finish = dialog(page).getByRole('button', { name: 'Finish Lesson', exact: true });
      await finish.scrollIntoViewIfNeeded();
      await finish.click();
      expect(await callCounts(page)).toEqual({ finish: 1, realGame: 1, close: 0 });
    });
  });
}

for (const [width, height] of [[932, 430], [852, 393], [667, 375]]) {
  test(`native victory keeps Margin and the full lesson visible at ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await open(page);
    await page.evaluate(async (wide) => {
      document.documentElement.classList.add('rh-native');
      if (wide) {
        document.documentElement.style.setProperty('--rh-safe-left', '59px');
        document.documentElement.style.setProperty('--rh-safe-right', '59px');
        document.documentElement.style.setProperty('--rh-safe-bottom', '21px');
      }
      await document.fonts.ready;
      await Promise.all(document.getAnimations().filter(a => a.effect?.getTiming().iterations !== Infinity).map(a => a.finished.catch(() => {})));
    }, width > 700);
    const card = dialog(page).locator('.dfd--guided-split');
    const close = card.locator('.dfd__close');
    const margin = card.getByText('Margin', { exact: true });
    const lesson = card.locator('.guided-match-final-debrief');
    if (process.env.VICTORY_DIR) await page.screenshot({ path: `${process.env.VICTORY_DIR}/${width}.png` });
    const a = (await close.boundingBox())!;
    const b = (await margin.boundingBox())!;
    expect(a.y + a.height <= b.y || b.y + b.height <= a.y || a.x + a.width <= b.x || b.x + b.width <= a.x).toBe(true);
    await expect(lesson).toBeInViewport({ ratio: 0.99 });
    await expect(card.locator('.guided-match-final-debrief__takeaway')).toBeInViewport({ ratio: 0.99 });
    await expectControls(page, 36, 'native victory');
    // Everything stays clear of the camera side, the rounded corners and the home bar, with nothing left to scroll to.
    const side = width > 700 ? 59 : 0;
    const bottom = width > 700 ? 21 : 0;
    for (const part of [card, close, margin, lesson, ...(await card.getByRole('button').all())]) {
      const box = (await part.boundingBox())!;
      expect(box.x, 'clear of the left safe area').toBeGreaterThanOrEqual(side);
      expect(box.x + box.width, 'clear of the right safe area').toBeLessThanOrEqual(width - side);
      expect(box.y, 'clear of the top edge').toBeGreaterThanOrEqual(0);
      expect(box.y + box.height, 'clear of the home bar').toBeLessThanOrEqual(height - bottom);
    }
    expect(await card.evaluate((el) => el.scrollHeight - el.clientHeight), 'card needs no scrolling').toBeLessThanOrEqual(1);
    expect(await card.locator('.dfd__stat').evaluateAll((cells) => cells.map((cell) => getComputedStyle(cell).borderLeftWidth)), 'lines between the three numbers')
      .toEqual(['0px', '1px', '1px']);
    await close.click();
    expect((await callCounts(page)).finish).toBe(1);
  });
}
