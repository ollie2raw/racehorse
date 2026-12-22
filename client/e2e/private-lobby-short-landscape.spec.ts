import { expect, test, type Locator, type Page } from '@playwright/test';

/**
 * Private lobby on short landscape phones. The footer used to stack a 44px button over a 28px "Leave Room" row, which the
 * viewport-locked panel clipped (Leave Room was cut off, the room code sat under the bottom nav). These checks measure boxes and
 * hit-testing, not pixels, so they hold in Chromium (CI) and WebKit (local only, see playwright.config.ts: CI installs Chromium).
 *
 * REWRITTEN 2026-12-21 (it was quarantined, expiry 2026-12-25). It used to reach the room screen through a live socket: open /multiplayer, wait
 * for the connection, tap Private, tap Create lobby, wait for the server's room. About 1 run in 40 on CI never got past "Connecting... 0 online":
 * the quarantine job's own evidence showed the Socket.IO handshake completing in 1.7 s and then nothing for the rest of the run, so the page
 * never left its connecting state. That has nothing to do with layout. This version mounts the real PrivateMatchLobbyScreen in its room phase
 * with the host alone ("Waiting for opponent") in the e2e harness (no server), in the installed-app shell and in the phone-browser layout
 * (`rh-web-phone`), and checks the same geometry plus a real tap on Leave Room.
 * Coverage that moved: the live create-lobby round trip at these sizes (hub tabs, the room:create ack, the room screen arriving) is no longer
 * exercised here; the create and join flows are still exercised by mobile-390.spec.ts and the multiplayer specs, at phone-portrait and desktop sizes.
 */
const SIZES = [
  { w: 844, h: 390 }, // iPhone 14 / 15
  { w: 932, h: 430 }, // iPhone 14 / 15 Pro Max
  { w: 667, h: 375 }, // iPhone SE / 8
  { w: 568, h: 320 }, // iPhone 5 / SE 1st gen
];

/** Whole control inside the viewport, at least 44 x 44, and not under another element at its centre and four inner points. */
async function expectFullyReachable(page: Page, control: Locator, label: string, minHeight = 44) {
  const box = await control.boundingBox();
  expect(box, `${label} has a box`).not.toBeNull();
  const viewport = page.viewportSize()!;
  expect(box!.height, `${label} height`).toBeGreaterThanOrEqual(minHeight);
  expect(box!.width, `${label} width`).toBeGreaterThanOrEqual(44);
  expect(box!.y, `${label} top edge on screen`).toBeGreaterThanOrEqual(0);
  expect(box!.y + box!.height, `${label} bottom edge on screen`).toBeLessThanOrEqual(viewport.height);
  expect(box!.x, `${label} left edge on screen`).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width, `${label} right edge on screen`).toBeLessThanOrEqual(viewport.width);
  const covered = await control.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return [[0.5, 0.5], [0.1, 0.2], [0.9, 0.2], [0.1, 0.8], [0.9, 0.8]].filter(([fx, fy]) => {
      const hit = document.elementFromPoint(r.left + r.width * fx, r.top + r.height * fy);
      // A disabled button takes no pointer events, so the hit lands on whatever holds it: accept its own parent, never a sibling overlay.
      const owner = (el as HTMLButtonElement).disabled ? el.parentElement! : el;
      return !(hit && owner.contains(hit));
    }).length;
  });
  expect(covered, `${label}: points of it that another element covers`).toBe(0);
}

// Same scope as the original spec: the phone-browser layout (touch, no installed-app shell). The installed app's own lobby footer (a 26px Leave Room chip
// with a 44px invisible tap area) is measured by lobby-and-game-over-clarity.spec.ts at the three iPhone landscape sizes.
const SHELLS = [{ name: 'phone browser', apply: () => ({ cls: 'rh-web-phone', safe: 0 }) }] as const;
// Leave Room's whole box, in the installed-app shell as well (a 44pt invisible tap area on a 26px chip) and for each seat: the host alone, the host
// with a guest, the guest. Found at 667 wide while fixing the "You" marker: the control's bottom edge sat under the panel's clip.
const LEAVE_SHELLS = [
  { name: 'phone browser', cls: 'rh-web-phone', safe: 0 },
  { name: 'installed app', cls: 'rh-native', safe: 47 },
] as const;
const LEAVE_SEATS = [
  { name: 'host alone', query: 'seat=host&players=1' },
  { name: 'host with a guest', query: 'seat=host&names=same' },
  { name: 'guest', query: 'seat=guest&names=same' },
] as const;

