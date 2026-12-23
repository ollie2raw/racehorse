/**
 * How to Play (web): the coach panel (title, bullets, note, takeaway) is fully laid out and readable on every step at every
 * phone and tablet size, with the stage visual taking what is left. Before the fix the coach column collapsed to 35 to 46px
 * under the stacked layout (web 390x844, 430x932, 768x1024, 844x390, 667x375) and its text spilled out under the stage.
 *
 * Measured on the real DOM, in web mode and (two landscape sizes) in the installed-app shell (`rh-native`, set AFTER goto), with the
 * app font and with a wide fallback (Verdana, as the CI runner's fonts are wider):
 *  - the coach column is at least 120px tall and holds all its text (scrollHeight <= clientHeight),
 *  - every text block sits inside the coach column and none overlaps the stage visual,
 *  - the stage column keeps at least 150px and does not overlap the coach column,
 *  - no horizontal overflow.
 */
import { expect, test, type Page } from '@playwright/test';

const WEB_SIZES = [
  { w: 844, h: 390 }, { w: 667, h: 375 }, { w: 932, h: 430 },
  { w: 390, h: 844 }, { w: 430, h: 932 }, { w: 768, h: 1024 }, { w: 1280, h: 800 },
] as const;
// The installed-app shell has its own landscape layout (native-landscape.css) whose copy region scrolls on purpose when it must (667x375, and
// 844x390 under a wide font), so only the sizes where it fits whole are held here: a guard that this fix did not disturb it.
const NATIVE_FITS = [{ size: { w: 844, h: 390 }, wideToo: false }, { size: { w: 932, h: 430 }, wideToo: true }] as const;

async function openHowToPlay(page: Page, size: { w: number; h: number }, native: boolean, wideFont: boolean) {
  await page.setViewportSize({ width: size.w, height: size.h });
  await page.addInitScript((wide) => {
    try { window.localStorage.setItem('hasSeenWelcome', '1'); } catch { /* storage blocked */ }
    if (wide) {
      const add = () => {
        if (!document.head) { setTimeout(add, 5); return; }
        const st = document.createElement('style');
        st.textContent = '*{font-family:Verdana,sans-serif !important}';
        document.head.appendChild(st);
      };
      add();
    }
  }, wideFont);
  await page.goto('/learn/how-to-play');
  if (native) await page.evaluate(() => document.documentElement.classList.add('rh-native'));
  await page.locator('.learn-academy__path-node').first().waitFor({ state: 'visible' });
}

async function measure(page: Page) {
  return page.evaluate(() => {
    const rect = (e: Element | null) => (e ? e.getBoundingClientRect() : null);
    const col = document.querySelector('.learn-academy__coach-col') as HTMLElement;
    const stage = document.querySelector('.learn-academy__stage-col') as HTMLElement;
    const c = rect(col)!;
    const s = rect(stage)!;
    const leaves = Array.from(document.querySelectorAll(
      '.learn-academy__coach .learn-academy__title, .learn-academy__coach .learn-academy__lede, .learn-academy__coach .learn-academy__beats li, .learn-academy__coach .learn-academy__momentum, .learn-academy__coach .learn-academy__takeaway',
    ));
    const outside: string[] = [];
    const overStage: string[] = [];
    for (const e of leaves) {
      const b = e.getBoundingClientRect();
      if (b.height === 0) continue;
      const name = `${e.className || e.tagName}`.split(' ')[0];
      if (b.bottom > c.bottom + 1 || b.top < c.top - 1) outside.push(name);
      if (b.bottom > s.top + 1 && b.top < s.bottom - 1 && b.right > s.left + 1 && b.left < s.right - 1) overStage.push(name);
    }
    return {
      coachH: Math.round(c.height),
      stageH: Math.round(s.height),
      text: col.scrollHeight - col.clientHeight,
      outside,
      overStage,
      stageOverCoach: Math.min(c.right, s.right) - Math.max(c.left, s.left) > 1 && Math.min(c.bottom, s.bottom) - Math.max(c.top, s.top) > 1,
      hOverflow: document.documentElement.scrollWidth - window.innerWidth,
      leaves: leaves.length,
    };
  });
}

const modes = [
  ...WEB_SIZES.map((size) => ({ size, native: false, wideToo: true })),
  ...NATIVE_FITS.map(({ size, wideToo }) => ({ size, native: true, wideToo })),
];

for (const wideFont of [false, true]) {
  for (const { size, native, wideToo } of modes) {
    if (wideFont && !wideToo) continue;
    test(`How to Play coach panel fits: ${native ? 'native' : 'web'} ${size.w}x${size.h}${wideFont ? ' wide font' : ''}`, async ({ page }) => {
      await openHowToPlay(page, size, native, wideFont);
      const steps = await page.locator('.learn-academy__path-node').count();
      expect(steps).toBeGreaterThanOrEqual(5);
      for (let i = 0; i < steps; i++) {
        await page.locator('.learn-academy__path-node').nth(i).click();
        await page.locator('.learn-academy__title').first().waitFor({ state: 'visible' });
        await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations !== Infinity).map((a) => a.finished.catch(() => undefined))));
        const m = await measure(page);
        const where = `step ${i + 1}`;
        expect.soft(m.leaves, `${where} has coach text`).toBeGreaterThan(2);
        expect.soft(m.coachH, `${where} coach column height`).toBeGreaterThanOrEqual(120);
        expect.soft(m.text, `${where} coach text does not overflow its column`).toBeLessThanOrEqual(1);
        expect.soft(m.outside, `${where} text outside the coach column`).toEqual([]);
        expect.soft(m.overStage, `${where} text under the stage visual`).toEqual([]);
        expect.soft(m.stageH, `${where} stage visual height`).toBeGreaterThanOrEqual(150);
        expect.soft(m.stageOverCoach, `${where} stage overlaps coach`).toBe(false);
        expect.soft(m.hOverflow, `${where} horizontal overflow`).toBeLessThanOrEqual(0);
      }
    });
  }
}
