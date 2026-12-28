/**
 * Home daily cards: the text stays in its column (on the art's scrim, Dec 15 look), and both headings use one size, at every desktop width.
 * Signed out, no account, no fixtures. WIDE=1 swaps in a wider fallback font (CI renders wider than a dev machine).
 * Phone check (390): the existing 56% text column already keeps clear; this asserts the same invariant there.
 */
import { expect, test } from '@playwright/test';

const WIDTHS = [1024, 1280, 1440, 1920] as const;
// Tablets: the cards stack below 1024, so the same invariants must hold at iPad widths.
const TABLETS = [[820, 1180], [834, 1194]] as const;

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    window.localStorage.setItem('hasSeenWelcome', '1');
    window.localStorage.setItem('rh_first_game_card_done_v1', '1');
  });
});

async function open(page: import('@playwright/test').Page, w: number, h: number) {
  await page.setViewportSize({ width: w, height: h });
  await page.goto(process.env.WIDE ? '/?wide=1' : '/');
  if (process.env.WIDE) {
    await page.addStyleTag({ content: 'html body *, html [class][class][class] { font-family: Verdana, sans-serif }' });
  }
  await expect(page.getByRole('region', { name: /^Puzzle Rush/ }).getByRole('button', { name: /^Play/ })).toBeVisible({ timeout: 20_000 });
}

for (const [w, h] of [...WIDTHS.map((x) => [x, 800] as const), ...TABLETS]) {
  test(`desktop/tablet ${w}x${h}: card text stays in its 60% column and both headings share a size`, async ({ page }) => {
    await open(page, w, h);
    const m = await page.evaluate(() => {
      const out: Record<string, { textRight: number; contentRight: number; artLeft: number; h2Size: string; h2Lines: number; cardRight: number; cardLeft: number }> = {};
      for (const [key, sel] of [['fritz', '.daily-fritz-card-container'], ['puzzle', '.daily-puzzle-card-container']] as const) {
        const card = document.querySelector(sel) as HTMLElement;
        const art = card.querySelector('.home-card-art') as HTMLElement;
        const h2 = card.querySelector('h2') as HTMLElement;
        const parts = Array.from(card.querySelectorAll('.home-card-text h2, .home-card-text p, .home-card-text button')) as HTMLElement[];
        const rights = parts.map((el) => {
          // text actually painted: use the Range rect for text blocks, the box for the button
          if (el.tagName === 'BUTTON') return el.getBoundingClientRect().right;
          const r = document.createRange();
          r.selectNodeContents(el);
          return Math.max(...Array.from(r.getClientRects()).map((c) => c.right));
        });
        const lh = parseFloat(getComputedStyle(h2).lineHeight) || parseFloat(getComputedStyle(h2).fontSize) * 1.2;
        out[key] = {
          textRight: Math.max(...rights),
          contentRight: (card.querySelector('.home-card-text') as HTMLElement).getBoundingClientRect().right,
          artLeft: art.getBoundingClientRect().left,
          h2Size: getComputedStyle(h2).fontSize,
          h2Lines: Math.round(h2.getBoundingClientRect().height / lh),
          cardRight: card.getBoundingClientRect().right,
          cardLeft: card.getBoundingClientRect().left,
        };
      }
      return out;
    });
    for (const key of ['fritz', 'puzzle'] as const) {
      // Dec 15 look: the art fills the whole card and the text sits on its scrim, so the invariant is the text column, not the art edge.
      expect(m[key].textRight, `${key} text stays inside its column at ${w}`).toBeLessThanOrEqual(m[key].contentRight + 0.5);
      // Dec 15 look (owner screenshot 2026-12-27): the text sits over the art, in a column of 60% of the card's content width (28px padding).
      expect(m[key].textRight - m[key].cardLeft, `${key} text stays in its 60% column at ${w}`).toBeLessThanOrEqual(28 + 0.6 * (m[key].cardRight - m[key].cardLeft - 56) + 1);
      expect(m[key].h2Lines, `${key} heading stays on one line at ${w}`).toBe(1);
    }
    expect(m.puzzle.h2Size).toBe(m.fritz.h2Size);

    // The two cards are a real layout (side by side at 1024+, stacked on tablets): they never overlap, each is tall enough, and each
    // Play button is visible and inside its own card.
    const boxes = await page.evaluate(() => {
      const read = (sel: string) => {
        const card = document.querySelector(sel) as HTMLElement;
        const r = card.getBoundingClientRect();
        const b = (card.querySelector('.home-card-action') as HTMLElement).getBoundingClientRect();
        return { l: r.left, t: r.top, r: r.right, b: r.bottom, btn: { l: b.left, t: b.top, r: b.right, b: b.bottom } };
      };
      return { fritz: read('.daily-fritz-card-container'), puzzle: read('.daily-puzzle-card-container') };
    });
    const { fritz, puzzle } = boxes;
    const intersects = fritz.l < puzzle.r - 0.5 && puzzle.l < fritz.r - 0.5 && fritz.t < puzzle.b - 0.5 && puzzle.t < fritz.b - 0.5;
    expect(intersects, `Daily Fritz and Puzzle Rush cards overlap at ${w}x${h}`).toBe(false);
    for (const [name, c] of [['fritz', fritz], ['puzzle', puzzle]] as const) {
      expect(c.b - c.t, `${name} card height at ${w}x${h}`).toBeGreaterThanOrEqual(250);
      expect(c.btn.l >= c.l - 0.5 && c.btn.r <= c.r + 0.5 && c.btn.t >= c.t - 0.5 && c.btn.b <= c.b + 0.5, `${name} Play button inside its card`).toBe(true);
    }
    await expect(page.locator('.daily-fritz-card-container .home-card-action')).toBeVisible();
    await expect(page.locator('.daily-puzzle-card-container .home-card-action')).toBeVisible();
  });
}

