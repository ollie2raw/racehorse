/**
 * Polish batch 5 (docs/POLISH_AUDIT_2026-12.md, P2-3 and P2-4): two screens that did not say who is who.
 *
 *  - Private lobby, you are the joining guest: both seats read "Guest" with no marker for which one is you, and the disabled
 *    "Waiting for host..." footer button was painted as the blue, glowing primary button, so it looked pressable.
 *  - Game over after the opponent left the room: their row was relabelled "Player 2" (the roster no longer has them) and the
 *    only explanation, "Your opponent has left the room.", was 12px at half-grey.
 *
 * Both are read from the real components in the e2e harnesses (no server), in the installed-app shell at the three iPhone
 * landscape sizes. Measures boxes, computed styles and hit-testing, not pixels.
 */
import { expect, test, type Page } from '@playwright/test';

const SIZES = [
  { w: 667, h: 375, safe: 0 },
  { w: 844, h: 390, safe: 47 },
  { w: 932, h: 430, safe: 59 },
] as const;

async function open(page: Page, size: (typeof SIZES)[number], url: string, ready: string) {
  await page.setViewportSize({ width: size.w, height: size.h });
  await page.addInitScript((safe) => {
    try { window.localStorage.setItem('hasSeenWelcome', '1'); } catch { /* storage blocked */ }
    const apply = () => {
      const root = document.documentElement;
      if (!root) return false;
      root.classList.add('rh-native');
      root.style.setProperty('--rh-safe-left', `${safe}px`);
      root.style.setProperty('--rh-safe-right', `${safe}px`);
      return true;
    };
    if (!apply()) new MutationObserver((_m, obs) => { if (apply()) obs.disconnect(); }).observe(document, { childList: true });
  }, size.safe);
  await page.goto(url);
  await page.locator(ready).first().waitFor({ state: 'visible' });
  await page.evaluate(() => (document as Document & { fonts?: FontFaceSet }).fonts?.ready);
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
}

/** Visible text leaves smaller than 11px under `root`. */
async function tinyText(page: Page, root: string) {
  return page.evaluate((rootSel) => {
    const out: string[] = [];
    for (const el of Array.from(document.querySelector(rootSel)?.querySelectorAll('*') ?? [])) {
      if (el.children.length > 0 || !(el.textContent ?? '').trim()) continue;
      const b = el.getBoundingClientRect();
      if (b.width <= 2 || b.height <= 2) continue;
      const fs = parseFloat(getComputedStyle(el).fontSize);
      if (fs < 11) out.push(`${el.tagName.toLowerCase()}.${String((el as HTMLElement).className).split(' ')[0]} ${fs}px "${(el.textContent ?? '').trim().slice(0, 20)}"`);
    }
    return out;
  }, root);
}

