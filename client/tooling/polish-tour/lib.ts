import fs from 'node:fs';
import path from 'node:path';
import { type Page, type BrowserContext } from '@playwright/test';
import { loadMobileFixture } from '../../e2e/fixtures/mobile/loader';
import type { MobileFixtureStateId } from '../../e2e/fixtures/mobile/schema';

export const VIEWPORTS = [
  { id: '667x375', width: 667, height: 375, safe: { l: 0, r: 0, b: 0 } }, // iPhone SE / 8: no cutout, no home indicator
  { id: '844x390', width: 844, height: 390, safe: { l: 47, r: 47, b: 21 } }, // iPhone 14 / 15
  { id: '932x430', width: 932, height: 430, safe: { l: 59, r: 59, b: 21 } }, // iPhone 14 / 15 Pro Max
] as const;
export type Viewport = (typeof VIEWPORTS)[number];

export const OUT = process.env.TOUR_OUT ?? path.join(path.dirname(new URL(import.meta.url).pathname), '.out');

export function only(ids?: string): readonly Viewport[] {
  const want = (ids ?? process.env.TOUR_VIEWPORTS ?? '').split(',').filter(Boolean);
  return want.length ? VIEWPORTS.filter((v) => want.includes(v.id)) : VIEWPORTS;
}

/** The e2e sign-in the app honours in dev (src/auth/e2eDevAuth.ts) plus a profile for the signed-in chrome. */
export const TOUR_USER = { userId: 'tour-user-0001', username: 'racehorse_qa', rating: 1428 };

export type OpenOptions = {
  /** Show the first-visit welcome modal (default: dismissed). */
  firstRun?: boolean;
  signedIn?: boolean;
  /** Answer the API from a mobile fixture; anything the fixture does not list goes to the local server. */
  fixture?: MobileFixtureStateId;
  /** localStorage seeds (string values). */
  storage?: Record<string, string>;
  /** CPU slowdown applied through CDP before navigation. */
  cpu?: number;
};

export async function prepare(page: Page, vp: Viewport, opts: OpenOptions = {}) {
  await page.setViewportSize({ width: vp.width, height: vp.height });
  const fixture = opts.fixture ? loadMobileFixture(opts.fixture) : null;
  const seed: Record<string, string> = { ...(fixture?.localStorage ?? {}), ...(opts.storage ?? {}) };
  if (!opts.firstRun) seed.hasSeenWelcome = '1';
  await page.addInitScript(
    ({ seed, safe, signedIn, user, profile }) => {
      try {
        for (const [k, v] of Object.entries(seed)) window.localStorage.setItem(k, v);
        if (signedIn) {
          window.localStorage.setItem('racehorse_e2e_user_id', user.userId);
          window.localStorage.setItem('racehorse_e2e_bearer', 'e2e-daily-fritz');
          window.localStorage.setItem('racehorse_mobile_visual_identity_v1', JSON.stringify({ userId: user.userId, ...profile }));
        }
      } catch { /* storage blocked */ }
      // Make @capacitor/core report platform 'ios' (it checks webkit.messageHandlers.bridge), so the app takes its real native code paths:
      // no tournament tab, the fixed native Home, native legal footer. Plugin calls get an empty success so nothing hangs.
      try {
        const w = window as unknown as { webkit?: unknown };
        w.webkit = { messageHandlers: { bridge: { postMessage: (msg: { callbackId?: string; pluginId?: string; methodName?: string }) => {
          setTimeout(() => {
            const cap = (window as unknown as { Capacitor?: { fromNative?: (r: unknown) => void } }).Capacitor;
            cap?.fromNative?.({ callbackId: msg.callbackId, pluginId: msg.pluginId, methodName: msg.methodName, save: false, success: true, data: {} });
          }, 0);
        } } } };
      } catch { /* */ }
      const applyNative = () => {
        const root = document.documentElement;
        if (!root) return false;
        root.classList.add('rh-native');
        root.style.setProperty('--rh-safe-left', `${safe.l}px`);
        root.style.setProperty('--rh-safe-right', `${safe.r}px`);
        root.style.setProperty('--rh-safe-bottom', `${safe.b}px`);
        return true;
      };
      if (!applyNative()) new MutationObserver((_m, obs) => { if (applyNative()) obs.disconnect(); }).observe(document, { childList: true });
    },
    {
      seed,
      safe: vp.safe,
      signedIn: Boolean(opts.signedIn || fixture),
      user: fixture ? { userId: fixture.auth.userId } : TOUR_USER,
      profile: fixture ? fixture.profile : { username: TOUR_USER.username, rating: TOUR_USER.rating, friends: [] },
    },
  );
  if (fixture) {
    const responses = new Map(fixture.apiResponses.map((r) => [`${r.method} ${r.path}`, r]));
    await page.route((url) => url.pathname.startsWith('/api/'), async (route) => {
      const url = new URL(route.request().url());
      const hit = responses.get(`${route.request().method()} ${url.pathname}${url.search}`);
      if (!hit) return route.fallback();
      return route.fulfill({ status: hit.status, contentType: 'application/json', body: JSON.stringify(hit.body) });
    });
  }
  if (opts.cpu && opts.cpu > 1) {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: opts.cpu });
  }
}

