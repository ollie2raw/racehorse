/**
 * Social flows (social audit 2026-12-25): add friend, accept / decline a request, block / unblock, report, copy-my-username
 * invite, and the blocked-author feed filter had unit and component tests only. This spec drives the real screens at a phone in
 * portrait (390x844) and landscape (844x390, installed-app shell: `rh-native`, class set AFTER goto).
 *
 * Nothing real is touched. The game server's `/api/*` routes are stubbed, and the friends screen's table calls are answered at the
 * PostgREST layer: the Supabase client module is served with a fixed fake host (the e2e dev server has no Supabase configured), and
 * every request to that host is answered here. So the request each button sends (method, path, body) is what is asserted.
 * The profile route does not render the app toast, so the Block, Unblock and Report outcomes are asserted by what the screen shows
 * (the Unblock button, the closed report panel) and by the request sent, not by toast copy.
 * No wall clock, no time zone, no waits on time: every wait is on a condition.
 */
import { expect, test, type Page, type Request } from '@playwright/test';

const SIZES = [
  { name: 'phone-portrait-390x844', w: 390, h: 844, native: false },
  { name: 'phone-landscape-844x390', w: 844, h: 390, native: true },
] as const;
type Size = (typeof SIZES)[number];

// The dev server compiles on first request, so the first render is slow on a loaded machine; every later wait is the default.
const FIRST_RENDER = 45_000;

const VIEWER_ID = '00000000-0000-4000-8000-0000000000a1';
const MAYA_ID = '00000000-0000-4000-8000-0000000000b2';
const SAM_ID = '00000000-0000-4000-8000-0000000000c3';
const FAKE_SUPABASE = 'supabase.e2e.invalid';

type FriendRow = { id: string; user_id: string; friend_user_id: string; status: 'pending' | 'accepted'; created_at: string };
type Sent = { method: string; path: string; search: string; body: unknown };

type World = {
  /** Rows of the `friends` table as the signed-in viewer sees them. */
  friends: FriendRow[];
  /** Usernames the profile lookup knows. */
  profiles: Record<string, string>;
  /** When set, the "already related?" check returns this row. */
  existing: FriendRow | null;
  /** When set, the insert into `friends` is refused with this database message. */
  insertError: string | null;
  /** Block list: null makes GET /api/moderation/blocks fail (fail-closed case). */
  blocked: string[] | null;
  /** Status the report endpoint answers with. */
  reportStatus: number;
  feed: Array<{ id: string; user_id: string; username: string; type: string; metadata: Record<string, unknown>; created_at: string }>;
  /** How many times the block list was requested. */
  blockListRequests: number;
  /** Everything the page sent to the stubbed backends, in order. */
  sent: Sent[];
};

function newWorld(): World {
  return {
    friends: [],
    profiles: { [MAYA_ID]: 'maya', [SAM_ID]: 'sam_rivera' },
    existing: null,
    insertError: null,
    blocked: [],
    reportStatus: 200,
    feed: [],
    blockListRequests: 0,
    sent: [],
  };
}

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': 'GET,POST,PATCH,DELETE,OPTIONS',
};

function profileBody(username: string, userId: string) {
  return {
    ok: true, userId, username, glicko_rating: 1500, peak_rating: 1540, provisional: false, ranked_games_played: 12,
    global_rank: 40, wins: 7, losses: 5, win_rate: 58.3, puzzles_completed: 3, best_puzzle_score: 80, fritz_wins: 2,
    fritz_losses: 1, best_streak: 3, is_self: false, is_friend: false, has_pending_request: false, h2h: null,
    presence: { status: 'offline', current_mode: null }, recent_matches: [],
  };
}

async function readBody(req: Request): Promise<unknown> {
  const raw = req.postData();
  if (!raw) return null;
  try { return JSON.parse(raw); } catch { return raw; }
}

