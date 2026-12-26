/**
 * Home Puzzle Rush card, side by side (1024+): its art box is narrow, so the full-width scene showed only the arrow tile. The card uses a
 * tighter crop there, fitted inside the box (both dimensions), so the orange tile, the vertical stack and the arrow all stay in view; the mask and scrim that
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
  test(`side by side ${w}x${h}: the puzzle art is the crop, fitted inside the box`, async ({ page }) => {
    await open(page, w, h);
    const p = await paint(page);
    expect(p.url).toContain('homefinalpuzzle-crop');
    // `contain`: the whole crop (stack, orange tile, arrow) is painted inside the box in BOTH dimensions, whatever the box width
    // (equal columns make it wider than the crop's aspect at 1280+; the faded edges blend into the card).
    expect(p.size).toBe('contain');
    expect(p.mask).toBe('none');
    const scale = Math.min(p.boxWidth / p.natural.w, p.boxHeight / p.natural.h);
    expect(p.natural.w * scale).toBeLessThanOrEqual(p.boxWidth + 1);
    expect(p.natural.h * scale).toBeLessThanOrEqual(p.boxHeight + 1);
    // And it is not shrunk below the box in both directions: one dimension fills the box.
    expect(Math.max((p.natural.w * scale) / p.boxWidth, (p.natural.h * scale) / p.boxHeight)).toBeGreaterThanOrEqual(0.99);
  });
}

test('stacked 820x1180 keeps the full scene', async ({ page }) => {
  await open(page, 820, 1180);
  const p = await paint(page);
  expect(p.url).toContain('homefinalpuzzle');
  expect(p.url).not.toContain('crop');
  expect(p.size).not.toBe('100%');
});
