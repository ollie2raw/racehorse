import { test, expect } from '@playwright/test';
import { freshStack, emitted, recordEmits, events, type Player, GAME_SCREEN, attachEvidence, attachSequenceProbe, findMatch, freshToken, installDiagnostics, lastSequence, makeAccount, newPlayer, openQuickMatch, passPreGameDraw, playUntilEachMoved, socketConnected, sup, supGet, visibleText, waitForGame, watchEvents } from '../kit';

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

test('7. server restart mid-game: both reconnect to the same game; report exactly what was lost', async ({ browser }, info) => {
  const { pa, pb } = await startQuickGame(browser, 'rs');
  await playUntilEachMoved([pa, pb], 2);
  const before = { a: await snap(pa), b: await snap(pb) };
  await Promise.all([watchEvents(pa.page), watchEvents(pb.page), recordEmits(pa.page), recordEmits(pb.page)]);
  const durableBefore = (await supGet<{ liveSessions: unknown }>('/state')).liveSessions;
  const t0 = Date.now();
  await sup('/restart');
  const durableAfter = (await supGet<{ liveSessions: unknown }>('/state')).liveSessions;
  const restartedMs = Date.now() - t0;
  await expect.poll(async () => (await socketConnected(pa.page)) && (await socketConnected(pb.page)), { timeout: 90_000, message: 'players did not reconnect after the restart' }).toBe(true);
  const reconnectedMs = Date.now() - t0;
  // The client must re-take its seat on the restarted server; the room lives in the durable row, not in memory.
  const rejoined = await expect.poll(async () => (await emitted(pa.page)).includes('room:join') && (await emitted(pb.page)).includes('room:join'), { timeout: 30_000, message: 'a client reconnected but never re-joined its room after the server restart' }).toBe(true).then(() => true, () => false);
  await expect(pa.page.locator(GAME_SCREEN)).toBeVisible({ timeout: 30_000 });
  await expect(pb.page.locator(GAME_SCREEN)).toBeVisible({ timeout: 30_000 });
  // A successful re-join answers with the full room state in the ack (not a state:update event), so wait on the UI:
  // both players see their hand again.
  await expect.poll(async () => (await snap(pa)).handTiles > 0 && (await snap(pb)).handTiles > 0, { timeout: 60_000, message: 'hands did not come back after the restart' }).toBe(true);
  const after = { a: await snap(pa), b: await snap(pb) };
  const lost = { seqA: before.a.seq - after.a.seq, seqB: before.b.seq - after.b.seq };
  await attachEvidence(info, 'server-restart', { rejoined, emitsA: (await emitted(pa.page)).slice(-8), eventsAfterA: (await events(pa.page)).map((e) => e.name).slice(-10), restartedMs, reconnectedMs, durableBefore, durableAfter, bannerA: (await visibleText(pa.page)).slice(0, 160), before, after, lostSequences: lost, sameRoom: before.a.room === after.a.room && before.b.room === after.b.room });
  expect(rejoined, 'both clients re-join their room after the restart').toBe(true);
  expect(after.a.seq, 'no authoritative state was lost for A').toBeGreaterThanOrEqual(before.a.seq);
  expect(after.b.seq, 'no authoritative state was lost for B').toBeGreaterThanOrEqual(before.b.seq);
  expect(after.a.handTiles).toBe(before.a.handTiles);
  expect(after.b.handTiles).toBe(before.b.handTiles);
  expect(after.a.room).toBe(before.a.room);
  expect(after.b.room).toBe(before.b.room);
  // Both players still seated in the same game and able to move.
  const more = await playUntilEachMoved([pa, pb], 1, 120_000);
  expect(more.length).toBeGreaterThanOrEqual(2);
  // The sequence moved past where it was before the restart: nothing was rewound.
  expect(await lastSequence(pa.page)).toBeGreaterThan(before.a.seq);
});