async function installWorld(page: Page, world: World) {
  // 1. The Supabase client module, pointed at a fake host (the e2e dev server is started without Supabase).
  await page.route(/\/src\/lib\/supabase\.ts(\?|$)/, async (route) => {
    // The dev server can reset a connection while it is busy compiling; ask again before giving up.
    let res = await route.fetch().catch(() => null);
    for (let attempt = 0; !res && attempt < 3; attempt += 1) res = await route.fetch().catch(() => null);
    if (!res) return route.abort();
    const text = await res.text();
    const patched = text
      .replace(/const supabaseUrl = [^;\n]+;/, `const supabaseUrl = 'https://${FAKE_SUPABASE}';`)
      .replace(/const supabaseAnonKey = [^;\n]+;/, `const supabaseAnonKey = 'e2e-anon-key';`);
    // Never let a machine with a real .env reach the real project: if the patch did not take, stop.
    if (!patched.includes(FAKE_SUPABASE) || patched === text) throw new Error('supabase.ts patch did not apply');
    await route.fulfill({ response: res, body: patched });
  });

  // 2. PostgREST for the friends and profiles tables.
  await page.route((url) => url.hostname === FAKE_SUPABASE, async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const json = (status: number, body: unknown) => route.fulfill({ status, headers: CORS, contentType: 'application/json', body: JSON.stringify(body) });
    const table = url.pathname.replace('/rest/v1/', '');
    if (!url.pathname.startsWith('/rest/v1/')) return json(200, {});
    const method = req.method();
    if (method !== 'GET') world.sent.push({ method, path: `/${table}`, search: decodeURIComponent(url.search), body: await readBody(req) });
    if (table === 'friends') {
      if (method === 'GET') {
        const select = url.searchParams.get('select') ?? '';
        if (select.includes('created_at')) return json(200, world.friends);
        return json(200, world.existing ? [world.existing] : []);
      }
      if (method === 'POST') {
        if (world.insertError) return json(400, { code: 'P0001', message: world.insertError, details: null, hint: null });
        const row = (await readBody(req)) as { user_id: string; friend_user_id: string; status: 'pending' };
        world.friends = [...world.friends, { id: `new-${world.friends.length + 1}`, created_at: '2099-01-03T00:00:00Z', ...row }];
        return route.fulfill({ status: 201, headers: CORS });
      }
      if (method === 'PATCH') {
        const id = url.searchParams.get('id')?.replace('eq.', '');
        world.friends = world.friends.map((row) => (row.id === id ? { ...row, status: 'accepted' } : row));
        return route.fulfill({ status: 204, headers: CORS });
      }
      if (method === 'DELETE') {
        const id = url.searchParams.get('id')?.replace('eq.', '');
        world.friends = world.friends.filter((row) => row.id !== id);
        return route.fulfill({ status: 204, headers: CORS });
      }
    }
    if (table === 'profiles' && method === 'GET') {
      const ilike = url.searchParams.get('username')?.replace('ilike.', '');
      if (ilike) {
        const hit = Object.entries(world.profiles).find(([, name]) => name.toLowerCase() === ilike.toLowerCase());
        return json(200, hit ? [{ id: hit[0], username: hit[1] }] : []);
      }
      return json(200, Object.entries(world.profiles).map(([id, username]) => ({ id, username })));
    }
    return json(200, []);
  });

  // 3. The game server's REST API.
  await page.route((url) => url.pathname.startsWith('/api/'), async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname;
    const method = req.method();
    const json = (status: number, body: unknown) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (path.startsWith('/api/moderation/')) {
      if (method === 'GET' && path === '/api/moderation/blocks') {
        world.blockListRequests += 1;
        return world.blocked === null ? json(500, { ok: false, error: 'unavailable' }) : json(200, { ok: true, blockedUserIds: world.blocked });
      }
      world.sent.push({ method, path, search: '', body: await readBody(req) });
      if (path === '/api/moderation/reports') {
        return world.reportStatus === 200 ? json(200, { ok: true }) : json(world.reportStatus, { error: 'Too many reports today. Try again tomorrow.' });
      }
      const blockMatch = /^\/api\/moderation\/blocks\/([^/]+)$/.exec(path);
      if (blockMatch) {
        const id = decodeURIComponent(blockMatch[1]!);
        if (method === 'POST') world.blocked = [...(world.blocked ?? []), id];
        if (method === 'DELETE') world.blocked = (world.blocked ?? []).filter((x) => x !== id);
        return json(200, { ok: true });
      }
    }
    // Only the global feed is filtered by the client; the friends' feed is already scoped by the server.
    if (path === '/api/social/feed/global') return json(200, { ok: true, feed: world.feed });
    if (path.startsWith('/api/social/')) return json(200, { ok: true, friends: [], leaderboard: [], self: null, rivals: [] });
    const profile = /^\/api\/profile\/([^/]+)$/.exec(path);
    if (profile) {
      const name = decodeURIComponent(profile[1]!);
      return json(200, profileBody(name, name === 'maya' ? MAYA_ID : SAM_ID));
    }
    return json(404, { ok: false, error: 'not_found' });
  });
}

