/**
 * Native landscape on the shorter iPhones (6.3in 874x402, 16e 844x390): two defects seen in the store re-shoot.
 * (1) How to Play, step 1: the "momentum swings" callout was cut off mid-sentence by the fixed, non-scrolling shell.
 * (2) Play vs Fritz setup: the opponent blurb ran over the robot art. Boxes are measured, not pixels.
 * The 6.9in size (956x440) is asserted to keep the same behaviour as before: both pass there.
 */
import { expect, test, type Page } from '@playwright/test';

const SHORT = [{ width: 874, height: 402 }, { width: 844, height: 390 }] as const;
const TALL = { width: 956, height: 440 } as const;

async function open(page: Page, path: string, size: { width: number; height: number }, ready: string) {
  await page.setViewportSize(size);
  await page.addInitScript(() => {
    try { window.localStorage.setItem('hasSeenWelcome', '1'); } catch { /* storage blocked */ }
  });
  await page.goto(path);
  await page.locator(ready).first().waitFor({ state: 'visible' });
  await page.evaluate(() => {
    const root = document.documentElement;
    root.classList.add('rh-native');
    root.style.setProperty('--rh-safe-bottom', '21px');
    root.style.setProperty('--rh-safe-left', '59px');
    root.style.setProperty('--rh-safe-right', '59px');
  });
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations !== Infinity).map((a) => a.finished.catch(() => undefined))));
}

/** Fraction of the callout's paragraph that is inside the visible area of its scrolling region (and the viewport). */
async function momentumVisible(page: Page) {
  return page.evaluate(() => {
    const p = document.querySelector('.learn-academy__momentum p')!.getBoundingClientRect();
    const region = document.querySelector('.learn-academy__coach-main')!.getBoundingClientRect();
    const top = Math.max(p.top, region.top, 0);
    const bottom = Math.min(p.bottom, region.bottom, window.innerHeight);
    return { visible: Math.max(0, bottom - top), height: p.height };
  });
}

for (const size of [...SHORT, TALL]) {
  const isTall = size.height === TALL.height;
  test(`How to Play step 1 shows the whole momentum note at ${size.width}x${size.height} (native)`, async ({ page }) => {
    await open(page, '/learn/how-to-play', size, '.learn-academy__momentum');
    const m = await momentumVisible(page);
    expect(m.visible, 'momentum note fully visible without scrolling').toBeGreaterThanOrEqual(m.height - 1);
  });

  test(`Play vs Fritz blurb ${isTall ? 'layout is unchanged' : 'stays clear of the robot art'} at ${size.width}x${size.height} (native)`, async ({ page }) => {
    await open(page, '/solo/fritz', size, '.pvf-card-description');
    await page.waitForFunction(() => {
      const img = document.querySelector('img.pvf-card-bg-img') as HTMLImageElement | null;
      return !!img && img.complete && img.naturalWidth > 0;
    });
    if (isTall) {
      // 6.9in: no change. The header column keeps its 78% cap and the blurb its 2-line clamp.
      const t = await page.evaluate(() => {
        const header = document.querySelector('.pvf-card-header') as HTMLElement;
        const desc = document.querySelector('.pvf-card-description') as HTMLElement;
        const content = header.parentElement as HTMLElement;
        const cs = getComputedStyle(content);
        const inner = content.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
        return { ratio: header.getBoundingClientRect().width / inner, clamp: getComputedStyle(desc).webkitLineClamp };
      });
      expect(t.ratio).toBeCloseTo(0.78, 1);
      expect(t.clamp).toBe('2');
      return;
    }
    const g = await page.evaluate(() => {
      const desc = document.querySelector('.pvf-card-description') as HTMLElement;
      const span = desc.querySelector('.rh-app-only') as HTMLElement;
      const range = document.createRange();
      range.selectNodeContents(span);
      const text = range.getBoundingClientRect();
      const card = document.querySelector('.pvf-opponent-card')!.getBoundingClientRect();
      return { textRight: text.right, textBottom: text.bottom, cardBottom: card.bottom, cardLeft: card.left, cardWidth: card.width, clipped: desc.scrollHeight - desc.clientHeight };
    });
    // The art takes the right half of the card: the text column ends before it, and the blurb is not truncated.
    expect(g.textRight, 'blurb ends left of the art').toBeLessThanOrEqual(g.cardLeft + g.cardWidth * 0.55);
    expect(g.textBottom, 'blurb inside the card').toBeLessThanOrEqual(g.cardBottom);
    expect(g.clipped, 'blurb not truncated').toBeLessThanOrEqual(1);
  });
}
