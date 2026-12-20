import { test, expect, type Page } from '@playwright/test';
import { VIEWPORTS, prepare, note, shot, have } from './lib';

/**
 * Feel measurements. Run with TOUR_PROD=1 (a production iOS-flag build served by vite preview) at one viewport, one worker, nothing else
 * running: timings are meaningless under load. CPU slowdown is applied through CDP Emulation.setCPUThrottlingRate.
 */
const vp = VIEWPORTS[1];
const RATES = [1, 4];

test.describe('M1 cold start', () => {
  for (const cpu of RATES) {
    test(`cold start to Home and to interactive at ${cpu}x`, async ({ browser }) => {
      for (let run = 0; run < 3; run += 1) {
        const ctx = await browser.newContext(); // fresh context: cold HTTP cache and empty storage each run
        const page = await ctx.newPage();
        await prepare(page, vp, { signedIn: false, cpu, storage: { rh_first_game_card_done_v1: '1' } });
        await page.addInitScript(() => {
          const w = window as unknown as { __cls: number; __lcp: number; __longTasks: number[] };
          w.__cls = 0; w.__lcp = 0; w.__longTasks = [];
          new PerformanceObserver((l) => { for (const e of l.getEntries() as unknown as Array<{ value: number; hadRecentInput: boolean }>) if (!e.hadRecentInput) w.__cls += e.value; }).observe({ type: 'layout-shift', buffered: true });
          new PerformanceObserver((l) => { for (const e of l.getEntries()) w.__lcp = e.startTime; }).observe({ type: 'largest-contentful-paint', buffered: true });
          new PerformanceObserver((l) => { for (const e of l.getEntries()) w.__longTasks.push(Math.round(e.duration)); }).observe({ type: 'longtask', buffered: true });
        });
        const t0 = Date.now();
        await page.goto('/', { waitUntil: 'commit' });
        await page.locator('.home-shell').first().waitFor({ state: 'visible', timeout: 90_000 });
        const homeMs = Date.now() - t0;
        // interactive: the first tap on a hub tab changes the screen
        const t1 = Date.now();
        await page.getByText('Single Player', { exact: false }).first().click({ timeout: 60_000 });
        await page.getByText(/Sharpen your skills/i).first().waitFor({ state: 'visible', timeout: 30_000 }).catch(() => {});
        const tapMs = Date.now() - t1;
        // proves the throttle: a fixed busy loop, in ms (about 4x slower at 4x)
        const cpuProbeMs = await page.evaluate(() => { const t = performance.now(); let x = 0; for (let i = 0; i < 20_000_000; i += 1) x += i % 7; return Math.round(performance.now() - t + (x < 0 ? 1 : 0)); });
        const m = await page.evaluate(() => {
          const w = window as unknown as { __cls: number; __lcp: number; __longTasks: number[] };
          const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming;
          const fcp = performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? 0;
          const res = performance.getEntriesByType('resource') as PerformanceResourceTiming[];
          return { fcp: Math.round(fcp), lcp: Math.round(w.__lcp), dcl: Math.round(nav.domContentLoadedEventEnd), load: Math.round(nav.loadEventEnd), cls: +w.__cls.toFixed(4), longTasks: w.__longTasks.length, longTaskMs: w.__longTasks.reduce((a, b) => a + b, 0), maxLongTask: Math.max(0, ...w.__longTasks), requests: res.length, transferKB: Math.round(res.reduce((a, r) => a + r.transferSize, 0) / 1024) };
        });
        await note('cold-start2', { cpu, run, homeMs, tapToHubMs: tapMs, cpuProbeMs, ...m });
        await ctx.close();
      }
    });
  }
});

async function toMatch(page: Page, tier: string) {
  await page.goto('/solo/fritz');
  await page.locator('.pvf-tier-name', { hasText: tier }).click();
  await page.getByText('Start Match', { exact: false }).first().click();
  await expect(page.locator('.bot-match-screen, .game-screen')).toBeVisible({ timeout: 60_000 });
  const pickable = page.locator('.pre-game-draw-board__tile-slot.is-pickable').first();
  for (let i = 0; i < 30 && !(await page.locator('.hand-area:not(.pre-game-draw-hand-dock)').first().isVisible().catch(() => false)); i += 1) {
    if (await pickable.isVisible().catch(() => false)) await pickable.click({ timeout: 4000 }).catch(() => {});
    await page.waitForTimeout(900);
  }
}

