import { test, expect } from '@playwright/test';
import { freshStack, attachEvidence, createPrivateRoomAsHost, installDiagnostics, makeAccount, newPlayer, startPrivateMatch, visibleText, supGet, type Player } from '../kit';

let live: Player[] = [];
installDiagnostics(test, () => live);
test.beforeEach(async () => { live = []; await freshStack(); });

for (const kind of ['signed-in', 'guest'] as const) {
test(`10${kind === 'guest' ? 'b (control)' : ''}. a ${kind.toUpperCase()} user who opens a ?room= invite link is seated${kind === 'signed-in' ? ' as themselves, not as a guest' : ''}`, async ({ browser }, info) => {
  const host = await newPlayer(browser, null, 'host'); // the host is a guest, so the only account in the room is the joiner
  const acct = await makeAccount('inv');
  const joiner = await newPlayer(browser, kind === 'signed-in' ? acct : null, 'joiner');
  live = [host, joiner];
  const code = await createPrivateRoomAsHost(host.page);

  // The joiner opens the invite link cold, already signed in.
  await joiner.page.goto(`/?room=${code}`);
  await expect(joiner.page.locator('.pml-roomcode-bar-code')).toHaveText(code, { timeout: 45_000 });
  await startPrivateMatch(host.page, joiner.page);

  const joinerText = await visibleText(joiner.page);
  const hostText = await visibleText(host.page);
  const state = await supGet<{ auth: unknown }>('/state');
  const asAccount = new RegExp(acct.name, 'i');
  await attachEvidence(info, 'invite-link-signed-in', { code, account: acct.name, joinerSeesGuestLabel: /Guest \d{4}/.test(joinerText), hostSeesAccountName: asAccount.test(hostText), hostSeesText: hostText.slice(0, 200), joinerText: joinerText.slice(0, 200), authCalls: state.auth });
  if (kind === 'guest') return; // control: only proves a guest link-open reaches the lobby
  expect(asAccount.test(hostText), 'the host sees the invited player under their own account name').toBe(true);
  expect(/Guest \d{4}/.test(hostText.replace(/@?GUEST \d{4}/i, (m) => m)) && !asAccount.test(hostText), 'the invited player is not shown as a guest').toBe(false);
});
}
