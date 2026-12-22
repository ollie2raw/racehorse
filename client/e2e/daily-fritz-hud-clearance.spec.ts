import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { waitForGameServerReady } from './helpers/multiplayerMatch';

/**
 * Daily Fritz (the REAL screen, started through the real /api/daily-fritz/start on the e2e server): Fritz's tile strip must never run under the
 * "GAME n" pill, with 7 (the deal), 9 and 14 tiles (Fritz draws; the extra tiles are clones appended for one measurement and removed again).
 * Three shells: plain web (desktop browser, short window), phone browser (`rh-web-phone`) and the installed app (`rh-native`).
 * Measured fault before the fix, and the cause: docs/CODE_HEALTH_2026-12.md section 12e.
 */
const SIZES = [{ w: 667, h: 375 }, { w: 740, h: 360 }, { w: 844, h: 390 }, { w: 932, h: 430 }];
const SHELLS = [{ name: 'plain web', cls: '' }, { name: 'phone browser', cls: 'rh-web-phone' }, { name: 'app', cls: 'rh-native' }] as const;
const TILE_COUNTS = [7, 9, 14];

async function drawPregameTiles(page: Page) {
  const pickable = page.locator('.pre-game-draw-board__tile-slot.is-pickable').first();
  const hand = page.locator('.hand-area:not(.pre-game-draw-hand-dock)').first();
  await expect.poll(async () => {
    if (await hand.isVisible().catch(() => false)) return true;
    if (await pickable.isVisible().catch(() => false)) await pickable.click({ timeout: 4000, force: true }).catch(() => {});
    return false;
  }, { timeout: 40_000, intervals: [400] }).toBe(true);
}

/** Two animation frames: the layout has been recomputed for the new viewport or class. */
const settle = (page: Page) => page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));

const measure = (page: Page, counts: number[]) => page.evaluate((tileCounts) => {
  const rack = document.querySelector('.rh-tile-rack') as HTMLElement | null;
  const first = rack?.querySelector('.rh-tile-rack__tile') as HTMLElement | null;
  const pill = document.querySelector('.daily-fritz-progress-pill') as HTMLElement | null;
  if (!rack || !first || !pill) return { missing: { rack: !!rack, tile: !!first, pill: !!pill } };
  const turn = document.querySelector('.wl-center-status .wl-turn-label, .rh-hud-turn');
  const rect = (el: Element | null) => { if (!el) return null; const b = el.getBoundingClientRect(); return { l: b.left, r: b.right, t: b.top, b: b.bottom }; };
  // Worst case for the pill's position: the longest status label ("Fritz is thinking…"). The text node is changed in place and put back (not replaced,
  // which would break React's next update); all in this one evaluate, so React never renders in between.
  const labelEl = document.querySelector('.wl-center-status .wl-turn-label, .rh-hud-turn');
  const labelNode = labelEl ? document.createTreeWalker(labelEl, NodeFilter.SHOW_TEXT).nextNode() : null;
  const labelBefore = labelNode?.nodeValue ?? null;
  if (labelNode) labelNode.nodeValue = 'Fritz is thinking…';
  const out: Record<number, { stripRight: number; pillLeft: number; overlapX: number; overlapY: number; turnOverlapX: number | null; tiles: number; stripLeft: number }> = {};
  const startCount = rack.querySelectorAll('.rh-tile-rack__tile').length;
  for (const n of tileCounts) {
    const added: Element[] = [];
    while (rack.querySelectorAll('.rh-tile-rack__tile').length < n) { const c = first.cloneNode(true) as Element; rack.appendChild(c); added.push(c); }
    const tiles = [...rack.querySelectorAll('.rh-tile-rack__tile')].map((t) => t.getBoundingClientRect());
    const strip = { l: Math.min(...tiles.map((t) => t.left)), r: Math.max(...tiles.map((t) => t.right)), t: Math.min(...tiles.map((t) => t.top)), b: Math.max(...tiles.map((t) => t.bottom)) };
    const p = rect(pill)!; const tr = rect(turn);
    out[n] = {
      stripLeft: Math.round(strip.l), stripRight: Math.round(strip.r), pillLeft: Math.round(p.l), tiles: rack.querySelectorAll('.rh-tile-rack__tile').length,
      overlapX: Math.round(Math.min(strip.r, p.r) - Math.max(strip.l, p.l)), overlapY: Math.round(Math.min(strip.b, p.b) - Math.max(strip.t, p.t)),
      turnOverlapX: tr ? Math.round(Math.min(strip.r, tr.r) - Math.max(strip.l, tr.l)) : null,
    };
    added.forEach((a) => a.remove());
  }
  if (labelNode) labelNode.nodeValue = labelBefore;
  return { startCount, out };
}, counts);

