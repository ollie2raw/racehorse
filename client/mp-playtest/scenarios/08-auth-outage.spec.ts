import { test, expect } from '@playwright/test';
import { freshStack, type Player, GAME_SCREEN, attachEvidence, attachSequenceProbe, findMatch, freshToken, installDiagnostics, lastSequence, makeAccount, newPlayer, openQuickMatch, passPreGameDraw, playUntilEachMoved, socketConnected, sup, supGet, visibleText, waitForGame, watchEvents } from '../kit';

let live: Player[] = [];
installDiagnostics(test, () => live);
test.beforeEach(async () => { live = []; await freshStack(); });

async function startQuickGame(browser: import('@playwright/test').Browser, label: string) {
  const [a, b] = await Promise.all([makeAccount(label + 'a'), makeAccount(label + 'b')]);
  const pa = await newPlayer(browser, a); const pb = await newPlayer(browser, b);
  live = [pa, pb];
  await Promise.all([openQuickMatch(pa.page), openQuickMatch(pb.page)]);
  await findMatch(pa.page); await findMatch(pb.page);
  await Promise.all([waitForGame(pa.page), waitForGame(pb.page)]);
  await Promise.all([attachSequenceProbe(pa.page), attachSequenceProbe(pb.page)]);
  await Promise.all([passPreGameDraw(pa.page), passPreGameDraw(pb.page)]);
  return { a, b, pa, pb };
}
const roomCode = (p: Player) => p.page.evaluate(() => (window.localStorage.getItem('racehorse_last_room_code') ?? '').toUpperCase());
const snap = async (p: Player) => ({
  seq: await lastSequence(p.page),
  room: await roomCode(p),
  handTiles: await p.page.locator('.hand-area:not(.pre-game-draw-hand-dock) .domino-tile, .wl-hand-area:not(.pre-game-draw-hand-dock) .domino-tile').count(),
  open: ((await visibleText(p.page)).match(/OPEN\s+(\d+)/i) ?? [])[1] ?? null,
  scores: ((await visibleText(p.page)).match(/Score update: [^.]*/i) ?? [])[0] ?? null,
});

test('8. auth outage (503): a signed-in player who reconnects is never shown as a guest, and recovers when auth returns', async ({ browser }, info) => {
  const [a] = await Promise.all([makeAccount('ao')]);
  const p = await newPlayer(browser, a);
  live = [p];
  // Record any moment the page presents the player as a guest.
  await p.context.addInitScript(() => {
    const w = window as unknown as { __guestSightings?: string[]; __ticks?: number };
    w.__guestSightings = w.__guestSightings ?? [];
    w.__ticks = 0;
    setInterval(() => {
      w.__ticks = (w.__ticks ?? 0) + 1;
      const t = document.body?.innerText ?? '';
      if (/Guest \d{4}/.test(t)) w.__guestSightings!.push('guest-name');
      if (/Sign in to find a match/i.test(t)) w.__guestSightings!.push('sign-in-prompt');
    }, 50);
  });
  await openQuickMatch(p.page);
  const token = await freshToken(p); // a token the fake auth has never verified
  await sup('/outage', { on: true });
  await p.page.reload();
  // Event: the server asked the fake auth service and got a 503.
  await expect.poll(async () => ((await supGet<{ auth: { unavailable: number } }>('/state')).auth.unavailable), { timeout: 45_000, message: 'server never hit the failing auth service' }).toBeGreaterThan(0);
  // Let the in-page watcher take at least 20 samples (about a second) of the outage UI before judging it.
  const ticks0 = await p.page.evaluate(() => (window as unknown as { __ticks?: number }).__ticks ?? 0);
  await expect.poll(() => p.page.evaluate(() => (window as unknown as { __ticks?: number }).__ticks ?? 0), { timeout: 15_000 }).toBeGreaterThan(ticks0 + 20);
  // Try to search while the server cannot verify the token: it must not be treated as a guest search.
  const findEnabledDuringOutage = await p.page.getByRole('button', { name: /Find Match/i }).isEnabled().catch(() => false);
  let searchDuringOutage = 'button-disabled';
  if (findEnabledDuringOutage) {
    await p.page.getByRole('button', { name: /Find Match/i }).click({ timeout: 5_000 });
    searchDuringOutage = await expect.poll(async () => {
      if (await p.page.getByRole('button', { name: /Cancel Search/i }).isVisible().catch(() => false)) return 'searching';
      const t = await visibleText(p.page);
      return /try again|unavailable|couldn.t|sign in|error|connection/i.test(t) ? 'told-to-retry' : null;
    }, { timeout: 30_000, message: 'no outcome for a search during the outage' }).not.toBeNull().then(async () => ((await p.page.getByRole('button', { name: /Cancel Search/i }).isVisible().catch(() => false)) ? 'searching' : 'told-to-retry'), () => 'no-outcome');
    if (searchDuringOutage === 'searching') await p.page.getByRole('button', { name: /Cancel Search/i }).click({ timeout: 3_000 }).catch(() => {}); // the search may already have ended with the sign-in message
  }
  const duringOutage = await visibleText(p.page);
  const sightingsDuring = await p.page.evaluate(() => (window as unknown as { __guestSightings?: string[] }).__guestSightings ?? []);
  await sup('/outage', { on: false });
  // Recovery is proven by a real search starting once auth is back.
  const rec = await expect.poll(async () => {
    if (await p.page.getByRole('button', { name: /Cancel Search/i }).isVisible().catch(() => false)) return true;
    const find = p.page.getByRole('button', { name: /Find Match/i });
    if (await find.isEnabled().catch(() => false)) await find.click({ timeout: 3_000 }).catch(() => {});
    return false;
  }, { timeout: 90_000, message: 'player did not recover after auth returned' }).toBe(true).then(() => true);
  const sightingsAfter = await p.page.evaluate(() => (window as unknown as { __guestSightings?: string[] }).__guestSightings ?? []);
  await attachEvidence(info, 'auth-outage', { tokenFresh: token.slice(-6), duringOutageText: duringOutage.slice(0, 240), sightingsDuring, sightingsAfter, recovered: rec, findEnabledDuringOutage, searchDuringOutage, authCalls: (await supGet('/state')) });
  expect(sightingsDuring).toEqual([]);
  expect(sightingsAfter).toEqual([]);
  expect(searchDuringOutage, 'a search during the outage must end in a clear state').not.toBe('no-outcome');
  expect(rec).toBe(true);
});
