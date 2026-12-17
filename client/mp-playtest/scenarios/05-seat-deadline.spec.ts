import { test, expect } from '@playwright/test';
import { freshStack, type Player, attachEvidence, attachSequenceProbe, cancelSearch, dropAndRestoreSocket, dropRoomJoin, events, findMatch, freshToken, installDiagnostics, makeAccount, newPlayer, openQuickMatch, passPreGameDraw, playUntilEachMoved, socketConnected, sup, supGet, timed, visibleText, waitEvent, waitForGame, watchEvents, yourTurn } from '../kit';

let live: Player[] = [];
installDiagnostics(test, () => live);
test.beforeEach(async () => { live = []; await freshStack(); });

test('5. seat deadline: one side never joins; after the deadline the other gets "match cancelled" and a way back', async ({ browser }, info) => {
  const [a, b] = await Promise.all([makeAccount('sa'), makeAccount('sb')]);
  const pa = await newPlayer(browser, a); const pb = await newPlayer(browser, b);
  live = [pa, pb];
  await Promise.all([openQuickMatch(pa.page), openQuickMatch(pb.page)]);
  await Promise.all([watchEvents(pa.page), watchEvents(pb.page)]);
  await dropRoomJoin(pb.page); // B's client never takes the seat
  await findMatch(pa.page); await findMatch(pb.page);
  const offer = await waitEvent(pa.page, 'queue:matched');
  const cancelled = await Promise.race([
    waitEvent(pa.page, 'room:match_abandoned', 70_000).then((e) => ({ via: 'room:match_abandoned', ...e })),
    waitEvent(pa.page, 'queue:offer_cancelled', 70_000).then((e) => ({ via: 'queue:offer_cancelled', ...e })),
  ]);
  const text = await expect.poll(() => visibleText(pa.page), { timeout: 20_000 }).toMatch(/match cancelled|cancelled before it started/i).then(() => visibleText(pa.page));
  const wayBack = await pa.page.getByRole('button', { name: /^Find Match$|Quick Match/i }).first().isVisible().catch(() => false);
  await attachEvidence(info, 'seat-deadline', { offerToCancelMs: cancelled.at - offer.at, via: cancelled.via, payload: cancelled.payload, aText: text.slice(0, 300), wayBack });
  expect(cancelled.at - offer.at).toBeGreaterThan(20_000);
  expect(cancelled.at - offer.at).toBeLessThan(45_000);
  expect(wayBack).toBe(true);
  expect((cancelled.payload as { neverDealt?: boolean } | undefined)?.neverDealt, 'the server must say nothing was dealt').toBe(true);
  expect(text).toMatch(/match cancelled|cancelled before it started/i);
});