async function openLobby(page: Page, size: { w: number; h: number }, shell: { apply: () => { cls: string; safe: number } }, query = 'seat=host&players=1') {
  const { cls, safe } = shell.apply();
  await page.setViewportSize({ width: size.w, height: size.h });
  await page.addInitScript(({ cls: c, safe: sa }) => {
    try { window.localStorage.setItem('hasSeenWelcome', '1'); } catch { /* storage blocked */ }
    const apply = () => {
      const root = document.documentElement;
      if (!root) return false;
      root.classList.add(c);
      if (sa) { root.style.setProperty('--rh-safe-left', `${sa}px`); root.style.setProperty('--rh-safe-right', `${sa}px`); }
      return true;
    };
    if (!apply()) new MutationObserver((_m, obs) => { if (apply()) obs.disconnect(); }).observe(document, { childList: true });
  }, { cls, safe });
  await page.goto(`/e2e/harness/private-lobby.html?${query}`);
  await page.getByRole('button', { name: /Leave Room/i }).waitFor({ state: 'visible' });
  await page.evaluate(() => (document as Document & { fonts?: FontFaceSet }).fonts?.ready);
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
}

for (const size of SIZES) {
  for (const shell of SHELLS) {
    test.describe(`private lobby ${size.w}x${size.h}`, () => {
    test.use({ hasTouch: true });
    test(`private lobby at ${size.w}x${size.h} (${shell.name}): Waiting for opponent and Leave Room are fully visible and tappable`, async ({ page }) => {
      await openLobby(page, size, shell);
      const waiting = page.getByRole('button', { name: /Waiting for opponent/i });
      const leave = page.getByRole('button', { name: /Leave Room/i });
      await expect(waiting).toBeVisible();
      await expect(leave).toBeVisible();
      await expectFullyReachable(page, waiting, 'Waiting for opponent');
      await expectFullyReachable(page, leave, 'Leave Room');

      // Tappable, not just on screen: a real tap lands on Leave Room's handler (the harness counts taps; there is no socket to leave).
      await leave.tap();
      await expect.poll(() => page.evaluate(() => (window as unknown as { __leaveTaps?: number }).__leaveTaps ?? 0)).toBe(1);
    });
    });
  }
}

// Leave Room: the whole box inside the viewport and not covered, in both shells and for each seat, at the sizes where it was found clipped.
for (const size of [{ w: 667, h: 375 }, { w: 844, h: 390 }, { w: 932, h: 430 }]) {
  for (const shell of LEAVE_SHELLS) {
    for (const seat of LEAVE_SEATS) {
      test.describe(`private lobby Leave Room ${size.w}x${size.h}`, () => {
        test.use({ hasTouch: true });
        test(`Leave Room is inside the viewport and uncovered at ${size.w}x${size.h} (${shell.name}, ${seat.name})`, async ({ page }) => {
          await openLobby(page, size, { apply: () => ({ cls: shell.cls, safe: shell.safe }) }, seat.query);
          const leave = page.getByRole('button', { name: /Leave Room/i });
          const box = (await leave.boundingBox())!;
          const vp = page.viewportSize()!;
          expect(box.y + box.height, 'Leave Room bottom edge on screen').toBeLessThanOrEqual(vp.height);
          // Its visible part is not clipped by any ancestor's overflow.
          const clipped = await leave.evaluate((el) => {
            const r = el.getBoundingClientRect();
            const out: string[] = [];
            for (let a = el.parentElement; a && a !== document.documentElement; a = a.parentElement) {
              const cs = getComputedStyle(a);
              if (cs.overflowY === 'visible' && cs.overflowX === 'visible') continue;
              const b = a.getBoundingClientRect();
              if (r.bottom > b.bottom + 0.5 || r.top < b.top - 0.5 || r.right > b.right + 0.5 || r.left < b.left - 0.5) out.push(`${a.tagName.toLowerCase()}.${String(a.className).split(' ')[0]} clips ${Math.round(r.bottom - b.bottom)}px at the bottom`);
            }
            return out;
          });
          expect(clipped, 'ancestors that clip Leave Room').toEqual([]);
          await expectFullyReachable(page, leave, 'Leave Room', shell.cls === 'rh-native' ? 24 : 44);
        });
      });
    }
  }
}
