import fs from 'node:fs';
import path from 'node:path';
import { type Page, type Route } from '@playwright/test';
import { prepare, settle, type Viewport, type OpenOptions } from '../polish-tour/lib';
import { loadMobileFixture } from '../../e2e/fixtures/mobile/loader';
import type { MobileFixtureStateId } from '../../e2e/fixtures/mobile/schema';

/**
 * App Store screenshot sets. The app is iPhone-only and landscape-only, so Apple's portrait sizes are used rotated.
 * logical size x deviceScaleFactor 3 = the exact pixel size. Safe areas are the landscape insets of that device class.
 */
export const SETS = [
  { id: '6.9in', width: 956, height: 440, safe: { l: 62, r: 62, b: 21 }, px: { w: 2868, h: 1320 } }, // iPhone 16/17 Pro Max class (Dynamic Island)
  { id: '6.5in', width: 926, height: 428, safe: { l: 47, r: 47, b: 21 }, px: { w: 2778, h: 1284 } }, // iPhone 12/13/14 Plus / Pro Max class (Face ID)
] as const;
export type StoreSet = (typeof SETS)[number];
export const SCALE = 3;

export const OUT = process.env.STORE_OUT ?? path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../../docs/ops/app-store-screenshots');

export function sets(): readonly StoreSet[] {
  const want = (process.env.STORE_SETS ?? '').split(',').filter(Boolean);
  return want.length ? SETS.filter((s) => want.includes(s.id)) : SETS;
}

/** The generic demo identity: a handle that is obviously a fixture, no email, no real person. */
export const DEMO_USER = { userId: 'demo-player-0001', username: 'demo_player', rating: 1200 };

const json = (route: Route, body: unknown) =>
  route.fulfill({
    status: 200,
    contentType: 'application/json',
    headers: { 'access-control-allow-origin': route.request().headers()['origin'] ?? '*', 'access-control-allow-credentials': 'true' },
    body: JSON.stringify(body),
  });

export { settle };
/**
 * Open a route as the demo account in the iOS shell look. API answers come from the repo's mobile e2e fixture (stateId), the clock is
 * pinned to the fixture's date so date-keyed payloads validate, Puzzle Rush's hub payload is mocked here, and everything else goes to
 * the local no-database server. The signed-in identity is replaced with the generic demo handle.
 */
export async function open(page: Page, set: StoreSet, route: string, stateId: MobileFixtureStateId | null = 'home/not-played', opts: OpenOptions = {}) {
  if (!stateId) {
    // Signed out: a Play vs Fritz match is then unrated and runs fully in the client (no account, no server).
    await prepare(page, { id: set.id, width: set.width, height: set.height, safe: set.safe } as unknown as Viewport, { storage: { rh_first_game_card_done_v1: '1' }, ...opts });
    await page.setViewportSize({ width: set.width, height: set.height });
    await page.goto(route);
    await settle(page, 2500);
    return;
  }
  await page.setViewportSize({ width: set.width, height: set.height });
  await page.clock.setFixedTime(new Date(loadMobileFixture(stateId).clock));
  // Registered before prepare(): the fixture handler runs first and falls back to these.
  await page.route('**/api/puzzle-rush/**', (r) =>
    r.request().method() === 'OPTIONS'
      ? r.fulfill({ status: 204, headers: { 'access-control-allow-origin': r.request().headers()['origin'] ?? '*', 'access-control-allow-headers': 'authorization,content-type', 'access-control-allow-credentials': 'true' } })
      : r.request().url().includes('/today')
        ? json(r, { ok: true, runDate: '2026-09-25', personalBest: null, streakDays: 0, playedToday: false, officialRunComplete: false })
        : r.fulfill({ status: 404, contentType: 'application/json', body: '{"error":"unmocked"}' }));
  await prepare(page, { id: set.id, width: set.width, height: set.height, safe: set.safe } as unknown as Viewport, { fixture: stateId, ...opts });
  await page.addInitScript((u) => {
    try { window.localStorage.setItem('racehorse_mobile_visual_identity_v1', JSON.stringify({ userId: u.userId, username: u.username, rating: u.rating, friends: [] })); } catch { /* */ }
  }, { ...DEMO_USER, userId: loadMobileFixture(stateId).auth.userId });
  await page.goto(route);
  await settle(page, 2500);
}

/** Capture the viewport as <OUT>/raw/<set>/<name>.png and refuse a page that shows dev-only chrome. */
export async function shot(page: Page, set: StoreSet, name: string) {
  for (let i = 0; i < 20 && !(await page.evaluate(() => navigator.onLine).catch(() => true)); i += 1) await page.waitForTimeout(500);
  const bad = await page.evaluate(() => {
    const t = document.body.innerText;
    const found: string[] = [];
    if (/something went wrong|failed to load|couldn't load|you're offline|status unavailable|retry|unavailable/i.test(t)) found.push('error-or-offline text');
    if (document.querySelector('vite-error-overlay')) found.push('vite overlay');
    return found;
  }).catch(() => []);
  if (bad.length) throw new Error(`${set.id} ${name}: ${bad.join(', ')}`);
  fs.mkdirSync(OUT, { recursive: true });
  // Chromium writes opaque RGB PNGs (no alpha channel); client/scripts/appStoreScreenshots.test.ts pins that and the pixel size.
  await page.screenshot({ path: path.join(OUT, `${set.id}-${name}.png`), timeout: 20_000 });
  console.log(`SHOT ${set.id} ${name}`);
}
