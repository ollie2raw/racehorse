import { test, type Page } from '@playwright/test';
import { only, prepare, shot, note, have, visibleText, settle, type Viewport, type OpenOptions } from './lib';

/**
 * Every state that can fail, simulated at the network layer so the real app renders its own loading, error, offline, asleep and
 * rate-limited states. The native app ships its web assets inside the binary, so "offline" and "server asleep" mean the pages load and
 * the network does not answer: API requests abort (offline) or never reply (asleep), and the Socket.IO polling requests do the same.
 */
type Net = 'loading' | 'error' | 'offline' | 'asleep' | 'ratelimited';

async function applyNet(page: Page, net: Net) {
  const apiOrSocket = (url: URL) => url.pathname.startsWith('/api/') || url.pathname.startsWith('/socket.io/');
  await page.route(apiOrSocket, async (route) => {
    const url = new URL(route.request().url());
    if (net === 'loading') { await new Promise((r) => setTimeout(r, 9000)); return route.fallback(); }
    if (net === 'error') {
      if (url.pathname.startsWith('/socket.io/')) return route.abort('connectionrefused');
      return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'internal_error' }) });
    }
    if (net === 'offline') return route.abort('internetdisconnected');
    if (net === 'asleep') return new Promise<void>(() => { /* never answers: a sleeping server */ });
    if (net === 'ratelimited') {
      if (url.pathname.startsWith('/socket.io/')) return route.fallback();
      return route.fulfill({ status: 429, contentType: 'application/json', headers: { 'retry-after': '30' }, body: JSON.stringify({ error: 'rate_limited', retryAfterMs: 30000 }) });
    }
    return route.fallback();
  });
}

async function state(page: Page, vp: Viewport, net: Net, name: string, route: string, opts: OpenOptions, waits: number[]) {
  const tag = `ef-${net}-${name}`;
  if (waits.every((_, i) => have(vp, `${tag}-${i + 1}`))) return;
  try {
    await prepare(page, vp, opts);
    const t0 = Date.now();
    if (net === 'offline') {
      // The installed app keeps its pages when the phone loses the network: load online, drop the connection, then tap through.
      await page.goto('/', { waitUntil: 'domcontentloaded' }).catch(() => {});
      await settle(page, 2500);
      await page.context().setOffline(true);
      await page.evaluate(() => { (window as unknown as { __tourExpectOffline: boolean }).__tourExpectOffline = true; });
      const tap: Record<string, RegExp | null> = { home: null, 'daily-fritz': /open daily fritz|daily fritz/i, multiplayer: /^multiplayer$/i, social: /^social$/i };
      const label = tap[name];
      if (label) await page.getByText(label).first().click({ timeout: 8000 }).catch(() => {});
    } else {
      await applyNet(page, net);
      await page.goto(route, { waitUntil: 'domcontentloaded' }).catch(() => {});
    }
    let i = 0;
    for (const at of waits) {
      i += 1;
      const wait = at - (Date.now() - t0);
      if (wait > 0) await page.waitForTimeout(wait);
      await shot(page, vp, `${tag}-${i}`);
      await note('failure-states', { vp: vp.id, net, screen: name, atMs: at, text: (await visibleText(page)).slice(0, 400) });
    }
  } catch (e) {
    await note('failures', { vp: vp.id, tag, error: String(e).slice(0, 160) });
  }
}

for (const vp of only()) {
  test(`E failure states ${vp.id}`, async ({ browser }) => {
    test.setTimeout(30 * 60_000);
    const signedIn: OpenOptions = { signedIn: true, storage: { rh_first_game_card_done_v1: '1' } };
    const cases: Array<[Net, string, string, OpenOptions, number[]]> = [
      ['loading', 'home', '/', signedIn, [1200, 6000]],
      ['loading', 'daily-fritz', '/daily-fritz', signedIn, [1500]],
      ['loading', 'social', '/social', signedIn, [1500]],
      ['error', 'home', '/', signedIn, [4000]],
      ['error', 'daily-fritz', '/daily-fritz', signedIn, [4000]],
      ['error', 'social', '/social', signedIn, [4000]],
      ['error', 'stats', '/stats', signedIn, [4000]],
      ['error', 'multiplayer', '/multiplayer', signedIn, [5000]],
      ['offline', 'home', '/', signedIn, [4000]],
      ['offline', 'daily-fritz', '/daily-fritz', signedIn, [4000]],
      ['offline', 'multiplayer', '/multiplayer', signedIn, [5000]],
      ['offline', 'social', '/social', signedIn, [4000]],
      ['asleep', 'home', '/', signedIn, [3000, 12000]],
      ['asleep', 'multiplayer', '/multiplayer', signedIn, [3000, 15000, 40000]],
      ['asleep', 'daily-fritz', '/daily-fritz', signedIn, [3000, 15000]],
      ['ratelimited', 'home', '/', signedIn, [4000]],
      ['ratelimited', 'daily-fritz', '/daily-fritz', signedIn, [4000]],
      ['ratelimited', 'social', '/social', signedIn, [4000]],
    ];
    for (const [net, name, route, opts, waits] of cases) {
      const ctx = await browser.newContext();
      const page = await ctx.newPage();
      try { await state(page, vp, net, name, route, opts, waits); } finally { await ctx.close(); }
    }
  });
}
void settle;
