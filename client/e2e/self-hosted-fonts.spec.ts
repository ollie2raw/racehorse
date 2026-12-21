/**
 * No font request leaves the app: the two families load from /fonts on our own origin, nothing is requested from a Google host, and the faces are
 * really in use (not silently falling back to a system font). Privacy: docs/ops/app-store-candidate/app-privacy-answers.md M3.
 */
import { expect, test } from '@playwright/test';

test('fonts load from our own origin and nothing is requested from Google', async ({ page }) => {
  const external: string[] = [];
  const fontFiles: string[] = [];
  page.on('request', (r) => {
    const url = new URL(r.url());
    if (/googleapis|gstatic/.test(url.hostname)) external.push(r.url());
    if (url.pathname.startsWith('/fonts/') && url.pathname.endsWith('.woff2')) fontFiles.push(url.pathname);
  });
  await page.addInitScript(() => { try { window.localStorage.setItem('hasSeenWelcome', '1'); } catch { /* storage blocked */ } });
  await page.goto('/');
  await expect(page.locator('.home-shell').first()).toBeVisible({ timeout: 30_000 });
  await page.evaluate(() => (document as Document & { fonts?: FontFaceSet }).fonts?.ready);

  const loaded = await page.evaluate(() => {
    const faces = Array.from((document as Document & { fonts: FontFaceSet }).fonts).filter((f) => f.status === 'loaded');
    return faces.map((f) => `${f.family.replace(/['"]/g, '')} ${f.weight}`);
  });
  expect(external, 'requests to a Google font host').toEqual([]);
  expect(fontFiles.length, 'font files fetched from /fonts').toBeGreaterThan(0);
  expect(loaded.some((f) => f.startsWith('Outfit')), `Outfit loaded: ${loaded.join(', ')}`).toBe(true);
  expect(loaded.some((f) => f.startsWith('Barlow Condensed')), `Barlow Condensed loaded: ${loaded.join(', ')}`).toBe(true);
});
