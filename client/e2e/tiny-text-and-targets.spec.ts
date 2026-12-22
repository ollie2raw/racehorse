/**
 * Polish batch 5, P2-6 (docs/POLISH_AUDIT_2026-12.md): "31 to 32 of 46 screens contain text under 11 px (series and HUD captions are 7 to 8 px);
 * median 2 targets under 44 px per screen, worst Social feed 9, Settings 8, How to Play 7."
 *
 * Two floors, measured on the real DOM in the installed-app shell (iOS flag, `rh-native`) at the three iPhone landscape sizes:
 *  - TEXT: no visible text leaf under 11px on Settings, How to Play, the Social feed (its Recent Highlights tiles are held by
 *    social-rail-fits.spec.ts), the multiplayer result card (with its series strip) and the in-match "Open" chip. Screen-reader-only
 *    copy and live regions are not on screen and are skipped.
 *  - TARGETS: the controls that audit counted as under 44px have a 44 x 44 hit area. Compact visuals stay compact: the area is real
 *    height for text fields (Settings scrolls by design) and invisible slop (src/styles/touch-slop.css) for buttons. Measured by sweeping
 *    document.elementFromPoint over the box around each control, as touch-targets-menus.spec.ts does.
 */
import { expect, test, type Page } from '@playwright/test';

const SIZES = [
  { w: 667, h: 375, safe: 0 },
  { w: 844, h: 390, safe: 47 },
  { w: 932, h: 430, safe: 59 },
] as const;

async function open(page: Page, size: (typeof SIZES)[number], url: string, ready: string, signedIn = false) {
  await page.setViewportSize({ width: size.w, height: size.h });
  await page.addInitScript(({ safe, signedIn }) => {
    try {
      window.localStorage.setItem('hasSeenWelcome', '1');
      if (signedIn) {
        window.localStorage.setItem('racehorse_e2e_user_id', 'tiny-text-user');
        window.localStorage.setItem('racehorse_e2e_bearer', 'e2e-daily-fritz');
        window.localStorage.setItem('racehorse_mobile_visual_identity_v1', JSON.stringify({ userId: 'tiny-text-user', username: 'racehorse_qa', rating: 1428, friends: [] }));
      }
    } catch { /* storage blocked */ }
    try {
      (window as unknown as { webkit?: unknown }).webkit = { messageHandlers: { bridge: { postMessage: (msg: { callbackId?: string; pluginId?: string; methodName?: string }) => {
        setTimeout(() => (window as unknown as { Capacitor?: { fromNative?: (r: unknown) => void } }).Capacitor?.fromNative?.({ callbackId: msg.callbackId, pluginId: msg.pluginId, methodName: msg.methodName, save: false, success: true, data: {} }), 0);
      } } } };
    } catch { /* */ }
    const apply = () => {
      const root = document.documentElement;
      if (!root) return false;
      root.classList.add('rh-native');
      root.style.setProperty('--rh-safe-left', `${safe}px`);
      root.style.setProperty('--rh-safe-right', `${safe}px`);
      return true;
    };
    if (!apply()) new MutationObserver((_m, obs) => { if (apply()) obs.disconnect(); }).observe(document, { childList: true });
  }, { safe: size.safe, signedIn });
  await page.goto(url);
  await page.locator(ready).first().waitFor({ state: 'visible' });
  await page.evaluate(() => (document as Document & { fonts?: FontFaceSet }).fonts?.ready);
  await page.evaluate(() => new Promise<void>((resolve) => {
    const sig = () => Array.from(document.querySelectorAll('body *')).slice(0, 1500).map((e) => { const r = e.getBoundingClientRect(); return `${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.width)},${Math.round(r.height)}`; }).join('|');
    let last = ''; let stable = 0; const t0 = performance.now();
    const tick = () => { const now = sig(); stable = now === last ? stable + 1 : 0; last = now; if (stable >= 12 || performance.now() - t0 > 6000) resolve(); else requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
    setTimeout(resolve, 6500);
  }));
}

async function tinyText(page: Page, root: string, skip = '') {
  return page.evaluate(({ rootSel, skipSel }) => {
    const out: string[] = [];
    for (const el of Array.from(document.querySelector(rootSel)?.querySelectorAll('*') ?? [])) {
      if (el.children.length > 0 || !(el.textContent ?? '').trim()) continue;
      if (el.closest('[aria-live], [role="status"], [role="alert"]')) continue; // screen-reader announcements
      if (skipSel && el.closest(skipSel)) continue;
      const b = el.getBoundingClientRect();
      if (b.width <= 2 || b.height <= 2) continue;
      const fs = parseFloat(getComputedStyle(el).fontSize);
      if (fs < 11) out.push(`${el.tagName.toLowerCase()}.${String((el as HTMLElement).className).split(' ')[0]} ${fs}px "${(el.textContent ?? '').trim().slice(0, 20)}"`);
    }
    return out;
  }, { rootSel: root, skipSel: skip });
}

/** Visible text that is cut: wider or taller than its own box (ellipsis or overflow clipping). */
async function truncated(page: Page, selector: string) {
  return page.evaluate((sel) => {
    const out: string[] = [];
    for (const el of Array.from(document.querySelectorAll(sel))) {
      const b = el.getBoundingClientRect();
      if (b.width <= 2 || b.height <= 2) continue;
      const e = el as HTMLElement;
      if (e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1) out.push(`${el.tagName.toLowerCase()}.${String(e.className).split(' ')[0]} "${(el.textContent ?? '').trim().slice(0, 20)}" ${e.scrollWidth}x${e.scrollHeight} in ${e.clientWidth}x${e.clientHeight}`);
    }
    return out;
  }, selector);
}

/** Per matching control: the box, and the extent of the central 42 x 42 around it that hit-tests to the control. */
async function sweep(page: Page, selector: string) {
  return page.evaluate((sel) => {
    const out: string[] = [];
    for (const el of Array.from(document.querySelectorAll(sel))) {
      el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' }); // not 'smooth': a scroll animation would still be moving when the sweep reads
      const b = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      if (b.width === 0 || b.height === 0 || cs.visibility === 'hidden' || cs.display === 'none') continue;
      if (b.bottom < 0 || b.top > innerHeight || b.right < 0 || b.left > innerWidth) continue;
      const cx = b.left + b.width / 2, cy = b.top + b.height / 2;
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (let dx = -21; dx <= 21; dx += 1) for (let dy = -21; dy <= 21; dy += 1) {
        const x = cx + dx, y = cy + dy;
        if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) continue;
        const hit = document.elementFromPoint(x, y);
        if (hit && el.contains(hit)) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
      }
      const spanW = x1 >= x0 ? x1 - x0 : 0, spanH = y1 >= y0 ? y1 - y0 : 0;
      if (spanW < 41 || spanH < 41) out.push(`${el.tagName.toLowerCase()}.${String((el as HTMLElement).className).split(' ')[0]} "${(el.textContent || (el as HTMLInputElement).type || '').trim().slice(0, 16)}" ${Math.round(b.width)}x${Math.round(b.height)}, hit area ${Math.round(spanW)}x${Math.round(spanH)}`);
    }
    return out;
  }, selector);
}

