/**
 * Shared by the Report and Block reach specs (App Review 1.2). A control is checked the way a finger meets it: scrolled to only through
 * what a player can scroll, inside the safe area and every clipping box, on top at its centre, at least 44px of tappable height (an
 * invisible hit area counts), with its text unclipped and 6px to spare for the CI runner's wider fonts.
 */
import { expect, test, type Locator, type Page } from '@playwright/test';

export type Size = { width: number; height: number; side: number; bottom: number };
export const SIZES: Size[] = [
  { width: 667, height: 375, side: 0, bottom: 0 },
  { width: 844, height: 390, side: 47, bottom: 21 },
  { width: 852, height: 393, side: 59, bottom: 21 },
  { width: 932, height: 430, side: 59, bottom: 21 },
];

const MIN_TAP = 44;
const TEXT_SLACK = 6;

/** A short account name and a 20-character one: both have to fit. */
export const NAMES = ['sam', 'maximilian_rivers_22'] as const;

export const CATEGORIES = [
  ['inappropriate_username', 'Inappropriate username'],
  ['harassment', 'Harassment / abusive behavior'],
  ['cheating', 'Cheating'],
  ['other', 'Other'],
] as const;

/** The installed app's styling from the first paint: the class and the landscape safe-area variables, as on an iPhone. */
export async function applyPhoneStyling(page: Page, size: Size) {
  await page.addInitScript(({ side, bottom }) => {
    const apply = () => {
      const root = document.documentElement;
      if (!root) return false;
      root.classList.add('rh-native');
      root.style.setProperty('--rh-safe-left', `${side}px`);
      root.style.setProperty('--rh-safe-right', `${side}px`);
      root.style.setProperty('--rh-safe-bottom', `${bottom}px`);
      return true;
    };
    if (!apply()) new MutationObserver((_m, o) => { if (apply()) o.disconnect(); }).observe(document, { childList: true });
  }, size);
}

/** Soft, so one run lists every control that falls short, with its numbers. */
export async function expectUsable(control: Locator, size: Size, name: string) {
  await expect(control, name).toBeVisible();
  await control.page().evaluate(() => document.fonts.ready);
  const measure = () => control.evaluate((el, safe) => {
    // Scroll only boxes a finger can scroll. `overflow: hidden` boxes stay put, so what they cut off stays cut off.
    const chain: Element[] = [];
    for (let node = el.parentElement; node; node = node.parentElement) chain.push(node);
    for (const box of chain) {
      if (!/(auto|scroll)/.test(getComputedStyle(box).overflowY) || box.scrollHeight <= box.clientHeight) continue;
      const target = el.getBoundingClientRect();
      const frame = box.getBoundingClientRect();
      box.scrollTop += target.top + target.height / 2 - (frame.top + frame.height / 2);
    }
    const clip = { left: safe.side, top: 0, right: window.innerWidth - safe.side, bottom: window.innerHeight - safe.bottom };
    for (const box of chain) {
      if (box === document.documentElement || box === document.body) continue;
      const style = getComputedStyle(box);
      const frame = box.getBoundingClientRect();
      if (style.overflowX !== 'visible') { clip.left = Math.max(clip.left, frame.left); clip.right = Math.min(clip.right, frame.right); }
      if (style.overflowY !== 'visible') { clip.top = Math.max(clip.top, frame.top); clip.bottom = Math.min(clip.bottom, frame.bottom); }
      if (style.position === 'fixed') break;
    }
    const r = el.getBoundingClientRect();
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    const hits = (dy: number) => {
      const at = document.elementFromPoint(x, y + dy);
      return Boolean(at && (at === el || el.contains(at)));
    };
    let up = 0;
    let down = 0;
    while (up < 60 && hits(-(up + 1))) up += 1;
    while (down < 60 && hits(down + 1)) down += 1;
    const range = document.createRange();
    range.selectNodeContents(el);
    const t = range.getBoundingClientRect();
    const round = (n: number) => Math.round(n * 10) / 10;
    return {
      size: `${round(r.width)}x${round(r.height)} at ${round(r.left)},${round(r.top)}`,
      clip: `${round(clip.left)},${round(clip.top)} to ${round(clip.right)},${round(clip.bottom)}`,
      outside: round(Math.max(0, clip.left - r.left, clip.top - r.top, r.right - clip.right, r.bottom - clip.bottom)),
      covered: !hits(0),
      tapHeight: up + down + 1,
      textRoom: round(t.left - clip.left + (clip.right - t.right)),
      textOutside: round(Math.max(0, clip.left - t.left, clip.top - t.top, t.right - clip.right, t.bottom - clip.bottom)),
      // From the text's own box, not scrollWidth: an invisible hit area widens that without moving any text.
      textOverflow: round(Math.max(0, r.left - t.left, r.top - t.top, t.right - r.right, t.bottom - r.bottom)),
      isControl: el.matches('button, a, input'),
    };
  }, { side: size.side, bottom: size.bottom });
  const m = await measure();
  const what = `${name} at ${size.width}x${size.height}: ${m.size}, visible box ${m.clip}`;
  expect.soft(m.outside, `${what}: px outside the visible box`).toBeLessThanOrEqual(0.5);
  expect.soft(m.textOutside, `${what}: px of text clipped`).toBeLessThanOrEqual(0.5);
  expect.soft(m.textOverflow, `${what}: px of text overflowing its own box`).toBeLessThanOrEqual(1);
  expect.soft(m.textRoom, `${what}: px of spare room beside the text`).toBeGreaterThanOrEqual(TEXT_SLACK);
  if (!m.isControl) return;
  expect.soft(m.covered, `${what}: covered at its centre`).toBe(false);
  expect.soft(m.tapHeight, `${what}: tappable height`).toBeGreaterThanOrEqual(MIN_TAP);
}

/** A real click at the control's centre; `force` is not used, so a covered control fails here too. */
export const use = (control: Locator) => control.click({ timeout: 10_000 });

export async function shot(page: Page, name: string) {
  await test.info().attach(name, { body: await page.screenshot(), contentType: 'image/png' });
}
