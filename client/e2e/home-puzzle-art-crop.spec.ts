/**
 * Home Puzzle Rush card, side by side (1024+): its art box is narrow, so the full-width scene showed only the arrow tile. The card uses a
 * tighter crop there; this asserts the box shows (nearly) all of the crop, i.e. the orange tile, the vertical stack and the arrow, not a sliver.
 * Signed out, no fixtures. The stacked tablet layout (below 1024) keeps the full scene and is asserted unchanged.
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

/** Fraction of the painted image's width that the art box shows as painted, plus the image url. */
async function visible(page: Page) {
  return page.evaluate(async () => {
    const art = document.querySelector('.daily-puzzle-card-container .home-card-art--puzzle') as HTMLElement;
    const cs = getComputedStyle(art);
    const url = /url\("?([^")]+)"?\)/.exec(cs.backgroundImage)?.[1] ?? '';
    const img = new Image();
    img.src = url;
    await img.decode();
    const b = art.getBoundingClientRect();
    // Painted width of the image: a percentage size is a share of the box, otherwise cover.
    const pct = /^(\d+(?:\.\d+)?)%/.exec(cs.backgroundSize);
    const painted = pct ? (b.width * Number(pct[1])) / 100 : img.naturalWidth * Math.max(b.width / img.naturalWidth, b.height / img.naturalHeight);
    return { url, fraction: Math.min(1, b.width / painted) };
  });
}

for (const [w, h] of [[1024, 768], [1280, 800], [1440, 900]] as const) {
  test(`side by side ${w}x${h}: the puzzle art box shows the whole crop`, async ({ page }) => {
    await open(page, w, h);
    const { url, fraction } = await visible(page);
    expect(url).toContain('homefinalpuzzle-crop');
    expect(fraction, 'share of the crop visible in the art box').toBeGreaterThanOrEqual(0.85);
  });
}

test('stacked 820x1180 keeps the full scene', async ({ page }) => {
  await open(page, 820, 1180);
  const { url } = await visible(page);
  expect(url).toContain('homefinalpuzzle');
  expect(url).not.toContain('crop');
});
