/**
 * The opponent chip (a small circular mark in the opponent's score pill) must be quiet: it may not enlarge the HUD, move the board or
 * the hand, add a horizontal scrollbar, or run past its pill. Both surfaces, five viewports (desktop, three phone landscapes, native).
 *
 * The A/B is made inside one page: read the HUD, board and hand with the chip, hide the chip with a style tag, read again. Any shift is
 * the chip's. (The same readings on the code before the chip existed are in docs/polish-audit/fixes/opponent-chip/.)
 *   - Play vs Fritz: the real app, Rookie tier (also the Daily Fritz screen's pill).
 *   - Multiplayer: the real LiveMatchScreen in the top-rail harness, short and very long opponent names.
 */
import { expect, test, type Page } from '@playwright/test';

type Case = { name: string; w: number; h: number; native: boolean };
const CASES: Case[] = [
  { name: 'desktop 1280x800', w: 1280, h: 800, native: false },
  { name: 'landscape 844x390', w: 844, h: 390, native: false },
  { name: 'landscape 667x375', w: 667, h: 375, native: false },
  { name: 'landscape 568x320', w: 568, h: 320, native: false },
  { name: 'native 667x375', w: 667, h: 375, native: true },
  { name: 'portrait 390x844', w: 390, h: 844, native: false },
];

type Rect = { x: number; y: number; w: number; h: number };
type Reading = { hud: Rect | null; board: Rect | null; tray: Rect | null; opp: Rect | null; you: Rect | null; chip: Rect | null; label: Rect | null; labelDisplay: string; overflowX: number; labelClipped: boolean };

async function markNative(page: Page, native: boolean) {
  if (!native) return;
  await page.addInitScript(() => {
    const add = () => { const el = document.documentElement; if (el && !el.classList.contains('rh-native')) el.classList.add('rh-native'); };
    add();
    new MutationObserver(add).observe(document, { childList: true, attributes: true, attributeFilter: ['class'] });
  });
}

/** WIDE_FONT=1 swaps every face for a wide system font: CI's fonts are wider than a developer machine's, and the chip must not rely on slack. */
async function maybeWide(page: Page) {
  if (process.env.WIDE_FONT) await page.addStyleTag({ content: '*{font-family:Verdana,"DejaVu Sans",sans-serif}' });
}

async function read(page: Page): Promise<Reading> {
  return page.evaluate(() => {
    const rect = (el: Element | null): Rect | null => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return r.width < 1 && r.height < 1 ? null : { x: r.left, y: r.top, w: r.width, h: r.height };
    };
    const vis = (sel: string) => [...document.querySelectorAll(sel)].find((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; }) ?? null;
    const opp = vis('.wl-player-pill:not(.is-you)');
    const label = opp?.querySelector('.wl-player-label') ?? null;
    return {
      hud: rect(vis('[data-ui="hud"]')),
      board: rect(vis('[data-ui="board"]')),
      tray: rect(vis('[data-ui="tray"]')),
      opp: rect(opp),
      you: rect(vis('.wl-player-pill.is-you')),
      chip: rect(opp?.querySelector('.rh-opp-chip') ?? null),
      label: rect(label),
      labelDisplay: label && label.getClientRects().length > 0 ? 'shown' : 'none',
      overflowX: document.documentElement.scrollWidth - window.innerWidth,
      labelClipped: label ? label.scrollWidth > label.clientWidth + 1 : false,
    };
  });
}

const near = (a: Rect | null, b: Rect | null, what: string) => {
  expect(a, `${what} present`).not.toBeNull();
  expect(b, `${what} present without chip`).not.toBeNull();
  for (const k of ['x', 'y', 'w', 'h'] as const) expect(Math.abs((a as Rect)[k] - (b as Rect)[k]), `${what}.${k}`).toBeLessThanOrEqual(1);
};

function logReading(label: string, r: Reading) {
  // eslint-disable-next-line no-console -- the readings are the evidence quoted in the PR
  console.log(`OPPCHIP ${label} ${JSON.stringify({ hudH: r.hud?.h, oppW: r.opp?.w, oppH: r.opp?.h, boardY: r.board?.y, boardH: r.board?.h, trayY: r.tray?.y })}`);
}

