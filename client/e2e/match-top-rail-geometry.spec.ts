/**
 * The match screen's top rail must never hide the status. This mounts the real LiveMatchScreen (e2e/harness/live-match-rail.html, fixture
 * data) in the installed-app shell at the three iPhone landscape sizes and, for every state that puts something in or under the rail,
 * measures it (e2e/support/topRailGeometry.ts):
 *   - no two rail members overlap: opponent score and rack, OPEN chip, turn pill, history scrubber, my score, and every notice;
 *   - a notice (opponent-disconnected banner, idle-forfeit warning, reconnecting bar) is never covered by anything else, and is not clipped;
 *   - a toast never lands on the rail or the player's tile rack;
 *   - everything stays inside the viewport.
 * Measured against a real two-player match first (docs/polish-audit/real-match-geometry.json): there the disconnect banner and the idle
 * warning were 100% covered by the turn pill at all three sizes, because a blanket rule in racehorse-background.css turned them into
 * in-flow, z-index 1 blocks.
 */
import { expect, test, type Page } from '@playwright/test';
import { readTopRail, type RailReading } from './support/topRailGeometry';

const SIZES = [
  { w: 667, h: 375, safe: { l: 0, r: 0, b: 0 } },
  { w: 844, h: 390, safe: { l: 47, r: 47, b: 21 } },
  { w: 932, h: 430, safe: { l: 59, r: 59, b: 21 } },
] as const;

const STATES: Array<[string, string]> = [
  ['opponent thinking', ''],
  ['my move', 'turn=me'],
  ['opponent disconnected', 'opp=1'],
  ['reconnecting', 'recovery=reconnecting'],
  ['syncing room', 'recovery=resyncing'],
  ['recovery failed', 'recovery=failed'],
  ['idle warning', 'turn=me&idle=1'],
  ['idle warning and opponent disconnected', 'turn=me&idle=1&opp=1'],
  ['idle warning and reconnecting', 'turn=me&idle=1&recovery=reconnecting'],
  ['toast', 'toast=1'],
  ['scrubber', 'scrubber=1'],
  ['scrubber with opponent disconnected', 'scrubber=1&opp=1'],
  ['scrubber with idle warning', 'scrubber=1&turn=me&idle=1'],
  ['scrubber with reconnecting', 'scrubber=1&recovery=reconnecting'],
];

const NOTICES = new Set(['opponent-disconnect-banner', 'idle-warning', 'recovery-bar']);

async function open(page: Page, size: (typeof SIZES)[number], query: string) {
  await page.setViewportSize({ width: size.w, height: size.h });
  // Before the app mounts, as the installed app does: the OPEN chip moves into the rail only when rh-native is there at mount.
  await page.addInitScript((safe) => {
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
  }, size.safe);
  await page.goto(`/e2e/harness/live-match-rail.html?${query}`);
  await page.locator('[data-ui="hud"]').first().waitFor({ state: 'visible' });
  // Fonts loaded and the rail's boxes unchanged for several frames (entrance animations done), instead of a fixed sleep.
  await page.evaluate(() => new Promise<void>((resolve) => {
    const sig = () => Array.from(document.querySelectorAll('[data-ui="hud"] *, .rh-rail-notices *')).map((e) => { const r = e.getBoundingClientRect(); return `${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.width)},${Math.round(r.height)}`; }).join('|');
    let last = ''; let stable = 0; const t0 = performance.now();
    const tick = () => { const now = sig(); stable = now === last ? stable + 1 : 0; last = now; if (stable >= 12 || performance.now() - t0 > 6000) resolve(); else requestAnimationFrame(tick); };
    void (document as Document & { fonts?: FontFaceSet }).fonts?.ready.then(() => requestAnimationFrame(tick));
    setTimeout(resolve, 6500);
  }));
}

function problems(r: RailReading, size: (typeof SIZES)[number]): string[] {
  const out: string[] = [];
  for (const o of r.overlaps) out.push(`${o.a} overlaps ${o.b} by ${o.areaPx}px²`);
  for (const b of r.boxes) {
    if (NOTICES.has(b.name) && b.coveredFraction > 0) out.push(`${b.name} is ${Math.round(b.coveredFraction * 100)}% covered by something else ("${b.text}")`);
    if (NOTICES.has(b.name) && b.clipped) out.push(`${b.name} text is clipped ("${b.text}")`);
    // The player's tile rack occupies the bottom of the screen in a live match (measured: it starts at 78% of the height at 844x390).
    if (b.name === 'toast' && b.y + b.h > size.h * 0.7) out.push(`the toast reaches into the bottom 30% where the tile rack is (${b.y + b.h} of ${size.h})`);
    if (b.x < 0 || b.y < 0 || b.x + b.w > size.w + 0.5 || b.y + b.h > size.h + 0.5) out.push(`${b.name} leaves the viewport (${b.x},${b.y} ${b.w}x${b.h})`);
  }
  return out;
}

for (const size of SIZES) {
  test.describe(`match top rail at ${size.w}x${size.h}`, () => {
    for (const [name, query] of STATES) {
      test(`${name}: nothing overlaps, every notice is fully visible`, async ({ page }) => {
        await open(page, size, query);
        const reading = await readTopRail(page);
        expect(reading.boxes.some((b) => b.name === 'turn-pill'), 'the turn pill is on screen').toBe(true);
        const wanted: Record<string, string> = { opp: 'opponent-disconnect-banner', idle: 'idle-warning', recovery: 'recovery-bar' };
        for (const key of Object.keys(wanted)) {
          if (new RegExp(`(^|&)${key}=`).test(query) && !(key === 'opp' && /recovery=/.test(query))) {
            expect(reading.boxes.some((b) => b.name === wanted[key]), `${wanted[key]} is present for "${name}"`).toBe(true);
          }
        }
        expect(problems(reading, size), JSON.stringify(reading.boxes.map((b) => ({ n: b.name, x: b.x, y: b.y, w: b.w, h: b.h }))))
          .toEqual([]);
      });
    }
  });
}
