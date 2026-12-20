import { test } from '@playwright/test';
import { VIEWPORTS, prepare } from './lib';
test('cold start timeline', async ({ browser }) => {
  const vp = VIEWPORTS[1];
  for (let i = 0; i < 3; i += 1) {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await prepare(page, vp, { signedIn: false, storage: { rh_first_game_card_done_v1: '1' } });
    await page.addInitScript(() => {
      const w = window as unknown as { __m: Record<string, number>; __long: Array<[number, number]> };
      w.__m = {}; w.__long = [];
      const mark = (k: string) => { if (!(k in w.__m)) w.__m[k] = Math.round(performance.now()); };
      new PerformanceObserver((l) => { for (const e of l.getEntries()) w.__long.push([Math.round(e.startTime), Math.round(e.duration)]); }).observe({ type: 'longtask', buffered: true });
      new MutationObserver(() => {
        if (document.querySelector('#root > *')) mark('rootChild');
        if (document.querySelector('.rh-screen-loader')) mark('loaderShown');
        if (document.querySelector('.home-shell')) mark('homeShellInDom');
        if (document.querySelector('.home-shell img, .home-shell [class*="daily"]')) mark('homeCardsInDom');
        if (!document.querySelector('.rh-screen-loader') && 'loaderShown' in w.__m) mark('loaderGone');
      }).observe(document, { subtree: true, childList: true });
    });
    await page.goto('/', { waitUntil: 'commit' });
    await page.locator('.home-shell').first().waitFor({ state: 'visible' });
    await page.waitForTimeout(500);
    const r = await page.evaluate(() => {
      const w = window as unknown as { __m: Record<string, number>; __long: Array<[number, number]> };
      const res = (performance.getEntriesByType('resource') as PerformanceResourceTiming[]).map((e) => ({ n: e.name.replace(/^https?:\/\/[^/]+/, '').slice(0, 60), s: Math.round(e.startTime), e: Math.round(e.responseEnd), t: e.initiatorType }));
      const paints = performance.getEntriesByType('paint').map((p) => `${p.name}=${Math.round(p.startTime)}`);
      const lcp = (performance.getEntriesByType('largest-contentful-paint') as PerformanceEntry[]).map((p) => Math.round(p.startTime));
      return { marks: w.__m, long: w.__long, res, paints, lcp };
    });
    console.log(`RUN${i} marks=${JSON.stringify(r.marks)} paints=${r.paints.join(',')} lcp=${r.lcp.join(',')} long=${JSON.stringify(r.long)}`);
    if (i === 1) {
      const byEnd = [...r.res].sort((a, b) => a.e - b.e);
      console.log('WATERFALL (by end):\n' + byEnd.filter((x) => x.e > 150).map((x) => `  ${String(x.s).padStart(4)}-${String(x.e).padStart(4)} ${x.t.padEnd(8)} ${x.n}`).join('\n'));
    }
    await ctx.close();
  }
});
