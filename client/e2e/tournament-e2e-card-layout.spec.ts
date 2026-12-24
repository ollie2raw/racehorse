/**
 * Tournament hub cards: every card, and everything inside it, sits inside the card and inside the window at phone, tablet and the
 * widths between (977 px was clipped), and every event time says its time zone. Real app against the fake tournament backend
 * (TOURNAMENT_E2E mode, New York time zone). Set SHOTS_DIR to also write a PNG per size (used for the PR images).
 */
import { expect, test, type Page } from '@playwright/test';
import { admin, signIn } from './tournament-backend/journey';

const SIZES = [
  { w: 844, h: 390 },
  { w: 667, h: 375 },
  { w: 932, h: 430 },
  { w: 390, h: 844 },
  { w: 375, h: 667 },
  { w: 768, h: 1024 },
  { w: 977, h: 700 },
  { w: 1100, h: 800 },
  { w: 1280, h: 800 },
] as const;

/**
 * The fake backend's pinned "now" (far future; the app reads server time, not the device clock). The same two events, five and eight hours
 * later, read "Today", "Tomorrow" (a longer line, wraps first) or a weekday name depending on the hour, so each reading is laid out on purpose
 * instead of by the hour the suite runs. New York time: afternoon in summer, 22:30 in summer, 23:30 in winter.
 */
const CLOCKS = [
  { name: 'afternoon, EDT', nowIso: '2037-06-15T16:00:00.000Z' },
  { name: 'late evening, EDT (events read Tomorrow)', nowIso: '2037-06-16T02:30:00.000Z' },
  { name: 'late evening, EST (events read Tomorrow)', nowIso: '2037-01-12T04:30:00.000Z' },
] as const;

async function clipped(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    const vw = document.documentElement.clientWidth;
    for (const card of document.querySelectorAll<HTMLElement>('.th-event')) {
      const c = card.getBoundingClientRect();
      const name = card.getAttribute('aria-label') ?? 'card';
      if (c.left < -0.5 || c.right > vw + 0.5) out.push(`${name}: card ${Math.round(c.left)}..${Math.round(c.right)} outside window 0..${vw}`);
      if (card.scrollWidth > card.clientWidth + 1) out.push(`${name}: scrollWidth ${card.scrollWidth} > clientWidth ${card.clientWidth}`);
      for (const el of card.querySelectorAll<HTMLElement>('*')) {
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) continue;
        if (r.left < c.left - 1 || r.right > c.right + 1) out.push(`${name}: <${el.tagName.toLowerCase()} class="${el.className}"> ${Math.round(r.left)}..${Math.round(r.right)} outside card ${Math.round(c.left)}..${Math.round(c.right)}`);
      }
    }
    return out;
  });
}

for (const clock of CLOCKS) for (const size of SIZES) {
  test(`hub cards fit at ${size.w}x${size.h} and each event time names its zone (${clock.name})`, async ({ page }) => {
    await admin('/__e2e/reset', { nowIso: clock.nowIso, live: [{ id: 'live-1', startsInMin: 300, registeredCount: 3 }, { id: 'live-2', startsInMin: 480, registeredCount: 1 }] });
    await signIn(page);
    await page.setViewportSize({ width: size.w, height: size.h });
    await page.goto('/tournament');
    const live = page.getByRole('article', { name: /^Live Event/ });
    await expect(live.first()).toBeVisible();
    await expect(page.getByRole('article', { name: 'Fritz Cup' })).toBeVisible();
    if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/tournament-hub-${size.w}x${size.h}.png` });
    // Soft, so one run reports the clipping and the missing zone separately.
    expect.soft(await clipped(page)).toEqual([]);
    for (let i = 0; i < (await live.count()); i += 1) {
      await expect.soft(live.nth(i).locator('.th-event__when')).toHaveText(/ (AM|PM) (E[SD]T|GMT[+-]\d+|[A-Z]{2,5})$/);
    }
  });
}
