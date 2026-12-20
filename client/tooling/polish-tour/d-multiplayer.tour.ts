import { test, expect, type Page } from '@playwright/test';
import { only, shot, note, have, visibleText, newGuest, newPlayer, type Viewport } from './lib';
import { makeRunIdentity, startPrivateMatchFromLobby, tryPlayOneHandTileIfMyTurn, forceSocketTransportDown, restoreSocketTransport, waitForMultiplayerSocketConnected } from '../../e2e/helpers/multiplayerMatch';

/**
 * Multiplayer. What the local no-database server can really do: private rooms for guests (create, wait, join by code, join by link,
 * a real two-player game, the opponent dropping, our own connection dropping and recovering). Rated Quick Match needs a verified account
 * and the server cannot verify tokens without Supabase, so Quick Match is captured only up to "searching". The idle warning (rated only)
 * and the match-found offer cannot be reached here. Game-over and rematch states are rendered from the e2e harness pages (the real
 * GameOverOverlay with fixture data), which is labelled in the audit.
 */
async function connected(page: Page) {
  await waitForMultiplayerSocketConnected(page);
}

for (const vp of only()) {
  test(`D1 quick match idle and searching ${vp.id}`, async ({ browser }) => {
    const ctx = await browser.newContext();
    const a = await newPlayer(ctx, vp, 'tour-qm-a', 'tour_alice');
    try {
      await a.goto('/multiplayer');
      await connected(a);
      if (!have(vp, 'mq-01-quick-idle')) await shot(a, vp, 'mq-01-quick-idle');
      await a.getByRole('button', { name: /find match/i }).first().click();
      await a.waitForTimeout(2500);
      if (!have(vp, 'mq-02-searching')) await shot(a, vp, 'mq-02-searching');
      await note('copy', { screen: 'quick searching', vp: vp.id, text: await visibleText(a) });
      await a.getByRole('button', { name: /cancel search/i }).first().click().catch(() => {});
      await a.waitForTimeout(800);
      if (!have(vp, 'mq-03-cancelled')) await shot(a, vp, 'mq-03-cancelled');
    } finally { await ctx.close(); }
  });

  test(`D3 private room, real game, disconnects ${vp.id}`, async ({ browser }) => {
    test.setTimeout(10 * 60_000);
    const ctxA = await browser.newContext(); const ctxB = await browser.newContext(); const ctxC = await browser.newContext();
    const ia = makeRunIdentity('a', `tour${vp.id}${Date.now()}`); const ib = makeRunIdentity('b', `tour${vp.id}${Date.now()}`);
    const host = await newGuest(ctxA, vp, ia.guestId, ia.username);
    const guest = await newGuest(ctxB, vp, ib.guestId, ib.username);
    const tag = 'mp';
    try {
      await host.goto('/multiplayer/private'); await connected(host);
      await host.getByRole('tab', { name: /Create lobby/i }).click();
      await host.waitForTimeout(600);
      if (!have(vp, `${tag}-01-create-form`)) await shot(host, vp, `${tag}-01-create-form`);
      await host.locator('.pml-panel-footer').getByRole('button', { name: /^Create lobby/i }).click();
      const codeLoc = host.locator('.pml-roomcode-bar-code');
      await expect(codeLoc).toBeVisible({ timeout: 20_000 });
      const code = (await codeLoc.innerText()).trim().toUpperCase();
      await host.waitForTimeout(800);
      if (!have(vp, `${tag}-02-waiting-for-opponent`)) await shot(host, vp, `${tag}-02-waiting-for-opponent`);
      await note('copy', { screen: 'private waiting', vp: vp.id, text: await visibleText(host) });

      await guest.goto('/multiplayer/private'); await connected(guest);
      await guest.getByRole('tab', { name: /Join lobby/i }).click();
      await guest.getByPlaceholder('ROOM CODE').fill(code);
      await guest.waitForTimeout(500);
      if (!have(vp, `${tag}-03-join-by-code`)) await shot(guest, vp, `${tag}-03-join-by-code`);
      await guest.locator('.claude-mode-join-box').getByRole('button', { name: /^Join$/i }).click();
      await expect(guest.locator('.pml-roomcode-bar-code, .game-screen').first()).toBeVisible({ timeout: 30_000 });
      await guest.waitForTimeout(1200);
      if (!have(vp, `${tag}-04-joined-guest`)) await shot(guest, vp, `${tag}-04-joined-guest`);
      if (!have(vp, `${tag}-05-joined-host`)) await shot(host, vp, `${tag}-05-joined-host`);

      // by link, the app's real format (?room=CODE on the current URL), as a third player: the room is full, so this is also the message
      // a link-follower sees when they arrive too late
      const third = await newGuest(ctxC, vp, makeRunIdentity('a', `tourc${vp.id}${Date.now()}`).guestId, 'Guest 7777');
      await third.goto(`/?room=${code}`);
      await third.waitForTimeout(1200);
      if (!have(vp, `${tag}-06-by-link-full-room`)) await shot(third, vp, `${tag}-06-by-link-full-room`);
      await third.waitForTimeout(1500);
      if (!have(vp, `${tag}-06b-by-link-full-room-later`)) await shot(third, vp, `${tag}-06b-by-link-full-room-later`);
      await note('copy', { screen: 'private by link (full room)', vp: vp.id, text: await visibleText(third) });
      await third.close();
      // a valid link: a fresh room joined straight from its link
      const ctxD = await browser.newContext(); const ctxE = await browser.newContext();
      const host2 = await newGuest(ctxD, vp, makeRunIdentity('a', `tourd${vp.id}${Date.now()}`).guestId, 'Guest 4242');
      const guest2 = await newGuest(ctxE, vp, makeRunIdentity('b', `toure${vp.id}${Date.now()}`).guestId, 'Guest 4343');
      try {
        await host2.goto('/multiplayer/private'); await connected(host2);
        await host2.getByRole('tab', { name: /Create lobby/i }).click();
        await host2.locator('.pml-panel-footer').getByRole('button', { name: /^Create lobby/i }).click();
        const code2 = (await host2.locator('.pml-roomcode-bar-code').innerText()).trim().toUpperCase();
        await guest2.goto(`/?room=${code2}`);
        await guest2.waitForTimeout(1500);
        if (!have(vp, `${tag}-06c-by-link-valid-1`)) await shot(guest2, vp, `${tag}-06c-by-link-valid-1`);
        await guest2.waitForTimeout(3000);
        if (!have(vp, `${tag}-06d-by-link-valid-2`)) await shot(guest2, vp, `${tag}-06d-by-link-valid-2`);
        await note('copy', { screen: 'private by valid link', vp: vp.id, text: await visibleText(guest2) });
      } finally { await ctxD.close(); await ctxE.close(); }

      // A real game needs the server to persist the match (a database); with none the host's Start Match answers "Hand update couldn't be
      // saved". Set TOUR_REAL_GAME=1 against a server with a database to capture the live in-game states too.
      if (!process.env.TOUR_REAL_GAME) return;
      try {
        await startPrivateMatchFromLobby(host, guest);
      } catch (e) {
        await shot(host, vp, `${tag}-07x-start-failed-host`); await shot(guest, vp, `${tag}-07x-start-failed-guest`);
        await note('failures', { vp: vp.id, step: 'start match', host: (await visibleText(host)).slice(0, 300), guest: (await visibleText(guest)).slice(0, 300), error: String(e).slice(0, 120) });
        throw e;
      }
      await host.waitForTimeout(1500);
      if (!have(vp, `${tag}-07-ingame-host`)) await shot(host, vp, `${tag}-07-ingame-host`);
      if (!have(vp, `${tag}-08-ingame-guest`)) await shot(guest, vp, `${tag}-08-ingame-guest`);
      for (let i = 0; i < 10; i += 1) { await tryPlayOneHandTileIfMyTurn(host).catch(() => false); await tryPlayOneHandTileIfMyTurn(guest).catch(() => false); await host.waitForTimeout(1300); }
      if (!have(vp, `${tag}-09-ingame-mid`)) await shot(host, vp, `${tag}-09-ingame-mid`);

      // our own connection drops and comes back
      await forceSocketTransportDown(host, ctxA);
      await host.getByText(/reconnecting|connection lost/i).first().waitFor({ state: 'visible', timeout: 25_000 }).catch(() => {});
      await host.waitForTimeout(700);
      if (!have(vp, `${tag}-10-own-reconnecting`)) await shot(host, vp, `${tag}-10-own-reconnecting`);
      await note('copy', { screen: 'own reconnecting', vp: vp.id, text: await visibleText(host) });
      await restoreSocketTransport(host, ctxA);
      await host.waitForTimeout(6000);
      if (!have(vp, `${tag}-11-own-recovered`)) await shot(host, vp, `${tag}-11-own-recovered`);

      // the opponent drops
      await guest.close({ runBeforeUnload: false }).catch(() => {});
      await host.getByText(/opponent disconnected/i).first().waitFor({ state: 'visible', timeout: 30_000 }).catch(() => {});
      await host.waitForTimeout(1500);
      if (!have(vp, `${tag}-12-opponent-disconnected`)) await shot(host, vp, `${tag}-12-opponent-disconnected`);
      await note('copy', { screen: 'opponent disconnected', vp: vp.id, text: await visibleText(host) });
    } finally {
      await ctxA.close(); await ctxB.close(); await ctxC.close();
    }
  });

  // Real components, fixture data (the e2e harness pages): the game-over card and its rematch states, the Fritz result, the banner.
  test(`D4 harness-rendered result states ${vp.id}`, async ({ page }) => {
    const states: Array<[string, string]> = [
      ['mh-01-mp-win', '/e2e/harness/mp-result.html?series=2-1'],
      ['mh-02-mp-loss', '/e2e/harness/mp-result.html?series=1-2&lost=1'],
      ['mh-03-mp-rematch-requested', '/e2e/harness/mp-result.html?series=2-1&requested=1'],
      ['mh-04-mp-opponent-left', '/e2e/harness/mp-result.html?left=1'],
      ['mh-05-fritz-result-win', '/e2e/harness/fritz-result.html?view=ready&rating=1&series=2-1'],
      ['mh-06-fritz-result-loss', '/e2e/harness/fritz-result.html?view=ready&lost=1'],
      ['mh-09-mp-ingame-opp-turn', '/tooling/polish-tour/harness/live-match.html?score=22'],
      ['mh-10-mp-ingame-my-turn', '/tooling/polish-tour/harness/live-match.html?score=22&turn=me'],
      ['mh-11-mp-opponent-disconnected', '/tooling/polish-tour/harness/live-match.html?opp=1'],
      ['mh-12-mp-own-reconnecting', '/tooling/polish-tour/harness/live-match.html?recovery=reconnecting'],
      ['mh-13-mp-own-syncing', '/tooling/polish-tour/harness/live-match.html?recovery=resyncing'],
      ['mh-14-mp-own-recovery-failed', '/tooling/polish-tour/harness/live-match.html?recovery=failed'],
      ['mh-15-mp-idle-warning', '/tooling/polish-tour/harness/live-match.html?turn=me&idle=1'],
      ['mh-07-opponent-banner', '/e2e/harness/opponent-disconnect.html?msg=waiting'],
      ['mh-08-opponent-banner-long', '/e2e/harness/opponent-disconnect.html?msg=waiting&long=1'],
    ];
    for (const [name, url] of states) {
      if (have(vp, name)) continue;
      try {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        await page.goto(url);
        await page.evaluate((safe) => {
          const root = document.documentElement; root.classList.add('rh-native');
          root.style.setProperty('--rh-safe-left', `${safe.l}px`); root.style.setProperty('--rh-safe-right', `${safe.r}px`); root.style.setProperty('--rh-safe-bottom', `${safe.b}px`);
        }, vp.safe);
        await page.waitForTimeout(1200);
        await shot(page, vp, name);
        await note('copy', { screen: name, vp: vp.id, text: await visibleText(page) });
      } catch (e) { await note('failures', { vp: vp.id, name, error: String(e).slice(0, 160) }); }
    }
  });
}
void (null as unknown as Viewport);
