/**
 * The installed app on a phone held sideways (`.rh-native`): the two screens the owner's device test failed.
 *
 * Guided Match: the coach panel takes about a third of the width and the board the rest, the hand sits in one row under the board in a
 * tray that never changes height, tiles are bigger than before, and every one of the 77 coaching tips shows whole at one text size.
 *
 * Sign in / Create account: the card is centred at rest and the submit button stays inside the visible area with the keyboard up.
 * The keyboard here is an EMULATION: only `window.visualViewport.height` is shrunk (as iOS does in WKWebView, where the layout viewport
 * keeps its size). It is not a real keyboard; a device check is still needed.
 */
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

// Minimum long side, in points, of a tile on the board (four moves in) and in the hand (7 tiles, then 9).
const LANDSCAPE = [
  { w: 932, h: 430, side: 59, bottom: 21, font: 14, placed: 50, seven: 62, nine: 50 },
  { w: 852, h: 393, side: 59, bottom: 21, font: 13, placed: 43, seven: 54, nine: 44 },
  { w: 667, h: 375, side: 0, bottom: 0, font: 13, placed: 34, seven: 46, nine: 36 },
] as const;

/** Room left under the last line of the fullest tip: about one line of 13px text. */
const SPARE = 16;

/** Every coached move's title and paragraphs, split as the app splits them. */
const SLIDES = (JSON.parse(readFileSync(new URL('../src/learn/guidedMatch/lessons/FINAL-guided-match-standard-v1-canonical-75-48.json', import.meta.url), 'utf8')) as {
  events: { kind: string; actor: string; coaching?: { title: string; body: string } }[];
}).events.filter((e) => e.kind === 'tile-play' && e.actor === 'player').map((e) => ({
  title: e.coaching!.title.trim(),
  paragraphs: e.coaching!.body.trim().split(/\n\s*\n/).map((p) => p.replace(/\n/g, ' ').trim()).filter(Boolean),
}));
type Size = (typeof LANDSCAPE)[number];
/** What stays visible above a landscape iPhone keyboard with its accessory bar, in points (the low end of 170-215). */
const VISIBLE_WITH_KEYBOARD = 170;

test.setTimeout(150_000);

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => window.localStorage.setItem('hasSeenWelcome', '1'));
  await page.route((url) => url.pathname.startsWith('/api/'), (route) =>
    route.fulfill({ status: 401, json: { ok: false, error: 'Sign in to continue.' } }));
});

/** The class is set after navigation, as main.tsx does inside Capacitor. */
async function native(page: Page, size: Size) {
  await page.evaluate(() => document.documentElement.classList.add('rh-native'));
  await page.addStyleTag({ content: `:root{--rh-safe-left:${size.side}px;--rh-safe-right:${size.side}px;--rh-safe-bottom:${size.bottom}px}` });
}

async function openGuided(page: Page, size: Size) {
  await page.setViewportSize({ width: size.w, height: size.h });
  await page.goto('/learn');
  const card = page.locator('.learn-mode-card').filter({ hasText: 'Guided Match' });
  await card.waitFor({ timeout: 45_000 });
  await native(page, size);
  await card.click();
  await expect(page.getByRole('button', { name: 'Play Move' })).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('.learn-guided-live-hand-deck .domino-tile')).toHaveCount(7);
  await expect(page.getByRole('button', { name: 'Play Move' })).toBeEnabled({ timeout: 40_000 });
  await settle(page);
}

/** Waits for finite animations (deal, draw) so tiles are measured where they rest. */
async function settle(page: Page) {
  await page.evaluate(() => Promise.all(document.getAnimations()
    .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
    .map((a) => a.finished.catch(() => undefined))));
}

async function geometry(page: Page) {
  return page.evaluate(() => {
    const r = (e: Element) => e.getBoundingClientRect();
    const q = (s: string) => document.querySelector(s)!;
    const zone = r(q('.learn-guided-live-board-zone'));
    const coach = r(q('.learn-guided-pvf__left'));
    const stage = r(q('.learn-guided-pvf__panel'));
    const hand = Array.from(document.querySelectorAll('.learn-guided-live-hand-deck .domino-tile')).map((tile) => {
      const b = r(tile);
      const x = b.x + b.width / 2;
      let tap = 0;
      for (let y = Math.floor(b.y) - 12; y <= Math.ceil(b.bottom) + 12; y += 1) {
        const hit = document.elementFromPoint(x, y + 0.5);
        if (hit && (hit === tile || tile.contains(hit))) tap += 1;
      }
      // Only a playable tile takes taps (the rest let them through).
      const playable = tile.classList.contains('highlight') && !(tile as HTMLButtonElement).matches('[aria-disabled]');
      return { w: b.width, h: b.height, x0: b.left, x1: b.right, y: b.top, tap, playable };
    });
    const placed = Array.from(document.querySelectorAll('.learn-guided-live-board-zone .board-tile')).map((t) => Math.max(r(t).width, r(t).height));
    return {
      coachShare: coach.width / (coach.width + stage.width),
      stage: { left: stage.left, right: stage.right, bottom: stage.bottom },
      board: { w: zone.width, h: zone.height, bottom: zone.bottom },
      hand,
      placed,
    };
  });
}

