import { test, expect } from '@playwright/test';
import { freshStack, type Player, attachEvidence, attachSequenceProbe, cancelSearch, dropAndRestoreSocket, dropRoomJoin, events, findMatch, freshToken, installDiagnostics, makeAccount, newPlayer, openQuickMatch, passPreGameDraw, playUntilEachMoved, socketConnected, sup, supGet, timed, visibleText, waitEvent, waitForGame, watchEvents, yourTurn } from '../kit';

let live: Player[] = [];
installDiagnostics(test, () => live);
test.beforeEach(async () => { live = []; await freshStack(); });

test('6. reconnect during an offer: A drops and rejoins on a new connection while B never seats; A is told, not left in a dead room', async ({ browser }, info) => {
  const [a, b] = await Promise.all([makeAccount('ra'), makeAccount('rb')]);
  const pa = await newPlayer(browser, a); const pb = await newPlayer(browser, b);
  live = [pa, pb];
  await Promise.all([openQuickMatch(pa.page), openQuickMatch(pb.page)]);
  await Promise.all([watchEvents(pa.page), watchEvents(pb.page)]);
  await dropRoomJoin(pb.page);
  await findMatch(pa.page); await findMatch(pb.page);
  const offer = await waitEvent(pa.page, 'queue:matched');
  await expect.poll(async () => (await events(pa.page, 'room:update')).length + (await events(pa.page, 'state:update')).length, { timeout: 30_000, message: 'A never took the seat' }).toBeGreaterThan(0);
  const dropAt = Date.now();
  await dropAndRestoreSocket(pa.page);
  await expect.poll(() => socketConnected(pa.page), { timeout: 30_000, message: 'A did not reconnect' }).toBe(true);
  // A must be told by the server (event), not left looking at a dead room.
  const terminal = await Promise.race([
    waitEvent(pa.page, 'room:match_abandoned', 75_000).then((e) => ({ via: 'room:match_abandoned', ...e })),
    waitEvent(pa.page, 'queue:offer_cancelled', 75_000).then((e) => ({ via: 'queue:offer_cancelled', ...e })),
  ]).catch(() => null);
  const told = terminal !== null && terminal.at > dropAt;
  const text = await visibleText(pa.page);
  const noticeShown = /match cancelled|cancelled before it started|opponent left/i.test(text);
  const wayBack = await pa.page.getByRole('button', { name: /^Find Match$|Quick Match/i }).first().isVisible().catch(() => false);
  await attachEvidence(info, 'reconnect-during-offer', { offerToToldMs: terminal ? terminal.at - offer.at : null, via: terminal?.via ?? null, noticeShown, aText: text.slice(0, 300), wayBack, told });
  expect(noticeShown, 'a visible notice that the match is gone').toBe(true);
  expect(wayBack).toBe(true);
  expect(told).toBe(true);
  expect(wayBack).toBe(true);
});
