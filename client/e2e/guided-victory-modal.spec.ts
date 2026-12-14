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
