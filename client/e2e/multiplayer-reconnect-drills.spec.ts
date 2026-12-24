import { test, expect, type Page } from '@playwright/test';
import {
  GAME_SCREEN_LOCATOR,
  makeRunIdentity,
  createPrivateLobbyAsHost,
  forceSocketTransportDown,
  joinPrivateLobby,
  restoreSocketTransport,
  seedPlayerIdentity,
  startPrivateMatchFromLobby,
  waitForGameServerReady,
  readE2eSocketConnected,
} from './helpers/multiplayerMatch';

/**
 * Reconnect drills (match-feel audit, docs/audits/match-feel-2026-12-23.md). Each drill ends with the same four promises:
 * no move lost, no stuck "Reconnecting" text, both boards identical, and the match still playable afterwards.
 * Reload and double-tab are covered by multiplayer-in-match-reconnect.spec.ts; these add offline->online mid-turn, tab background/foreground,
 * and a socket drop while the opponent moves.
 */
test.describe.configure({ mode: 'serial', timeout: 240_000 });

const BOARD_TILES = '.board-tile-wrapper, .domino-tile.board-tile';
const RECONNECTING = /Reconnecting|Connection lost/i;
const MY_TURN = '.wl-turn-label.your-turn, .rh-turn-label.your-turn';
const PLAYABLE = '.hand-area:not(.pre-game-draw-hand-dock) .domino-tile.highlight:not(.disabled):not(.board-tile), .wl-hand-area:not(.pre-game-draw-hand-dock) .domino-tile.highlight:not(.disabled):not(.board-tile)';

test.beforeAll(async () => {
  await waitForGameServerReady();
});

const boardCount = (page: Page) => page.locator(BOARD_TILES).count();

/** Plays one tile on `page` (it must be that seat's turn). Returns when the board shows the tile. */
async function playOneTile(page: Page) {
  const before = await boardCount(page);
  await expect(page.locator(PLAYABLE).first()).toBeVisible({ timeout: 30_000 });
  await page.locator(PLAYABLE).first().click();
  const zone = page.locator('.placement-zone.active').first();
  if (await zone.isVisible({ timeout: 1_500 }).catch(() => false)) await zone.click();
  await expect.poll(() => boardCount(page), { timeout: 10_000 }).toBeGreaterThan(before);
}

/** Finds the seat whose turn it is. A hand of only unplayable tiles would draw; with a fresh double-six deal the opener always has a play. */
async function whoseTurn(a: Page, b: Page): Promise<{ mover: Page; waiter: Page }> {
  let found: { mover: Page; waiter: Page } | null = null;
  await expect
    .poll(async () => {
      if (await a.locator(MY_TURN).first().isVisible().catch(() => false)) found = { mover: a, waiter: b };
      else if (await b.locator(MY_TURN).first().isVisible().catch(() => false)) found = { mover: b, waiter: a };
      return found !== null;
    }, { timeout: 30_000 })
    .toBeTruthy();
  return found!;
}

async function startMatch(browser: import('@playwright/test').Browser, runId: string) {
  const hostContext = await browser.newContext();
  const guestContext = await browser.newContext();
  await seedPlayerIdentity(hostContext, makeRunIdentity('a', runId));
  await seedPlayerIdentity(guestContext, makeRunIdentity('b', runId));
  const host = await hostContext.newPage();
  const guest = await guestContext.newPage();
  const code = await createPrivateLobbyAsHost(host);
  await joinPrivateLobby(guest, code);
  await startPrivateMatchFromLobby(host, guest);
  return { host, guest, hostContext, guestContext };
}

async function expectConverged(a: Page, b: Page) {
  await expect(a.getByText(RECONNECTING)).toHaveCount(0, { timeout: 45_000 });
  await expect(b.getByText(RECONNECTING)).toHaveCount(0, { timeout: 45_000 });
  await expect.poll(async () => (await boardCount(a)) === (await boardCount(b)), { timeout: 20_000 }).toBeTruthy();
  await expect(a.locator(GAME_SCREEN_LOCATOR)).toBeVisible();
  await expect(b.locator(GAME_SCREEN_LOCATOR)).toBeVisible();
  // never a stuck spinner
  await expect(a.locator('[role="progressbar"], .spinner, [class*="loading-spinner"]')).toHaveCount(0);
}

test.describe('Multiplayer reconnect drills', () => {
  test('offline then online during my turn: the board converges, no stuck reconnecting, I can still play', async ({ browser }, testInfo) => {
    const { host, guest, hostContext, guestContext } = await startMatch(browser, testInfo.testId);
    const { mover, waiter } = await whoseTurn(host, guest);
    const moverContext = mover === host ? hostContext : guestContext;
    const before = await boardCount(mover);

    await moverContext.setOffline(true);
    await forceSocketTransportDown(mover, moverContext);
    await expect.poll(async () => (await readE2eSocketConnected(mover)) === false, { timeout: 30_000 }).toBeTruthy();
    // The honest state: it says it is reconnecting (or the match is still on screen), and never claims a move happened.
    expect(await boardCount(waiter)).toBe(before);
    await moverContext.setOffline(false);
    await restoreSocketTransport(mover, moverContext);

    await expect.poll(async () => (await readE2eSocketConnected(mover)) !== false, { timeout: 60_000 }).toBeTruthy();
    await expectConverged(mover, waiter);
    // Still my turn after recovery (the server held it), and the move goes through.
    await playOneTile(mover);
    await expect.poll(() => boardCount(waiter), { timeout: 10_000 }).toBe(await boardCount(mover));
    await hostContext.close();
    await guestContext.close();
  });

  test('tab backgrounded while the opponent moves: coming back shows the move', async ({ browser }, testInfo) => {
    const { host, guest, hostContext, guestContext } = await startMatch(browser, testInfo.testId);
    const { mover, waiter } = await whoseTurn(host, guest);
    // Background the waiting seat the way the browser reports it.
    await waiter.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    const before = await boardCount(waiter);
    await playOneTile(mover);
    await waiter.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('focus'));
    });
    await expect.poll(() => boardCount(waiter), { timeout: 15_000 }).toBeGreaterThan(before);
    await expectConverged(mover, waiter);
    await hostContext.close();
    await guestContext.close();
  });

  test('socket drops while the opponent moves: on return the missed move is on my board', async ({ browser }, testInfo) => {
    const { host, guest, hostContext, guestContext } = await startMatch(browser, testInfo.testId);
    const { mover, waiter } = await whoseTurn(host, guest);
    const waiterContext = waiter === host ? hostContext : guestContext;
    const before = await boardCount(waiter);

    await forceSocketTransportDown(waiter, waiterContext);
    await expect.poll(async () => (await readE2eSocketConnected(waiter)) === false, { timeout: 30_000 }).toBeTruthy();
    await playOneTile(mover); // the move happens while the waiter is cut off
    expect(await boardCount(waiter)).toBe(before); // honest: it has not seen it yet
    await restoreSocketTransport(waiter, waiterContext);

    await expect.poll(() => boardCount(waiter), { timeout: 60_000 }).toBeGreaterThan(before);
    await expectConverged(mover, waiter);
    // And the match carries on: the returned seat can now move.
    await playOneTile(waiter);
    await expect.poll(() => boardCount(mover), { timeout: 10_000 }).toBe(await boardCount(waiter));
    await hostContext.close();
    await guestContext.close();
  });
});
