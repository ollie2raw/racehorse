/**
 * The end of a hand in the installed app, held sideways: the desktop card, made wider and shorter to fill the phone. Checked at the three phone sizes with the real safe areas, from one tile to a long blocked hand, and again with text
 * set about 5% wider (a phone's own text engine may differ): nothing may be cut, overlap or leave the safe area.
 */
import { expect, test, type Page } from '@playwright/test';

const SIZES = [
  { w: 932, h: 430, side: 59, bottom: 21 },
  { w: 852, h: 393, side: 59, bottom: 21 },
  { w: 667, h: 375, side: 0, bottom: 0 },
] as const;

const STATES = [
  { name: 'won, two tiles left', q: 'winner=you&opp=2', outcome: 'You Won This Hand', owner: 'YOU', tiles: 2, minTile: 90 },
  { name: 'won, one point', q: 'winner=you&opp=2&points=1', outcome: 'You Won This Hand', owner: 'YOU', tiles: 2, minTile: 90 },
  { name: 'lost, one tile left', q: 'winner=bot&you=1', outcome: 'Fritz Won This Hand', owner: 'FRITZ', tiles: 1, minTile: 90 },
  { name: 'lost, six tiles left', q: 'winner=bot&you=6', outcome: 'Fritz Won This Hand', owner: 'FRITZ', tiles: 6, minTile: 80 },
  { name: 'won, ten tiles left', q: 'winner=you&opp=10', outcome: 'You Won This Hand', owner: 'YOU', tiles: 10, minTile: 70 },
  { name: 'won, sixteen tiles left', q: 'winner=you&opp=16', outcome: 'You Won This Hand', owner: 'YOU', tiles: 16, minTile: 55 },
  { name: 'won with nothing to count', q: 'winner=you&opp=1&points=0', outcome: 'You Won This Hand', owner: 'YOU', tiles: 1, minTile: 90 },
  { name: 'blocked, short hands', q: 'winner=you&you=2&opp=4&blocked=1&points=4', outcome: 'You Won This Hand', owner: 'YOU', tiles: 6, minTile: 60 },
  { name: 'blocked, long hands', q: 'winner=bot&you=9&opp=8&blocked=1', outcome: 'Fritz Won This Hand', owner: 'FRITZ', tiles: 17, minTile: 45 },
  { name: 'blocked, very long hands', q: 'winner=bot&you=12&opp=11&blocked=1', outcome: 'Fritz Won This Hand', owner: 'FRITZ', tiles: 23, minTile: 38 },
  { name: 'blocked and tied', q: 'winner=tie&you=3&opp=3&blocked=1&points=0', outcome: 'Hand Tied', owner: /./, tiles: 6, minTile: 60 },
  { name: 'a long opponent name', q: 'winner=bot&you=3&opp=0&name=the_longest_username', outcome: 'the_longest_username Won This Hand', owner: 'THE_LONGEST_USERNAME', tiles: 3, minTile: 90 },
  { name: 'guided, with the recap', q: 'winner=you&opp=3&points=4&state=guided', outcome: 'You Won This Hand', owner: 'YOU', tiles: 3, minTile: 70, button: 'Next Hand' },
  { name: 'guided, blocked, with the recap', q: 'winner=you&you=3&opp=3&blocked=1&points=4&state=guided', outcome: 'You Won This Hand', owner: 'YOU', tiles: 6, minTile: 45, button: 'Next Hand' },
  { name: 'nothing to show', q: 'winner=you&opp=0&you=0&points=0', outcome: 'You Won This Hand', owner: 'YOU', tiles: 0, minTile: 0 },
  { name: 'a slow deal', q: 'winner=you&opp=3&points=4&state=slow', outcome: 'You Won This Hand', owner: 'YOU', tiles: 3, minTile: 90, button: 'Continue' },
  { name: 'a failed deal', q: 'winner=you&opp=3&points=4&state=failed', outcome: 'You Won This Hand', owner: 'YOU', tiles: 3, minTile: 90, button: 'Retry' },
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
      const room = el.matches('button') ? 8 : getComputedStyle(el).display === 'inline' ? -Infinity : -1;
      // Only the points card and the winner cell may shorten a very long name: the line above the title has it in full.
      const shortened = el.matches('.hand-over-modal__reward-owner, .fritz-summary-item:first-child .fritz-summary-value') && name.length > 12;
      if (!shortened && (text.left < clip.left + room || text.right > clip.right - room)) out.push(`cut: ${name}`);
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

/** Tiles: every one inside the safe area, above the footer, and none on top of another or on the left column. */
const tileFaults = (page: Page, size: (typeof SIZES)[number]) =>
  page.evaluate(({ w, side }) => {
    const box = (s: string) => document.querySelector(s)!.getBoundingClientRect();
    const tiles = [...document.querySelectorAll('.hand-over-modal-tile .domino-body')].map((e) => e.getBoundingClientRect());
    const out: string[] = [];
    tiles.forEach((r, i) => {
      if (r.right > w - side || r.top < 0) out.push(`tile ${i} outside`);
      const well = [...document.querySelectorAll('.hand-over-modal__tiles-well')].map((e) => e.getBoundingClientRect());
      if (!well.some((b) => r.left > b.left && r.right < b.right && r.top > b.top && r.bottom < b.bottom)) out.push(`tile ${i} outside its tray`);
      if (r.bottom > box('.hand-over-modal__actions').top) out.push(`tile ${i} on the footer`);
      tiles.slice(i + 1).forEach((o) => { if (Math.min(r.right, o.right) - Math.max(r.left, o.left) > 1 && Math.min(r.bottom, o.bottom) - Math.max(r.top, o.top) > 1) out.push(`tile ${i} overlaps`); });
    });
    return out;
  }, size);

for (const size of SIZES) {
  test.describe(`the app's end of hand at ${size.w}x${size.h}`, () => {
    test.use({ viewport: { width: size.w, height: size.h } });
    for (const state of STATES) {
      test(`${state.name}: the desktop card, wide, with readable tiles, nothing cut`, async ({ page }) => {
        await open(page, `/e2e/harness/hand-over.html?${state.q}`, size);
        await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.getComputedTiming().endTime !== Infinity).map((a) => a.finished)).then(() => undefined));
        // The same pieces as the desktop card, in its own gold.
        await expect(page.locator('.hand-over-modal .pvf-label')).toHaveText(state.outcome);
        await expect(page.getByRole('heading', { name: 'Hand Over' })).toBeVisible();
        await expect(page.locator('.hand-over-modal__reward-owner')).toHaveText(state.owner);
        await expect(page.locator('.hand-over-modal__reward-card')).toHaveCSS('border-color', 'rgb(231, 182, 74)');
        await expect(page.locator('.fritz-summary-icon:visible')).toHaveCount(3);

        const card = (await page.locator('.hand-over-modal').boundingBox())!;
        // Wide and short, in the middle, inside the safe area.
        expect(card.width / size.w).toBeGreaterThan(0.8);
        expect(card.height / size.h).toBeGreaterThan(0.9);
        expect(Math.abs(card.x * 2 + card.width - size.w)).toBeLessThan(2);
        expect(card.x).toBeGreaterThanOrEqual(size.side);
        expect(card.y + card.height).toBeLessThanOrEqual(size.h - size.bottom);

        const widths = await page.locator('.hand-over-modal-tile .domino-body').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().width));
        expect(widths).toHaveLength(state.tiles);
        expect(Math.min(...widths), 'the smallest tile is readable').toBeGreaterThanOrEqual(state.minTile);
        if (state.q.includes('guided')) await expect(page.locator('.learning-recap-card')).toBeVisible();
        if ('button' in state) await expect(page.getByRole('button', { name: state.button })).toBeVisible();

        expect(await faults(page, size)).toEqual([]);
        expect(await tileFaults(page, size)).toEqual([]);
        await page.addStyleTag({ content: '[role=dialog] * { letter-spacing: 0.025em !important; }' });
        expect(await faults(page, size), 'with wider text').toEqual([]);
        expect(await tileFaults(page, size), 'with wider text').toEqual([]);
      });
    }
  });
}

test('on desktop the end of a hand is still the card', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/e2e/harness/hand-over.html?winner=you&opp=2');
  await expect(page.getByRole('heading', { name: 'Hand Over' })).toBeVisible();
  expect((await page.locator('.hand-over-modal').boundingBox())!.width).toBeLessThanOrEqual(720);
  // The points card keeps its gold edge and glow whoever won, tie included.
  for (const winner of ['you', 'tie']) {
    await page.goto(`/e2e/harness/hand-over.html?winner=${winner}&opp=2&you=${winner === 'tie' ? 2 : 0}`);
    await expect(page.locator('.hand-over-modal__reward-card')).toHaveCSS('border-color', 'rgb(231, 182, 74)');
    await expect(page.locator('.hand-over-modal__reward-card')).toHaveCSS('box-shadow', /20px.*16px|16px.*20px/);
  }
});