export async function open(page: Page, vp: Viewport, route: string, opts: OpenOptions = {}) {
  await prepare(page, vp, opts);
  await page.goto(route);
  await settle(page);
}

/** Wait for the page to go quiet: fonts loaded, no animation frames moving the DOM for a moment. */
export async function settle(page: Page, ms = 700) {
  await page.evaluate(() => (document as Document & { fonts?: FontFaceSet }).fonts?.ready).catch(() => {});
  await page.waitForTimeout(ms);
}

/** True when this capture already exists: the tour is resumable (delete the file to redo a shot). */
export function have(vp: Viewport, name: string) {
  return fs.existsSync(path.join(OUT, 'png', vp.id, `${name}.png`));
}

let shotCount = 0;
export async function shot(page: Page, vp: Viewport, name: string) {
  // The app's "You're offline" banner follows navigator.onLine. On a laptop that blips; a capture taken during a blip shows the banner for a reason
  // that is not the app's. Wait (bounded) for the browser to report online, and record it when it never does. Tests that deliberately go offline
  // (e-failure) opt out by setting window.__tourExpectOffline.
  const expectOffline = await page.evaluate(() => Boolean((window as unknown as { __tourExpectOffline?: boolean }).__tourExpectOffline)).catch(() => false);
  if (!expectOffline) {
    for (let i = 0; i < 20; i += 1) {
      if (await page.evaluate(() => navigator.onLine).catch(() => true)) break;
      await page.waitForTimeout(1000);
    }
    if (!(await page.evaluate(() => navigator.onLine).catch(() => true))) await note('offline-captures', { vp: vp.id, name });
  }
  const dir = path.join(OUT, 'png', vp.id);
  fs.mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `${name}.png`), timeout: 20_000 });
  shotCount += 1;
  console.log(`SHOT ${vp.id} ${name}`);
}

export async function note(name: string, data: unknown) {
  fs.mkdirSync(path.join(OUT, 'notes'), { recursive: true });
  fs.appendFileSync(path.join(OUT, 'notes', `${name}.jsonl`), `${JSON.stringify(data)}\n`);
}

/** Visible text of the page, for the audit's copy review. */
export async function visibleText(page: Page): Promise<string> {
  return page.evaluate(() => document.body.innerText.replace(/\s+/g, ' ').trim()).catch(() => '');
}

export async function newPlayer(context: BrowserContext, vp: Viewport, id: string, name: string, extra: Record<string, string> = {}) {
  const page = await context.newPage();
  await page.setViewportSize({ width: vp.width, height: vp.height });
  await page.addInitScript(
    ({ safe, id, name, extra }) => {
      try {
        window.localStorage.setItem('hasSeenWelcome', '1');
        window.localStorage.setItem('racehorse_e2e_user_id', id);
        window.localStorage.setItem('racehorse_e2e_bearer', 'e2e-daily-fritz');
        window.localStorage.setItem('racehorse_mobile_visual_identity_v1', JSON.stringify({ userId: id, username: name, rating: 1400, friends: [] }));
        for (const [k, v] of Object.entries(extra)) window.localStorage.setItem(k, v);
      } catch { /* */ }
      // Make @capacitor/core report platform 'ios' (it checks webkit.messageHandlers.bridge), so the app takes its real native code paths:
      // no tournament tab, the fixed native Home, native legal footer. Plugin calls get an empty success so nothing hangs.
      try {
        const w = window as unknown as { webkit?: unknown };
        w.webkit = { messageHandlers: { bridge: { postMessage: (msg: { callbackId?: string; pluginId?: string; methodName?: string }) => {
          setTimeout(() => {
            const cap = (window as unknown as { Capacitor?: { fromNative?: (r: unknown) => void } }).Capacitor;
            cap?.fromNative?.({ callbackId: msg.callbackId, pluginId: msg.pluginId, methodName: msg.methodName, save: false, success: true, data: {} });
          }, 0);
        } } } };
      } catch { /* */ }
      const applyNative = () => {
        const root = document.documentElement;
        if (!root) return false;
        root.classList.add('rh-native');
        root.style.setProperty('--rh-safe-left', `${safe.l}px`);
        root.style.setProperty('--rh-safe-right', `${safe.r}px`);
        root.style.setProperty('--rh-safe-bottom', `${safe.b}px`);
        return true;
      };
      if (!applyNative()) new MutationObserver((_m, obs) => { if (applyNative()) obs.disconnect(); }).observe(document, { childList: true });
    },
    { safe: vp.safe, id, name, extra },
  );
  return page;
}