async function open(page: Page, size: Size, world: World, route: string) {
  await page.setViewportSize({ width: size.w, height: size.h });
  await page.addInitScript((viewerId) => {
    try {
      window.localStorage.setItem('hasSeenWelcome', '1');
      window.localStorage.setItem('racehorse_e2e_user_id', viewerId);
      window.localStorage.setItem('racehorse_e2e_bearer', 'e2e-daily-fritz');
    } catch { /* storage blocked */ }
  }, VIEWER_ID);
  await installWorld(page, world);
  await page.goto(route);
  if (size.native) await page.evaluate(() => document.documentElement.classList.add('rh-native'));
}

const sentTo = (world: World, method: string, pathPart: string) => world.sent.filter((s) => s.method === method && s.path.includes(pathPart));

for (const size of SIZES) {
  test.describe(`social flows at ${size.name}`, () => {
    test.setTimeout(90_000);
    test.describe('friends screen', () => {
      test('add by username posts a pending request and shows it as pending', async ({ page }) => {
        const world = newWorld();
        await open(page, size, world, '/friends');
        const input = page.getByPlaceholder('Add by username…');
        await expect(input).toBeVisible({ timeout: FIRST_RENDER });
        await input.fill('@Maya');
        await page.getByRole('button', { name: 'Add', exact: true }).click();
        await expect.poll(() => sentTo(world, 'POST', '/friends').length).toBe(1);
        expect(sentTo(world, 'POST', '/friends')[0]!.body).toEqual({ user_id: VIEWER_ID, friend_user_id: MAYA_ID, status: 'pending' });
        await expect(input).toHaveValue('');
        await expect(page.getByText('Pending: @maya')).toBeVisible();
        await expect(page.locator('.friends-page-error')).toHaveCount(0);
      });

      test('an unknown username says so, and nothing is sent', async ({ page }) => {
        const world = newWorld();
        await open(page, size, world, '/friends');
        const input = page.getByPlaceholder('Add by username…');
        await expect(input).toBeVisible({ timeout: FIRST_RENDER });
        await input.fill('nobody_here');
        await page.getByRole('button', { name: 'Add', exact: true }).click();
        await expect(page.locator('.friends-page-error')).toHaveText('User not found.');
        expect(sentTo(world, 'POST', '/friends')).toHaveLength(0);
      });

      test('an already pending request and a refused request read plainly', async ({ page }) => {
        const world = newWorld();
        world.existing = { id: 'r-1', user_id: VIEWER_ID, friend_user_id: MAYA_ID, status: 'pending', created_at: '2099-01-01T00:00:00Z' };
        await open(page, size, world, '/friends');
        const input = page.getByPlaceholder('Add by username…');
        await expect(input).toBeVisible({ timeout: FIRST_RENDER });
        await input.fill('maya');
        await page.getByRole('button', { name: 'Add', exact: true }).click();
        await expect(page.locator('.friends-page-error')).toHaveText('Friend request already pending.');
        expect(sentTo(world, 'POST', '/friends')).toHaveLength(0);

        // A blocked pair is refused by the database; the copy is the same whichever side blocked.
        world.existing = null;
        world.insertError = 'friend_request_unavailable';
        await input.fill('maya');
        await page.getByRole('button', { name: 'Add', exact: true }).click();
        await expect(page.locator('.friends-page-error')).toHaveText('You can’t send a friend request to this player.');
      });

      test('accepting a request moves it into the friends list; declining removes it', async ({ page }) => {
        const world = newWorld();
        world.friends = [
          { id: 'req-maya', user_id: MAYA_ID, friend_user_id: VIEWER_ID, status: 'pending', created_at: '2099-01-02T00:00:00Z' },
          { id: 'req-sam', user_id: SAM_ID, friend_user_id: VIEWER_ID, status: 'pending', created_at: '2099-01-01T00:00:00Z' },
        ];
        await open(page, size, world, '/friends');
        const requests = page.locator('.friends-page-row--request');
        await expect(requests).toHaveCount(2, { timeout: FIRST_RENDER });
        await expect(page.getByText('No friends yet. Add someone above.')).toBeVisible();

        await requests.filter({ hasText: '@maya' }).getByRole('button', { name: 'Accept' }).click();
        await expect(requests).toHaveCount(1);
        const accept = () => sentTo(world, 'PATCH', '/friends');
        await expect.poll(() => accept().length).toBe(1);
        expect(accept()[0]!.search).toContain('id=eq.req-maya');
        expect(accept()[0]!.search).toContain(`friend_user_id=eq.${VIEWER_ID}`);
        expect(accept()[0]!.body).toEqual({ status: 'accepted' });
        await expect(page.locator('.friends-page-list')).toContainText('maya');
        await expect(page.getByText('No friends yet. Add someone above.')).toHaveCount(0);

        await requests.filter({ hasText: '@sam_rivera' }).getByRole('button', { name: 'Decline' }).click();
        await expect(requests).toHaveCount(0);
        const decline = () => sentTo(world, 'DELETE', '/friends');
        await expect.poll(() => decline().length).toBe(1);
        expect(decline()[0]!.search).toContain('id=eq.req-sam');
        expect(decline()[0]!.search).toContain(`friend_user_id=eq.${VIEWER_ID}`);
        await expect(page.locator('.friends-page-list')).not.toContainText('sam_rivera');
      });

      test('copy my username offers the username, and says so plainly when copying is refused', async ({ page, context }) => {
        const world = newWorld();
        await context.grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => undefined);
        await open(page, size, world, '/friends');
        const copy = page.getByRole('button', { name: 'Copy my username' });
        await expect(copy).toBeVisible({ timeout: FIRST_RENDER });
        await copy.click();
        await expect(page.locator('.rh-invite-actions__status')).toHaveText('Copied');
        // Refused clipboard: the player is shown the username to type instead.
        await page.evaluate(() => {
          Object.defineProperty(navigator, 'clipboard', { value: { writeText: () => Promise.reject(new Error('denied')) }, configurable: true });
          document.execCommand = () => false;
        });
        await copy.click();
        await expect(page.locator('.rh-invite-actions__status')).toContainText('Couldn’t copy. My username is');
      });
    });

    test.describe('player profile safety', () => {
      test('block asks first, then unblock reverses it; each sends the matching request', async ({ page }) => {
        const world = newWorld();
        await open(page, size, world, '/players/maya');
        const safety = page.getByRole('region', { name: 'Player safety' });
        await expect(safety.getByRole('button', { name: 'Block', exact: true })).toBeVisible({ timeout: FIRST_RENDER });

        await safety.getByRole('button', { name: 'Block', exact: true }).click();
        await expect(safety.getByText(/Block maya\?/)).toBeVisible();
        expect(sentTo(world, 'POST', '/api/moderation/blocks')).toHaveLength(0);
        await safety.getByRole('button', { name: 'Block', exact: true }).click();
        await expect.poll(() => sentTo(world, 'POST', `/api/moderation/blocks/${MAYA_ID}`).length).toBe(1);
        await expect(safety.getByRole('button', { name: 'Unblock' })).toBeVisible();

        await safety.getByRole('button', { name: 'Unblock' }).click();
        await expect.poll(() => sentTo(world, 'DELETE', `/api/moderation/blocks/${MAYA_ID}`).length).toBe(1);
        await expect(safety.getByRole('button', { name: 'Block', exact: true })).toBeVisible();
        await expect(safety.getByRole('button', { name: 'Unblock' })).toHaveCount(0);
      });

      test('a failed block request keeps the player unblocked and says so', async ({ page }) => {
        const world = newWorld();
        await open(page, size, world, '/players/maya');
        const safety = page.getByRole('region', { name: 'Player safety' });
        await expect(safety.getByRole('button', { name: 'Block', exact: true })).toBeVisible({ timeout: FIRST_RENDER });
        await page.route((url) => url.pathname.startsWith('/api/moderation/blocks/'), (route) => route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'unavailable' }) }));
        await safety.getByRole('button', { name: 'Block', exact: true }).click();
        await safety.getByRole('button', { name: 'Block', exact: true }).click();
        await expect(safety.getByText(/Block maya\?/)).toHaveCount(0);
        await expect(safety.getByRole('button', { name: 'Block', exact: true })).toBeVisible();
        await expect(safety.getByRole('button', { name: 'Unblock' })).toHaveCount(0);
      });

      test('fails closed: if the block list cannot load, Block and Unblock are hidden but Report stays', async ({ page }) => {
        const world = newWorld();
        world.blocked = null;
        const failedAnswer = page.waitForResponse((r) => r.url().includes('/api/moderation/blocks') && r.status() === 500, { timeout: FIRST_RENDER });
        await open(page, size, world, '/players/maya');
        const safety = page.getByRole('region', { name: 'Player safety' });
        await expect(safety.getByRole('button', { name: 'Report' })).toBeVisible({ timeout: FIRST_RENDER });
        // Only once the failed answer has landed is "still hidden" meaningful.
        await failedAnswer;
        await expect(safety.getByRole('button', { name: 'Block', exact: true })).toHaveCount(0);
        await expect(safety.getByRole('button', { name: 'Unblock' })).toHaveCount(0);
      });

      test('report offers the four fixed categories and posts the chosen one', async ({ page }) => {
        const labels: Record<string, string> = {
          inappropriate_username: 'Inappropriate username',
          harassment: 'Harassment / abusive behavior',
          cheating: 'Cheating',
          other: 'Other',
        };
        for (const [category, label] of Object.entries(labels)) {
          const world = newWorld();
          await open(page, size, world, '/players/maya');
          const safety = page.getByRole('region', { name: 'Player safety' });
          await safety.getByRole('button', { name: 'Report' }).click({ timeout: FIRST_RENDER });
          await expect(safety.getByText('Why are you reporting maya?')).toBeVisible();
          await expect(safety.locator('.rh-pp-safety__choice')).toHaveText(Object.values(labels));
          await safety.getByRole('button', { name: label, exact: true }).click();
          const posts = () => sentTo(world, 'POST', '/api/moderation/reports');
          await expect.poll(() => posts().length).toBe(1);
          expect(posts()[0]!.body).toEqual({ reportedUserId: MAYA_ID, category, source: 'profile' });
          await expect(safety.getByRole('button', { name: 'Report' })).toBeVisible();
        }
      });

      test('cancel closes the report panel without sending anything', async ({ page }) => {
        const world = newWorld();
        await open(page, size, world, '/players/maya');
        const safety = page.getByRole('region', { name: 'Player safety' });
        await safety.getByRole('button', { name: 'Report' }).click({ timeout: FIRST_RENDER });
        await expect(safety.getByText('Why are you reporting maya?')).toBeVisible();
        await safety.getByRole('button', { name: 'Cancel' }).click();
        await expect(safety.getByText('Why are you reporting maya?')).toHaveCount(0);
        await expect(safety.getByRole('button', { name: 'Report' })).toBeVisible();
        expect(sentTo(world, 'POST', '/api/moderation/reports')).toHaveLength(0);
      });

      test('the 20-a-day report limit is answered calmly, with no error page', async ({ page }) => {
        const world = newWorld();
        world.reportStatus = 429;
        await open(page, size, world, '/players/maya');
        const safety = page.getByRole('region', { name: 'Player safety' });
        await safety.getByRole('button', { name: 'Report' }).click({ timeout: FIRST_RENDER });
        await safety.getByRole('button', { name: 'Cheating', exact: true }).click();
        await expect(safety.getByRole('button', { name: 'Report' })).toBeVisible();
        await expect.poll(() => sentTo(world, 'POST', '/api/moderation/reports').length).toBe(1);
        await expect(page.getByRole('alert')).toHaveCount(0);
      });
    });

    test.describe('activity feed and blocked authors', () => {
      const feed = [
        { id: 'f1', user_id: MAYA_ID, username: 'blocked_maya', type: 'win', metadata: { score: 30, opponent_score: 24, mode: 'multiplayer' }, created_at: '2099-01-01T00:00:00Z' },
        { id: 'f2', user_id: SAM_ID, username: 'friendly_sam', type: 'win', metadata: { score: 30, opponent_score: 20, mode: 'multiplayer' }, created_at: '2099-01-01T00:00:00Z' },
      ];

      test('a blocked author is removed from the activity table (highlights card is covered separately); everyone else stays', async ({ page }) => {
        const world = newWorld();
        world.feed = feed;
        world.blocked = [MAYA_ID];
        await open(page, size, world, '/social');
        const table = page.getByRole('region', { name: 'Activity feed' });
        await expect(table.getByText('friendly_sam')).toBeVisible({ timeout: FIRST_RENDER });
        await expect(table.getByText('blocked_maya')).toHaveCount(0);
      });

      // Pins a known gap, tracked. When it is fixed this test passes, Playwright fails it, and `test.fail` should be removed.
      test('known gap: Recent Highlights still names a blocked author', async ({ page }) => {
        test.fail();
        const world = newWorld();
        world.feed = feed;
        world.blocked = [MAYA_ID];
        await open(page, size, world, '/social');
        await expect(page.getByRole('region', { name: 'Activity feed' }).getByText('friendly_sam')).toBeVisible({ timeout: FIRST_RENDER });
        // Wait for the populated highlight (a count of 1 with or without the gap), so "absent" is meaningful.
        await expect(page.locator('article', { hasText: 'Most Wins' }).locator('strong')).toHaveText('1');
        await expect(page.getByText('blocked_maya')).toHaveCount(0, { timeout: 2_000 });
      });

      test('with nobody blocked both authors show in the activity table', async ({ page }) => {
        const world = newWorld();
        world.feed = feed;
        await open(page, size, world, '/social');
        const table = page.getByRole('region', { name: 'Activity feed' });
        await expect(table.getByText('friendly_sam')).toBeVisible({ timeout: FIRST_RENDER });
        await expect(table.getByText('blocked_maya')).toBeVisible();
      });

      test('fails closed: if the block list cannot load, nobody else’s activity is shown', async ({ page }) => {
        const world = newWorld();
        world.feed = feed;
        world.blocked = null;
        await open(page, size, world, '/social');
        await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible({ timeout: FIRST_RENDER });
        const table = page.getByRole('region', { name: 'Activity feed' });
        await expect(table.getByText('friendly_sam')).toHaveCount(0);
        await expect(table.getByText('blocked_maya')).toHaveCount(0);
      });
    });
  });
}
