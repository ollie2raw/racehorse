/**
 * Tournament hub cards: every card, and everything inside it, sits inside the card and inside the window at phone, tablet and the
 * widths between (977 px was clipped), and every event time says its time zone. Real app against the fake tournament backend
 * (TOURNAMENT_E2E mode, New York time zone). Set SHOTS_DIR to also write a PNG per size (used for the PR images).
 */
import { expect, test, type Page } from '@playwright/test';
import { admin, signIn } from './tournament-backend/journey';

const SIZES = [
  { w: 375, h: 667 },
  { w: 768, h: 1024 },
  { w: 977, h: 700 },
  { w: 1100, h: 800 },
  { w: 1280, h: 800 },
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

/**
 * Whole minutes from now until the given New York wall-clock time on TOMORROW's New York date. The card reads "Today" or "Tomorrow" from the real
 * clock, so a fixture that is "five hours from now" renders a different (longer) line after 16:00 New York time: the same wall-clock trap that failed
 * main every evening in the result screen (#789). Anchoring one scenario to tomorrow's date makes that longest reading happen at every hour.
 */
function minutesUntilNewYorkTomorrow(hour: number, minute: number): number {
  const parts = (ms: number) => Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' })
      .formatToParts(ms).filter((p) => p.type !== 'literal').map((p) => [p.type, Number(p.value)]),
  ) as Record<'year' | 'month' | 'day' | 'hour' | 'minute', number>;
  const now = Date.now();
  const today = parts(now);
  // Tomorrow's New York date at hour:minute, read as if it were UTC, then moved by New York's UTC offset at that instant.
  const asUtc = Date.UTC(today.year, today.month - 1, today.day + 1, hour, minute);
  const there = parts(asUtc);
  const offsetMs = Date.UTC(there.year, there.month - 1, there.day, there.hour, there.minute) - asUtc;
  return Math.round((asUtc - offsetMs - now) / 60_000);
}

// "five and eight hours from now" is whatever the clock makes of it; the two tomorrow scenarios are the same at every hour of the day.
const SCENARIOS = [
  { name: 'five and eight hours from now', first: () => 300, second: () => 480 },
  { name: 'tomorrow 9:05 PM and the day after 12:05 AM (a weekday name)', first: () => minutesUntilNewYorkTomorrow(21, 5), second: () => minutesUntilNewYorkTomorrow(21, 5) + 180 },
  { name: 'tomorrow 12:05 AM and 3:05 AM', first: () => minutesUntilNewYorkTomorrow(0, 5), second: () => minutesUntilNewYorkTomorrow(0, 5) + 180 },
] as const;

for (const scenario of SCENARIOS) for (const size of SIZES) {
  test(`hub cards fit at ${size.w}x${size.h} (${scenario.name}) and each event time names its zone`, async ({ page }) => {
    await admin('/__e2e/reset', { live: [{ id: 'live-1', startsInMin: scenario.first(), registeredCount: 3 }, { id: 'live-2', startsInMin: scenario.second(), registeredCount: 1 }] });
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