/** A guest player (the identity private rooms use: no account, no Supabase), with the native shell. */
export async function newGuest(context: BrowserContext, vp: Viewport, guestId: string, username: string) {
  const page = await context.newPage();
  await page.setViewportSize({ width: vp.width, height: vp.height });
  await page.addInitScript(
    ({ safe, guestId, username }) => {
      try {
        window.localStorage.setItem('hasSeenWelcome', '1');
        window.localStorage.setItem('rh_first_game_card_done_v1', '1');
        window.localStorage.setItem('racehorse_guest_identity_v1', guestId);
        window.localStorage.setItem('racehorse_guest_display_name_v1', username);
      } catch { /* */ }
      try {
        (window as unknown as { webkit?: unknown }).webkit = { messageHandlers: { bridge: { postMessage: (msg: { callbackId?: string; pluginId?: string; methodName?: string }) => {
          setTimeout(() => (window as unknown as { Capacitor?: { fromNative?: (r: unknown) => void } }).Capacitor?.fromNative?.({ callbackId: msg.callbackId, pluginId: msg.pluginId, methodName: msg.methodName, save: false, success: true, data: {} }), 0);
        } } } };
      } catch { /* */ }
      const applyNative = () => {
        const root = document.documentElement;
        if (!root) return false;
        root.classList.add('rh-native');
        root.style.setProperty('--rh-safe-left', `${safe.l}px`);
        root.style.setProperty('--rh-safe-right', `${safe.r}px`);
        root.style.setProperty('--rh-safe-bottom', `${safe.b}px`);
        return true;
      };
      if (!applyNative()) new MutationObserver((_m, obs) => { if (applyNative()) obs.disconnect(); }).observe(document, { childList: true });
    },
    { safe: vp.safe, guestId, username },
  );
  return page;
}

/** The native-iOS shell for a context that already exists (the playtest kit builds its own): Capacitor reports 'ios', rh-native, safe areas. */
export async function addNative(context: BrowserContext, vp: Viewport, opts: { capacitor?: boolean } = {}) {
  await context.addInitScript(
    ({ safe, capacitor }) => {
      if (capacitor) try {
        (window as unknown as { webkit?: unknown }).webkit = { messageHandlers: { bridge: { postMessage: (msg: { callbackId?: string; pluginId?: string; methodName?: string }) => {
          setTimeout(() => (window as unknown as { Capacitor?: { fromNative?: (r: unknown) => void } }).Capacitor?.fromNative?.({ callbackId: msg.callbackId, pluginId: msg.pluginId, methodName: msg.methodName, save: false, success: true, data: {} }), 0);
        } } } };
      } catch { /* */ }
      const apply = () => {
        const root = document.documentElement;
        if (!root) return false;
        root.classList.add('rh-native');
        root.style.setProperty('--rh-safe-left', `${safe.l}px`);
        root.style.setProperty('--rh-safe-right', `${safe.r}px`);
        root.style.setProperty('--rh-safe-bottom', `${safe.b}px`);
        return true;
      };
      if (!apply()) new MutationObserver((_m, obs) => { if (apply()) obs.disconnect(); }).observe(document, { childList: true });
    },
    { safe: vp.safe, capacitor: opts.capacitor ?? true },
  );
}
