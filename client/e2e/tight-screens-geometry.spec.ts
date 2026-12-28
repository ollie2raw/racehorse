/**
 * The tight screens must fit. Each screen below is opened in the installed-app shell at the three iPhone landscape sizes (667x375, 844x390,
 * 932x430) and read with auditLayout (e2e/support/layoutAudit.ts): no two visible pieces of text or controls overlap, no copy is cut off or
 * truncated, and every control is inside the viewport at rest. These were the defects in docs/POLISH_AUDIT_2026-12.md (P0-2, P1-2 to P1-6,
 * P2-1, P2-2): Settings overprinting its labels, the Puzzle Rush button half off-screen, Learn copy cut to three words, and so on.
 *
 * Signed-in screens use the dev e2e sign-in the app honours (src/auth/e2eDevAuth.ts) against the e2e server, which has no database, so only
 * what a screen renders from its own markup is audited, not data.
 */
import { expect, test, type Page } from '@playwright/test';
import { waitForScreenReady } from './helpers/waitForScreenReady';
import { auditLayout, summarise, type LayoutAudit } from './support/layoutAudit';

const SIZES = [
  { w: 667, h: 375, safe: { l: 0, r: 0, b: 0 } },
  { w: 844, h: 390, safe: { l: 47, r: 47, b: 21 } },
  { w: 932, h: 430, safe: { l: 59, r: 59, b: 21 } },
] as const;

type Screen = {
  name: string;
  route: string;
  signedIn?: boolean;
  /** Steps after load, e.g. tapping into a flow. */
  after?: (page: Page) => Promise<void>;
  /** Limit the audit to this subtree. */
  root?: string;
  /** Allow these overlap/clipped descriptions (a deliberate design element), by substring of the summary line. */
  allow?: string[];
  /** Scrolling is the chosen design here (Settings, the How to Play coach copy); everywhere else nothing may need an inner scroll to be reached. */
  scrolls?: boolean;
};

const SCREENS: Screen[] = [
  { name: 'Settings (signed in)', route: '/settings', signedIn: true, root: '.rh-settings-page, .rh-settings-scroll', scrolls: true },
  { name: 'Puzzle Rush hub', route: '/puzzle-rush', signedIn: true },
  { name: 'Learn hub', route: '/learn' },
  { name: 'How to Play', route: '/learn/how-to-play', scrolls: true },
  { name: 'Guided game, first card', route: '/', scrolls: true /* long coaching prose scrolls inside the card */, after: async (page) => { await page.getByRole('button', { name: /play a guided game/i }).first().click(); await page.locator('.learn-guided-hero-card__title').first().waitFor({ state: 'visible', timeout: 20_000 }); await layoutSettled(page); } },
  { name: 'Single Player hub', route: '/solo', scrolls: true /* snap carousel at <=700pt, next card peeks (SinglePlayerModes.css) */ },
  { name: 'Play vs Fritz setup', route: '/solo/fritz' },
  // The hub shows a skeleton, then swaps in its panel while the entrance animation runs; its own ready state is the Play button visible with a box
  // (and a panel box) that has stopped moving. layoutSettled alone (12 still frames) was missed once on a loaded CI runner at 844x390.
  { name: 'Daily Fritz hub', route: '/daily-fritz', signedIn: true, after: async (page) => {
    const play = page.getByRole('button', { name: /Play Today's Set/ });
    // The server rate-limits /api/daily-fritz/today to 20 per minute per IP: a run that loads this hub more often than that (the -g filter on
    // this one test at x10 does, 30 loads in about a minute) gets the "Couldn't load Daily Fritz" card and never shows the button. The full
    // spec spreads the 30 loads over minutes, as the CI gate does.
    await play.waitFor({ state: 'visible', timeout: 20_000 });
    await waitForScreenReady(page, { target: play });
    await waitForScreenReady(page, { target: '.df-pvf-control-panel' });
  } },
];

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

async function open(page: Page, size: (typeof SIZES)[number], screen: Screen) {
  await page.setViewportSize({ width: size.w, height: size.h });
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
      // layout (native Home, narrower cards). Without it the native class alone gives a layout the app never shows.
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

function problems(a: LayoutAudit, screen: Screen): string[] {
  return summarise(a).filter((line) => !(screen.allow ?? []).some((frag) => line.includes(frag)));
}

for (const size of SIZES) {
  test.describe(`tight screens at ${size.w}x${size.h}`, () => {
    for (const screen of SCREENS) {
      // @quarantine (owner: coordinator, 2026-12-28, expires 2027-01-04): Daily Fritz hub at 844x390 failed 1 of 10 repeats in one CI run with the
      // primary button 68% visible, cut by section.pvf-control-panel (entrance-animation / data-swap race). Follow-up fix: wait for the hub's entrance
      // to finish before auditing. Only this test is quarantined; every other screen and size stays blocking.
      test(`${screen.name}: fits (no overlap, no cut-off copy, controls on screen)`, { tag: screen.name === 'Daily Fritz hub' && size.w === 844 ? '@quarantine' : [] }, async ({ page }) => {
        await open(page, size, screen);
        const audit = await auditLayout(page, screen.root ?? 'body');
        expect(problems(audit, screen), `${screen.name} at ${size.w}x${size.h}`).toEqual([]);
        if (!screen.scrolls) expect(audit.scroll.map((i) => `${i.desc} "${i.text}"`), `${screen.name}: reachable only by inner scroll`).toEqual([]);
      });
    }
  });
}
