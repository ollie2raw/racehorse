import { test, expect, type Page } from '@playwright/test';
import { freshStack, attachEvidence, createPrivateRoomAsHost, installDiagnostics, makeAccount, newPlayer, passPreGameDraw, startPrivateMatch, supGet, visibleText, yourTurn, type Player } from '../kit';

let live: Player[] = [];
installDiagnostics(test, () => live);
test.beforeEach(async () => { live = []; await freshStack(); });

const HAND_TILE = '.hand-area:not(.pre-game-draw-hand-dock) .domino-tile, .wl-hand-area:not(.pre-game-draw-hand-dock) .domino-tile';

/** One action by this player, judged from the UI alone (works in a production build, which has no socket test hook): their hand changes. */
async function oneUiMove(page: Page): Promise<'placed' | 'drew'> {
  await expect(yourTurn(page)).toBeVisible({ timeout: 90_000 });
  const tiles = page.locator(HAND_TILE);
  const before = await tiles.count();
  const changed = async () => (await tiles.count()) !== before;
  for (let i = 0; i < before && !(await changed()); i += 1) {
    await page.keyboard.press('Escape').catch(() => {});
    await tiles.nth(i).click({ timeout: 5_000 }).catch(() => {});
    const zone = page.locator('button.placement-zone.active').first();
    if (await zone.isVisible({ timeout: 1_000 }).catch(() => false)) await zone.click().catch(() => {});
    await expect.poll(changed, { timeout: 4_000 }).toBeTruthy().catch(() => undefined);
  }
  if (!(await changed())) {
    await page.locator('[class*="boneyard"]').first().click({ force: true, timeout: 3_000 }).catch(() => {});
    await expect.poll(changed, { timeout: 10_000, message: 'neither a placement nor a draw changed the hand' }).toBeTruthy();
    return 'drew';
  }
  return 'placed';
}

for (const kind of ['signed-in', 'guest'] as const) {
  test(`10${kind === 'guest' ? 'b' : ''}. a ${kind.toUpperCase()} user who opens a ?room= invite link is seated${kind === 'signed-in' ? ' as themselves, not as a guest' : ''} and can play a move`, async ({ browser }, info) => {
    const host = await newPlayer(browser, null, 'host'); // the host is a guest, so the only account in the room is the joiner
    const acct = await makeAccount('inv');
    const joiner = await newPlayer(browser, kind === 'signed-in' ? acct : null, 'joiner');
    live = [host, joiner];
    const code = await createPrivateRoomAsHost(host.page);

    // The joiner opens the invite link cold.
    await joiner.page.goto(`/?room=${code}`);
    await expect(joiner.page.locator('.pml-roomcode-bar-code')).toHaveText(code, { timeout: 45_000 });
    const hostLobby = await visibleText(host.page);
    // Server truth at the lobby stage (before the match starts): how many room:join calls reached the server, as whom.
    const lobbyLog = (await supGet<{ log: string[] }>('/log?n=400')).log;
    await attachEvidence(info, 'invite-link-lobby', {
      kind,
      joinCallsAtLobby: lobbyLog.filter((l) => l.includes('[room:join] socket=')).length,
      identityAtLobby: lobbyLog.filter((l) => l.includes('[room:join] identity')).map((l) => l.replace(/.*"msg":"/, '').slice(0, 120)),
      hostLobbyShowsAccountName: kind === 'signed-in' ? new RegExp(acct.name, 'i').test(hostLobby) : null,
    });
    await startPrivateMatch(host.page, joiner.page);
    await Promise.all([passPreGameDraw(host.page), passPreGameDraw(joiner.page)]);

    const hostText = await visibleText(host.page);
    const asAccount = new RegExp(acct.name, 'i');
    const hostSeesAccount = asAccount.test(hostText) || asAccount.test(hostLobby);
    // Server-side truth: how many room:join calls reached the server for this room, and under which identity.
    const log = (await supGet<{ log: string[] }>('/log?n=400')).log;
    const joinLines = log.filter((l) => l.includes('[room:join] socket='));
    const identityLines = log.filter((l) => l.includes('[room:join] identity'));
    const moves: string[] = [];
    let movesError: string | null = null;
    try {
      const moved = new Set<Player>();
      for (let turn = 0; turn < 8 && moved.size < 2; turn += 1) {
        // Whoever is on turn acts; draws can hand the turn back, so loop until each player has acted once.
        let mover: Player | null = null;
        await expect.poll(async () => {
          for (const p of [host, joiner]) if (await yourTurn(p.page).isVisible().catch(() => false)) { mover = p; return true; }
          return false;
        }, { timeout: 90_000, message: 'neither player ever got the turn' }).toBeTruthy();
        const p = mover as Player | null;
        if (!p) continue;
        moves.push(`${p === host ? 'host' : 'joiner'}:${await oneUiMove(p.page)}`);
        moved.add(p);
      }
    } catch (e) { movesError = e instanceof Error ? e.message.slice(0, 160) : String(e); }
    await attachEvidence(info, 'invite-link', { kind, code, account: kind === 'signed-in' ? acct.name : null, hostSeesAccount, hostSeesGuestLabelForJoiner: /Guest \d{4}[\s\S]*Guest \d{4}/.test(hostLobby), joinCallsOnServer: joinLines.length, identityLines: identityLines.map((l) => l.replace(/.*"msg":"/, '').slice(0, 120)), moves, movesError });
    expect(joinLines.length, 'exactly one room:join reached the server').toBe(1);
    if (kind === 'signed-in') expect(hostSeesAccount, 'the host sees the invited player under their own account name, not as a guest').toBe(true);
    expect(movesError).toBeNull();
    expect(moves.some((m) => m.startsWith('host:')), 'the host played a move').toBe(true);
    expect(moves.some((m) => m.startsWith('joiner:')), 'the invited player played a move').toBe(true);
  });
}
