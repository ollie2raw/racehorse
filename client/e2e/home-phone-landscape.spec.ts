import { test, expect, type Page } from '@playwright/test';
import { installMobileFixture } from './fixtures/mobile/loader';

async function installNativeBridge(page: Page) {
  await page.addInitScript(() => {
    (window as unknown as { webkit?: unknown }).webkit = { messageHandlers: { bridge: { postMessage: (msg: { callbackId?: string; pluginId?: string; methodName?: string }) => {
      setTimeout(() => (window as unknown as { Capacitor?: { fromNative?: (r: unknown) => void } }).Capacitor?.fromNative?.({ callbackId: msg.callbackId, pluginId: msg.pluginId, methodName: msg.methodName, save: false, success: true, data: {} }), 0);
    } } } };
  });
}

for (const native of [true, false]) {
  for (const signedIn of [false, true]) {
    const label = `${native ? 'ios' : 'web'}-${signedIn ? 'in' : 'out'}`;
    test(`Home landscape ${label}`, async ({ page }) => {
      test.setTimeout(90_000);
      if (native) await installNativeBridge(page);
      if (signedIn) await installMobileFixture(page, 'home/not-played');
      await page.addInitScript(() => {
        localStorage.setItem('hasSeenWelcome', '1');
        // Exercise a fresh install without either legacy dismissal flag.
      });
      await page.setViewportSize({ width: 932, height: 430 });
      await page.goto('/');
      await expect(page.locator(signedIn ? '.streak-strip' : '.rh-guided-entry')).toBeVisible({ timeout: 20000 });
      for (const [width, height] of [[932, 430], [852, 393], [667, 375]]) {
        await page.setViewportSize({ width, height });
        if (native) await page.evaluate((notch) => {
          const root = document.documentElement;
          root.classList.add('rh-native');
          root.style.setProperty('--rh-safe-bottom', notch ? '21px' : '0px');
          root.style.setProperty('--rh-safe-left', notch ? '59px' : '0px');
          root.style.setProperty('--rh-safe-right', notch ? '59px' : '0px');
        }, width > 667);
        await page.evaluate(async () => {
          await document.fonts.ready;
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        });
        const cards = page.locator('.home-daily-grid > section');
        await expect(cards).toHaveCount(2);
        const boxes = await cards.evaluateAll(nodes => nodes.map(card => {
          const c = card.getBoundingClientRect();
          const b = card.querySelector('.home-card-action')!.getBoundingClientRect();
          const a = card.querySelector('.home-card-art')!.getBoundingClientRect();
          // Only the masked leading edge of the wider Puzzle layer may pass under Play.
          const puzzle = card.classList.contains('daily-puzzle-card-container');
          return { puzzle, share: a.width / c.width, left: c.left, right: c.right, width: c.width, height: c.height, clearance: a.left - b.right, bottom: c.bottom - b.bottom };
        }));
        if (process.env.HOME_LANDSCAPE_SHOTS) await page.screenshot({
          path: `${process.env.HOME_LANDSCAPE_SHOTS}/${label}-${width}x${height}.png`, animations: 'disabled',
        });
        await expect(page.locator('.rh-first-game')).toHaveCount(0);
        if (!signedIn) await checkGuidedRow(page);
        else await expect(page.locator('.rh-guided-entry')).toHaveCount(0);
        if (native) {
          const descriptions = cards.locator('.home-card-description:visible');
          const hints = cards.locator('.home-account-hint:visible');
          if (signedIn) {
            await expect(descriptions).toHaveCount(0);
            await expect(hints).toHaveCount(0);
            await expect(cards.locator('.home-card-status:visible')).toHaveCount(2);
          } else {
            await expect(descriptions).toHaveText([
              'Best of 3 series. Same deal for everyone.',
              'Beat the clock. Solve as many as you can.',
            ]);
            await expect(cards.locator('button')).toHaveCount(2);
            for (const description of await descriptions.all()) {
              const line = await description.evaluate(el => {
                const range = document.createRange();
                range.selectNodeContents(el);
                // One rect per text node, so lines are counted by their distinct tops.
                return { count: new Set(Array.from(range.getClientRects(), (r) => Math.round(r.top))).size, right: range.getBoundingClientRect().right,
                  cardRight: el.closest('section')!.getBoundingClientRect().right };
              });
              expect(line.count).toBe(1);
              expect(line.right).toBeLessThan(line.cardRight);
            }
            await expect(cards.nth(1).locator('.home-account-hint')).toHaveCount(0);
            await expect(hints).toHaveCount(width === 667 ? 0 : 1);
            for (const hint of await hints.all()) {
              await expect(hint).toHaveText('Free account saves your streak & rating');
              expect(await hint.evaluate(n => {
                const text = document.createRange();
                text.selectNodeContents(n);
                return text.getBoundingClientRect().right <= n.closest('section')!.getBoundingClientRect().right;
              })).toBe(true);
              expect(await hint.evaluate(n => n.clientHeight <= Math.ceil(parseFloat(getComputedStyle(n).lineHeight)))).toBe(true);
            }
            for (const card of await cards.all()) {
              const fits = await card.evaluate(el => {
                const bounds = el.getBoundingClientRect();
                let bottom = bounds.top;
                return Array.from(el.querySelectorAll<HTMLElement>('h2, .home-card-description, button, .home-account-hint'))
                  .filter(node => node.offsetHeight).every(node => {
                    const r = node.getBoundingClientRect();
                    const ok = r.top >= bottom - 1 && r.bottom <= bounds.bottom && node.scrollWidth <= node.clientWidth + 1
                      && node.scrollHeight <= node.clientHeight + 1;
                    bottom = r.bottom;
                    return ok;
                  });
              });
              expect(fits, 'signed-out copy and Play fit in reading order').toBe(true);
            }
          }
          const header = await page.locator('.rh-global-nav').boundingBox();
          expect(header!.height).toBeLessThanOrEqual(50);
          const strip = await page.locator(signedIn ? '.streak-strip' : '.rh-guided-entry').boundingBox();
          const inset = width > 667 ? 59 : 20;
          expect(strip!.x).toBeCloseTo(inset, 0);
          expect(strip!.width).toBeCloseTo(width - 2 * inset, 0);
          expect(boxes[1].share).toBeGreaterThan(0.7);
          expect(boxes[0].left).toBeCloseTo(inset, 0);
          expect(boxes[1].right).toBeCloseTo(width - inset, 0);
          await expect(page.locator('.home-subtitle')).toBeHidden();
          expect(boxes[0].height).toBeLessThanOrEqual(height * 0.44);
          const labels = page.locator('.home-card-title, .home-card-action, .home-mode-tabs button, .streak-label, .rh-guided-entry button');
          expect(await labels.evaluateAll(nodes => nodes.filter(n => n.scrollWidth > n.clientWidth + 1)
            .map(n => n.textContent))).toEqual([]);
          const nav = await page.locator('.home-mode-tabs').boundingBox();
          expect(nav!.y + nav!.height).toBeLessThanOrEqual(height - (width > 667 ? 21 : 0));
          await expect(page.locator(signedIn ? '.streak-label' : '.rh-guided-entry .rh-btn--tier-rookie')).toBeVisible();
          if (signedIn) await expect(page.locator('.streak-count')).toHaveText('3');
        }
        expect(boxes[0].width).toBeCloseTo(boxes[1].width, 0);
        for (const card of boxes) {
          expect(card.height).toBeGreaterThanOrEqual(100);
          const fade = native && card.puzzle ? card.width * card.share * 0.28 : 0;
          expect(card.clearance + fade).toBeGreaterThanOrEqual(0);
          expect(card.bottom).toBeGreaterThan(0);
        }
        await expect(page.locator('.home-card-art--puzzle')).toHaveCSS('background-size', 'cover');
        const tabs = page.locator(native ? '.home-mode-tabs button' : '.rh-bottom-tab');
        await expect(tabs).toHaveCount(native ? 4 : 5);
        expect(await tabs.evaluateAll(nodes => nodes
          .every(n => {
            const bar = getComputedStyle(n, '::after');
            return bar.boxShadow !== 'none' && bar.height === '4px';
          }))).toBe(true);
      }
    });
  }
}

