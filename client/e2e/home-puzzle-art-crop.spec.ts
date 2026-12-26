/**
 * Home Puzzle Rush card, side by side (1024+): its art box is narrow, so the full-width scene showed only the arrow tile. The card uses a
 * tighter crop there, fitted to the box width, so the orange tile, the vertical stack and the arrow all stay in view; the mask and scrim that
 * suit the wide box are off (the crop fades its own edges). The stacked tablet layout (below 1024) keeps the full scene.
 * Signed out, no fixtures.
 */
import { expect, test, type Page } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    window.localStorage.setItem('hasSeenWelcome', '1');
    window.localStorage.setItem('rh_first_game_card_done_v1', '1');
  });
});

async function open(page: Page, w: number, h: number) {
  await page.setViewportSize({ width: w, height: h });
  await page.goto('/');
  await expect(page.getByRole('region', { name: /^Puzzle Rush/ }).getByRole('button', { name: /^Play/ })).toBeVisible({ timeout: 20_000 });
}

/** How the puzzle art layer paints its image. */
async function paint(page: Page) {
  return page.evaluate(async () => {
    const art = document.querySelector('.daily-puzzle-card-container .home-card-art--puzzle') as HTMLElement;
    const cs = getComputedStyle(art);
    const url = /url\("?([^")]+)"?\)/.exec(cs.backgroundImage)?.[1] ?? '';
    const img = new Image();
    img.src = url;
    await img.decode();
    const box = art.getBoundingClientRect();
    return { url, size: cs.backgroundSize, mask: cs.maskImage, boxWidth: box.width, boxHeight: box.height, natural: { w: img.naturalWidth, h: img.naturalHeight } };
  });
}

for (const [w, h] of [[1024, 768], [1280, 800], [1440, 900], [1920, 1080]] as const) {
  test(`side by side ${w}x${h}: the puzzle art is the crop, fitted to the box width`, async ({ page }) => {
    await open(page, w, h);
    const p = await paint(page);
    expect(p.url).toContain('homefinalpuzzle-crop');
    // 100% of the box width means no horizontal cropping: the whole crop (stack, orange tile, arrow) is in the box.
    expect(p.size).toBe('100%'); // the computed value of `100% auto`
    expect(p.mask).toBe('none');
    // And no vertical cropping either: the painted height (width times the crop's aspect) fits the box; any spare height is the faded edge.
    expect((p.boxWidth * p.natural.h) / p.natural.w).toBeLessThanOrEqual(p.boxHeight + 1);
  });
}

test('stacked 820x1180 keeps the full scene', async ({ page }) => {
  await open(page, 820, 1180);
  const p = await paint(page);
  expect(p.url).toContain('homefinalpuzzle');
  expect(p.url).not.toContain('crop');
  expect(p.size).not.toBe('100%');
});