function expectOneRow(g: Awaited<ReturnType<typeof geometry>>, minWidth: number) {
  expect(Math.max(...g.hand.map((t) => t.y)) - Math.min(...g.hand.map((t) => t.y)), 'one row (the coached tile is lifted a little)').toBeLessThan(g.hand[0].h / 2);
  g.hand.forEach((tile, i) => {
    expect(tile.w, 'hand tile long side').toBeGreaterThanOrEqual(minWidth);
    expect(tile.x0, 'inside the board panel').toBeGreaterThanOrEqual(g.stage.left);
    expect(tile.x1, 'inside the board panel').toBeLessThanOrEqual(g.stage.right);
    expect(tile.y, 'under the board').toBeGreaterThanOrEqual(g.board.bottom - 1);
    expect(tile.y + tile.h, 'not cut off').toBeLessThanOrEqual(g.stage.bottom);
    if (i) expect(tile.x0, 'no overlap').toBeGreaterThanOrEqual(g.hand[i - 1].x1);
    if (tile.playable) expect(tile.tap, 'hand tile tap height').toBeGreaterThanOrEqual(44);
  });
}

async function tapHeight(locator: ReturnType<Page['locator']>) {
  return locator.evaluate((button) => {
    const b = button.getBoundingClientRect();
    let height = 0;
    for (let y = Math.floor(b.top) - 12; y <= b.bottom + 12; y += 1) if (button.contains(document.elementFromPoint(b.x + b.width / 2, y + 0.5))) height += 1;
    return height;
  });
}

/**
 * Lays each slide out in the real coach card, with its own "Move n / 77" pill and title (the pill's digits set how many
 * lines the title takes), and returns the ones that would leave less than `spare` px under the last line.
 */
async function crampedSlides(page: Page, spare: number) {
  return page.evaluate(async ({ slides, spare }) => {
    await document.fonts.ready;
    const chip = document.querySelector('.learn-guided-hero-card__progress-chip strong')!;
    const title = document.querySelector('.learn-guided-hero-card__title')!;
    const body = document.querySelector('.learn-guided-hero-card__body')!;
    const wrap = document.querySelector('.learn-guided-hero-card__body-wrap')!;
    const footer = document.querySelector('.learn-guided-hero-card__footer')!;
    // React owns these nodes: put the very same ones back afterwards.
    const restore = [chip, title, body].map((e) => [e, Array.from(e.childNodes)] as const);
    const cramped = slides.flatMap((slide, i) => {
      chip.textContent = `${i + 1} / ${slides.length}`;
      title.textContent = slide.title;
      body.replaceChildren(...slide.paragraphs.map((text) => Object.assign(document.createElement('p'), { className: 'learn-guided-hero-card__paragraph', textContent: text })));
      // The last line of text itself, not its box, against whichever comes first: the body's edge or the buttons.
      const text = document.createRange();
      text.selectNodeContents(body);
      const floor = Math.min(wrap.getBoundingClientRect().bottom, footer.getBoundingClientRect().top);
      const room = floor - text.getBoundingClientRect().bottom;
      return room < spare ? [{ slide: i + 1, room: Math.floor(room) }] : [];
    });
    restore.forEach(([e, nodes]) => e.replaceChildren(...nodes));
    return cramped;
  }, { slides: SLIDES, spare });
}

async function expectInsideViewport(size: Size, locator: ReturnType<Page['locator']>, label: string) {
  const box = (await locator.boundingBox())!;
  expect(box, label).not.toBeNull();
  expect(box.y, `${label} top`).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height, `${label} bottom`).toBeLessThanOrEqual(size.h + 0.5);
  expect(box.x + box.width, `${label} right`).toBeLessThanOrEqual(size.w + 0.5);
}

