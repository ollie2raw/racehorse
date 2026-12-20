import { test, type Page } from '@playwright/test';
import { only, prepare, shot, settle } from './lib';

/** Batch 3 before/after captures: the failure and waiting states fixed in docs/POLISH_AUDIT_2026-12.md (P1-7, P1-9 to P1-12, P2-5). TOUR_TAG=before|after. */
const TAG = process.env.TOUR_TAG ?? 'after';
type Net = 'none' | 'error' | 'offline' | 'asleep' | 'ratelimited';

async function applyNet(page: Page, net: Net) {
  if (net === 'none' || net === 'offline') return;
  await page.route((url) => url.pathname.startsWith('/api/') || url.pathname.startsWith('/socket.io/'), async (route) => {
    const url = new URL(route.request().url());
    if (net === 'asleep') return new Promise<void>(() => { /* never answers */ });
    if (net === 'error') {
      if (url.pathname.startsWith('/socket.io/')) return route.abort('connectionrefused');
      return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'SUPABASE_URL is required.' }) });
    }
    if (url.pathname.startsWith('/socket.io/')) return route.fallback();
    return route.fulfill({ status: 429, contentType: 'application/json', headers: { 'retry-after': '30' }, body: JSON.stringify({ error: 'Too many requests. Please slow down.' }) });
  });
}

const CASES: Array<{ name: string; net: Net; route: string; signedIn: boolean; waitMs: number }> = [
  { name: 'home-error', net: 'error', route: '/', signedIn: true, waitMs: 4000 },
  { name: 'offline-home', net: 'offline', route: '/', signedIn: true, waitMs: 3500 },
  { name: 'quickmatch-asleep', net: 'asleep', route: '/multiplayer', signedIn: true, waitMs: 6500 },
  { name: 'ghost-signed-out', net: 'none', route: '/solo/ghost', signedIn: false, waitMs: 2500 },
  { name: 'social-error-signed-out', net: 'error', route: '/social', signedIn: false, waitMs: 4000 },
  { name: 'dailyfritz-ratelimited', net: 'ratelimited', route: '/daily-fritz', signedIn: true, waitMs: 4500 },
];

for (const vp of only()) {
  test(`batch3 ${TAG} ${vp.id}`, async ({ browser }) => {
    test.setTimeout(10 * 60_000);
    for (const c of CASES) {
      const ctx = await browser.newContext();
      const page = await ctx.newPage();
      try {
        await prepare(page, vp, { signedIn: c.signedIn, storage: { rh_first_game_card_done_v1: '1' } });
        if (c.net === 'offline') {
          await page.goto('/', { waitUntil: 'domcontentloaded' }).catch(() => {});
          await settle(page, 2500);
          await ctx.setOffline(true);
        } else {
          await applyNet(page, c.net);
          await page.goto(c.route, { waitUntil: 'domcontentloaded' }).catch(() => {});
        }
        await page.waitForTimeout(c.waitMs);
        await shot(page, vp, `b3-${TAG}-${c.name}`);
      } finally { await ctx.close(); }
    }
  });
}
