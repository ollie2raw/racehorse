import { test, expect } from '@playwright/test';
import { freshStack, emitted, recordEmits, rotateToLandscape, type Player, attachEvidence, attachSequenceProbe, cancelSearch, dropAndRestoreSocket, dropRoomJoin, events, findMatch, freshToken, installDiagnostics, makeAccount, newPlayer, openQuickMatch, passPreGameDraw, playUntilEachMoved, socketConnected, sup, supGet, timed, visibleText, waitEvent, waitForGame, watchEvents, yourTurn } from '../kit';

let live: Player[] = [];
installDiagnostics(test, () => live);
test.beforeEach(async () => { live = []; await freshStack(); });

test('4. A leaves the matchmaking screen right after the offer: B ends in a usable state with a clear message', async ({ browser }, info) => {
  const [a, b] = await Promise.all([makeAccount('la'), makeAccount('lb')]);
  const pa = await newPlayer(browser, a); const pb = await newPlayer(browser, b);
  live = [pa, pb];
  await Promise.all([openQuickMatch(pa.page), openQuickMatch(pb.page)]);
  await Promise.all([watchEvents(pa.page), watchEvents(pb.page), recordEmits(pa.page), recordEmits(pb.page)]);
  // The instant A's client receives the offer (same tick, before the screen even re-renders as "matched"), it presses
  // the in-app "Back to Home" control: A leaves the matchmaking screen right after the offer without ever seating.
  await pa.page.evaluate(() => {
    const sock = (window as unknown as { __racehorseE2eSocket?: { on: (e: string, h: () => void) => void } }).__racehorseE2eSocket;
    sock?.on('queue:matched', () => {
      const back = [...document.querySelectorAll('button, a')].find((el) => /back to home/i.test(el.textContent ?? '')) as HTMLElement | undefined;
      (window as unknown as { __leftOnOffer?: boolean }).__leftOnOffer = Boolean(back);
      back?.click();
    });
  });
  await findMatch(pa.page); await findMatch(pb.page);
  const offer = await waitEvent(pa.page, 'queue:matched');
  const leftAt = Date.now();
  expect(await pa.page.evaluate(() => (window as unknown as { __leftOnOffer?: boolean }).__leftOnOffer)).toBe(true);
  if (await pb.page.locator('.game-screen').isVisible({ timeout: 10_000 }).catch(() => false)) await rotateToLandscape(pb.page);
  // Policy: A seated and then left the screen, so A's seat is "away" and the ordinary disconnect grace (30 s + 120 s,
  // then a forfeit: proven with fake timers in the server tests) runs. B must be told straight away, with the existing
  // opponent-disconnected banner, not left waiting on a ghost.
  const told = await waitEvent(pb.page, 'player:disconnected', 30_000).then((e) => e, () => null);
  const probeAfterTold = await supGet('/probe').catch((e) => ({ error: String(e) }));
  const text = await expect.poll(async () => (await visibleText(pb.page)), { timeout: 15_000 }).toMatch(/Opponent disconnected/i).then(async () => visibleText(pb.page), async () => visibleText(pb.page));
  const bannerShown = /Opponent disconnected/i.test(text);
  const aEvents = (await events(pa.page)).map((e) => e.name);
  await attachEvidence(info, 'leave-after-offer', { toldAfterOfferMs: told ? told.at - offer.at : null, graceMs: told ? (told as { args?: Array<{ graceMs?: number }> }).args?.[0]?.graceMs ?? null : null, bannerShown, bText: text.slice(0, 300), probeAfterTold, aEmitted: await emitted(pa.page), bEmitted: await emitted(pb.page), aEvents });
  expect(told, 'B must be told the opponent is away (player:disconnected) shortly after A leaves').not.toBeNull();
  expect(bannerShown, 'B sees the opponent-disconnected banner').toBe(true);
});