for (const size of LANDSCAPE) {
  test(`guided ${size.w}x${size.h}: board leads, one row of big tiles, every tip whole`, async ({ page }) => {
    await openGuided(page, size);
    const play = page.getByRole('button', { name: 'Play Move' });
    const exit = page.getByRole('button', { name: /Exit game/ });

    await capture(page, size, 'guided');
    const opening = await geometry(page);
    expect(opening.coachShare, 'coach share of the two panels').toBeGreaterThanOrEqual(0.33);
    expect(opening.coachShare).toBeLessThanOrEqual(size.w < 700 ? 0.39 : 0.36);
    expectOneRow(opening, size.seven);
    const scores = page.locator('button.learn-guided-summary-item');
    await expect(scores).toHaveCount(2);
    for (const score of await scores.all()) {
      expect(await tapHeight(score), 'score track tap height').toBeGreaterThanOrEqual(44);
    }
    expect(await tapHeight(play), 'Play Move tap height').toBeGreaterThanOrEqual(44);
    expect(await tapHeight(exit), 'Exit game tap height').toBeGreaterThanOrEqual(44);
    await expectInsideViewport(size, play, 'Play Move');
    await expectInsideViewport(size, exit, 'Exit game');
    expect(await exit.evaluate(el => parseFloat(getComputedStyle(el).borderTopLeftRadius))).toBeGreaterThanOrEqual(15);
    await expect(page.locator('.learn-guided-hero-card__paragraph--preview')).toHaveCount(0);
    expect((await exit.boundingBox())!.x + (await exit.boundingBox())!.width, 'Exit game and Play Move do not overlap')
      .toBeLessThanOrEqual((await play.boundingBox())!.x);

    expect(SLIDES).toHaveLength(77);
    const sizes = await page.locator('.learn-guided-hero-card__paragraph').evaluateAll((ps) => ps.map((p) => parseFloat(getComputedStyle(p).fontSize)));
    expect(new Set(sizes)).toEqual(new Set([size.font]));
    // One spare line, because iOS sets the same font a little differently from Chromium.
    expect(await crampedSlides(page, SPARE), 'slides without a spare line under their last one').toEqual([]);

    // The second coached move holds nine tiles, the most the lesson deals.
    await play.click();
    await expect(page.locator('.learn-guided-live-hand-deck .domino-tile')).toHaveCount(9, { timeout: 40_000 });
    await expect(play).toBeEnabled({ timeout: 40_000 });
    await expect.poll(async () => Math.max(...(await geometry(page)).hand.map((t) => t.x1))).toBeLessThanOrEqual(opening.stage.right);
    await settle(page);
    const nine = await geometry(page);
    expectOneRow(nine, size.nine);
    expect(nine.board.w, 'the board keeps its size as the hand changes').toBeCloseTo(opening.board.w, 0);
    expect(nine.board.h).toBeCloseTo(opening.board.h, 0);

    for (let move = 1; move < 4; move += 1) {
      await expect(play).toBeEnabled({ timeout: 40_000 });
      await play.click();
      await expect.poll(async () => (await geometry(page)).placed.length, { timeout: 30_000 }).toBeGreaterThan(move);
    }
    await expect(play).toBeEnabled({ timeout: 40_000 });
    await settle(page);
    // The board camera runs on requestAnimationFrame, outside document.getAnimations().
    await expect(page.locator('.learn-guided-live-board-zone .board-canvas')).toHaveAttribute('data-camera-settled', 'true');
    await capture(page, size, 'placed');
    const mid = await geometry(page);
    expect(Math.min(...mid.placed), 'placed tile long side').toBeGreaterThanOrEqual(size.placed);
    expect(mid.board.h).toBeCloseTo(opening.board.h, 0);
  });
}

async function setKeyboard(page: Page, visible: number | null) {
  await page.evaluate((height) => {
    const viewport = window.visualViewport!;
    if (height === null) delete (viewport as unknown as Record<string, unknown>).height;
    else Object.defineProperty(viewport, 'height', { configurable: true, get: () => height });
    viewport.dispatchEvent(new Event('resize'));
  }, visible);
}

async function openSignIn(page: Page, width: number, height: number, size: Size | null) {
  await page.setViewportSize({ width, height });
  await page.goto('/');
  const opener = page.getByRole('button', { name: 'Sign in', exact: true }).first();
  await opener.waitFor({ timeout: 45_000 });
  if (size) await native(page, size);
  const dialog = page.locator('.auth-modal-overlay[role="dialog"]');
  await expect(async () => {
    if (!(await dialog.isVisible())) await opener.click({ timeout: 2_000 });
    await expect(dialog).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 45_000 });
  return dialog;
}