test('phone 390: card text stays clear of the art and headings share a size', async ({ page }) => {
  await open(page, 390, 844);
  const m = await page.evaluate(() => {
    const read = (sel: string) => {
      const card = document.querySelector(sel) as HTMLElement;
      const art = card.querySelector('.home-card-art') as HTMLElement;
      const h2 = card.querySelector('h2') as HTMLElement;
      const text = card.querySelector('.home-card-text') as HTMLElement;
      const r = document.createRange();
      r.selectNodeContents(h2);
      return { h2Right: Math.max(...Array.from(r.getClientRects()).map((c) => c.right)), textRight: text.getBoundingClientRect().right, artLeft: art.getBoundingClientRect().left, size: getComputedStyle(h2).fontSize };
    };
    return { fritz: read('.daily-fritz-card-container'), puzzle: read('.daily-puzzle-card-container') };
  });
  expect(m.puzzle.size).toBe(m.fritz.size);
  expect(m.fritz.h2Right).toBeLessThanOrEqual(m.fritz.artLeft + 0.5);
  expect(m.puzzle.h2Right).toBeLessThanOrEqual(m.puzzle.artLeft + 0.5);
});

test('Home mode row: no underline bars, and every cell has its own accent colour (computed style)', async ({ page }) => {
  await open(page, 1280, 800);
  await expect(page.locator('.home-mode-tabs .rh-glow-underline')).toHaveCount(0);
  const colours = await page.locator('.home-mode-tabs button').evaluateAll((els) => els.map((el) => {
    const label = el.querySelector('span:last-of-type') as HTMLElement;
    return getComputedStyle(label).color;
  }));
  expect(colours.length).toBeGreaterThanOrEqual(4);
  expect(new Set(colours).size).toBe(colours.length);
});

test('phone bottom tab bar: the active tab has a non-colour cue (top bar) and aria-current', async ({ page }) => {
  await page.goto('/multiplayer');
  await page.setViewportSize({ width: 390, height: 844 });
  const active = page.locator('.rh-bottom-tab.is-active').first();
  await expect(active).toBeVisible({ timeout: 20_000 });
  await expect(active).toHaveAttribute('aria-current', 'page');
  const bar = await active.evaluate((el) => {
    const s = getComputedStyle(el, '::before');
    return { content: s.content, height: s.height };
  });
  expect(bar.height).toBe('2px');
  expect(bar.content).not.toBe('none');
  const idle = await page.locator('.rh-bottom-tab:not(.is-active)').first().evaluate((el) => getComputedStyle(el, '::before').content);
  expect(idle).toBe('none');
});
