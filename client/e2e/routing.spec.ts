import { expect as baseExpect, test } from '@playwright/test';
import { assertDesktopNavRegionsDoNotOverlap } from './helpers/navOverlap';

// Every first paint here is a cold route load against the Vite dev server (hundreds of unbundled modules): the 5 s default expectation timeout failed 1 of 260 repeats
// (the home heading) on CI. Explicit per-call timeouts below still win.
const expect = baseExpect.configure({ timeout: 15_000 });

test.describe('browser routing', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => window.localStorage.setItem('hasSeenWelcome', '1'));
  });

  test('root and in-app navigation use real paths', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: "Today's Race" })).toBeVisible();

    await page
      .getByRole('region', { name: 'Daily Fritz' })
      .getByRole('button', { name: /play|continue|view results/i })
      .click();

    await expect(page).toHaveURL(/\/daily-fritz$/);
    await expect(page.getByRole('heading', { name: 'Daily Fritz' })).toBeVisible();
  });

  test('direct deep load and refresh keep the route', async ({ page }) => {
    await page.goto('/daily-fritz');
    await expect(page).toHaveURL(/\/daily-fritz$/);
    await expect(page.locator('.df-page, .df-shell, .daily-puzzle-screen, .loading-screen').first()).toBeVisible({ timeout: 15_000 });

    await page.reload();
    await expect(page).toHaveURL(/\/daily-fritz$/);
    await expect(page.locator('.df-page, .df-shell, .daily-puzzle-screen, .loading-screen').first()).toBeVisible({ timeout: 15_000 });
  });

  test('legacy hash bookmarks are promoted to browser paths', async ({ page }) => {
    await page.goto('/#/learn');
    await expect(page).toHaveURL(/\/learn$/);
    await expect(page.getByRole('heading', { name: 'Learn' })).toBeVisible({ timeout: 15_000 });
  });

  test('approved routes survive direct loads and refreshes', async ({ page }) => {
    // Eleven direct loads (and a reload) against the Vite dev server in one test: the default 30 s is a coin-flip on a loaded CI shard (it timed out in page.goto twice on #625).
    test.slow();
    const paths = [
      '/multiplayer',
      '/multiplayer/private',
      '/solo/fritz',
      '/solo/ghost',
      '/social',
      '/players/route-smoke',
      '/daily-fritz/leaderboard',
      '/learn/how-to-play',
      '/puzzle-rush',
      '/tournament/route-smoke',
      '/tournament/route-smoke/result',
    ];

    for (const path of paths) {
      await page.goto(path);
      await expect(page).toHaveURL(new RegExp(`${path.replaceAll('/', '\\/')}$`));
      await expect(page.locator('#root')).not.toBeEmpty({ timeout: 15_000 });
    }

    await page.reload();
    await expect(page).toHaveURL(/\/tournament\/route-smoke\/result$/);
    await expect(page.locator('#root')).not.toBeEmpty({ timeout: 15_000 });
  });

  test('tournament deep links show an empty hub, without asking the server, while tournaments are off', async ({ page }) => {
    // Live tournaments are switched off by default (VITE_ENABLE_TOURNAMENTS).
    test.skip(process.env.VITE_ENABLE_TOURNAMENTS === 'true', 'tournaments switched on');
    const tournamentRequests: string[] = [];
    page.on('request', (request) => {
      if (/\/api\/(scheduled-)?tournaments?\b/.test(request.url())) tournamentRequests.push(request.url());
    });
    await page.goto('/tournament/route-smoke');
    await expect(page.getByRole('heading', { name: 'Compete' })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('Tournaments are not running right now')).toBeVisible();
    await expect(page.getByRole('button', { name: /Back to Home/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /register/i })).toHaveCount(0);
    expect(tournamentRequests).toEqual([]);
  });

  test('the Tournament tab is shown plain on Home while tournaments are off: no Soon pill or wording', async ({ page }) => {
    test.skip(process.env.VITE_ENABLE_TOURNAMENTS === 'true', 'tournaments switched on');
    await page.goto('/');
    await expect(page.getByRole('button', { name: 'Multiplayer' }).first()).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('button', { name: /Tournament/ }).first()).toBeVisible();
    await expect(page.locator('.rh-soon-pill')).toHaveCount(0);
    await expect(page.getByText(/\bsoon\b/i)).toHaveCount(0);
  });

  test('a bad tournament id shows a real error and a way back, not a spinner', async ({ page }) => {
    test.skip(process.env.VITE_ENABLE_TOURNAMENTS !== 'true', 'tournaments switched off');
    // `route-smoke` is not a UUID → the bracket fetch 400s `invalid_tournament_id`.
    // Before P1-1/P1-2 this was a permanent "Loading bracket…" with 6 uncaught
    // promise rejections and no message.
    await page.goto('/tournament/route-smoke');
    const alert = page.getByRole('alert');
    await expect(alert).toContainText(/could not be found/i, { timeout: 15_000 });
    await expect(alert.getByRole('button', { name: /back to tournament home/i })).toBeVisible();
    await expect(page.getByText('Loading bracket…')).toHaveCount(0);
    // The raw server code must not appear as copy.
    await expect(page.getByText(/invalid_tournament_id/)).toHaveCount(0);
  });

  test('Puzzle Rush (the Puzzle Rush) has a URL and browser-back returns home', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: "Today's Race" })).toBeVisible();

    await page
      .getByRole('region', { name: 'Puzzle Rush' })
      .getByRole('button', { name: /play|continue|view results/i })
      .click();

    await expect(page).toHaveURL(/\/puzzle-rush$/);

    // Fresh load of that URL restores the mode, not home.
    await page.reload();
    await expect(page).toHaveURL(/\/puzzle-rush$/);
    await expect(page.locator('#root')).not.toBeEmpty({ timeout: 15_000 });

    await page.goBack();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole('heading', { name: "Today's Race" })).toBeVisible();
  });

  test('browser back restores the previous routed screen', async ({ page }) => {
    await page.goto('/solo');
    await page.locator('.sp-solo-mode-card').filter({ hasText: 'Play vs Fritz' }).click();
    await expect(page).toHaveURL(/\/solo\/fritz$/);

    await page.goBack();
    await expect(page).toHaveURL(/\/solo$/);
    await expect(page.getByRole('heading', { name: /single player/i })).toBeVisible();
  });

  test('a directly loaded lesson returns to its hub through contextual back', async ({ page }) => {
    await page.setViewportSize({ width: 844, height: 390 });
    await page.goto('/learn/how-to-play');
    await expect(page.locator('[data-surface-shell="focused"]')).toBeVisible();
    await page.getByRole('button', { name: 'Back', exact: true }).first().click();
    await expect(page).toHaveURL(/\/learn$/);
    await expect(page.locator('[data-surface-shell="hub"]')).toBeVisible();
  });

  test('a signed-out visitor to a profile link sees a sign-in gate, not "session expired" (P1-4)', async ({ page }) => {
    await page.goto('/players/route-smoke');
    const alert = page.getByRole('alert');
    await expect(alert).toContainText(/sign in to view player profiles/i, { timeout: 15_000 });
    await expect(page.getByText(/session expired/i)).toHaveCount(0);
    // The shell also provides a signed-out account trigger; assert the gate's own CTA.
    await expect(alert.getByRole('button', { name: 'Sign in' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Back to home' })).toBeVisible();
  });

  test('Social opens the global rating leaderboard', async ({ page }) => {
    // The leaderboard needs an account (its API requires auth); since #347
    // signed-out visitors are offered Sign In there instead (next test). The
    // dev e2e principal signs in on the client only, so the API is stubbed:
    // a real server rejects that bearer with 401, which opens the session-
    // expired sign-in dialog over the page. This test is about navigation.
    await page.addInitScript(() => {
      window.localStorage.setItem('racehorse_e2e_user_id', '00000000-0000-4000-8000-00000000e2e5');
      window.localStorage.setItem('racehorse_e2e_bearer', 'e2e-daily-fritz');
    });
    await page.route((url) => url.pathname.startsWith('/api/'), (route) =>
      new URL(route.request().url()).pathname.startsWith('/api/social/')
        ? route.fulfill({ json: { ok: true, feed: [], friends: [], leaderboard: [], self: null, rivals: [] } })
        : route.fulfill({ status: 404, json: { ok: false, error: 'not_found' } }));
    await page.goto('/social');
    await page.getByRole('button', { name: 'View Leaderboard' }).click();

    await expect(page.getByRole('heading', { name: 'Leaderboard' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Global', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'By Mode', exact: true })).toBeVisible();
    await expect(page).toHaveURL(/\/social$/);
  });

  test('signed out, Social offers Sign In in place of the leaderboard', async ({ page }) => {
    await page.goto('/social');
    await expect(page.getByRole('heading', { name: 'Top rated' })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('Sign in to explore the leaderboard.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'View Leaderboard' })).toHaveCount(0);
    // The card's own button (the nav's account button is named "Sign in").
    await page.getByRole('button', { name: 'Sign In', exact: true }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
  });

  test('desktop nav regions keep separate hit targets at common widths', async ({ page }) => {
    for (const width of [769, 1024, 1280, 1440]) {
      await page.setViewportSize({ width, height: 720 });
      await page.goto('/solo', { waitUntil: 'domcontentloaded' });
      await expect(page.getByRole('heading', { name: 'Single Player' })).toBeVisible({ timeout: 15_000 });
      await assertDesktopNavRegionsDoNotOverlap(page);

      await page.getByRole('button', { name: 'Learn', exact: true }).click();
      await expect(page).toHaveURL(/\/learn$/);
      await expect(page.getByRole('heading', { name: 'Learn' })).toBeVisible({ timeout: 15_000 });
      await assertDesktopNavRegionsDoNotOverlap(page);

      await page.getByRole('button', { name: 'Racehorse home' }).click();
      await expect(page).toHaveURL(/\/$/);
    }
  });

  for (const path of [
    '/social',
    '/daily-fritz',
    '/daily-fritz/leaderboard',
    '/solo',
    '/solo/fritz',
    '/solo/ghost',
    '/multiplayer',
    '/multiplayer/private',
    '/journey',
    '/learn',
    '/learn/how-to-play',
    '/tournament',
  ]) {
    test(`the shared logo returns ${path} to the current homepage without a reload`, async ({ page }) => {
      await page.goto(path, { waitUntil: 'domcontentloaded' });
      const logo = page.getByRole('button', { name: 'Racehorse home' });
      await expect(logo).toBeVisible({ timeout: 15_000 });

      // Home is a lazy chunk, and these tests start elsewhere, so the logo click is the first time the browser asks the dev server for
      // it. On CI that cold fetch sometimes outlasts the 15 s assertion below (the page sat on the Home skeleton, URL already "/", in the
      // flaky runs). Load it first, with its own long budget; the click then only has to route. Same module URL the app imports.
      // The specifier is a variable so tsc does not try to resolve a browser-only dev-server path.
      await page.evaluate((specifier) => import(/* @vite-ignore */ specifier).then(() => undefined), '/src/screens/HomeScreen.tsx');

      const marker = `logo-navigation:${path}`;
      await page.evaluate((value) => {
        (window as Window & { __logoNavigationMarker?: string }).__logoNavigationMarker = value;
      }, marker);
      const documentRequests: string[] = [];
      page.on('request', (request) => {
        if (request.resourceType() === 'document') documentRequests.push(request.url());
      });

      await logo.click();
      await expect(page).toHaveURL(/\/$/);
      await expect(page.getByRole('heading', { name: "Today's Race" })).toBeVisible({ timeout: 15_000 });
      await expect(page.getByText('Multiplayer Online', { exact: true })).not.toBeVisible();
      expect(await page.evaluate(
        (value) => (window as Window & { __logoNavigationMarker?: string }).__logoNavigationMarker === value,
        marker,
      )).toBe(true);
      expect(documentRequests).toEqual([]);
    });
  }
});
