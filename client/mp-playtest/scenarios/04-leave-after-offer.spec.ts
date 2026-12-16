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
  // B must reach a usable end state: either a clear cancellation notice, or back to searching/idle with a button.
  // B must be told: a terminal server event for the offer/room, then a visible notice and a specific way out.
  // Server-side truth (read-only probe): rooms, seats, tickets and disconnect timers shortly after the 30 s seat deadline.
  const probeAt35 = await new Promise<unknown>((r) => setTimeout(async () => r(await supGet('/probe').catch((e) => ({ error: String(e) }))), Math.max(0, 35_000 - (Date.now() - leftAt))));
  const terminal = await Promise.race([
    waitEvent(pb.page, 'room:match_abandoned', 75_000).then((e) => ({ via: 'room:match_abandoned', ...e })),
    waitEvent(pb.page, 'queue:offer_cancelled', 75_000).then((e) => ({ via: 'queue:offer_cancelled', ...e })),
  ]).catch(() => null);
  const probeAtEnd = await supGet('/probe').catch((e) => ({ error: String(e) }));
  await attachEvidence(info, 'server-state-probe', { offerToEndMs: Date.now() - offer.at, probeAt35, probeAtEnd });
  const reached = terminal !== null;
  const text = await visibleText(pb.page);
  const aEvents = (await events(pa.page)).map((e) => e.name);
  const clear = /match cancelled|cancelled before it started|opponent left/i.test(text);
  const hasWayOut = await pb.page.getByRole('button', { name: /^Find Match$|Quick Match/i }).first().isVisible().catch(() => false);
  await attachEvidence(info, 'leave-after-offer', { terminalEvent: terminal ? { via: terminal.via, afterOfferMs: terminal.at - offer.at } : null, offerAt: offer.at, msToUsable: Date.now() - leftAt, bText: text.slice(0, 300), clear, hasWayOut, bEvents: (await events(pb.page)).map((e) => e.name).slice(-12), aEvents: aEvents.slice(-14), aSeated: aEvents.includes('room:update') || aEvents.includes('state:update'), aEmitted: (await emitted(pa.page)).slice(-10), bEmitted: (await emitted(pb.page)).slice(-10) });
  expect(reached, 'B must reach a clear end state after A leaves right after the offer').toBe(true);
  expect(clear).toBe(true);
  expect(hasWayOut).toBe(true);
});
