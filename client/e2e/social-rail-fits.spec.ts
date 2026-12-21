/**
 * Polish batch 5, P2-7 (docs/POLISH_AUDIT_2026-12.md): the Social screen's right-hand column ("Online Now", "Trending Players",
 * "Recent Highlights") was cut off at the bottom at 667x375 and 844x390: the Highlights card started near the bottom and only its
 * icons showed, with the names, values and labels below the fold and no cue that the column scrolls.
 *
 * The column is a scroll region by design (it holds up to four cards), so the rules are:
 *  - signed out (the empty cards): all three cards, Highlights included, are fully visible at rest, with every label readable (>= 11px);
 *  - signed in: the column still reaches its end (the last card ends inside the screen) and its Highlights tiles are never clipped
 *    horizontally.
 * Measured on the real screen in the installed-app shell (iOS flag, `rh-native`) at the three iPhone landscape sizes.
 */
import { expect, test, type Page } from '@playwright/test';

const SIZES = [
  { w: 667, h: 375, safe: 0 },
  { w: 844, h: 390, safe: 47 },
  { w: 932, h: 430, safe: 59 },
] as const;

async function open(page: Page, size: (typeof SIZES)[number], signedIn: boolean) {
  await page.setViewportSize({ width: size.w, height: size.h });
  await page.addInitScript(({ safe, signedIn }) => {
    try {
      window.localStorage.setItem('hasSeenWelcome', '1');
      if (signedIn) {
        window.localStorage.setItem('racehorse_e2e_user_id', 'social-rail-user');
        window.localStorage.setItem('racehorse_e2e_bearer', 'e2e-daily-fritz');
        window.localStorage.setItem('racehorse_mobile_visual_identity_v1', JSON.stringify({ userId: 'social-rail-user', username: 'racehorse_qa', rating: 1428, friends: [] }));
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
  await page.goto('/social');
  await page.locator('.social-right-rail .rh-sf-highlights-grid').waitFor({ state: 'attached' });
  await page.evaluate(() => (document as Document & { fonts?: FontFaceSet }).fonts?.ready);
  // Layout settled: the rail's cards have not moved for ~12 frames (data swaps and entrance animations done).
  await page.evaluate(() => new Promise<void>((resolve) => {
    const sig = () => Array.from(document.querySelectorAll('.social-right-rail, .social-right-rail *')).map((e) => { const r = e.getBoundingClientRect(); return `${Math.round(r.top)},${Math.round(r.height)}`; }).join('|');
    let last = ''; let stable = 0; const t0 = performance.now();
    const tick = () => { const now = sig(); stable = now === last ? stable + 1 : 0; last = now; if (stable >= 12 || performance.now() - t0 > 6000) resolve(); else requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
    setTimeout(resolve, 6500);
  }));
}

/** The Highlights card against the rail's visible window, plus every tile's text against its own tile. */
async function readHighlights(page: Page) {
  return page.evaluate(() => {
    const rail = document.querySelector('.social-right-rail') as HTMLElement;
    const rb = rail.getBoundingClientRect();
    const card = document.querySelector('.social-right-rail .rh-sf-highlights-grid')!.closest('.social-right-rail > *')!.getBoundingClientRect();
    const tiles = Array.from(document.querySelectorAll('.rh-sf-highlights-grid article')).map((a) => {
      const ab = a.getBoundingClientRect();
      const texts = Array.from(a.querySelectorAll('strong, p, small')).map((t) => {
        const b = t.getBoundingClientRect();
        return { text: (t.textContent ?? '').trim(), fs: parseFloat(getComputedStyle(t).fontSize), inTile: b.left >= ab.left - 0.5 && b.right <= ab.right + 0.5 && b.top >= ab.top - 0.5 && b.bottom <= ab.bottom + 0.5, sw: (t as HTMLElement).scrollWidth, cw: (t as HTMLElement).clientWidth };
      });
      return texts;
    });
    const last = (rail.lastElementChild as HTMLElement).getBoundingClientRect();
    return { rail: { top: rb.top, bottom: rb.bottom, canScroll: rail.scrollHeight > rail.clientHeight + 1 }, card: { top: card.top, bottom: card.bottom }, tiles, last: { bottom: last.bottom }, vh: innerHeight };
  });
}

for (const size of SIZES) {
  test.describe(`social right column at ${size.w}x${size.h}`, () => {
    test('signed out: Online Now, Trending Players and Recent Highlights are all fully visible at rest', async ({ page }) => {
      await open(page, size, false);
      const r = await readHighlights(page);
      expect(r.card.top, 'Highlights card top is inside the column').toBeGreaterThanOrEqual(r.rail.top - 0.5);
      expect(r.card.bottom, `Highlights card bottom (${Math.round(r.card.bottom)}) is inside the column (${Math.round(r.rail.bottom)})`).toBeLessThanOrEqual(r.rail.bottom + 0.5);
      for (const tile of r.tiles) {
        for (const t of tile) {
          expect(t.inTile, `"${t.text}" inside its tile`).toBe(true);
          expect(t.sw, `"${t.text}" is not truncated`).toBeLessThanOrEqual(t.cw + 1);
          expect(t.fs, `"${t.text}" font size`).toBeGreaterThanOrEqual(11);
        }
      }
    });

    test('signed in: the column is a scroll region, every card can be brought fully into view, and the cut card is the cue', async ({ page }) => {
      await open(page, size, true);
      const rest = await page.evaluate(() => {
        const rail = document.querySelector('.social-right-rail') as HTMLElement;
        const rb = rail.getBoundingClientRect();
        const straddling = [...rail.children].filter((c) => { const b = c.getBoundingClientRect(); return b.top < rb.bottom - 1 && b.bottom > rb.bottom + 1; }).length;
        return { scrolls: rail.scrollHeight > rail.clientHeight + 1, straddling, overflowY: getComputedStyle(rail).overflowY };
      });
      expect(rest.overflowY, 'the column scrolls vertically').toMatch(/auto|scroll/);
      // Signed in, the cards outgrow the column: it must scroll, and at rest a card is cut by the column's bottom edge (the visible peek that says "more below").
      expect(rest.scrolls, 'content is taller than the column').toBe(true);
      expect(rest.straddling, 'a card straddles the bottom edge at rest').toBeGreaterThanOrEqual(1);
      // Reachable: scrolling each card to the top of the column brings it fully inside the column's window (instant: the rail has smooth scrolling).
      const unreachable = await page.evaluate(() => {
        const rail = document.querySelector('.social-right-rail') as HTMLElement;
        const out: string[] = [];
        for (const c of Array.from(rail.children) as HTMLElement[]) {
          rail.scrollTo({ top: c.offsetTop - rail.offsetTop, behavior: 'instant' });
          const rb = rail.getBoundingClientRect(); const b = c.getBoundingClientRect();
          if (b.height <= rail.clientHeight && (b.top < rb.top - 0.5 || b.bottom > rb.bottom + 0.5)) out.push(`${String(c.className).split(' ').pop()} ${Math.round(b.top)}-${Math.round(b.bottom)} not inside ${Math.round(rb.top)}-${Math.round(rb.bottom)}`);
        }
        return out;
      });
      expect(unreachable).toEqual([]);
      await page.evaluate(() => { const rail = document.querySelector('.social-right-rail') as HTMLElement; rail.scrollTo({ top: rail.scrollHeight, behavior: 'instant' }); });
      const r = await readHighlights(page);
      expect(r.last.bottom, 'last card ends inside the column at the end of the scroll').toBeLessThanOrEqual(r.rail.bottom + 0.5);
      for (const tile of r.tiles) for (const t of tile) expect(t.sw, `"${t.text}" is not truncated`).toBeLessThanOrEqual(t.cw + 1);
    });

    test('a very long handle stays inside its tile and does not grow the card', async ({ page }) => {
      await open(page, size, false);
      const before = await readHighlights(page);
      const after = await page.evaluate(() => {
        for (const s of Array.from(document.querySelectorAll('.rh-sf-highlights-grid article small'))) s.textContent = 'a_very_long_player_handle_name_2026';
        const card = document.querySelector('.social-right-rail .rh-sf-highlights-grid')!.closest('.social-right-rail > *')!.getBoundingClientRect();
        const loose = Array.from(document.querySelectorAll('.rh-sf-highlights-grid article')).filter((a) => {
          const ab = a.getBoundingClientRect(); const sb = a.querySelector('small')!.getBoundingClientRect();
          return sb.right > ab.right + 0.5 || sb.left < ab.left - 0.5;
        }).length;
        return { height: card.height, loose };
      });
      expect(after.loose, 'handles that spill out of their tile').toBe(0);
      expect(after.height, 'card height').toBeLessThanOrEqual(before.card.bottom - before.card.top + 0.5);
    });
  });
}
