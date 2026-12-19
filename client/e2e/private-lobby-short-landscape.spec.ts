import { expect, test, type Locator, type Page } from '@playwright/test';
import { makeRunIdentity, seedPlayerIdentity, waitForMultiplayerSocketConnected } from './helpers/multiplayerMatch';

/**
 * Private lobby on short landscape phones. The footer used to stack a 44px button over a 28px "Leave Room" row, which the
 * viewport-locked panel clipped (Leave Room was cut off, the room code sat under the bottom nav). These checks measure boxes and
 * hit-testing, not pixels, so they hold in Chromium (CI) and WebKit (local only, see playwright.config.ts: CI installs Chromium).
 */
const SIZES = [
  { w: 844, h: 390 }, // iPhone 14 / 15
  { w: 932, h: 430 }, // iPhone 14 / 15 Pro Max
  { w: 667, h: 375 }, // iPhone SE / 8
  { w: 568, h: 320 }, // iPhone 5 / SE 1st gen
];

/** Whole control inside the viewport, at least 44 x 44, and not under another element at its centre and four inner points. */
async function expectFullyReachable(page: Page, control: Locator, label: string) {
  const box = await control.boundingBox();
  expect(box, `${label} has a box`).not.toBeNull();
  const viewport = page.viewportSize()!;
  expect(box!.height, `${label} height`).toBeGreaterThanOrEqual(44);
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

async function openPrivateCreateTab(page: Page) {
  await page.goto('/multiplayer');
  await waitForMultiplayerSocketConnected(page);
  // Wait for each control, then for the state its tap must produce. The previous version decided what to tap from an immediate
  // `count()`, which does not wait: a tab that had not rendered yet was silently skipped and the Create lobby form never opened.
  const privateTab = page.getByRole('tab', { name: /Private/i }).or(page.getByRole('button', { name: /^Private$/i })).first();
  await privateTab.tap({ timeout: 20_000 });
  const createTab = page.getByRole('tab', { name: /Create lobby/i }).first();
  await expect(createTab).toBeVisible({ timeout: 20_000 });
  await createTab.tap({ timeout: 20_000 });
  await expect(createTab).toHaveAttribute('aria-selected', 'true', { timeout: 20_000 });
}

/** What the page shows right now, for the failure report: tab selection, visible buttons, connection status and any toast or alert. */
async function describePage(page: Page) {
  return page.evaluate(() => ({
    url: location.pathname + location.search,
    status: document.querySelector('.mp-topbar__status-text')?.textContent?.trim() ?? null,
    tabs: [...document.querySelectorAll('[role="tab"]')].map((t) => `${(t.textContent ?? '').trim()}=${t.getAttribute('aria-selected')}`),
    buttons: [...document.querySelectorAll('button')].map((b) => `${(b.textContent ?? '').trim()}${(b as HTMLButtonElement).disabled ? ' [disabled]' : ''}`).filter((t) => t.trim()).slice(0, 16),
    alerts: [...document.querySelectorAll('[role="alert"], [role="status"], [class*="toast" i]')].map((e) => (e.textContent ?? '').trim()).filter(Boolean).slice(0, 6),
  }));
}

for (const { w, h } of SIZES) {
  // @quarantine (2026-12-18, re-applied after the PR #605 repeat run): the setup helper now waits for a real connection (>= 1 online), which
  // removed the placeholder false-"connected" failure, but 1 of 40 no-retry CI repeats still never showed the Create lobby tab (20 s) with the
  // page reporting connected. 10 of 10 was not reached, so it stays out of the blocking job. The afterEach below records what the browser saw of
  // the socket. Expires 2026-12-25 (docs/CODE_HEALTH_2026-12.md section 4c): next step is to read that evidence from a quarantine-job failure.
  test.describe(`private lobby at ${w}x${h}`, { tag: '@quarantine' }, () => {
    test.use({ viewport: { width: w, height: h }, hasTouch: true });
    // Room creation is a live socket round trip; the retry window below (45 s) must fit inside the test's own limit.
    test.setTimeout(150_000);

    // What the browser saw of the socket: Socket.IO requests (status or failure) and console warnings/errors, kept for the failure report.
    const seen: string[] = [];
    test.beforeEach(async ({ page }) => {
      seen.length = 0;
      const t0 = Date.now();
      const stamp = () => `+${((Date.now() - t0) / 1000).toFixed(1)}s`;
      page.on('response', (res) => { if (res.url().includes('/socket.io/')) seen.push(`${stamp()} ${res.status()} ${res.request().method()} ${res.url().replace(/^https?:\/\/[^/]+/, '').slice(0, 90)}`); });
      page.on('requestfailed', (req) => { if (req.url().includes('/socket.io/')) seen.push(`${stamp()} FAILED ${req.failure()?.errorText ?? ''} ${req.url().replace(/^https?:\/\/[^/]+/, '').slice(0, 90)}`); });
      page.on('websocket', (ws) => { seen.push(`${stamp()} websocket opened ${ws.url().replace(/^wss?:\/\/[^/]+/, '').slice(0, 70)}`); ws.on('close', () => seen.push(`${stamp()} websocket closed`)); });
      page.on('console', (msg) => { if (['error', 'warning'].includes(msg.type())) seen.push(`${stamp()} console.${msg.type()}: ${msg.text().slice(0, 160)}`); });
    });

    test.afterEach(async ({ page }, testInfo) => {
      if (testInfo.status === testInfo.expectedStatus) return;
      const state = await describePage(page).catch((error) => ({ unreadable: String(error) }));
      const report = { state, browserSawLast40: seen.slice(-40) };
      await testInfo.attach('page-state-at-failure', { body: JSON.stringify(report, null, 2), contentType: 'application/json' });
      console.log(`LOBBY STATE AT FAILURE (${w}x${h}) ${JSON.stringify(report)}`);
    });

    test('Waiting for opponent and Leave Room are fully visible and tappable', async ({ page, context }) => {
      await seedPlayerIdentity(context, makeRunIdentity('a', `lobby${w}x${h}${Date.now()}`));
      await openPrivateCreateTab(page);

      // Before a room exists the hub shows its hero above the form, so Create lobby sits below the fold at these heights and
      // is reached by scrolling (tap scrolls it into view). That layout is not part of this fix; the room screen below is.
      const create = page.getByRole('button', { name: /^Create lobby/i }).first();
      await expect(create).toBeVisible({ timeout: 20_000 });
      const waiting = page.getByRole('button', { name: /Waiting for opponent/i });
      // Setup, not the assertion: locally about 1 run in 20 loses the first Create lobby tap right after the socket connects
      // (cause not found; the button stays enabled and no room is made). Tap again only while the button is still there.
      await expect(async () => {
        // Bounded: an unbounded tap on a button that stays disabled ("Creating lobby…") waited out the whole 90 s test budget.
        if (await create.isVisible()) await create.tap({ timeout: 5_000 });
        await expect(waiting).toBeVisible({ timeout: 5_000 });
      }).toPass({ timeout: 45_000 });
      const leave = page.getByRole('button', { name: /Leave Room/i });
      await expect(leave).toBeVisible();
      await expectFullyReachable(page, waiting, 'Waiting for opponent');
      await expectFullyReachable(page, leave, 'Leave Room');

      // Tappable, not just on screen: leaving the room returns to the Create lobby form.
      await leave.tap();
      await expect(page.getByRole('button', { name: /^Create lobby/i }).first()).toBeVisible({ timeout: 20_000 });
    });
  });
}
