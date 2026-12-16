/**
 * Shared helpers for the multiplayer playtest scenarios. Everything talks to the LOCAL supervisor, the LOCAL fake
 * Supabase and the LOCAL game server; the helpers refuse any other host.
 */
import { randomUUID } from 'node:crypto';
import { expect, type Browser, type BrowserContext, type Page, type TestInfo } from '@playwright/test';
import { CLIENT_URL, SUPERVISOR_URL } from './ports';

export const SESSION_KEY = 'sb-127-auth-token'; // supabase-js: sb-<first label of the host>-auth-token (127.0.0.1)
export const GAME_SCREEN = '.game-screen';

export type Account = { id: string; name: string; token: string };

export async function sup<T = Record<string, unknown>>(route: string, body: object = {}): Promise<T> {
  if (!SUPERVISOR_URL.startsWith('http://127.0.0.1:')) throw new Error('refusing non-local supervisor');
  const res = await fetch(`${SUPERVISOR_URL}${route}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(90_000) });
  const out = (await res.json()) as T & { ok?: boolean; error?: string };
  if (out.ok === false) throw new Error(`supervisor ${route} failed: ${out.error ?? 'unknown'}`);
  return out;
}

/** Fresh stub data AND a freshly restarted game server (no in-memory rooms, queue or caches carried between tests). */
export async function freshStack(): Promise<void> {
  await sup('/reset');
  await sup('/restart');
}

export async function supGet<T = Record<string, unknown>>(route: string): Promise<T> {
  const res = await fetch(`${SUPERVISOR_URL}${route}`, { signal: AbortSignal.timeout(15_000) });
  return (await res.json()) as T;
}

/** A signed-in account known to the fake Supabase (profile row seeded). Tokens are `tok_<uuid>[_n]`. */
export async function makeAccount(label: string): Promise<Account> {
  const id = randomUUID();
  const name = `${label}${id.slice(0, 4)}`.replace(/[^a-zA-Z0-9]/g, '');
  await sup('/seed', {
    table: 'profiles',
    rows: [{ id, username: name, glicko_rating: 1500, glicko_rd: 200, glicko_vol: 0.06, ranked_games_played: 30, provisional: false, peak_rating: 1500 }],
  });
  return { id, name, token: `tok_${id}` };
}

function sessionFor(account: Account, token = account.token) {
  const now = Math.floor(Date.now() / 1000);
  return {
    access_token: token,
    token_type: 'bearer',
    expires_in: 3600 * 24 * 365,
    expires_at: now + 3600 * 24 * 365,
    refresh_token: `refresh_${account.id}`,
    user: { id: account.id, aud: 'authenticated', role: 'authenticated', email: `${account.name}@mp-playtest.invalid`, app_metadata: {}, user_metadata: { username: account.name }, created_at: '2026-01-01T00:00:00.000Z' },
  };
}

export type Player = { context: BrowserContext; page: Page; account: Account | null; name: string; events: string[] };

/** A new iPhone-sized browser context, signed in as `account` (or a guest when null). */
export async function newPlayer(browser: Browser, account: Account | null, guestLabel = 'g'): Promise<Player> {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true,
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
    baseURL: CLIENT_URL,
  });
  const guestId = `guest_pt_${guestLabel}_${randomUUID().slice(0, 8)}`;
  const guestName = `Guest ${String(Math.floor(Math.random() * 9000) + 1000)}`;
  await context.addInitScript(
    ({ session, key, guestId: gid, guestName: gname, isGuest }) => {
      window.localStorage.setItem('hasSeenWelcome', '1');
      if (session) window.localStorage.setItem(key, JSON.stringify(session));
      if (isGuest) {
        if (!window.localStorage.getItem('racehorse_guest_identity_v1')) window.localStorage.setItem('racehorse_guest_identity_v1', gid);
        if (!window.localStorage.getItem('racehorse_guest_display_name_v1')) window.localStorage.setItem('racehorse_guest_display_name_v1', gname);
      }
    },
    { session: account ? sessionFor(account) : null, key: SESSION_KEY, guestId, guestName, isGuest: !account },
  );
  const page = await context.newPage();
  const events: string[] = [];
  page.on('pageerror', (e) => events.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (['warning', 'error'].includes(m.type()) || /socket|reconnect|disconnect|room|queue|match/i.test(m.text())) events.push(`console.${m.type()}: ${m.text().slice(0, 240)}`); });
  return { context, page, account, name: account?.name ?? guestName, events };
}

/** Swap the stored access token (a token the fake auth has not seen, so a reconnect must verify it upstream). */
export async function freshToken(player: Player): Promise<string> {
  if (!player.account) throw new Error('guest has no token');
  const token = `${player.account.token}_${randomUUID().slice(0, 6)}`;
  await player.context.addInitScript(
    ({ session, key }) => { window.localStorage.setItem(key, JSON.stringify(session)); },
    { session: sessionFor(player.account, token), key: SESSION_KEY },
  );
  return token;
}

export async function gotoMultiplayer(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Racehorse home' })).toBeVisible({ timeout: 30_000 });
  await page.getByText('Multi', { exact: true }).locator('visible=true').first().click();
  await expect(page.locator('.mm-page.multiplayer-hub, .mm-page.mm-mp-bridge, .pml-root.pml-mp-bridge').first()).toBeVisible({ timeout: 20_000 });
  await expect.poll(async () => /\d+\s+online/i.test((await page.locator('.mp-topbar__status-text').first().textContent().catch(() => '')) ?? ''), { timeout: 30_000 }).toBeTruthy();
}

/** Open the quick-match search screen and wait until Find Match is usable. */
export async function openQuickMatch(page: Page): Promise<void> {
  await gotoMultiplayer(page);
  const tab = page.getByRole('tab', { name: /Quick|Match|Ranked/i }).first();
  if (await tab.isVisible().catch(() => false)) await tab.click();
  await expect(page.getByRole('button', { name: /Find Match/i })).toBeEnabled({ timeout: 30_000 });
}

export const findMatch = (page: Page) => page.getByRole('button', { name: /Find Match/i }).click();
export const cancelSearch = (page: Page) => page.getByRole('button', { name: /Cancel Search/i }).click();

/** The game board needs landscape on a phone ("Rotate to Play" otherwise): turn the iPhone sideways. */
export const rotateToLandscape = (page: Page) => page.setViewportSize({ width: 844, height: 390 });
export const rotateToPortrait = (page: Page) => page.setViewportSize({ width: 390, height: 844 });

export async function waitForGame(page: Page, timeout = 60_000): Promise<void> {
  await expect(page.locator(GAME_SCREEN)).toBeVisible({ timeout });
  await rotateToLandscape(page);
}

export async function closeAll(...players: Player[]): Promise<void> {
  for (const p of players) await p.context.close().catch(() => {});
}

export async function attachEvidence(info: TestInfo, name: string, data: unknown): Promise<void> {
  await info.attach(name, { body: JSON.stringify(data, null, 2), contentType: 'application/json' });
}

/** Run an action and return how long it took, for the timing column of the report. */
export async function timed<T>(fn: () => Promise<T>): Promise<{ value: T; ms: number }> {
  const t0 = Date.now();
  const value = await fn();
  return { value, ms: Date.now() - t0 };
}

// ---------------------------------------------------------------------------------------------------------------
// Playing: authoritative `state:update` sequence numbers (via the dev-only socket hook the e2e harness already uses)
// are the clock; nothing here sleeps for a fixed time.
// ---------------------------------------------------------------------------------------------------------------
type ProbeWindow = Window & { __mpptLog?: Array<{ at: number; seq: number | null }>; __racehorseE2eSocket?: { on?: (e: string, h: (p: unknown) => void) => void } };
const LIVE_TILE = '.hand-area:not(.pre-game-draw-hand-dock) .domino-tile, .wl-hand-area:not(.pre-game-draw-hand-dock) .domino-tile';
export const YOUR_TURN = '.wl-turn-label.your-turn, .rh-turn-label.your-turn, .rh-turn-status.your-turn, [class*="turn"][class*="your-turn"]';

/** Record every authoritative state sequence this page sees. Safe to call again after a reconnect or reload. */
/** The "your move" indicator, by class or by its visible text. */
export const yourTurn = (page: Page) => page.locator(YOUR_TURN).or(page.getByText(/^\s*your move\s*$/i)).first();

export async function attachSequenceProbe(page: Page): Promise<void> {
  await expect.poll(() => page.evaluate(() => Boolean((window as ProbeWindow).__racehorseE2eSocket)), { timeout: 30_000 }).toBeTruthy();
  await page.evaluate(() => {
    const w = window as ProbeWindow & { __mpptHooked?: unknown };
    w.__mpptLog = w.__mpptLog ?? [];
    const sock = w.__racehorseE2eSocket;
    if (!sock?.on || w.__mpptHooked === sock) return;
    w.__mpptHooked = sock;
    sock.on('state:update', (payload: unknown) => {
      const rec = payload as { state?: { sequence?: number }; sequence?: number };
      const seq = rec?.state?.sequence ?? rec?.sequence;
      w.__mpptLog!.push({ at: Date.now(), seq: typeof seq === 'number' ? seq : null });
    });
  });
}

/** Forget every sequence seen so far (after a reconnect or restart, so old numbers cannot satisfy a new wait). */
export async function resetSequenceLog(page: Page): Promise<void> {
  await page.evaluate(() => { (window as ProbeWindow).__mpptLog = []; });
}

export async function lastSequence(page: Page): Promise<number> {
  return page.evaluate(() => {
    const log = (window as ProbeWindow).__mpptLog ?? [];
    for (let i = log.length - 1; i >= 0; i -= 1) if (log[i].seq !== null) return log[i].seq as number;
    return -1;
  });
}

/** Pre-game "draw for first turn": pick a tile until the real hand shows. */
export async function passPreGameDraw(page: Page): Promise<void> {
  await expect.poll(async () => {
    if (await page.locator(LIVE_TILE).first().isVisible().catch(() => false)) return true;
    const pickable = page.locator('.pre-game-draw-board__tile-slot.is-pickable').first();
    if (await pickable.isVisible().catch(() => false)) await pickable.click().catch(() => {});
    return false;
  }, { timeout: 60_000 }).toBeTruthy();
}

/** Make ONE move for this player: wait for their turn, try tiles (then draw / pass) until the sequence advances. */
export async function playOneMove(page: Page, timeout = 90_000): Promise<{ seq: number; kind: 'placed' | 'drew-or-passed' }> {
  await expect(yourTurn(page)).toBeVisible({ timeout });
  const before = await lastSequence(page);
  const advanced = async () => (await lastSequence(page)) > before;
  const tiles = page.locator(LIVE_TILE);
  let kind: 'placed' | 'drew-or-passed' = 'placed';
  for (let pass = 0; pass < 2 && !(await advanced()); pass += 1) {
    const count = await tiles.count();
    for (let i = 0; i < count && !(await advanced()); i += 1) {
      await page.keyboard.press('Escape').catch(() => {}); // drop any half-selected tile before trying the next
      await tiles.nth(i).click({ timeout: 5_000 }).catch(() => {});
      const end = page.locator('button.placement-zone.active').first();
      if (await end.isVisible({ timeout: 1_000 }).catch(() => false)) await end.click().catch(() => {});
      const ok = await expect.poll(advanced, { timeout: 4_000 }).toBeTruthy().then(() => true, () => false);
      if (ok) break;
    }
  }
  if (!(await advanced())) {
    kind = 'drew-or-passed';
    // No playable tile: the game asks the player to tap the boneyard ("Tap a tile to draw"), or offers Pass.
    const boneyard = page.locator('[class*="boneyard"]').first();
    const pass = page.getByRole('button', { name: /^pass/i }).first();
    if (await pass.isVisible().catch(() => false)) await pass.click({ timeout: 3_000 }).catch(() => {});
    else if (await boneyard.isVisible().catch(() => false)) await boneyard.click({ force: true, timeout: 3_000 }).catch(() => {});
    else {
      const b = page.getByRole('button', { name: /draw|boneyard/i }).first();
      if (await b.isVisible().catch(() => false)) await b.click({ timeout: 3_000 }).catch(() => {});
    }
  }
  const buttons = async () => (await page.getByRole('button').allInnerTexts().catch(() => [])).map((t) => t.replace(/\s+/g, ' ').trim()).filter(Boolean).slice(0, 14).join(' | ');
  await expect.poll(advanced, { timeout: 15_000, message: `no authoritative state update after this player moved (tiles=${await tiles.count()}, buttons: ${await buttons()})` }).toBeTruthy();
  return { seq: await lastSequence(page), kind };
}

export type MoveLog = Array<{ player: string; seq: number; kind: string; ms: number }>;

/** Alternate by whoever is on turn (draws can hand the turn back), until each player has made `eachMoves` moves. */
export async function playUntilEachMoved(players: Player[], eachMoves: number, timeout = 180_000): Promise<MoveLog> {
  const counts = new Map(players.map((p) => [p, 0] as const)) as Map<Player, number>;
  const log: MoveLog = [];
  const deadline = Date.now() + timeout;
  while ([...counts.values()].some((n) => n < eachMoves)) {
    if (Date.now() > deadline) throw new Error(`timed out playing; counts=${JSON.stringify(players.map((p) => [p.name, counts.get(p)]))} log=${JSON.stringify(log)}`);
    let mover: Player | null = null;
    await expect.poll(async () => {
      const on: Player[] = [];
      for (const p of players) if (await yourTurn(p.page).isVisible().catch(() => false)) on.push(p);
      if (on.length !== 1) return false; // both or neither showing the pill: a transition, wait for it to settle
      mover = on[0];
      return true;
    }, { timeout: 60_000, message: 'neither player ever got the turn' }).toBeTruthy();
    const p = mover as Player | null;
    if (!p) continue;
    const t0 = Date.now();
    const r = await playOneMove(p.page, 30_000);
    counts.set(p, (counts.get(p) ?? 0) + 1);
    log.push({ player: p.name, seq: r.seq, kind: r.kind, ms: Date.now() - t0 });
  }
  return log;
}


/** Call once per spec file: on failure, attach the server's recent log and each player's page errors. */
export function installDiagnostics(test: { afterEach: (fn: (args: object, info: TestInfo) => Promise<void>) => void }, getPlayers: () => Player[]): void {
  test.afterEach(async ({}, info) => {
    const players = getPlayers();
    if (info.status === info.expectedStatus) { await closeAll(...players); return; }
    const log = await supGet<{ log?: string[] }>('/log?n=80').catch(() => ({ log: ['(supervisor unreachable)'] }));
    await info.attach('server-log.txt', { body: (log.log ?? []).join('\n'), contentType: 'text/plain' });
    const snaps = [];
    for (const p of getPlayers()) {
      const text = await p.page.locator('body').innerText({ timeout: 3_000 }).catch(() => '(page closed)');
      snaps.push({ name: p.name, visibleText: text.replace(/\s+/g, ' ').slice(0, 500), seq: await lastSequence(p.page).catch(() => null), errors: p.events.slice(-25) });
    }
    await info.attach('page-state.json', { body: JSON.stringify(snaps, null, 2), contentType: 'application/json' });
    await closeAll(...players);
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Socket event watching (event-driven waits) and fault injection on the page's own socket.
// ---------------------------------------------------------------------------------------------------------------
type EvWindow = Window & {
  __mpptEvents?: Array<{ name: string; at: number; payload: unknown }>;
  __mpptWatched?: unknown;
  __racehorseE2eSocket?: { onAny?: (h: (name: string, ...a: unknown[]) => void) => void; emit?: (...a: unknown[]) => unknown; connected?: boolean; connect?: () => void; disconnect?: () => void; io?: { engine?: { close?: () => void } } };
};

/** Record every socket event this page receives. Re-call after a reload (a new socket object). */
export async function watchEvents(page: Page): Promise<void> {
  await expect.poll(() => page.evaluate(() => Boolean((window as EvWindow).__racehorseE2eSocket?.onAny)), { timeout: 30_000 }).toBeTruthy();
  await page.evaluate(() => {
    const w = window as EvWindow;
    w.__mpptEvents = w.__mpptEvents ?? [];
    const sock = w.__racehorseE2eSocket;
    if (!sock?.onAny || w.__mpptWatched === sock) return;
    w.__mpptWatched = sock;
    sock.onAny((name: string, ...args: unknown[]) => { w.__mpptEvents!.push({ name, at: Date.now(), payload: args[0] }); });
  });
}

export async function events(page: Page, name?: string) {
  return page.evaluate((n) => ((window as EvWindow).__mpptEvents ?? []).filter((e) => !n || e.name === n), name);
}

export async function waitEvent(page: Page, name: string, timeout = 45_000): Promise<{ at: number; payload: unknown }> {
  await expect.poll(async () => (await events(page, name)).length, { timeout, message: `socket event ${name} never arrived` }).toBeGreaterThan(0);
  const all = await events(page, name);
  return all[all.length - 1] as { at: number; payload: unknown };
}

/** Make this page's client never send `room:join` (it simulates a player who never takes the seat). */
export async function dropRoomJoin(page: Page): Promise<void> {
  await expect.poll(() => page.evaluate(() => Boolean((window as EvWindow).__racehorseE2eSocket?.emit)), { timeout: 30_000 }).toBeTruthy();
  await page.evaluate(() => {
    const sock = (window as EvWindow).__racehorseE2eSocket as { emit: (...a: unknown[]) => unknown; __mpptPatched?: boolean };
    if (sock.__mpptPatched) return;
    sock.__mpptPatched = true;
    const real = sock.emit.bind(sock);
    sock.emit = (...args: unknown[]) => (args[0] === 'room:join' ? sock : real(...args));
  });
}

/** Tear the socket transport down and bring it back as a NEW connection (the page and the room code survive). */
export async function dropAndRestoreSocket(page: Page): Promise<void> {
  await page.evaluate(() => { (window as EvWindow).__racehorseE2eSocket?.io?.engine?.close?.(); });
}

export async function socketConnected(page: Page): Promise<boolean> {
  return page.evaluate(() => (window as EvWindow).__racehorseE2eSocket?.connected === true);
}

export async function visibleText(page: Page): Promise<string> {
  return (await page.locator('body').innerText({ timeout: 3_000 }).catch(() => '')).replace(/\s+/g, ' ').trim();
}

// ----- private lobby (two guests) ------------------------------------------------------------------------------
export async function createPrivateRoomAsHost(page: Page): Promise<string> {
  await gotoMultiplayer(page);
  const priv = page.getByRole('tab', { name: /Private/i }).or(page.getByRole('button', { name: /^Private$/i })).first();
  await priv.click();
  await page.getByRole('tab', { name: /Create lobby/i }).click();
  await page.locator('.pml-panel-footer').getByRole('button', { name: /^Create lobby/i }).click();
  const code = page.locator('.pml-roomcode-bar-code');
  await expect(code).toBeVisible({ timeout: 20_000 });
  return (await code.innerText()).trim().toUpperCase();
}

export async function joinPrivateRoom(page: Page, roomCode: string): Promise<void> {
  await gotoMultiplayer(page);
  const priv = page.getByRole('tab', { name: /Private/i }).or(page.getByRole('button', { name: /^Private$/i })).first();
  await priv.click();
  await page.getByRole('tab', { name: /Join lobby/i }).click();
  await page.getByPlaceholder('ROOM CODE').fill(roomCode);
  await page.locator('.claude-mode-join-box').getByRole('button', { name: /^Join$/i }).click();
  await expect(page.locator('.pml-roomcode-bar-code')).toHaveText(roomCode, { timeout: 30_000 });
}

export async function startPrivateMatch(host: Page, guest: Page): Promise<void> {
  const start = host.getByRole('button', { name: /Start Match/i });
  await expect(start).toBeEnabled({ timeout: 60_000 });
  await start.click();
  await Promise.all([waitForGame(host), waitForGame(guest)]);
}

/** Record the names of events this page's client emits (diagnostics). */
export async function recordEmits(page: Page): Promise<void> {
  await expect.poll(() => page.evaluate(() => Boolean((window as EvWindow).__racehorseE2eSocket?.emit)), { timeout: 30_000 }).toBeTruthy();
  await page.evaluate(() => {
    const w = window as EvWindow & { __mpptEmits?: Array<{ name: string; at: number }> };
    w.__mpptEmits = w.__mpptEmits ?? [];
    const sock = w.__racehorseE2eSocket as { emit: (...a: unknown[]) => unknown; __mpptRec?: boolean };
    if (sock.__mpptRec) return;
    sock.__mpptRec = true;
    const real = sock.emit.bind(sock);
    sock.emit = (...args: unknown[]) => { w.__mpptEmits!.push({ name: String(args[0]), at: Date.now() }); return real(...args); };
  });
}
export const emitted = (page: Page) => page.evaluate(() => ((window as EvWindow & { __mpptEmits?: Array<{ name: string; at: number }> }).__mpptEmits ?? []).map((e) => e.name));
