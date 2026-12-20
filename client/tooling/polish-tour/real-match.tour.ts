import { appendFileSync } from 'node:fs';
import { test, expect, type Page } from '@playwright/test';
import { addNative, note, shot, VIEWPORTS } from './lib';
import { readTopRail } from '../../e2e/support/topRailGeometry';
import {
  attachSequenceProbe, closeAll, findMatch, freshStack, makeAccount, newPlayer, passPreGameDraw, playUntilEachMoved, waitForGame,
} from '../../mp-playtest/kit';

/**
 * Polish audit item P0-1 in a REAL match: two signed-in accounts, the real server, the playtest suite's fake Supabase. One match; three
 * states (the opponent drops, our own connection drops, nobody moves for two minutes); each captured at 667x375, 844x390 and 932x430 on
 * the same live screen by resizing the page, with the top rail measured (readTopRail) as well as photographed.
 */
type EvWin = Window & { __racehorseE2eSocket?: { connect?: () => void; io?: { engine?: { close?: () => void } } } };

/** The kit's openQuickMatch taps a bottom tab labelled exactly "Multi" (portrait phone layout); the native landscape layout says "Multiplayer". */
async function openQuickMatch(page: Page) {
  await page.goto('/multiplayer');
  await expect.poll(async () => /\b[1-9]\d*\s+online/i.test((await page.locator('.mp-topbar__status-text').first().textContent().catch(() => '')) ?? ''), { timeout: 45_000 }).toBeTruthy();
  await expect(page.getByRole('button', { name: /Find Match/i })).toBeEnabled({ timeout: 30_000 });
}

async function blockSocket(page: Page) {
  await page.route(/\/socket\.io\//, (route) => route.abort('failed'));
  await page.evaluate(() => { (window as EvWin).__racehorseE2eSocket?.io?.engine?.close?.(); });
}
async function unblockSocket(page: Page) {
  await page.unroute(/\/socket\.io\//);
  await page.evaluate(() => { (window as EvWin).__racehorseE2eSocket?.connect?.(); });
}

async function captureAtAllSizes(page: Page, state: string) {
  for (const vp of [VIEWPORTS[1], VIEWPORTS[0], VIEWPORTS[2]]) {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await page.waitForTimeout(900);
    await shot(page, vp, `rm-${state}`);
    await note('real-match-geometry', { state, vp: vp.id, ...(await readTopRail(page)) });
  }
}

const stage = (s: string) => appendFileSync(`${process.env.TOUR_OUT ?? '.'}/stages.log`, `${new Date().toISOString()} ${s}\n`);

test('P0-1 in a real two-player match', async ({ browser }) => {
  test.setTimeout(14 * 60_000);
  stage('start');
  await freshStack();
  stage('stack fresh');
  const [a, b] = await Promise.all([makeAccount('pa'), makeAccount('pb')]);
  stage('accounts made');
  const pa = await newPlayer(browser, a);
  const pb = await newPlayer(browser, b);
  stage('players created');
  try {
    // The class and safe areas only: the Capacitor stub would also move auth storage to (stubbed) native Preferences and sign both accounts out.
    for (const p of [pa, pb]) await addNative(p.context, VIEWPORTS[1], { capacitor: false });
    // The kit starts phones in portrait and rotates when the board appears; the installed app is landscape-only, so start sideways.
    for (const p of [pa, pb]) await p.page.setViewportSize({ width: VIEWPORTS[1].width, height: VIEWPORTS[1].height });
    try {
      await Promise.all([openQuickMatch(pa.page), openQuickMatch(pb.page)]);
    } catch (e) {
      console.log('OPEN-QUICK-MATCH FAILED A:', (await pa.page.locator('body').innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 500));
      console.log('A events:', JSON.stringify(pa.events.slice(-6)));
      await pa.page.screenshot({ path: `${process.env.TOUR_OUT ?? '.'}/rm-debug-a.png` }).catch(() => {});
      throw e;
    }
    stage('quick match opened');
    await findMatch(pa.page);
    await findMatch(pb.page);
    stage('both searching');
    await Promise.all([waitForGame(pa.page), waitForGame(pb.page)]);
    stage('game screen up');
    await Promise.all([attachSequenceProbe(pa.page), attachSequenceProbe(pb.page)]);
    await Promise.all([passPreGameDraw(pa.page), passPreGameDraw(pb.page)]);
    stage('pre-game draw done');
    await playUntilEachMoved([pa, pb], 2);
    stage('each moved twice');
    await pa.page.waitForTimeout(1500);
    await shot(pa.page, VIEWPORTS[1], 'rm-00-ingame-baseline');
    await note('real-match-geometry', { state: 'baseline', vp: '844x390', ...(await readTopRail(pa.page)) });

    // 1. the opponent drops: A must show the opponent-disconnected banner
    await blockSocket(pb.page);
    // The temporary "Opponent disconnected." toast (2.5 s): where is it relative to the player's tile rack and the rail?
    if (await pa.page.locator('.toast').first().waitFor({ state: 'visible', timeout: 60_000 }).then(() => true).catch(() => false)) {
      const m = await pa.page.evaluate(() => {
        const box = (sel: string) => { const e = document.querySelector(sel); if (!e) return null; const r = e.getBoundingClientRect(); return { l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom) }; };
        const toast = box('.toast'); const rack = box('[data-ui="live-hand-stack"]') ?? box('[data-ui="tray"]'); const rail = box('[data-ui="hud"]');
        const hit = (a: typeof toast, b: typeof toast) => !!a && !!b && a.r > b.l && a.l < b.r && a.b > b.t && a.t < b.b;
        return { toast, rack, rail, overlapsRack: hit(toast, rack), overlapsRail: hit(toast, rail) };
      });
      await shot(pa.page, VIEWPORTS[1], 'rm-toast-844');
      await note('toast-vs-rack', { vp: '844x390', ...m });
      console.log('TOAST', JSON.stringify(m));
      if (process.env.TOUR_STOP_AFTER_TOAST) return;
    }
    await expect(pa.page.getByText(/opponent disconnected/i).first()).toBeVisible({ timeout: 90_000 });
    await captureAtAllSizes(pa.page, '01-opponent-disconnected');
    await unblockSocket(pb.page);
    await expect(pa.page.getByText(/opponent disconnected/i)).toHaveCount(0, { timeout: 90_000 });

    // 2. our own connection drops: A shows the reconnecting bar
    await pa.page.setViewportSize({ width: 844, height: 390 });
    await blockSocket(pa.page);
    await expect(pa.page.getByText(/connection lost|reconnecting/i).first()).toBeVisible({ timeout: 45_000 });
    await captureAtAllSizes(pa.page, '02-own-reconnecting');
    await unblockSocket(pa.page);
    await expect(pa.page.getByText(/connection lost — reconnecting/i)).toHaveCount(0, { timeout: 90_000 });

    // 3. nobody moves: whoever is to move is warned at about 2:00 (rated Quick Match)
    await pa.page.setViewportSize({ width: 844, height: 390 });
    const timerOf = (p: typeof pa) => p.page.getByRole('timer').filter({ hasText: /forfeit/i }).first();
    await expect.poll(async () => (await timerOf(pa).isVisible().catch(() => false)) || (await timerOf(pb).isVisible().catch(() => false)), { timeout: 5 * 60_000, intervals: [2000] }).toBe(true);
    const warned = (await timerOf(pa).isVisible().catch(() => false)) ? pa : pb;
    await captureAtAllSizes(warned.page, '03-idle-warning');
  } finally {
    await closeAll(pa, pb);
  }
});
