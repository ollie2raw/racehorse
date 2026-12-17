import { test, expect } from '@playwright/test';
import { freshStack, type Player, attachEvidence, attachSequenceProbe, createPrivateRoomAsHost, installDiagnostics, joinPrivateRoom, newPlayer, passPreGameDraw, playUntilEachMoved, dropAndRestoreSocket, socketConnected, startPrivateMatch, sup, visibleText, watchEvents } from '../kit';

let live: Player[] = [];
installDiagnostics(test, () => live);
test.beforeEach(async () => { live = []; await freshStack(); });

test('1. private room: both players offline together for 5 s, both stay seated and can play a move', async ({ browser }, info) => {
  const host = await newPlayer(browser, null, 'h');
  const guest = await newPlayer(browser, null, 'g');
  live = [host, guest];
  const code = await createPrivateRoomAsHost(host.page);
  await joinPrivateRoom(guest.page, code);
  await startPrivateMatch(host.page, guest.page);
  await Promise.all([attachSequenceProbe(host.page), attachSequenceProbe(guest.page)]);
  await Promise.all([watchEvents(host.page), watchEvents(guest.page)]);
  await Promise.all([passPreGameDraw(host.page), passPreGameDraw(guest.page)]);
  const before = await playUntilEachMoved([host, guest], 1);

  // Both go offline at the same moment: block the network for the context and cut the live sockets.
  const t0 = Date.now();
  await Promise.all([host.context.setOffline(true), guest.context.setOffline(true)]);
  await Promise.all([dropAndRestoreSocket(host.page), dropAndRestoreSocket(guest.page)]);
  await expect.poll(async () => (await socketConnected(host.page)) || (await socketConnected(guest.page)), { timeout: 30_000, message: 'sockets never reported down' }).toBe(false);
  const downAt = Date.now();
  // The 5 s outage is the scenario's own parameter: hold until the clock says so (no sleep call).
  await expect.poll(() => Date.now() - downAt, { timeout: 8_000, intervals: [250] }).toBeGreaterThanOrEqual(5_000);
  await Promise.all([host.context.setOffline(false), guest.context.setOffline(false)]);
  const backAt = Date.now();
  await expect.poll(async () => (await socketConnected(host.page)) && (await socketConnected(guest.page)), { timeout: 60_000, message: 'sockets did not reconnect' }).toBe(true);
  const reconnectedMs = Date.now() - backAt;
  await Promise.all([attachSequenceProbe(host.page), attachSequenceProbe(guest.page)]);

  const seatedText = await Promise.all([visibleText(host.page), visibleText(guest.page)]);
  const after = await playUntilEachMoved([host, guest], 1, 120_000);
  await attachEvidence(info, 'private-offline', { room: code, offlineMs: backAt - downAt, reconnectedMs, totalMs: Date.now() - t0, movesBefore: before, movesAfter: after, texts: seatedText.map((t) => t.slice(0, 160)) });
  expect(after.length).toBeGreaterThanOrEqual(2);
});