test.describe('M2 Fritz move time, tap to tile, animations, layout shift', () => {
  for (const cpu of RATES) {
    for (const tier of ['Rookie', 'Standard', 'Elite', 'Master']) {
      test(`${tier} at ${cpu}x`, async ({ browser }) => {
        test.setTimeout(10 * 60_000);
        const ctx = await browser.newContext();
        const page = await ctx.newPage();
        await prepare(page, vp, { cpu, storage: { rh_first_game_card_done_v1: '1' } });
        await page.addInitScript(() => {
          const w = window as unknown as { __cls: number };
          w.__cls = 0;
          new PerformanceObserver((l) => { for (const e of l.getEntries() as unknown as Array<{ value: number; hadRecentInput: boolean }>) if (!e.hadRecentInput) w.__cls += e.value; }).observe({ type: 'layout-shift', buffered: true });
        });
        await page.addInitScript(() => {
          const w = window as unknown as { __turnLog: Array<{ t: number; text: string }> };
          w.__turnLog = [];
          const read = () => (document.querySelector('.rh-hud-turn, .wl-turn-label')?.textContent ?? '').trim();
          let last = '';
          new MutationObserver(() => { const tx = read(); if (tx !== last) { last = tx; w.__turnLog.push({ t: performance.now(), text: tx }); } }).observe(document, { subtree: true, childList: true, characterData: true });
        });
        await toMatch(page, tier);
        const playable = page.locator('.hand-area .domino-tile.highlight:not(.disabled):not(.board-tile)').first();
        const zone = page.locator('.placement-zone.active').first();
        const boneyard = page.locator('[class*="boneyard"]').first();
        const count = () => page.locator('.board-tile-wrapper, .domino-tile.board-tile').count();
        let moves = 0; let waited = 0;
        const anims = new Map<string, number>();
        while (moves < 8 && waited < 60) {
          const before = await count();
          if (await playable.count().catch(() => 0)) {
            await playable.click({ force: true, timeout: 3000 }).catch(() => {});
            if (await zone.isVisible({ timeout: 1500 }).catch(() => false)) {
              // tap -> tile on the board -> tile at rest
              await page.evaluate(() => {
                const w = window as unknown as { __t?: { click: number; appear: number; rest: number } };
                w.__t = { click: 0, appear: 0, rest: 0 };
                const base = document.querySelectorAll('.board-tile-wrapper, .domino-tile.board-tile').length;
                document.addEventListener('click', () => { w.__t!.click = performance.now(); }, { capture: true, once: true });
                const poll = () => {
                  const all = document.querySelectorAll('.board-tile-wrapper');
                  if (all.length > base && !w.__t!.appear) { w.__t!.appear = performance.now(); }
                  if (w.__t!.appear && !w.__t!.rest) {
                    const el = all[all.length - 1] as HTMLElement;
                    const r = el.getBoundingClientRect(); const key = `${Math.round(r.x)}|${Math.round(r.y)}`;
                    const st = (w as unknown as { __st?: { key: string; n: number } });
                    if (st.__st?.key === key) st.__st.n += 1; else st.__st = { key, n: 0 };
                    if ((st.__st?.n ?? 0) >= 6) { w.__t!.rest = performance.now(); return; }
                  }
                  requestAnimationFrame(poll);
                };
                requestAnimationFrame(poll);
              });
              await zone.click({ force: true, timeout: 3000 }).catch(() => {});
              await page.waitForTimeout(1800);
              const t = await page.evaluate(() => (window as unknown as { __t: { click: number; appear: number; rest: number } }).__t);
              const aList = await page.evaluate(() => document.getAnimations().map((a) => `${(a.effect as KeyframeEffect | null)?.target?.className?.toString().slice(0, 40) ?? '?'}|${Math.round(Number((a.effect?.getTiming().duration as number) ?? 0))}`));
              for (const a of aList) anims.set(a, (anims.get(a) ?? 0) + 1);
              if (t.appear) await note('tap-to-tile', { cpu, tier, tapToAppearMs: Math.round(t.appear - t.click), tapToRestMs: t.rest ? Math.round(t.rest - t.click) : null });
              // Fritz's turn, from the turn-indicator log: click -> first "thinking/drawing" label -> "your move" again
              await page.waitForFunction(() => { const l = (window as unknown as { __turnLog: Array<{ text: string }> }).__turnLog; return l.length > 0 && /your move/i.test(l[l.length - 1].text) && l.filter((e) => /your move/i.test(e.text)).length >= 1; }, undefined, { timeout: 40_000, polling: 100 }).catch(() => {});
              await page.waitForTimeout(500);
              const log = await page.evaluate(() => (window as unknown as { __turnLog: Array<{ t: number; text: string }> }).__turnLog);
              const clickAt = t.click;
              const after = log.filter((e) => e.t >= clickAt);
              const think = after.find((e) => /think|draw/i.test(e.text) && !/tap a tile/i.test(e.text));
              const back = think ? after.find((e) => e.t > think.t && /your move/i.test(e.text)) : undefined;
              await note('fritz-turn', { cpu, tier, moveNo: moves + 1, clickToThinkingMs: think ? Math.round(think.t - clickAt) : null, thinkingMs: think && back ? Math.round(back.t - think.t) : null, clickToYourMoveMs: back ? Math.round(back.t - clickAt) : null });
              moves += 1;
            }
          } else if (await boneyard.isVisible().catch(() => false)) {
            await boneyard.click({ force: true, timeout: 2000 }).catch(() => {});
            await page.waitForTimeout(900);
          } else { await page.waitForTimeout(700); waited += 1; }
          void before;
        }
        const cls = await page.evaluate(() => (window as unknown as { __cls: number }).__cls);
        await note('match-layout-shift', { cpu, tier, cls: +cls.toFixed(4) });
        await note('animations', { cpu, tier, seen: [...anims.entries()].map(([k, n]) => `${k} x${n}`) });
        if (cpu === 1 && tier === 'Rookie' && !have(vp, 'm-rookie-ingame')) await shot(page, vp, 'm-rookie-ingame');
        await ctx.close();
      });
    }
  }
});
