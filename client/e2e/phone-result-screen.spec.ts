/**
 * The match result in the installed app, held sideways: a full screen with the outcome and score big, the stats in one row and every action
 * in one row. Checked at the three phone sizes with the real safe areas, in every state, and again with text set 5% wider than here (a phone's
 * own text engine may differ from this browser's): nothing may be cut, overlap or leave the safe area.
 */
import { expect, test, type Page } from '@playwright/test';

const SIZES = [
  { w: 932, h: 430, side: 59, bottom: 21 },
  { w: 852, h: 393, side: 59, bottom: 21 },
  { w: 667, h: 375, side: 0, bottom: 0 },
] as const;

const FRITZ = '/e2e/harness/fritz-result.html?';
const ONLINE = '/e2e/harness/mp-result.html?';
const REST = ['Rematch', 'Change setup', 'Home'];
const STATES = [
  { name: 'Fritz win', url: `${FRITZ}view=ready&rating=1&series=2-1`, score: '67–23', buttons: ['Review game', ...REST] },
  { name: 'Fritz win with the costliest decision', url: `${FRITZ}view=ready&rating=1&series=12-11&costliest=1`, score: '67–23', buttons: ['Review game', 'See it in the reviewer', ...REST] },
  { name: 'Fritz defeat, analysing', url: `${FRITZ}view=running&lost=1&rating=1&series=1-2`, score: '47–66', buttons: ['Review game', ...REST] },
  { name: 'Fritz, review queued', url: `${FRITZ}view=queued&rating=1&series=2-1`, score: '67–23', buttons: ['Review game', ...REST] },
  { name: 'Fritz, review stalled', url: `${FRITZ}view=stalled&rating=1&series=2-1`, score: '67–23', buttons: ['Try again', 'Review game', ...REST] },
  { name: 'Fritz, review failed', url: `${FRITZ}view=unavailable&rating=1&series=2-1`, score: '67–23', buttons: ['Analyze again', 'Review game', ...REST] },
  { name: 'Fritz, review blocked by setup', url: `${FRITZ}view=setup&rating=1&series=2-1`, score: '67–23', buttons: ['Try again', 'Review game', ...REST] },
  { name: 'Fritz, review switched off', url: `${FRITZ}view=off&rating=1&series=2-1`, score: '67–23', buttons: ['Review game', ...REST] },
  { name: 'Fritz, review preparing', url: `${FRITZ}view=preparing&rating=1&series=2-1`, score: '67–23', buttons: ['Review game', ...REST] },
  { name: 'Fritz, no review', url: `${FRITZ}view=plain`, score: '67–23', buttons: REST },
  { name: 'Fritz, a first game', url: `${FRITZ}view=ready&first=1&series=1-0`, score: '67–23', buttons: ['Review game', ...REST] },
  { name: 'Fritz, a guest', url: `${FRITZ}view=plain&invite=1&series=1-0`, score: '67–23', buttons: ['Create account ↗', ...REST] },
  { name: 'online win', url: `${ONLINE}series=2-1`, score: '100–62', buttons: ['Rematch', 'Analyze Game', 'Home'] },
  { name: 'online defeat', url: `${ONLINE}lost=1&series=0-1`, score: '47–100', buttons: ['Rematch', 'Analyze Game', 'Home'] },
  { name: 'online, rematch asked for', url: `${ONLINE}requested=1&series=1-1`, score: '100–62', buttons: ['Rematch Requested', 'Analyze Game', 'Home'] },
  { name: 'online, rating still updating', url: `${ONLINE}rating=pending&series=2-1`, score: '100–62', buttons: ['Rematch', 'Analyze Game', 'Home'] },
  { name: 'online, opponent left', url: `${ONLINE}left=1&series=1-1`, score: '100–62', buttons: ['New Game', 'Analyze Game', 'Home'] },
] as const;

async function open(page: Page, url: string, size: (typeof SIZES)[number]) {
  await page.route((u) => u.hostname !== 'localhost' && u.hostname !== '127.0.0.1', (route) => route.abort());
  await page.goto(url);
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.evaluate(async ({ side, bottom }) => {
    const root = document.documentElement;
    root.classList.add('rh-native');
    for (const [k, v] of [['left', side], ['right', side], ['bottom', bottom], ['top', 0]] as const) root.style.setProperty(`--rh-safe-${k}`, `${v}px`);
    await document.fonts.ready;
  }, size);
}

