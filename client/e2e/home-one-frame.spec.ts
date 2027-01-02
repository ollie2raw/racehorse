/** The app's Home has one frame: signed out, signed in, and with a finished Daily, every box sits in exactly the same place. Only the content changes. */
import { expect, test, type Page } from '@playwright/test';
import { installMobileFixture } from './fixtures/mobile/loader';

test.use({ hasTouch: true });

async function frame(page: Page, state: 'out' | 'home/not-played' | 'home/completed' | 'first-game' | 'unavailable' | 'loading', width: number, height: number) {
  await page.setViewportSize({ width, height });
  await page.addInitScript(() => window.localStorage.setItem('hasSeenWelcome', '1'));
  if (state === 'first-game') await page.addInitScript(() => window.localStorage.setItem('rh_first_regular_game_v1', 'offered'));
  if (state !== 'out') await installMobileFixture(page, state.startsWith('home/') ? state as 'home/completed' : 'home/not-played');
  const summary = (url: URL) => url.pathname === '/api/home/daily-summary';
  if (state === 'unavailable') await page.route(summary, (route) => route.fulfill({ status: 503, json: { ok: false } }));
  if (state === 'loading') await page.route(summary, () => { /* never answers */ });
  // The first regular game is offered only to an account with no games yet.
  if (state === 'first-game') await page.route(summary, (route) => route.fulfill({ json: {
    ok: true, today: '2026-09-25', weeklyCompletedCount: 0, currentStreakCount: 0, todayComplete: false,
    week: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((label, i) => ({
      dateKey: `2026-09-${21 + i}`, label, fritzCompleted: false, puzzleCompleted: false, complete: false, isToday: i === 4, isFuture: i > 4,
    })),
  } }));
  await page.goto('/');
  await page.evaluate((side) => {
    const root = document.documentElement;
    root.classList.add('rh-native');
    for (const edge of ['left', 'right']) root.style.setProperty(`--rh-safe-${edge}`, `${side}px`);
    root.style.setProperty('--rh-safe-bottom', side ? '21px' : '0px');
  }, width > 700 ? 59 : 0);
  await expect(page.locator({ out: '.rh-guided-entry', 'first-game': '.rh-first-game', unavailable: '.streak-strip--note', loading: '.streak-strip--loading' }[state as string] ?? '.streak-strip:not(.streak-strip--loading)')).toBeVisible({ timeout: 20_000 });
  if (state === 'home/completed') await expect(page.locator('.daily-fritz-card-container.daily-card--completed')).toBeVisible();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  if (process.env.HOME_SHOTS) await page.screenshot({ path: `${process.env.HOME_SHOTS}/${state.replace('/', '-')}-${width}.png`, animations: 'disabled' });
  return page.evaluate(() => {
    const box = (selector: string) => {
      const r = document.querySelector(selector)!.getBoundingClientRect();
      return [r.left, r.top, r.width, r.height].map((value) => Math.round(value * 10) / 10);
    };
    const text = document.querySelector('.daily-fritz-card-container .home-card-content')!;
    const card = document.querySelector('.daily-fritz-card-container')!.getBoundingClientRect();
    const parts = [...text.querySelectorAll('h2, .home-daily-result-summary, .home-card-action')].map((el) => el.getBoundingClientRect());
    const row = document.querySelector<HTMLElement>('.rh-guided-entry, .rh-first-game, .streak-strip')!;
    // The longest streak text a player can realistically reach must still clear the week dots.
    const count = document.querySelector('.streak-count');
    if (count) count.textContent = '365';
    const range = document.createRange();
    const right = (el: Element) => { range.selectNodeContents(el); return range.getBoundingClientRect().right; };
    const copy = [...document.querySelectorAll('.streak-label, .streak-sub')].filter((el) => (el as HTMLElement).offsetHeight);
    const days = document.querySelector('.streak-day');
    return {
      boxes: {
        header: box('.rh-global-nav'), fritz: box('.daily-fritz-card-container'), puzzle: box('.daily-puzzle-card-container'),
        row: box('.rh-guided-entry, .rh-first-game, .streak-strip'), tabs: box('.home-mode-tabs'),
      },
      cut: Math.max(...parts.map((r) => Math.max(card.top - r.top, r.bottom - card.bottom))),
      streakGap: days ? days.getBoundingClientRect().left - Math.max(...copy.map(right)) : 1,
      // Side room each day name keeps inside its dot.
      dayRoom: Math.min(99, ...[...document.querySelectorAll('.streak-strip:not(.streak-strip--loading) .streak-day')].filter((day) => day.getBoundingClientRect().width > 0).map((day) => {
        range.selectNodeContents(day.querySelector('.day-label')!);
        return (Math.min(day.getBoundingClientRect().width, day.querySelector('.day-dot')!.getBoundingClientRect().width) - range.getBoundingClientRect().width) / 2;
      })),
      rowCut: row.scrollHeight + row.clientTop - row.offsetHeight,
    };
  });
}

for (const [width, height] of [[932, 430], [852, 393], [812, 375], [667, 375]] as const) {
  test(`Home keeps one frame signed out, signed in and finished at ${width}x${height}`, async ({ browser }) => {
    test.setTimeout(90_000);
    const results = [];
    for (const state of ['out', 'home/not-played', 'home/completed', 'first-game', 'unavailable', 'loading'] as const) {
      const context = await browser.newContext({ hasTouch: true });
      results.push(await frame(await context.newPage(), state, width, height));
      await context.close();
    }
    expect(results[1].boxes, 'signed in').toEqual(results[0].boxes);
    expect(results[2].boxes, 'finished').toEqual(results[0].boxes);
    expect(results[3].boxes, 'first regular game offered').toEqual(results[0].boxes);
    expect(results[4].boxes, 'streak could not load').toEqual(results[0].boxes);
    expect(results[5].boxes, 'streak loading').toEqual(results[0].boxes);
    for (const result of results) {
      expect(result.streakGap, 'streak text clears the week dots').toBeGreaterThan(0);
      expect(result.dayRoom, 'each day name fits its dot').toBeGreaterThanOrEqual(3);
      expect(result.cut, 'card content stays inside the card').toBeLessThanOrEqual(0);
      expect(result.rowCut, 'nothing is cut in the row below the cards').toBeLessThanOrEqual(0);
    }
  });
}