for (const size of SIZES) {
  test.describe(`tiny text and targets at ${size.w}x${size.h}`, () => {
    test('Settings: labels are 11px or more, fields and buttons have a 44pt hit area', async ({ page }) => {
      await open(page, size, '/settings', '.rh-settings-input', true);
      expect(await tinyText(page, 'body')).toEqual([]);
      // At rest (no scrolling), the first row of cards, Update password included, is fully on screen.
      const update = await page.getByRole('button', { name: /update password/i }).boundingBox();
      expect(update, 'Update password renders').not.toBeNull();
      expect(update!.y + update!.height, 'Update password is on screen without scrolling').toBeLessThanOrEqual(size.h);
      expect(await sweep(page, '.rh-settings-input,.rh-settings-page .rh-btn, .rh-settings-scroll .rh-btn')).toEqual([]);
    });

    test('How to Play: nothing under 11px', async ({ page }) => {
      await open(page, size, '/learn/how-to-play', '.learn-academy__path-node');
      expect(await tinyText(page, 'body')).toEqual([]);
      // Bigger text must not turn into ellipsis or clipped lines: the step names, the rhythm cards and the takeaway.
      expect(await truncated(page, '.learn-academy__path-name, .learn-academy__rhythm-title, .learn-academy__rhythm-desc, .learn-academy__takeaway-label, .learn-academy__section-label, .learn-academy__beats li')).toEqual([]);
    });

    test('How to Play steps 2 to 4 (turn flow, scoring, doubles): nothing under 11px, nothing cut', async ({ page }) => {
      await open(page, size, '/learn/how-to-play', '.learn-academy__path-node');
      const steps = [
        { node: 1, visual: '.learn-academy__pipe-card', cut: '.learn-academy__pipe-card-title, .learn-academy__pipe-card-desc' },
        { node: 2, visual: '.learn-academy__scoring-end', cut: '.learn-academy__scoring-end-label' },
        { node: 3, visual: '.learn-academy__doubles-stage', cut: '.learn-academy__doubles-stage-title' },
      ];
      for (const step of steps) {
        await page.locator('.learn-academy__path-node').nth(step.node).click();
        await page.locator(step.visual).first().waitFor({ state: 'visible' });
        await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations !== Infinity).map((a) => a.finished.catch(() => undefined))));
        if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/how-to-play-step${step.node + 1}-${size.w}x${size.h}.png` });
        expect.soft(await tinyText(page, 'body'), `step ${step.node + 1}`).toEqual([]);
        expect.soft(await truncated(page, step.cut), `step ${step.node + 1} copy cut`).toEqual([]);
      }
    });

    test('Social feed: nothing under 11px outside the Highlights tiles', async ({ page }) => {
      await open(page, size, '/social', '.rh-sb-eyebrow');
      expect(await tinyText(page, 'body', '.rh-sf-highlights-grid')).toEqual([]);
    });

    test('multiplayer result card with its series strip: nothing under 11px, buttons have a 44pt hit area', async ({ page }) => {
      await open(page, size, '/e2e/harness/mp-result.html?series=2-1', '.dfd__btn');
      expect(await tinyText(page, 'body')).toEqual([]);
      expect(await truncated(page, '.dfd__eyebrow, .dfd__stat dt, .dfd__tag, .rh-go-rating > span, .rh-series .rh-stat__label')).toEqual([]);
      expect(await sweep(page, '.dfd__btn')).toEqual([]);
    });

    test('in-match: the Open chip label is 11px or more', async ({ page }) => {
      await open(page, size, '/e2e/harness/live-match-rail.html?turn=me', '.open-ends-pill__label');
      expect(await tinyText(page, '.open-ends-pill')).toEqual([]);
    });
  });
}

/**
 * Hit area added for one control must never be taken from its neighbour. For each control, nine points spread over its own box (20%, 50%, 80%: clear of rounded corners)
 * must hit-test to the control itself. The emote button's old 44px slop did not: it reached 8px past a 28px pill with only 2px between it and
 * the zoom and mute buttons, so on desktop, tablets and portrait it covered part of them.
 */
async function ownBoxStolen(page: Page, selector: string) {
  return page.evaluate((sel) => {
    const out: string[] = [];
    for (const el of Array.from(document.querySelectorAll(sel))) {
      const b = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      if (b.width === 0 || b.height === 0 || cs.visibility === 'hidden' || cs.display === 'none') continue;
      let stolen = 0;
      for (const fx of [0.2, 0.5, 0.8]) for (const fy of [0.2, 0.5, 0.8]) {
        const x = b.left + b.width * fx, y = b.top + b.height * fy;
        if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) continue;
        const hit = document.elementFromPoint(x, y);
        if (!(hit && el.contains(hit))) stolen += 1;
      }
      if (stolen) out.push(`${el.tagName.toLowerCase()}.${String((el as HTMLElement).className).split(' ')[0]} "${(el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 16)}" ${Math.round(b.width)}x${Math.round(b.height)}: ${stolen} of 9 points are covered by something else`);
    }
    return out;
  }, selector);
}

const LAYOUTS = [
  { name: 'desktop 1280x800', w: 1280, h: 800, native: false },
  { name: 'tablet portrait 820x1180', w: 820, h: 1180, native: false },
  { name: 'app landscape 844x390', w: 844, h: 390, native: true },
] as const;

for (const layout of LAYOUTS) {
  test(`board controls keep their whole hit area next to the emote button, ${layout.name}`, async ({ page }) => {
    await page.setViewportSize({ width: layout.w, height: layout.h });
    await page.addInitScript((native) => {
      try { window.localStorage.setItem('hasSeenWelcome', '1'); } catch { /* storage blocked */ }
      if (native) {
        const apply = () => { const r = document.documentElement; if (!r) return false; r.classList.add('rh-native'); return true; };
        if (!apply()) new MutationObserver((_m, obs) => { if (apply()) obs.disconnect(); }).observe(document, { childList: true });
      }
    }, layout.native);
    await page.goto('/e2e/harness/live-match-rail.html?turn=me');
    await page.locator('.rr-pill').first().waitFor({ state: 'visible' });
    await page.evaluate(() => (document as Document & { fonts?: FontFaceSet }).fonts?.ready);
    await page.mouse.move(1, 1);
    expect(await ownBoxStolen(page, '.rr-pill, .wl-control-btn, .rh-board-control-btn')).toEqual([]);
  });
}

test('result card buttons do not overlap each other (app shell, 844x390)', async ({ page }) => {
  await open(page, SIZES[1], '/e2e/harness/mp-result.html?series=2-1', '.dfd__btn');
  expect(await ownBoxStolen(page, '.dfd__btn')).toEqual([]);
});
