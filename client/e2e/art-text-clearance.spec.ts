/**
 * Copy must not run under the mascot art (docs/POLISH_AUDIT_2026-12.md P1-6, P2-1, P2-2). The layout audit ignores decorative art, so this
 * spec measures it directly: on the Single Player cards the description and stats must end where the art is at most half faded in, and on the
 * Daily Fritz opponent card the one-line caption must stay left of the mascot's head (Play vs Fritz setup is not covered: see the PR). Opened in the installed-app shell
 * at 667x375, 844x390 and 932x430. Set SHOTS_DIR to also write a PNG of each screen (used for the before/after images in the PR).
 */
import { expect, test, type Page } from '@playwright/test';
const SIZES = [
  { w: 667, h: 375, safe: { l: 0, r: 0, b: 0 } },
  { w: 844, h: 390, safe: { l: 47, r: 47, b: 21 } },
  { w: 932, h: 430, safe: { l: 59, r: 59, b: 21 } },
] as const;



/** Resolves once no element has moved or resized for ~12 frames (entrance animations and data swaps done); gives up after 6 s. */
async function layoutSettled(page: Page) {
  await page.evaluate(() => new Promise<void>((resolve) => {
    const sig = () => Array.from(document.querySelectorAll('body *')).slice(0, 1500).map((e) => { const r = e.getBoundingClientRect(); return `${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.width)},${Math.round(r.height)}`; }).join('|');
    let last = sig(); let stable = 0; const t0 = performance.now();
    const tick = () => {
      const now = sig(); stable = now === last ? stable + 1 : 0; last = now;
      if (stable >= 12 || performance.now() - t0 > 6000) resolve(); else requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    setTimeout(resolve, 6500); // rAF can be paused for a background page under parallel load; never hang on it
  }));
}

async function open(page: Page, size: (typeof SIZES)[number], screen: {route:string;signedIn?:boolean;after?:(p:Page)=>Promise<void>}) {
  await page.setViewportSize({ width: size.w, height: size.h });
  // The Daily Fritz hub's /today call is limited per client address (20 a minute). A 10-run repeat from one runner address trips it and the hub renders its error state,
  // so give every test its own address, as every real player has (the server honours CF-Connecting-IP from the loopback proxy; the header is added after the CORS check).
  const fakeIp = `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${1 + Math.floor(Math.random() * 250)}`;
  await page.route('**/api/**', (route) => route.continue({ headers: { ...route.request().headers(), 'cf-connecting-ip': fakeIp } }));
  await page.addInitScript(
    ({ safe, signedIn }) => {
      try {
        window.localStorage.setItem('hasSeenWelcome', '1');
        if (signedIn) {
          window.localStorage.setItem('racehorse_e2e_user_id', 'tight-screens-user');
          window.localStorage.setItem('racehorse_e2e_bearer', 'e2e-daily-fritz');
          window.localStorage.setItem('racehorse_mobile_visual_identity_v1', JSON.stringify({ userId: 'tight-screens-user', username: 'racehorse_qa', rating: 1428, friends: [] }));
        }
      } catch { /* storage blocked */ }
      // The installed app: @capacitor/core reports platform 'ios' when webkit.messageHandlers.bridge exists, which switches the app to its native
      // layout (no tournament tab, native Home, narrower cards). Without it the native class alone gives a layout the app never shows.
      try {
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
    { safe: size.safe, signedIn: Boolean(screen.signedIn) },
  );
  await page.goto(screen.route);
  await page.evaluate(() => (document as Document & { fonts?: FontFaceSet }).fonts?.ready);
  await layoutSettled(page);
  if (screen.after) await screen.after(page);
}



const SCREENS = [
  { key: 'solo', route: '/solo', signedIn: false },
  { key: 'daily-fritz', route: '/daily-fritz', signedIn: true },
] as const;

/** Right edges (as a fraction of the card) of the copy that must stay clear of the art, and the fraction each may reach. */
async function measure(page: Page, key: (typeof SCREENS)[number]['key']): Promise<{ over: string[]; seen: number }> {
  return page.evaluate((k) => {
    const over: string[] = [];
    let seen = 0;
    const visible = (el: Element) => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return r.width > 1 && r.height > 1 && cs.visibility !== 'hidden' && cs.display !== 'none'; };
    // Right edge of the text actually painted: text nodes whose parent is displayed (a hidden web-only span contributes nothing).
    const textRight = (el: Element) => {
      let right = -Infinity;
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const parent = n.parentElement;
        if (!parent || !n.textContent?.trim() || !visible(parent)) continue;
        const range = document.createRange(); range.selectNodeContents(n);
        for (const r of Array.from(range.getClientRects())) if (r.width > 0) right = Math.max(right, r.right);
      }
      return right;
    };
    if (k === 'solo') {
      document.querySelectorAll<HTMLElement>('.sp-solo-mode-card').forEach((card) => {
        const slot = card.querySelector('.sp-solo-mode-card__art-slot');
        const scrim = card.querySelector('.home-card-scrim');
        if (!slot || !scrim) return;
        const s = slot.getBoundingClientRect();
        // The art covers the card: it fades in from the left (mask) and out towards the button (scrim). Both ramps are read from the page.
        const stops = (css: string) => Array.from(css.matchAll(/([\d.]+)%/g)).map((m) => Number(m[1]) / 100).slice(-2);
        const [fadeFrom, fadeTo] = stops(getComputedStyle(slot).maskImage);
        const scrimCss = getComputedStyle(scrim).backgroundImage;
        const [shadeFrom, shadeTo] = stops(scrimCss);
        const shade = Number(scrimCss.match(/rgba\([^)]*,\s*([\d.]+)\)\s*[\d.]+%\)$/)?.[1] ?? 0);
        const ramp = (v: number, from: number, to: number) => Math.min(1, Math.max(0, (v - from) / (to - from)));
        card.querySelectorAll('.sp-solo-mode-card__desc-short, .sp-solo-stat-label, .sp-solo-stat-value').forEach((el) => {
          if (!visible(el)) return;
          seen += 1;
          const right = textRight(el);
          const box = el.getBoundingClientRect();
          const art = ramp((right - s.left) / s.width, fadeFrom, fadeTo) * (1 - shade * ramp((box.top + box.height / 2 - s.top) / s.height, shadeFrom, shadeTo));
          // At most half of the art shows behind the last letter; NaN (a ramp that could not be read) fails too.
          if (!(art <= 0.5)) over.push(`${(el.textContent || '').trim()} ends ${Math.round(right)} where the art shows at ${art.toFixed(2)}`);
        });
      });
    } else {
      const sel = '.df-pvf-opponent-card .df-pvf-card-description';
      const el = document.querySelector(sel);
      if (el && visible(el)) {
        seen += 1;
        const card = el.closest('.pvf-opponent-card, .df-pvf-opponent-card')!.getBoundingClientRect();
        const right = textRight(el);
        const limit = card.left + 0.44 * card.width;
        if (right > limit) over.push(`${(el.textContent || '').trim()} ends ${Math.round(right)} > ${Math.round(limit)}`);
      }
    }
    return { over, seen };
  }, key);
}

