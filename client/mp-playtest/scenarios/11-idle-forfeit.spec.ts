import { test, expect } from '@playwright/test';
import {
  freshStack, yourTurn, type Player, installDiagnostics, attachEvidence, attachSequenceProbe, findMatch, makeAccount, newPlayer,
  openQuickMatch, passPreGameDraw, waitForGame, watchEvents, waitEvent, events, visibleText,
} from '../kit';

let live: Player[] = [];
installDiagnostics(test, () => live);
test.beforeEach(async () => { live = []; await freshStack(); });

// Real time on purpose: the server clock is the thing under test (warning at 2:00, forfeit at 3:00 of no move).
test.setTimeout(330_000);

test('11. rated quick match: a connected player who makes no move is warned at 2:00 and forfeits at 3:00', async ({ browser }, info) => {
  const [a, b] = await Promise.all([makeAccount('ia'), makeAccount('ib')]);
  const pa = await newPlayer(browser, a);
  const pb = await newPlayer(browser, b);
  live = [pa, pb];
  await Promise.all([openQuickMatch(pa.page), openQuickMatch(pb.page)]);
  await findMatch(pa.page);
  await findMatch(pb.page);
  await Promise.all([waitForGame(pa.page), waitForGame(pb.page)]);
  await Promise.all([attachSequenceProbe(pa.page), attachSequenceProbe(pb.page)]);
  await Promise.all([passPreGameDraw(pa.page), passPreGameDraw(pb.page)]);
  await Promise.all([watchEvents(pa.page), watchEvents(pb.page)]);

  // Whoever is to move is the idle player: both stay connected, nobody touches the board.
  await expect.poll(async () => (await yourTurn(pa.page).isVisible()) || (await yourTurn(pb.page).isVisible()), { timeout: 60_000 }).toBe(true);
  const idle = (await yourTurn(pa.page).isVisible()) ? { p: pa, acc: a, other: b } : { p: pb, acc: b, other: a };
  const t0 = Date.now();

  const warning = await waitEvent(pa.page, 'idle:warning', 150_000);
  const warnedAfterMs = warning.at - t0;
  expect(warnedAfterMs).toBeGreaterThan(100_000);
  expect(warnedAfterMs).toBeLessThan(135_000);
  expect((await events(pb.page, 'idle:warning')).length).toBe(1);
  // The idle player sees the countdown; the other player does not.
  await expect(idle.p.page.getByText(/Make your move or you forfeit in \d+:\d{2}/)).toBeVisible({ timeout: 10_000 });
  await expect((idle.p === pa ? pb : pa).page.getByText(/you forfeit in/)).toHaveCount(0);
  expect((await events(pa.page, 'room:match_abandoned')).length).toBe(0);

  const abandoned = await waitEvent(pa.page, 'room:match_abandoned', 90_000);
  const forfeitedAfterMs = abandoned.at - t0;
  expect(forfeitedAfterMs).toBeGreaterThan(170_000);
  expect(forfeitedAfterMs).toBeLessThan(200_000);
  const payload = abandoned.payload as { abandonedForfeitReason?: string; winnerId?: string };
  expect(payload.abandonedForfeitReason).toBe('missed_turns');
  expect(payload.winnerId).toBe(idle.other.id);
  expect((await events(pa.page, 'room:match_abandoned')).length).toBe(1);
  expect((await events(pb.page, 'room:match_abandoned')).length).toBe(1);
  await attachEvidence(info, 'idle-forfeit', {
    idle: idle.acc.name, warnedAfterMs, forfeitedAfterMs,
    textIdle: (await visibleText(idle.p.page)).slice(0, 300),
  });
});