/** Height (px) of the run of points down the control's centre line that hit-test to the control itself, scanning 40px beyond each edge. */
async function hitHeight(page: Page, selector: string) {
  return page.evaluate((sel) => {
    const el = document.querySelector(sel)!;
    el.scrollIntoView({ block: 'center', inline: 'center' });
    const b = el.getBoundingClientRect();
    const cx = b.left + b.width / 2;
    let y0 = Infinity, y1 = -Infinity;
    for (let y = Math.max(0, b.top - 40); y <= Math.min(innerHeight - 1, b.bottom + 40); y += 0.5) {
      const hit = document.elementFromPoint(cx, y);
      if (hit && el.contains(hit)) { y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    }
    return { w: Math.round(b.width), h: Math.round(b.height), hit: y1 >= y0 ? y1 - y0 : 0 };
  }, selector);
}

for (const size of SIZES) {
  test.describe(`private lobby (guest seat) at ${size.w}x${size.h}`, () => {
    test('one seat is marked "You": the guest card when you joined, the host card when you host', async ({ page }) => {
      await open(page, size, '/e2e/harness/private-lobby.html?seat=guest&names=same', '.pml-matchup');
      const guestMarks = await page.locator('.pml-duel-you').evaluateAll((els) => els.map((e) => ({ text: (e.textContent ?? '').trim(), inGuestCard: !!e.closest('.pml-duel-card--guest'), inHostCard: !!e.closest('.pml-duel-card--host') })));
      expect(guestMarks, 'exactly one "You" marker, in the guest card').toEqual([{ text: 'You', inGuestCard: true, inHostCard: false }]);

      await page.goto('/e2e/harness/private-lobby.html?seat=host&names=same');
      await page.locator('.pml-matchup').waitFor({ state: 'visible' });
      const hostMarks = await page.locator('.pml-duel-you').evaluateAll((els) => els.map((e) => ({ text: (e.textContent ?? '').trim(), inHostCard: !!e.closest('.pml-duel-card--host'), inGuestCard: !!e.closest('.pml-duel-card--guest') })));
      expect(hostMarks, 'exactly one "You" marker, in the host card').toEqual([{ text: 'You', inHostCard: true, inGuestCard: false }]);
    });

    for (const name of ['Guest', 'Guest 4821', 'abcdefghij0123456789']) {
      test(`the marker sits on the name line (no extra row) and inside the card horizontally, name "${name}"`, async ({ page }) => {
        await open(page, size, `/e2e/harness/private-lobby.html?seat=guest&names=same&you=${encodeURIComponent(name)}`, '.pml-matchup');
        const r = await page.evaluate(() => {
          const box = (sel: string) => { const b = document.querySelector(sel)?.getBoundingClientRect(); return b ? [b.left, b.top, b.right, b.bottom] : null; };
          return { you: box('.pml-duel-card--guest .pml-duel-you'), name: box('.pml-duel-card--guest .pml-duel-name-text'), card: box('.pml-duel-card--guest'), vh: innerHeight };
        });
        expect(r.you && r.name && r.card, 'marker, name and card render').toBeTruthy();
        const [yl, yt, yr, yb] = r.you!; const [, nt, , nb] = r.name!; const [cl, , cr] = r.card!;
        expect(yl).toBeGreaterThanOrEqual(cl - 0.5);
        expect(yr).toBeLessThanOrEqual(cr + 0.5);
        // Same line as the name: its centre is within the name's own height, so the card grows by nothing.
        expect((yt + yb) / 2).toBeGreaterThanOrEqual(nt - 1);
        expect((yt + yb) / 2).toBeLessThanOrEqual(nb + 1);
      });
    }

    test('"Waiting for host..." is a muted, matte, disabled control, not the blue primary button', async ({ page }) => {
      await open(page, size, '/e2e/harness/private-lobby.html?seat=guest&names=same', '.pml-start-btn');
      const btn = page.getByRole('button', { name: /waiting for host/i });
      await expect(btn).toBeDisabled();
      const s = await btn.evaluate((el) => { const cs = getComputedStyle(el); return { image: cs.backgroundImage, shadow: cs.boxShadow, bg: cs.backgroundColor, border: cs.borderTopColor }; });
      expect(s.image, 'matte: no gradient fill').toBe('none');
      expect(s.shadow, 'no blue glow').toBe('none');
      // Not a saturated blue: the red channel is within reach of the blue channel's weight (a primary is rgb(37,99,235)-ish).
      const [r, , b] =(s.bg.match(/[\d.]+/g) ?? []).map(Number);
      expect(b - r, `fill ${s.bg} is not the primary blue`).toBeLessThan(60);
    });

    test('lobby labels are at least 11px and Leave Room has a 44pt hit area', async ({ page }) => {
      await open(page, size, '/e2e/harness/private-lobby.html?seat=guest&names=same', '.pml-invite-leave-room');
      expect(await tinyText(page, '.pml-root')).toEqual([]);
      const e = await hitHeight(page, '.pml-invite-leave-room');
      expect(e.w, 'Leave Room width').toBeGreaterThanOrEqual(44);
      expect(e.hit, `Leave Room (${e.w}x${e.h}) hit height`).toBeGreaterThanOrEqual(43.5);
      // ...and it must not eat the Start / Waiting button above it: that stays a full 44 tall target.
      await page.goto('/e2e/harness/private-lobby.html?seat=host&names=same');
      await page.locator('.pml-start-btn').waitFor({ state: 'visible' });
      const start = await hitHeight(page, '.pml-start-btn');
      expect(start.hit, 'the footer button keeps its own 44px').toBeGreaterThanOrEqual(43.5);
    });
  });

  test.describe(`game over, opponent left, at ${size.w}x${size.h}`, () => {
    test('names the opponent (not "Player 2") and says they left in readable text', async ({ page }) => {
      await open(page, size, '/e2e/harness/mp-result.html?left=1', '.rh-go-waiting');
      const rows = await page.locator('.dfd').first().innerText();
      expect(rows).not.toMatch(/Player \d/);
      expect(rows).toContain('@rival_one');
      const note = await page.locator('.rh-go-waiting').evaluate((el) => {
        const cs = getComputedStyle(el); const b = el.getBoundingClientRect(); const card = el.closest('.dfd')!.getBoundingClientRect();
        const alpha = Number((cs.color.match(/[\d.]+/g) ?? [])[3] ?? 1);
        return { fs: parseFloat(cs.fontSize), alpha, inCard: b.top >= card.top && b.bottom <= card.bottom + 0.5 && b.right <= card.right + 0.5, vh: innerHeight, bottom: b.bottom, text: (el.textContent ?? '').trim() };
      });
      expect(note.text).toBe('Your opponent has left the room.');
      expect(note.fs, 'size').toBeGreaterThanOrEqual(13);
      expect(note.alpha, 'colour opacity').toBeGreaterThanOrEqual(0.7);
      expect(note.inCard, 'inside the card').toBe(true);
      expect(note.bottom, 'on screen').toBeLessThanOrEqual(note.vh);
    });
  });
}

// Hosting a private room, the panel holds the code, the invite button, the match summary and Start. Nothing may print over anything else.
for (const size of [{ w: 667, h: 375 }, { w: 844, h: 390 }, { w: 852, h: 393 }, { w: 874, h: 402 }, { w: 932, h: 430 }, { w: 956, h: 440 }]) {
  for (const players of ['', '&players=1']) {
    test(`hosting a private room, the invite button is clear of the summary and Start at ${size.w}x${size.h}${players ? ', waiting' : ''}`, async ({ page }) => {
      await open(page, { ...size, safe: 0 } as (typeof SIZES)[number], `/e2e/harness/private-lobby.html?seat=host${players}`, '.pml-invite-action');
      // Phones with a home indicator lose this much height at the bottom; the one with a home button loses none.
      if (size.h > 375) await page.evaluate(() => document.documentElement.style.setProperty('--rh-safe-bottom', '21px'));
      const clashes = await page.evaluate(() => {
        const invite = document.querySelector('.pml-invite-action')!.getBoundingClientRect();
        return Array.from(document.querySelectorAll('.pml-panel-body .fritz-section-label, .pml-panel-body .fritz-summary-strip, .pml-start-btn, .pml-roomcode-cell'))
          .filter((el) => {
            const b = el.getBoundingClientRect();
            return b.height > 0 && b.width > 0 && b.top < invite.bottom + 4 && b.bottom > invite.top - 4;
          })
          .map((el) => (el.textContent ?? '').trim().slice(0, 30));
      });
      expect(clashes).toEqual([]);
    });
  }
}