for (const size of SIZES) {
  test.describe(`copy clears the art at ${size.w}x${size.h}`, () => {
    for (const s of SCREENS) {
      test(`${s.key}: no copy under the mascot`, async ({ page }) => {
        await open(page, size, s);
        // The copy under test arrives with async data (the Daily Fritz hub loads its card after the shell); measuring before it exists read "not on screen" on loaded CI shards.
        await expect(page.locator(s.key === 'solo' ? '.sp-solo-mode-card__desc-short' : '.df-pvf-opponent-card .df-pvf-card-description').first()).toBeVisible({ timeout: 30_000 });
        await layoutSettled(page);
        if (s.key === 'solo') {
          // The e2e build shows the locked Journey card; the shipped app hides it (hidesComingSoonSurfaces), leaving the two-card "pair" grid.
          await page.evaluate(() => { document.querySelector('.journey-card-container')?.remove(); document.querySelector('.sp-solo-grid')?.classList.add('sp-solo-grid--pair'); });
          await layoutSettled(page);
        }
        if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/${s.key}-${size.w}x${size.h}.png` });
        const { over, seen } = await measure(page, s.key);
        expect(seen, 'the copy under test is on screen').toBeGreaterThan(0);
        expect(over).toEqual([]);
      });
    }
  });
}