async function assertChipIsQuiet(page: Page, withChip: Reading) {
  expect(withChip.chip, 'the opponent chip is on screen').not.toBeNull();
  const chip = withChip.chip as Rect;
  const opp = withChip.opp as Rect;
  expect(chip.x, 'chip inside its pill (left)').toBeGreaterThanOrEqual(opp.x - 0.5);
  expect(chip.x + chip.w, 'chip inside its pill (right)').toBeLessThanOrEqual(opp.x + opp.w + 0.5);
  expect(chip.y, 'chip inside its pill (top)').toBeGreaterThanOrEqual(opp.y - 0.5);
  expect(chip.y + chip.h, 'chip inside its pill (bottom)').toBeLessThanOrEqual(opp.y + opp.h + 0.5);
  expect(withChip.overflowX, 'no horizontal overflow').toBeLessThanOrEqual(0);
  const vw = page.viewportSize()?.width ?? 0;
  expect(opp.x, 'pill inside the viewport').toBeGreaterThanOrEqual(-0.5);
  expect(opp.x + opp.w, 'pill inside the viewport').toBeLessThanOrEqual(vw + 0.5);
  await page.addStyleTag({ content: '.rh-opp-chip{display:none}' });
  await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
  const without = await read(page);
  near(withChip.hud, without.hud, 'HUD');
  near(withChip.board, without.board, 'board');
  // the bot screen is still in its opening draw here, so it has no hand tray yet
  if (withChip.tray) near(withChip.tray, without.tray, 'hand tray');
  near(withChip.you, without.you, 'your pill');
  expect(Math.abs((withChip.opp as Rect).h - (without.opp as Rect).h), 'opponent pill height').toBeLessThanOrEqual(1);
}

async function settle(page: Page) {
  await page.evaluate(() => new Promise<void>((resolve) => {
    const sig = () => Array.from(document.querySelectorAll('[data-ui="hud"] *')).map((e) => { const r = e.getBoundingClientRect(); return `${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.width)},${Math.round(r.height)}`; }).join('|');
    let last = ''; let stable = 0; const t0 = performance.now();
    const tick = () => { const now = sig(); stable = now === last ? stable + 1 : 0; last = now; if (stable >= 12 || performance.now() - t0 > 6000) resolve(); else requestAnimationFrame(tick); };
    void (document as Document & { fonts?: FontFaceSet }).fonts?.ready.then(() => requestAnimationFrame(tick));
    setTimeout(resolve, 6500);
  }));
}

for (const c of CASES) {
  test.describe(`opponent chip at ${c.name}`, () => {
    test('Play vs Fritz: tier chip, nothing moves', async ({ page }) => {
      await markNative(page, c.native);
      await page.setViewportSize({ width: c.w, height: c.h });
      await page.goto('/');
      await page.getByText(/^(Single Player|Solo)$/).filter({ visible: true }).first().click();
      await page.getByText('Play vs Fritz', { exact: false }).filter({ visible: true }).first().click();
      await page.locator('.pvf-tier-name', { hasText: 'Rookie' }).click();
      const go = page.getByText('Start Match', { exact: false }).first();
      await expect(go).toBeEnabled({ timeout: 15_000 });
      await go.click();
      await expect(page.locator('.bot-match-screen, .game-screen')).toBeVisible({ timeout: 20_000 });
      await expect(page.locator('.wl-player-pill:not(.is-you)').first()).toBeVisible({ timeout: 20_000 });
      await maybeWide(page);
      await settle(page);
      const reading = await read(page);
      logReading(`fritz ${c.name}`, reading);
      await expect(page.locator('.wl-player-pill:not(.is-you) .rh-opp-chip--rookie')).toHaveCount(1);
      await assertChipIsQuiet(page, reading);
    });

    for (const [label, name] of [['short name', 'Opponent'], ['name Marcela', 'Marcela'], ['very long name', 'A_really_extremely_long_username_that_keeps_going_2026'], ['14-character CJK name', '\u5BF9\u624B\u540D\u5B57\u5F88\u957F\u7684\u73A9\u5BB6\u4E00\u4E8C\u4E09']] as const) {
      test(`multiplayer: ${label}, initial chip, nothing moves`, async ({ page }) => {
        await markNative(page, c.native);
        await page.setViewportSize({ width: c.w, height: c.h });
        await page.goto(`/e2e/harness/live-match-rail.html?oppname=${encodeURIComponent(name)}`);
        await page.locator('[data-ui="hud"]').first().waitFor({ state: 'visible' });
        await maybeWide(page);
        await settle(page);
        const reading = await read(page);
        logReading(`mp-${label} ${c.name}`, reading);
        await expect(page.locator('.wl-player-pill:not(.is-you) .rh-opp-chip--human')).toHaveText(Array.from(name)[0].toUpperCase());
        await assertChipIsQuiet(page, reading);
        const shortName = name === 'Opponent' || name === 'Marcela';
        // the name is hidden only on the 568x320-class landscape phone, never in portrait or on desktop
        const hiddenCase = c.w < 600 && c.h <= 400;
        expect(reading.labelDisplay, 'name visibility').toBe(hiddenCase ? 'none' : 'shown');
        if (shortName) expect(reading.labelClipped, 'a short name is not clipped').toBe(false);
        if (name.length > 20 && reading.labelDisplay !== 'none') {
          expect(reading.labelClipped, 'a long name is cut with an ellipsis, not allowed to widen the pill').toBe(true);
        }
      });
    }
  });
}
