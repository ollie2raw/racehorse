import { test, expect } from '@playwright/test';
import {
  attachEvidence, closeAll, findMatch, freshStack, installDiagnostics, makeAccount, newPlayer, openQuickMatch, timed, type Player,
} from '../kit';

/**
 * Scenario 12: Quick Match "Play Fritz instead (unrated)" against the REAL game server (fake Supabase behind it).
 * A lone searcher gets the offer after about 8 s; choosing a tier leaves the queue (confirmed by the server), starts a local practice game labelled
 * UNRATED, registers nothing for rating, leaves no ticket behind (a second player searching afterwards is NOT paired with a ghost), and writes no rating.
 * docs/quick-match-fritz-backfill-design.md
 */
let live: Player[] = [];
installDiagnostics(test, () => live);
test.beforeEach(async () => { live = []; await freshStack(); });

test('12. a lone searcher is offered an unrated Fritz game, takes it, and no rating or ticket is touched', async ({ browser }, info) => {
  const [a, b] = await Promise.all([makeAccount('fa'), makeAccount('fb')]);
  const pa = await newPlayer(browser, a);
  live = [pa];

  const registrations: string[] = [];
  pa.page.on('request', (r) => { if (/\/api\/(bot-matches|ghost|ranking|game-records|game-reviews|stats|social)/.test(r.url()) && r.method() !== 'GET') registrations.push(`${r.method()} ${new URL(r.url()).pathname}`); });

  await openQuickMatch(pa.page);
  const offer = pa.page.getByRole('button', { name: /Play Fritz instead \(unrated\)/ });
  await expect(offer).toHaveCount(0);
  const waited = await timed(async () => { await findMatch(pa.page); await expect(offer).toBeVisible({ timeout: 20_000 }); });
  // Alone (queued = 1): about 8 s, not the 20 s default and not instant.
  expect(waited.ms).toBeGreaterThan(7_000);
  expect(waited.ms).toBeLessThan(14_000);

  await offer.click();
  const tiers = pa.page.getByRole('group', { name: 'Fritz tier' }).getByRole('button');
  await expect(tiers).toHaveCount(4);
  await expect(tiers.filter({ hasText: 'Standard' })).toHaveAttribute('aria-pressed', 'true');
  await tiers.filter({ hasText: 'Elite' }).click();
  await pa.page.getByRole('button', { name: /Start practice/ }).click();

  // A live Fritz game, labelled, for the whole of it.
  await expect(pa.page.locator('[data-ui="unrated-practice-chip"]')).toContainText(/Unrated practice/, { timeout: 30_000 });
  await expect(pa.page.locator('.game-screen, .rh-live-hand-deck, [data-ui="tray"]').first()).toBeVisible({ timeout: 30_000 });

  // Nothing was registered or saved for the account: no match start, completion or rating processing, and no game record or review archive entry.
  expect(registrations).toEqual([]);

  // No ticket was left behind: a second player searching now is not paired with the player who is practising.
  const pb = await newPlayer(browser, b);
  live = [pa, pb];
  await openQuickMatch(pb.page);
  await findMatch(pb.page);
  await expect(pb.page.getByRole('button', { name: /Cancel Search/ })).toBeVisible();
  await pb.page.waitForTimeout(6_000); // no ticket for A exists, so there is nobody to pair with
  await expect(pb.page.getByText(/Match found|Opponent found/i)).toHaveCount(0);
  await expect(pb.page.getByRole('button', { name: /Cancel Search/ })).toBeVisible();

  await attachEvidence(info, 'fritz-offer', { offerAfterMs: waited.ms, registrations });
  await closeAll(pa, pb);
});

test('12b. two players who find each other quickly never see the offer', async ({ browser }) => {
  const [a, b] = await Promise.all([makeAccount('ga'), makeAccount('gb')]);
  const pa = await newPlayer(browser, a);
  const pb = await newPlayer(browser, b);
  live = [pa, pb];
  await Promise.all([openQuickMatch(pa.page), openQuickMatch(pb.page)]);
  await Promise.all([findMatch(pa.page), findMatch(pb.page)]);
  await expect(pa.page.getByRole('button', { name: /Play Fritz instead \(unrated\)/ })).toHaveCount(0);
  await expect(pa.page.locator('.game-screen').first()).toBeVisible({ timeout: 60_000 });
  await expect(pa.page.locator('[data-ui="unrated-practice-chip"]')).toHaveCount(0);
});
