import { test, expect } from '@playwright/test';
import { freshStack, type Player, attachEvidence, attachSequenceProbe, cancelSearch, dropAndRestoreSocket, dropRoomJoin, events, findMatch, freshToken, installDiagnostics, makeAccount, newPlayer, openQuickMatch, passPreGameDraw, playUntilEachMoved, socketConnected, sup, supGet, timed, visibleText, waitEvent, waitForGame, watchEvents, yourTurn } from '../kit';

let live: Player[] = [];
installDiagnostics(test, () => live);
test.beforeEach(async () => { live = []; await freshStack(); });

test('3. cancel: A searches then backs out; B searches and is never matched with A; A is idle', async ({ browser }, info) => {
  const [a, b, c] = await Promise.all([makeAccount('ca'), makeAccount('cb'), makeAccount('cc')]);
  const pa = await newPlayer(browser, a); const pb = await newPlayer(browser, b); const pc = await newPlayer(browser, c);
  live = [pa, pb, pc];
  await Promise.all([openQuickMatch(pa.page), openQuickMatch(pb.page), openQuickMatch(pc.page)]);
  await Promise.all([watchEvents(pa.page), watchEvents(pb.page), watchEvents(pc.page)]);
  await findMatch(pa.page);
  await expect(pa.page.getByRole('button', { name: /Cancel Search/i })).toBeVisible({ timeout: 15_000 });
  await cancelSearch(pa.page);
  await expect(pa.page.getByRole('button', { name: /Find Match/i })).toBeVisible({ timeout: 15_000 });
  await findMatch(pb.page);
  await expect(pb.page.getByRole('button', { name: /Cancel Search/i })).toBeVisible({ timeout: 15_000 });
  // Positive control: C searches. If A were still queued B could be paired with A; B must pair with C.
  await findMatch(pc.page);
  await Promise.all([waitForGame(pb.page), waitForGame(pc.page)]);
  const aMatched = await events(pa.page, 'queue:matched');
  const aIdle = await pa.page.getByRole('button', { name: /Find Match/i }).isVisible().catch(() => false);
  const bOpp = await visibleText(pb.page);
  await attachEvidence(info, 'cancel', { aReceivedMatchEvents: aMatched.length, aIdle, bGameText: bOpp.slice(0, 200), cName: c.name, aName: a.name });
  expect(aMatched).toHaveLength(0);
  expect(aIdle).toBe(true);
  expect(bOpp).toContain(c.name.toUpperCase());
  expect(bOpp).not.toContain(a.name.toUpperCase());
});