test('landscape mode bar lights every section and marks one as current', async ({ page }) => {
  await page.setViewportSize({ width: 852, height: 393 });
  await page.goto('/multiplayer');
  const active = page.locator('.rh-bottom-tab.is-active');
  await expect(active).toHaveCount(1);
  const indicators = await page.locator('.rh-bottom-tab').evaluateAll(tabs => tabs.map(tab => {
    const bar = getComputedStyle(tab, '::after');
    return { current: tab.classList.contains('is-active'), height: bar.height, glow: bar.boxShadow !== 'none', lit: bar.opacity };
  }));
  expect(indicators.filter(tab => tab.current)).toHaveLength(1);
  for (const tab of indicators) {
    expect(tab.height).toBe('4px');
    expect(tab.glow).toBe(true);
    expect(tab.lit).toBe('1');
  }
});

async function checkGuidedRow(page: Page) {
  for (const line of await page.locator('.home-card-description:visible').all()) {
    await expect(line).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await expect(line).toHaveCSS('text-shadow', 'none');
  }
  const row = page.locator('.rh-guided-entry');
  const cards = page.locator('.home-daily-grid > section');
  const first = (await cards.first().boundingBox())!;
  const last = (await cards.last().boundingBox())!;
  const primary = (await row.locator('.rh-btn--tier-rookie').boundingBox())!;
  const link = row.locator('.rh-first-game__howto');
  const secondary = (await link.boundingBox())!;
  const span = last.x + last.width - first.x;
  expect(primary.x).toBeCloseTo(first.x, 0);
  expect(secondary.x + secondary.width).toBeCloseTo(last.x + last.width, 0);
  expect(primary.width / span).toBeGreaterThan(0.71);
  expect(primary.width / span).toBeLessThan(0.77);
  expect(secondary.height).toBeGreaterThanOrEqual(44);
  await expect(link).toHaveCSS('border-top-width', '1px');
  await expect(link).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
}

test('Home landscape desktop guided row aligns with both cards', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addInitScript(() => { localStorage.setItem('hasSeenWelcome', '1'); localStorage.setItem('rh_first_game_card_done_v1', '1'); });
  await page.goto('/');
  await expect(page.locator('.rh-guided-entry')).toBeVisible({ timeout: 20000 });
  await page.evaluate(() => document.fonts.ready.then(() => true));
  if (process.env.HOME_LANDSCAPE_SHOTS) await page.screenshot({
    path: `${process.env.HOME_LANDSCAPE_SHOTS}/desktop-out-1280x800.png`, animations: 'disabled',
  });
  await checkGuidedRow(page);
});
