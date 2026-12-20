import { test } from '@playwright/test';
import { VIEWPORTS, prepare, note } from './lib';

/** Cold start diagnosis: where do the first ~2 s go? Variants change one thing at a time. Needs TOUR_PROD=1 (production bundle). */
type Variant = { id: string; setup: (page: import('@playwright/test').Page) => Promise<void> };
const FONT_HOSTS = /fonts\.(googleapis|gstatic)\.com/;
const VARIANTS: Variant[] = [
  { id: 'baseline', setup: async () => {} },
  { id: 'fonts-blocked', setup: async (p) => { await p.route(FONT_HOSTS, (r) => r.abort()); } },
  { id: 'fonts-instant-empty', setup: async (p) => { await p.route(FONT_HOSTS, (r) => r.fulfill({ status: 200, contentType: 'text/css', body: '' })); } },
  { id: 'fonts-slow-400ms', setup: async (p) => { await p.route(FONT_HOSTS, async (r) => { await new Promise((x) => setTimeout(x, 400)); await r.continue(); }); } },
  { id: 'api-blocked', setup: async (p) => { await p.route(/localhost:3001|127\.0\.0\.1:3001/, (r) => r.abort()); } },
];

test('cold start variants', async ({ browser }) => {
  const vp = VIEWPORTS[1];
  for (const v of VARIANTS) {
    const runs: Array<Record<string, number>> = [];
    for (let i = 0; i < 3; i += 1) {
      const ctx = await browser.newContext();
      const page = await ctx.newPage();
      await prepare(page, vp, { signedIn: false, storage: { rh_first_game_card_done_v1: '1' } });
      await v.setup(page);
      const t0 = Date.now();
      await page.goto('/', { waitUntil: 'commit' });
      await page.locator('.home-shell').first().waitFor({ state: 'visible', timeout: 60_000 });
      const homeMs = Date.now() - t0;
      const m = await page.evaluate(() => {
        const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming;
        const fcp = performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? 0;
        const res = (performance.getEntriesByType('resource') as PerformanceResourceTiming[]);
        const last = (re: RegExp) => Math.round(Math.max(0, ...res.filter((r) => re.test(r.name)).map((r) => r.responseEnd)));
        const first = (re: RegExp) => Math.round(Math.min(1e9, ...res.filter((r) => re.test(r.name)).map((r) => r.startTime)));
        return { ttfb: Math.round(nav.responseStart), dcl: Math.round(nav.domContentLoadedEventEnd), fcp: Math.round(fcp), fontsCssEnd: last(/fonts\.googleapis/), fontFilesEnd: last(/fonts\.gstatic/), jsEnd: last(/\.js(\?|$)/), cssEnd: last(/\.css(\?|$)/), apiFirst: first(/:3001/), apiEnd: last(/:3001/), requests: res.length };
      });
      runs.push({ homeMs, ...m });
      await ctx.close();
    }
    const med = (k: string) => runs.map((r) => r[k]).sort((a, b) => a - b)[1];
    const line = ['homeMs', 'fcp', 'dcl', 'jsEnd', 'cssEnd', 'fontsCssEnd', 'fontFilesEnd', 'apiFirst', 'apiEnd', 'requests'].map((k) => `${k}=${med(k)}`).join(' ');
    console.log(`COLD ${v.id.padEnd(20)} ${line}`);
    await note('cold', { variant: v.id, runs });
  }
});
