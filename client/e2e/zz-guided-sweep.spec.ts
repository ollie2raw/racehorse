import { test, type Page } from '@playwright/test';
import fs from 'node:fs';

const SIZES = [
  { w: 667, h: 375, safe: { l: 0, r: 0, b: 0 } },
  { w: 844, h: 390, safe: { l: 47, r: 47, b: 21 } },
  { w: 932, h: 430, safe: { l: 59, r: 59, b: 21 } },
];
const VARIANT = process.env.VARIANT ?? 'after';
const OUT = process.env.OUT!;
fs.mkdirSync(OUT, { recursive: true });
const SHOTS = new Set((process.env.SHOT_STEPS ?? '').split(',').filter(Boolean).map(Number));

async function openGuided(page: Page, size: (typeof SIZES)[number]) {
  await page.setViewportSize({ width: size.w, height: size.h });
  await page.addInitScript(({ safe }) => {
    try { localStorage.setItem('hasSeenWelcome', '1'); } catch { /* */ }
    try { (window as unknown as { webkit?: unknown }).webkit = { messageHandlers: { bridge: { postMessage: (msg: { callbackId?: string; pluginId?: string; methodName?: string }) => {
      setTimeout(() => (window as unknown as { Capacitor?: { fromNative?: (r: unknown) => void } }).Capacitor?.fromNative?.({ callbackId: msg.callbackId, pluginId: msg.pluginId, methodName: msg.methodName, save: false, success: true, data: {} }), 0);
    } } } }; } catch { /* */ }
    const apply = () => { const r = document.documentElement; if (!r) return false; r.classList.add('rh-native'); r.style.setProperty('--rh-safe-left', `${safe.l}px`); r.style.setProperty('--rh-safe-right', `${safe.r}px`); r.style.setProperty('--rh-safe-bottom', `${safe.b}px`); return true; };
    if (!apply()) new MutationObserver((_m, o) => { if (apply()) o.disconnect(); }).observe(document, { childList: true });
  }, { safe: size.safe });
  await page.goto('/');
  await page.evaluate(() => (document as Document & { fonts?: FontFaceSet }).fonts?.ready);
  if (VARIANT === 'before') {
    await page.addStyleTag({ content: '@media (min-width: 800px){.rh-native .rh-presentation .learn-guided-pvf .pvf-layout > .pvf-left-col.learn-guided-pvf__left{flex-basis:52% !important;width:52% !important}}' });
  }
  await page.getByRole('button', { name: /play a guided game/i }).first().click();
  await page.locator('.learn-guided-hero-card__title').first().waitFor({ state: 'visible', timeout: 20_000 });
}

const measure = (page: Page) => page.evaluate(() => {
  const q = (s: string) => document.querySelector(s) as HTMLElement | null;
  const box = (el: Element | null) => { if (!el) return null; const r = el.getBoundingClientRect(); return { w: Math.round(r.width * 10) / 10, h: Math.round(r.height * 10) / 10 }; };
  const body = q('.learn-guided-hero-card__body'); const card = q('.learn-guided-hero-card__content'); const left = q('.learn-guided-pvf__left');
  const clip = (el: HTMLElement | null) => el ? { scroll: el.scrollHeight, client: el.clientHeight, over: Math.max(0, el.scrollHeight - el.clientHeight) } : null;
  const boardTiles = Array.from(document.querySelectorAll('.board-tile-wrapper'));
  const first = boardTiles.map((t) => box(t)).filter(Boolean) as { w: number; h: number }[];
  // the longest-side/shortest-side of the largest board tile box (tiles are laid horizontal or vertical)
  const bt = first.length ? first.reduce((a, b) => (a.w * a.h >= b.w * b.h ? a : b)) : null;
  const hand = box(document.querySelector('.hand-area .domino-tile'));
  const text = (body?.innerText ?? '').trim();
  return {
    chip: q('.learn-guided-hero-card__progress-chip')?.innerText.replace(/\s+/g, ' ').trim() ?? '', title: q('.learn-guided-hero-card__title')?.innerText.trim() ?? '',
    chars: text.length, more: !!q('.learn-guided-hero-card__more-btn'),
    bodyClip: clip(body), cardClip: clip(card), leftClip: clip(left), leftW: box(left)?.w ?? null,
    canvas: box(q('.board-canvas')), boardTiles: boardTiles.length, boardTile: bt, handTile: hand,
  };
});

for (const size of SIZES) {
  test(`guided sweep ${VARIANT} ${size.w}x${size.h}`, async ({ page }) => {
    test.setTimeout(480_000);
    await openGuided(page, size);
    const rows: unknown[] = [];
    const primary = page.locator('.learn-guided-hero-card__action-primary');
    let hands = 1;
    const next = page.locator('.pvf-start-btn', { hasText: 'Next Hand' }).filter({ visible: true });
    for (let step = 1; step <= 90; step += 1) {
      if (await next.first().isVisible().catch(() => false)) { await next.first().click({ timeout: 4000 }).catch(() => {}); hands += 1; await page.waitForTimeout(1500); }
      // wait for a stable coach state: the primary action enabled (player's coached move) or the hand over
      const ok = await primary.isEnabled({ timeout: 500 }).catch(() => false) || await page.waitForFunction(() => { const b = document.querySelector('.learn-guided-hero-card__action-primary') as HTMLButtonElement | null; return !!b && !b.disabled; }, undefined, { timeout: 20_000 }).then(() => true, () => false);
      await page.mouse.move(1, 1);
      await page.waitForTimeout(700); // board camera / copy settle (probe only, not committed)
      const m = await measure(page);
      rows.push({ step, hand: hands, ...m, enabled: ok });
      if (SHOTS.has(step)) await page.screenshot({ path: `${OUT}/${VARIANT}-${size.w}x${size.h}-step${String(step).padStart(2, '0')}.png` });
      if (!ok && await next.first().isVisible().catch(() => false)) { continue; }
      if (!ok) { console.log('END', JSON.stringify(await page.evaluate(() => Array.from(document.querySelectorAll('button')).filter((b) => (b as HTMLElement).offsetParent).map((b) => b.className.toString().split(' ')[0] + ':' + b.innerText.trim().slice(0, 30)))));
        await page.screenshot({ path: `${OUT}/end-${size.w}.png` }); break; }
      await primary.click({ timeout: 4000 }).catch(() => {});
      await page.waitForTimeout(400);
    }
    fs.mkdirSync(OUT, { recursive: true });
    fs.writeFileSync(`${OUT}/${VARIANT}-${size.w}x${size.h}.json`, JSON.stringify(rows, null, 1));
  });
}
