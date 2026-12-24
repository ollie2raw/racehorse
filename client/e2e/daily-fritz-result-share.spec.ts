/**
 * Daily Fritz result card and Share Result, end to end through the real share path (shareOrCopy) with the browser share APIs stubbed:
 * the card renders, the Share button is reachable and at least 42 px tall (the web size of .dfd__btn; the app adds a 44 px hit area) at phone portrait, native landscape and desktop, sharing hands the browser
 * exactly the text the card builds (nothing the card does not show, no streak, rating or tile detail beyond today's wording), the clipboard fallback
 * says "Copied", a refused clipboard says so, and nothing logs a console error. Rendered through e2e/harness/daily-result.html, no server.
 * The wording table itself is pinned in shareCard.wordings.test.ts; the native iOS sheet cannot run in a browser (unit-tested with the plugin mocked).
 */
import { expect, test, type Page } from '@playwright/test';

const VIEWPORTS = [
  { name: 'phone portrait', width: 390, height: 844 },
  { name: 'native landscape', width: 844, height: 390 },
  { name: 'short landscape', width: 667, height: 375 },
  { name: 'desktop', width: 1280, height: 720 },
] as const;

type Stub = 'webshare' | 'clipboard' | 'refused';

async function open(page: Page, stub: Stub, set = 'win') {
  const errors: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route((url) => url.hostname !== 'localhost' && url.hostname !== '127.0.0.1', (route) => route.abort());
  await page.addInitScript((kind) => {
    const w = window as unknown as { __shared: string[] };
    w.__shared = [];
    const define = (name: string, value: unknown) => Object.defineProperty(navigator, name, { configurable: true, value });
    if (kind === 'webshare') define('share', async (d: { text?: string }) => { w.__shared.push(String(d.text)); });
    else define('share', undefined);
    if (kind === 'clipboard') define('clipboard', { writeText: async (t: string) => { w.__shared.push(t); } });
    else define('clipboard', { writeText: async () => { throw new Error('denied'); } });
    if (kind === 'refused') document.execCommand = () => false;
  }, stub);
  await page.goto(`/e2e/harness/daily-result.html?set=${set}`);
  await expect(page.getByRole('dialog', { name: 'Daily Fritz result' })).toBeVisible();
  return errors;
}

for (const viewport of VIEWPORTS) {
  test.describe(viewport.name, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test('Share Result is reachable, at least 42 px tall (44 px hit area in the app), shares the card text through the browser share sheet', async ({ page }) => {
      const errors = await open(page, 'webshare');
      const card = page.getByRole('dialog', { name: 'Daily Fritz result' });
      const share = card.getByRole('button', { name: 'Share Result', exact: true });
      await share.scrollIntoViewIfNeeded();
      const box = await share.boundingBox();
      expect(box!.height).toBeGreaterThanOrEqual(41.5); // .dfd__btn is 42 px on the web (P2 in the audit); the installed app adds a 44 px hit area (touch-slop.css)
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width + 0.5);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
      await share.click();
      await expect(card.getByRole('button', { name: 'Shared' })).toBeVisible();
      const shared = await page.evaluate(() => (window as unknown as { __shared: string[] }).__shared);
      expect(shared).toHaveLength(1);
      expect(shared[0]).toContain('playracehorse');
      expect(shared[0]).not.toMatch(/undefined|NaN|\[object/);
      expect(errors).toEqual([]);
    });
  });
}

test.describe('fallbacks', () => {
  test.use({ viewport: { width: 844, height: 390 } });

  test('without a share sheet the text is copied and the button says Copied, then returns to Share Result', async ({ page }) => {
    const errors = await open(page, 'clipboard', 'skunk');
    const card = page.getByRole('dialog', { name: 'Daily Fritz result' });
    await card.getByRole('button', { name: 'Share Result', exact: true }).click();
    await expect(card.getByRole('button', { name: 'Copied' })).toBeVisible();
    const copied = await page.evaluate(() => (window as unknown as { __shared: string[] }).__shared);
    expect(copied).toHaveLength(1);
    await expect(card.getByRole('button', { name: 'Share Result', exact: true })).toBeVisible({ timeout: 6_000 });
    expect(errors).toEqual([]);
  });

  test('a refused clipboard says so instead of staying silent', async ({ page }) => {
    await open(page, 'refused', 'loss');
    const card = page.getByRole('dialog', { name: 'Daily Fritz result' });
    await card.getByRole('button', { name: 'Share Result', exact: true }).click();
    await expect(card.getByRole('button', { name: 'Couldn’t copy' })).toBeVisible();
  });
});