/** Every visible run of text and every button: inside the safe area, not cut by its own box, not on top of another. */
const faults = (page: Page, size: (typeof SIZES)[number]) =>
  page.evaluate(({ w, h, side, bottom }) => {
    const dialog = document.querySelector('[role=dialog]')!;
    const out: string[] = [];
    const boxes: { name: string; r: DOMRect; el: Element }[] = [];
    for (const el of dialog.querySelectorAll('*')) {
      const own = [...el.childNodes].filter((n) => n.nodeType === 3 && n.textContent!.trim());
      if (!own.length || !el.checkVisibility() || getComputedStyle(el).clipPath !== 'none') continue;
      const range = document.createRange();
      range.setStartBefore(own[0]);
      range.setEndAfter(own[own.length - 1]);
      const text = range.getBoundingClientRect();
      const size = parseFloat(getComputedStyle(el).fontSize);
      const button = el.tagName === 'BUTTON';
      // A line of text is taller than its letters; keep the part the letters fill, or big type "overlaps" its neighbours with blank space.
      const air = size > 20 ? size * 0.2 : 0;
      const r = button ? el.getBoundingClientRect() : new DOMRect(text.x, text.y + air, text.width, text.height - air * 2);
      const name = el.textContent!.trim().slice(0, 40);
      if (r.left < side - 0.5 || r.right > w - side + 0.5 || r.top < 0 || r.bottom > h - bottom + 0.5) out.push(`outside: ${name}`);
      const clip = el.getBoundingClientRect();
      const room = el.matches('.dfd__btn, .dfd__actions button') ? 8 : getComputedStyle(el).display === 'inline' ? -Infinity : -1;
      if (text.left < clip.left + room || text.right > clip.right - room) out.push(`cut: ${name}`);
      if (size < 13) out.push(`tiny: ${name}`);
      if (el.tagName === 'BUTTON' && r.height < 44) out.push(`short button: ${name}`);
      boxes.push({ name, r, el });
    }
    boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) => {
      if (a.el.contains(b.el) || b.el.contains(a.el)) return;
      const x = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
      const y = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
      if (x > 1 && y > 1) out.push(`overlap: ${a.name} / ${b.name}`);
    }));
    return out;
  }, size);

for (const size of SIZES) {
  test.describe(`the app's match result at ${size.w}x${size.h}`, () => {
    test.use({ viewport: { width: size.w, height: size.h } });
    for (const state of STATES) {
      test(`${state.name}: fills the screen, big score, one row of actions, nothing cut`, async ({ page }) => {
        await open(page, state.url, size);
        const score = page.locator('.rh-result__score');
        await expect(score).toBeVisible();
        await expect(score).toHaveText(state.score);
        expect((await score.boundingBox())!.height).toBeGreaterThanOrEqual(60);

        const card = (await page.locator('.dfd').boundingBox())!;
        expect([card.x, card.y, card.width, card.height]).toEqual([0, 0, size.w, size.h]);

        for (const name of state.buttons) await expect(page.getByRole('button', { name, exact: true })).toBeVisible();
        const rows = await page.locator('.dfd__actions button').evaluateAll((els) => els.map((e) => [e.getBoundingClientRect().top, e.getBoundingClientRect().height].map(Math.round).join('/')));
        expect(new Set(rows).size, 'the actions share one row and one height').toBe(1);

        expect(await faults(page, size)).toEqual([]);
        await page.addStyleTag({ content: '[role=dialog] * { letter-spacing: 0.025em !important; }' });
        expect(await faults(page, size), 'with wider text').toEqual([]);
      });
    }
  });
}

test('on desktop the result is still the card', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(STATES[0].url);
  await expect(page.getByText('You beat Fritz, 67–23.')).toBeVisible();
  await expect(page.locator('.rh-result__score')).toBeHidden();
  expect((await page.locator('.dfd').boundingBox())!.width).toBeLessThan(600);
});
