/**
 * Large iPhone landscape (iPhone Pro Max class: 956x440 and 932x430 logical points), installed-app shell (`rh-native`).
 *
 * The short-landscape policy used to stop at 430px tall, so the 440px-tall Pro Max screen fell outside it and rendered the
 * wide web layout inside the app: a clipped header logo, dark gutters from a max-width shell, Solo cards cutting words,
 * How to Play tiles stacked on top of their labels, and Home running under the bottom tab bar. These assertions fail if the
 * policy and the app shell drift apart again.
 */
import { expect, test, type Page } from '@playwright/test';

const SIZES = [{ w: 956, h: 440 }, { w: 932, h: 430 }] as const;
const INSET = { left: 62, right: 62, bottom: 21 };

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    try { window.localStorage.setItem('hasSeenWelcome', '1'); } catch { /* storage blocked */ }
  });
});

async function open(page: Page, size: { w: number; h: number }, route: string, ready = '.rh-presentation-content') {
  await page.setViewportSize({ width: size.w, height: size.h });
  await page.goto(route);
  // Wait for the screen itself: on a cold CI runner the bundle renders after the load event.
  await page.locator(ready).first().waitFor({ state: 'visible' });
  // The native class is set after navigation, as main.tsx does inside Capacitor.
  await page.evaluate(() => document.documentElement.classList.add('rh-native'));
  await page.addStyleTag({ content: `:root{--rh-safe-left:${INSET.left}px;--rh-safe-right:${INSET.right}px;--rh-safe-bottom:${INSET.bottom}px}` });
  await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations !== Infinity).map((a) => a.finished.catch(() => undefined))));
}

for (const size of SIZES) {
  test.describe(`${size.w}x${size.h} native`, () => {
    test('How to Play: no text or icon boxes overlap inside the lesson card', async ({ page }) => {
      await open(page, size, '/learn/how-to-play');
      await page.locator('.learn-academy__module-card').waitFor({ state: 'visible' });
      const overlaps = await page.evaluate(() => {
        const card = document.querySelector('.learn-academy__module-card')!;
        const items: { el: Element; r: DOMRect; label: string }[] = [];
        for (const e of Array.from(card.querySelectorAll('*'))) {
          const s = getComputedStyle(e);
          const r = e.getBoundingClientRect();
          if (s.display === 'none' || s.visibility === 'hidden' || r.width < 2 || r.height < 2) continue;
          const own = Array.from(e.childNodes).some((n) => n.nodeType === 3 && (n.textContent ?? '').trim());
          if (!own && e.tagName.toLowerCase() !== 'svg') continue;
          items.push({ el: e, r, label: `${e.tagName.toLowerCase()}.${(e.getAttribute('class') ?? '').split(' ')[0]}` });
        }
        const out: string[] = [];
        for (let i = 0; i < items.length; i += 1) for (let j = i + 1; j < items.length; j += 1) {
          const a = items[i]!; const b = items[j]!;
          if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
          const w = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
          const h = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
          if (w > 3 && h > 3) out.push(`${a.label} x ${b.label}`);
        }
        return out;
      });
      expect(overlaps).toEqual([]);
    });

    test('header logo sits fully inside the viewport and its bar', async ({ page }) => {
      for (const route of ['/', '/solo', '/learn', '/settings']) {
        await open(page, size, route, '.rh-global-nav .rh-nav-brand img');
        if (route === '/settings') {
          // Off Home the phone's bar shows only the Home control.
          await expect(page.locator('.rh-global-nav .rh-nav-home')).toBeInViewport({ ratio: 1 });
          await expect(page.locator('.rh-global-nav .rh-nav-brand img')).toBeHidden();
          continue;
        }
        if (route === '/solo' || route === '/learn') {
          await expect(page.locator('.rh-mode-home')).toBeInViewport();
          await expect(page.locator('.rh-global-nav')).toBeHidden();
          continue;
        }
        const g = await page.evaluate(() => {
          const logo = document.querySelector('.rh-global-nav .rh-nav-brand img')!.getBoundingClientRect();
          const nav = document.querySelector('.rh-global-nav')!.getBoundingClientRect();
          return { top: logo.top, bottom: logo.bottom, navTop: nav.top, navBottom: nav.bottom, vh: innerHeight };
        });
        expect(g.top, `${route} logo top`).toBeGreaterThanOrEqual(Math.max(0, g.navTop));
        expect(g.bottom, `${route} logo in viewport`).toBeLessThanOrEqual(g.vh);
      }
    });

    test('content is not narrowed to a centred max-width column', async ({ page }) => {
      for (const route of ['/', '/solo', '/learn/how-to-play']) {
        await open(page, size, route);
        const w = await page.evaluate(() => {
          const el = document.querySelector('.rh-presentation-content') as HTMLElement;
          const r = el.getBoundingClientRect();
          return { width: r.width, vw: innerWidth };
        });
        expect(w.width, `${route} content width`).toBeGreaterThanOrEqual(w.vw - INSET.left - INSET.right - 8);
      }
    });

    test('Solo mode cards do not cut their text', async ({ page }) => {
      await open(page, size, '/solo');
      await page.locator('.sp-solo-mode-card').first().waitFor({ state: 'visible' });
      const clipped = await page.evaluate(() => Array.from(document.querySelectorAll('.sp-solo-mode-card *')).filter((e) => {
        const s = getComputedStyle(e);
        const clips = /(hidden|clip)/.test(s.overflowX) || /(hidden|clip)/.test(s.overflowY);
        // The VoiceOver-only copy is a 1px clipped box on purpose; only text a player can see counts.
        return e.getBoundingClientRect().width > 2 && e.getBoundingClientRect().height > 2 && (e.textContent ?? '').trim() && clips && (e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1);
      }).map((e) => `${e.className}:${(e.textContent ?? '').trim().slice(0, 20)}`));
      expect(clipped).toEqual([]);
    });

    test('Home: the last control scrolls fully above the bottom tab bar', async ({ page }) => {
      await open(page, size, '/');
      await page.locator('.today-home .home-main').waitFor({ state: 'visible' });
      const last = page.locator('.today-home .home-main :is(a, button):visible').last();
      await last.scrollIntoViewIfNeeded();
      // Whatever sits on top of the last control (a tab bar, a mode strip) must be the control itself.
      const covered = await last.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const hit = document.elementFromPoint(r.left + r.width / 2, Math.min(r.bottom - 2, innerHeight - 1));
        return { bottom: r.bottom, vh: innerHeight, ok: !!hit && (el === hit || el.contains(hit)) };
      });
      expect(covered.bottom, 'last control inside the viewport').toBeLessThanOrEqual(covered.vh);
      expect(covered.ok, 'last control is not covered by other chrome').toBe(true);
    });
  });
}

