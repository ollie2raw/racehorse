import { test, expect } from '@playwright/test';
import { freshStack, type Player, GAME_SCREEN, attachEvidence, attachSequenceProbe, resetSequenceLog, findMatch, freshToken, installDiagnostics, lastSequence, makeAccount, newPlayer, openQuickMatch, passPreGameDraw, playUntilEachMoved, socketConnected, sup, supGet, visibleText, waitForGame, watchEvents } from '../kit';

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

test('9. (informational) hard-kill the server right after a move: what do the players see?', async ({ browser }, info) => {
  const { pa, pb } = await startQuickGame(browser, 'hk');
  await playUntilEachMoved([pa, pb], 1);
  const before = { a: await snap(pa), b: await snap(pb) };
  await sup('/kill');
  const killedAt = Date.now();
  const seen: Record<string, unknown> = {};
  try {
    await expect.poll(async () => !(await socketConnected(pa.page)) && !(await socketConnected(pb.page)), { timeout: 60_000 }).toBe(true);
    seen.disconnectDetectedMs = Date.now() - killedAt;
    seen.textAfterKill = { a: (await visibleText(pa.page)).slice(0, 260), b: (await visibleText(pb.page)).slice(0, 260) };
    await info.attach('a-after-kill.png', { body: await pa.page.screenshot(), contentType: 'image/png' });
    await info.attach('b-after-kill.png', { body: await pb.page.screenshot(), contentType: 'image/png' });
    await sup('/start');
    const t1 = Date.now();
    await expect.poll(async () => (await socketConnected(pa.page)) && (await socketConnected(pb.page)), { timeout: 90_000 }).toBe(true);
    seen.reconnectAfterRestartMs = Date.now() - t1;
    await Promise.all([resetSequenceLog(pa.page), resetSequenceLog(pb.page)]);
    await Promise.all([attachSequenceProbe(pa.page), attachSequenceProbe(pb.page)]);
    await expect.poll(async () => (await lastSequence(pa.page)) >= 0, { timeout: 45_000 }).toBe(true).catch(() => { seen.noStateAfterRestart = true; });
    seen.after = { a: await snap(pa), b: await snap(pb) };
    seen.textAfterRestart = { a: (await visibleText(pa.page)).slice(0, 200), b: (await visibleText(pb.page)).slice(0, 200) };
  } catch (e) {
    seen.observationError = e instanceof Error ? e.message.slice(0, 200) : String(e);
  }
  await attachEvidence(info, 'hard-kill', { before, ...seen });
  // Informational: always passes. The evidence is the result.
});