async function switchTo(page: Page, mode: 'signin' | 'signup') {
  const dialog = page.locator('.auth-modal-overlay[role="dialog"]');
  const toggle = dialog.locator('button.auth-modal-toggle');
  const wanted = mode === 'signup' ? 'Create account' : 'Sign in';
  if ((await dialog.getAttribute('aria-label')) !== wanted) await toggle.click();
  await expect(dialog).toHaveAttribute('aria-label', wanted);
}

/** Whole elements: inside the visible area AND inside the card, so neither the keyboard nor the card's edge cuts them. */
async function expectWhole(page: Page, selectors: string[], visible: number, label: string) {
  for (const selector of selectors) {
    await expect
      .poll(() => page.evaluate(({ selector, visible }) => {
        const element = document.querySelector(`.auth-modal-overlay ${selector}`);
        if (!element) return `missing`;
        const b = element.getBoundingClientRect();
        const card = document.querySelector('.auth-modal-card')!.getBoundingClientRect();
        const floor = Math.min(visible, card.bottom);
        const text = document.createRange();
        text.selectNodeContents(element);
        const ink = text.getBoundingClientRect();
        if (ink.left < card.left || ink.right > card.right || ink.bottom > floor + 0.5 || ink.top < card.top - 0.5) return 'clipped text';
        // The reset link intentionally extends its hit area with ::after. Measure the text itself.
        if (ink.left < b.left - 1 || ink.right > b.right + 1 || ink.top < b.top - 1 || ink.bottom > b.bottom + 1) return 'text overflow';
        return b.height > 0 && b.top >= Math.max(0, card.top) - 0.5 && b.bottom <= floor + 0.5 ? 'whole' : `cut: ${b.top}-${b.bottom}, floor ${floor}`;
      }, { selector, visible }), { message: `${label}: ${selector}` })
      .toBe('whole');
  }
}

const SUBMIT = 'button[type="submit"]';
/** The line that has to stay with the button: the reset link when signing in, the consent when creating an account. */
const COMPANION = { signin: '.auth-modal-forgot', signup: '.auth-modal-legal' } as const;

for (const size of LANDSCAPE) {
  test(`auth ${size.w}x${size.h} native: centred at rest, submit above the keyboard`, async ({ page }) => {
    const dialog = await openSignIn(page, size.w, size.h, size);
    for (const mode of ['signin', 'signup'] as const) {
      await switchTo(page, mode);
      await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
      await capture(page, size, mode);
      const card = (await page.locator('.auth-modal-card').boundingBox())!;
      const above = card.y;
      const below = size.h - (card.y + card.height);
      expect(Math.abs(above - below), `${mode}: card centred at rest (gap ${above} above, ${below} below)`).toBeLessThanOrEqual(24);
      expect(card.y).toBeGreaterThanOrEqual(0);
      await expectWhole(page, [SUBMIT, COMPANION[mode]], size.h, `${mode} at rest`);

      if (mode === 'signup') await expect(dialog.locator('.auth-modal-legal')).toContainText('Terms and Privacy Policy');
      await dialog.locator('input[type="password"]').focus();
      await setKeyboard(page, VISIBLE_WITH_KEYBOARD);
      await expectWhole(page, [SUBMIT, COMPANION[mode]], VISIBLE_WITH_KEYBOARD, `${mode}, emulated keyboard`);
      await capture(page, size, mode + '-keyboard', VISIBLE_WITH_KEYBOARD);
      await setKeyboard(page, null);
      await dialog.locator('input[type="password"]').blur();
    }
  });
}

for (const phone of [{ w: 390, h: 844 }, { w: 430, h: 932 }]) {
  test(`auth ${phone.w}x${phone.h} web portrait: submit above the keyboard`, async ({ page }) => {
    const dialog = await openSignIn(page, phone.w, phone.h, null);
    const visible = phone.h - 420;
    for (const mode of ['signin', 'signup'] as const) {
      await switchTo(page, mode);
      await dialog.locator('input[type="password"]').focus();
      await setKeyboard(page, visible);
      await expectWhole(page, [SUBMIT, COMPANION[mode]], visible, `${mode}, emulated keyboard`);
      await setKeyboard(page, null);
    }
  });
}

async function capture(page: Page, size: Size, name: string, height: number = size.h) {
  if (!process.env.GUIDED_SCREENSHOTS) return;
  await page.evaluate(() => document.fonts.ready.then(() => true));
  await page.screenshot({
    path: `${process.env.GUIDED_SCREENSHOTS}/${size.w}x${size.h}-${name}.png`,
    clip: { x: 0, y: 0, width: size.w, height },
    animations: 'disabled',
  });
}
