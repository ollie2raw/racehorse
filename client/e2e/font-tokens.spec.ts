import { expect, test } from '@playwright/test';

/**
 * Design rule: two fonts only (Barlow Condensed for display, Outfit for body). The root `.app` container used to start its stack at
 * `system-ui`, so any text that did not set a family itself (the Home title, card titles, descriptions and the streak strip) rendered in
 * San Francisco / Segoe UI while the rest of the app used the brand fonts. This asserts the family a player actually sees, on the
 * shipped hubs, at a phone, a native landscape and a desktop size.
 */
const ROUTES = ['/', '/solo', '/learn', '/daily-fritz', '/puzzle-rush', '/settings'];
const SIZES = [
  { name: 'phone portrait', width: 390, height: 844 },
  { name: 'landscape', width: 844, height: 390 },
  { name: 'desktop', width: 1280, height: 800 },
  { name: 'native landscape (.rh-native)', width: 844, height: 390, native: true },
];

for (const size of SIZES) {
  test(`visible text uses only the two brand fonts (${size.name})`, async ({ page }) => {
    await page.setViewportSize({ width: size.width, height: size.height });
    const offenders: string[] = [];
    for (const route of ROUTES) {
      await page.goto(route);
      // The native class is set AFTER goto (the app reads the platform at boot), as the native shell does.
      if ('native' in size) await page.evaluate(() => document.documentElement.classList.add('rh-native'));
      await expect(page.locator('.app').first()).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      const found = await page.evaluate(() => {
        const out: string[] = [];
        for (const el of Array.from(document.querySelectorAll<HTMLElement>('body *'))) {
          const r = el.getBoundingClientRect();
          if (!r.width || !r.height) continue;
          if (![...el.childNodes].some((n) => n.nodeType === 3 && (n.textContent ?? '').trim())) continue;
          const family = getComputedStyle(el).fontFamily.split(',')[0].replace(/["']/g, '').trim();
          if (family !== 'Outfit' && family !== 'Barlow Condensed') {
            out.push(`${family}: <${el.tagName.toLowerCase()} class="${String(el.className).split(' ').slice(0, 2).join(' ')}"> ${(el.textContent ?? '').trim().slice(0, 24)}`);
          }
        }
        return out;
      });
      for (const f of found) offenders.push(`${route} ${f}`);
    }
    expect(offenders, `elements outside the two brand fonts:\n${offenders.join('\n')}`).toEqual([]);
  });
}