// Plain web (no `rh-native`) at 956x440: the short-landscape band now reaches 440px, so the screens that pair a
// short-landscape rule with a "taller than short" complement must not both apply, or neither.
test.describe('956x440 plain web (no installed-app shell)', () => {
  const size = { w: 956, h: 440 };
  async function openWeb(page: Page, route: string) {
    await page.setViewportSize({ width: size.w, height: size.h });
    await page.goto(route);
  }

  test('Solo cards: text boxes do not overlap or get cut', async ({ page }) => {
    await openWeb(page, '/solo');
    await page.locator('.sp-solo-mode-card').first().waitFor({ state: 'visible' });
    const bad = await page.evaluate(() => {
      const out: string[] = [];
      for (const card of Array.from(document.querySelectorAll('.sp-solo-mode-card'))) {
        const texts = Array.from(card.querySelectorAll('*')).filter((e) => {
          const r = e.getBoundingClientRect();
          return r.width > 2 && r.height > 2 && getComputedStyle(e).visibility !== 'hidden' && Array.from(e.childNodes).some((n) => n.nodeType === 3 && (n.textContent ?? '').trim());
        });
        for (let i = 0; i < texts.length; i += 1) for (let j = i + 1; j < texts.length; j += 1) {
          const a = texts[i]!.getBoundingClientRect(); const b = texts[j]!.getBoundingClientRect();
          if (texts[i]!.contains(texts[j]!) || texts[j]!.contains(texts[i]!)) continue;
          if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 3 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 3) out.push(`${texts[i]!.className} x ${texts[j]!.className}`);
        }
        for (const e of texts) if (e.scrollWidth > e.clientWidth + 1 && /(hidden|clip)/.test(getComputedStyle(e).overflowX)) out.push(`cut:${e.className}`);
      }
      return out;
    });
    expect(bad).toEqual([]);
  });

  test('private lobby: Waiting for opponent and Leave Room stay on screen', async ({ page }) => {
    await openWeb(page, '/e2e/harness/private-lobby.html?seat=host&players=1');
    const waiting = page.getByRole('button', { name: /Waiting for opponent/i });
    const leave = page.getByRole('button', { name: /Leave Room/i });
    await waiting.waitFor({ state: 'visible' });
    for (const [label, control] of [['Waiting for opponent', waiting], ['Leave Room', leave]] as const) {
      const box = await control.boundingBox();
      expect(box, label).not.toBeNull();
      expect(box!.y, `${label} top`).toBeGreaterThanOrEqual(0);
      expect(box!.y + box!.height, `${label} bottom`).toBeLessThanOrEqual(size.h);
      expect(box!.x + box!.width, `${label} right`).toBeLessThanOrEqual(size.w);
    }
  });

  test('tournament hub: controls stay inside the viewport and off the status text', async ({ page }) => {
    test.skip(process.env.VITE_ENABLE_TOURNAMENTS !== 'true', 'live tournaments are switched off in this build');
    const { installMobileFixture } = await import('./fixtures/mobile/loader');
    const setup = await installMobileFixture(page, 'tournament/open');
    await openWeb(page, setup.fixture.route);
    await page.locator('.th-event').first().waitFor({ state: 'visible' });
    const g = await page.evaluate(() => ({
      hOverflow: document.documentElement.scrollWidth - innerWidth,
      overlaps: Array.from(document.querySelectorAll('.th-event')).flatMap((card) => {
        const status = card.querySelector('.th-event__status')?.getBoundingClientRect();
        if (!status) return [];
        return Array.from(card.querySelectorAll('button')).filter((b) => { const r = b.getBoundingClientRect(); return r.left < status.right && r.right > status.left && r.top < status.bottom && r.bottom > status.top; }).map((b) => b.textContent ?? '');
      }),
    }));
    expect(g.hOverflow).toBeLessThanOrEqual(0);
    expect(g.overlaps).toEqual([]);
  });
});