test.beforeAll(async () => { await waitForGameServerReady(); });

// ONE Daily Fritz start per run (12 starts per repeat hit the e2e server's start limiter on CI: 38 of 40 runs never got an enabled start button). The shell
// (plain web, phone browser, app) and the viewport are switched on the live page, and the layout is measured after each switch.
test('Daily Fritz strip clears the GAME pill: plain web, phone browser and app, four sizes, 7, 9 and 14 tiles', async ({ browser }) => {
  test.setTimeout(240_000);
  const context = await browser.newContext({ viewport: { width: 844, height: 390 }, hasTouch: true });
  const userId = randomUUID();
  await context.addInitScript((id) => {
    localStorage.setItem('racehorse_e2e_user_id', id);
    localStorage.setItem('racehorse_e2e_bearer', 'e2e-daily-fritz');
    localStorage.setItem('hasSeenWelcome', '1');
  }, userId);
  const page = await context.newPage();
  const problems: string[] = [];
  const summary: string[] = [];
  try {
    await page.route('**/api/game-reviews/access', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ enabled: true }) }));
    await page.goto('/daily-fritz');
    const start = page.locator('.df-pvf-start-btn');
    await expect(start).toBeEnabled({ timeout: 30_000 });
    await start.click();
    await expect(page.locator('.bot-match-screen.bot-match-mode-daily-fritz')).toBeVisible({ timeout: 30_000 });
    await drawPregameTiles(page);
    await expect(page.locator('.daily-fritz-progress-pill')).toBeVisible({ timeout: 20_000 });

    for (const shell of SHELLS) {
      await page.evaluate((cls) => {
        const el = document.documentElement;
        el.classList.remove('rh-web-phone', 'rh-native');
        if (cls) el.classList.add(cls);
      }, shell.cls);
      for (const size of SIZES) {
        await page.setViewportSize({ width: size.w, height: size.h });
        await settle(page);
        const m = await measure(page, TILE_COUNTS) as { out?: Record<number, { overlapX: number; overlapY: number; stripRight: number; pillLeft: number }>; missing?: unknown };
        if (m.missing) { problems.push(`${shell.name} ${size.w}x${size.h}: rack, tile or GAME pill missing ${JSON.stringify(m.missing)}`); continue; }
        const rows = Object.entries(m.out!).map(([n, v]) => `${n} tiles: strip right ${v.stripRight}, pill left ${v.pillLeft}, overlap ${v.overlapX}x${v.overlapY}`);
        summary.push(`${shell.name} ${size.w}x${size.h} :: ${rows.join(' | ')}`);
        console.log(`HUDCLEAR ${shell.name} ${size.w}x${size.h} :: ${rows.join(' | ')}`);
        if (process.env.HUD_SHOTS && shell.name !== 'phone browser') {
          await page.evaluate(() => {
            const rack = document.querySelector('.rh-tile-rack')!; const first = rack.querySelector('.rh-tile-rack__tile')!;
            while (rack.querySelectorAll('.rh-tile-rack__tile').length < 14) { const c = first.cloneNode(true) as Element; c.setAttribute('data-shot-clone', '1'); rack.appendChild(c); }
          });
          await page.screenshot({ path: `${process.env.HUD_SHOTS}/${shell.name.replace(' ', '-')}-${size.w}x${size.h}.png`, clip: { x: 0, y: 0, width: size.w, height: Math.min(110, size.h) } });
          await page.evaluate(() => document.querySelectorAll('[data-shot-clone]').forEach((e) => e.remove()));
        }
        for (const [n, v] of Object.entries(m.out!)) {
          // Overlap means the boxes intersect in both axes; a few px of gap is required on the horizontal axis.
          if (v.overlapX > -4 && v.overlapY > 0) problems.push(`${shell.name} ${size.w}x${size.h}: Fritz's ${n}-tile strip overlaps or touches the GAME pill (strip right ${v.stripRight}, pill left ${v.pillLeft}, overlap ${v.overlapX}px)`);
        }
      }
    }
    test.info().annotations.push({ type: 'strip-vs-pill', description: summary.join(' // ') });
    expect(problems, problems.join('\n')).toEqual([]);
  } finally { await context.close(); }
});
