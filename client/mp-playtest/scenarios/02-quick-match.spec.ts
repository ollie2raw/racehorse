import { test, expect } from '@playwright/test';
import { freshStack, yourTurn, type Player, installDiagnostics, attachEvidence, attachSequenceProbe, closeAll, findMatch, makeAccount, newPlayer, openQuickMatch, passPreGameDraw, playUntilEachMoved, sup, timed, waitForGame } from '../kit';

let live: Player[] = [];
installDiagnostics(test, () => live);
test.beforeEach(async () => { live = []; await freshStack(); });

test('2. quick match: two signed-in accounts are matched, reach the game and play 2 moves each', async ({ browser }, info) => {
  const [a, b] = await Promise.all([makeAccount('qa'), makeAccount('qb')]);
  const pa = await newPlayer(browser, a);
  const pb = await newPlayer(browser, b);
  live = [pa, pb];
  try {
    await Promise.all([openQuickMatch(pa.page), openQuickMatch(pb.page)]);
    const matched = await timed(async () => {
      await findMatch(pa.page);
      await findMatch(pb.page);
      await Promise.all([waitForGame(pa.page), waitForGame(pb.page)]);
    });
    await Promise.all([attachSequenceProbe(pa.page), attachSequenceProbe(pb.page)]);
    await Promise.all([passPreGameDraw(pa.page), passPreGameDraw(pb.page)]);
    const moves = await playUntilEachMoved([pa, pb], 2);
    await attachEvidence(info, 'quick-match', { matchedInMs: matched.ms, moves });
    expect(moves.length).toBeGreaterThanOrEqual(4);
  } finally {
    // contexts are closed by the shared afterEach so a failure can still be inspected
  }
});
