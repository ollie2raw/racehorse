import { expect, test } from '@playwright/test';
import { installMobileFixture } from './fixtures/mobile/loader';

test.use({ hasTouch: true, viewport: { width: 1280, height: 800 } });

function readType(root: Element) {
  const type: Record<string, string> = {};
  for (const el of root.querySelectorAll('*')) {
    if (!el.getClientRects().length || !Array.from(el.childNodes).some(n => n.nodeType === Node.TEXT_NODE && n.textContent?.trim())) continue;
    const style = getComputedStyle(el);
    const name = el.matches('.df-pvf-start-btn, .df-pvf-leaderboard-link')
      ? el.classList.contains('df-pvf-start-btn') ? 'daily-action' : 'leaderboard'
      : el.classList[0] || el.parentElement?.classList[0];
    if (name) type[name] = style.fontFamily + ' ' + style.fontWeight;
  }
  return type;
}

for (const [mode, path, action] of [
  ['daily', '/daily-fritz', '.df-pvf-start-btn'],
  ['setup', '/solo/fritz', '.pvf-start-btn'],
] as const) {
  for (const signedIn of [false, true]) {
    test(`${mode} native Home navigation, ${signedIn ? 'signed in' : 'guest'}`, async ({ page }) => {
      test.setTimeout(90_000);
      if (signedIn) await installMobileFixture(page, 'home/not-played');
      await page.goto(path);
      const home = page.locator('.rh-mode-home');
      await expect(home).toBeAttached({ timeout: 20_000 });
      await expect(home).toBeHidden();
      await expect(page.locator('.rh-global-nav')).toBeVisible();
      const main = page.locator('main').first();
      const checkSetDetails = async () => {
        const details = main.locator('.df-pvf-overview-body');
        await expect(details.locator('.df-pvf-overview-key')).toHaveText(['Date', 'Deal', 'Format', 'Resets In']);
        expect(await details.evaluateAll(items => items.every(item => {
          const key = item.querySelector('.df-pvf-overview-key')!;
          const value = item.querySelector('.df-pvf-overview-value')!;
          return key.nextElementSibling === value && key.getBoundingClientRect().bottom <= value.getBoundingClientRect().top;
        }))).toBe(true);
      };
      if (mode === 'daily') {
        await checkSetDetails();
        if (process.env.FRITZ_SHOTS) await main.locator('.df-pvf-overview-grid').screenshot({
          path: `${process.env.FRITZ_SHOTS}/daily-desktop-${signedIn}.png`,
        });
      }
      const desktopType = await main.evaluate(readType);
      const buttonStyle = (el: Element) => {
        const s = getComputedStyle(el);
        return [s.fontFamily, s.fontWeight, s.fontSize, s.border, s.borderRadius, s.backgroundColor];
      };
      const desktopButton = await main.locator('[data-rh-parent-back]').evaluate(buttonStyle);
      for (const [width, height] of [[932, 430], [874, 402], [852, 393], [667, 375]]) {
        const edge = width === 667 ? 0 : width === 874 ? 62 : 59;
        await page.setViewportSize({ width, height });
        await page.evaluate(inset => {
          const root = document.documentElement;
          root.classList.add('rh-native');
          root.style.setProperty('--rh-safe-left', inset + 'px');
          root.style.setProperty('--rh-safe-right', inset + 'px');
          root.style.setProperty('--rh-safe-bottom', inset ? '21px' : '0px');
          return document.fonts.ready.then(() => undefined);
        }, edge);
        await expect(page.locator('.rh-global-nav')).toBeHidden();
        await expect(home).toHaveAccessibleName('Home');
        const face = home.locator('.rh-back-button');
        expect(await face.evaluate(buttonStyle)).toEqual(desktopButton);
        const outline = (await face.boundingBox())!;
        expect(outline.height).toBeLessThanOrEqual(32);
        expect(outline.width).toBeLessThanOrEqual(90);
        const phoneType = await main.evaluate(readType);
        for (const [name, font] of Object.entries(phoneType)) {
          if (desktopType[name]) expect.soft(font, name).toBe(desktopType[name]);
        }
        expect(await home.evaluate(button => {
          const { left, top, width, height } = button.getBoundingClientRect();
          return [2, height / 2, height - 2].every(y => document.elementFromPoint(left + width / 2, top + y) === button);
        })).toBe(true);
        await home.tap({ trial: true });
        if (process.env.FRITZ_SHOTS) await page.locator('img.pvf-card-bg-img, img.df-pvf-card-bg-img').first().evaluate(img => (img as HTMLImageElement).decode());
        const box = (await home.boundingBox())!;
        expect(box.x).toBeGreaterThanOrEqual(edge);
        expect(box.y).toBeLessThan(25);
        expect(box.height).toBeGreaterThanOrEqual(44);
        const title = (await main.locator('h1').boundingBox())!;
        expect(title.y).toBeGreaterThanOrEqual(box.y + box.height);
        const panel = page.locator('.pvf-control-panel');
        await expect(panel).toBeVisible();
        expect(await panel.evaluate(el => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
        if (mode === 'daily') {
          await checkSetDetails();
          const gaps = await panel.evaluate(el => {
            const rect = (selector: string) => el.querySelector(selector)!.getBoundingClientRect();
            return {
              above: rect('.df-pvf-section:has(.df-pvf-progress-grid)').top - rect('.df-pvf-overview-grid').bottom,
              below: rect('.df-pvf-actions').top - rect('.df-pvf-progress-grid').bottom,
            };
          });
          if (process.env.FRITZ_SHOTS) console.log({ width, signedIn, ...gaps });
          expect(gaps.below).toBeGreaterThanOrEqual(6);
          expect(Math.abs(gaps.above - gaps.below)).toBeLessThanOrEqual(2);
          const countdown = page.locator('.df-pvf-overview-value').last();
          expect(await countdown.evaluate(el =>
            el.scrollWidth <= el.clientWidth + 1 && el.clientHeight <= Math.ceil(parseFloat(getComputedStyle(el).lineHeight)),
          )).toBe(true);
        }
        const start = (await page.locator(action).boundingBox())!;
        expect(start.height).toBeGreaterThanOrEqual(44);
        expect(start.y + start.height).toBeLessThanOrEqual(height - (edge ? 21 : 0));
        if (process.env.FRITZ_SHOTS) await page.screenshot({
          path: `${process.env.FRITZ_SHOTS}/${mode}-${signedIn}-${width}.png`, animations: 'disabled',
        });
      }
      await home.tap();
      await expect(page.locator('.today-home')).toBeVisible();
      await expect(page.locator('.rh-global-nav')).toBeVisible();
    });
  }
}

test('a finished Daily set has one full-width leaderboard button on one line', async ({ page }) => {
  await installMobileFixture(page, 'home/completed');
  await page.goto('/daily-fritz');
  const button = page.getByRole('button', { name: /Today.s Leaderboard/ });
  await expect(button).toBeVisible({ timeout: 20_000 });
  for (const [width, height, native] of [[1280, 800, false], [932, 430, true], [852, 393, true], [667, 375, true]] as const) {
    await page.setViewportSize({ width, height });
    if (native) await page.evaluate(inset => {
      const root = document.documentElement;
      root.classList.add('rh-native');
      root.style.setProperty('--rh-safe-left', inset + 'px');
      root.style.setProperty('--rh-safe-right', inset + 'px');
      root.style.setProperty('--rh-safe-bottom', inset ? '21px' : '0px');
    }, width === 667 ? 0 : 59);
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    await expect(page.getByRole('button', { name: /View Leaderboard|View Today/ })).toHaveCount(0);
    const row = (await page.locator('.df-pvf-actions').boundingBox())!;
    const box = (await button.boundingBox())!;
    expect(Math.abs(box.width - row.width)).toBeLessThanOrEqual(1);
    expect(box.height).toBeLessThanOrEqual(56);
    expect(await button.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    if (process.env.FRITZ_SHOTS) await page.screenshot({ path: `${process.env.FRITZ_SHOTS}/daily-finished-${width}.png`, animations: 'disabled' });
  }
  await button.click();
  await expect(page).toHaveURL(/leaderboard/);
});
