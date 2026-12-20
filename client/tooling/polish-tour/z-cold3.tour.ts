import { test } from '@playwright/test';
import { VIEWPORTS, prepare } from './lib';
test('cold start timers', async ({ browser }) => {
  const vp = VIEWPORTS[1];
  for (let i = 0; i < 2; i += 1) {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await prepare(page, vp, { signedIn: false, storage: { rh_first_game_card_done_v1: '1' } });
    await page.addInitScript(() => {
      const w = window as unknown as { __t: string[] };
      w.__t = [];
      const st = window.setTimeout.bind(window);
      (window as unknown as { setTimeout: unknown }).setTimeout = ((fn: TimerHandler, ms?: number, ...a: unknown[]) => {
        const now = Math.round(performance.now());
        if (now < 900 && (ms ?? 0) >= 50) {
          const stack = (new Error().stack ?? '').split('\n').slice(2, 4).map((l) => l.replace(/https?:\/\/[^/]+/, '').trim().slice(0, 80)).join(' < ');
          w.__t.push(`${now}ms setTimeout(${ms}) ${stack}`);
        }
        return st(fn, ms, ...a);
      }) as typeof window.setTimeout;
      const ric = window.requestIdleCallback?.bind(window);
      if (ric) (window as unknown as { requestIdleCallback: unknown }).requestIdleCallback = ((fn: IdleRequestCallback, o?: IdleRequestOptions) => { w.__t.push(`${Math.round(performance.now())}ms requestIdleCallback(timeout=${o?.timeout})`); return ric(fn, o); }) as typeof window.requestIdleCallback;
    });
    await page.goto('/', { waitUntil: 'commit' });
    await page.locator('.home-shell').first().waitFor({ state: 'visible' });
    const t = await page.evaluate(() => (window as unknown as { __t: string[] }).__t);
    console.log(`TIMERS run${i}\n  ` + t.join('\n  '));
    await ctx.close();
  }
});
