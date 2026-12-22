/**
 * Failure and waiting states must say what is happening and offer a way forward, at the three iPhone landscape sizes
 * (docs/POLISH_AUDIT_2026-12.md: P1-7, P1-9 to P1-12, P2-5):
 *   - Quick Match on a server that never answers says so within ~5 s, with Retry (P1-7)
 *   - Home with the API failing shows a Retry that is on screen and tappable (P1-9)
 *   - the offline banner does not cover the navigation (P1-10)
 *   - Ghost Mode signed out offers "Sign in" (P1-11)
 *   - the Social feed never prints server configuration text (P1-12)
 *   - a rate-limited Daily Fritz load says to wait a moment (P2-5)
 */
import { expect, test, type Page } from '@playwright/test';

const SIZES = [
  { w: 667, h: 375, safe: { l: 0, r: 0, b: 0 } },
  { w: 844, h: 390, safe: { l: 47, r: 47, b: 21 } },
  { w: 932, h: 430, safe: { l: 59, r: 59, b: 21 } },
] as const;

async function boot(page: Page, size: (typeof SIZES)[number], opts: { signedIn?: boolean } = {}) {
  await page.setViewportSize({ width: size.w, height: size.h });
  await page.addInitScript(
    ({ safe, signedIn }) => {
      try {
        window.localStorage.setItem('hasSeenWelcome', '1');
        window.localStorage.setItem('rh_first_game_card_done_v1', '1');
        if (signedIn) {
          window.localStorage.setItem('racehorse_e2e_user_id', 'failure-states-user');
          window.localStorage.setItem('racehorse_e2e_bearer', 'e2e-daily-fritz');
          window.localStorage.setItem('racehorse_mobile_visual_identity_v1', JSON.stringify({ userId: 'failure-states-user', username: 'racehorse_qa', rating: 1428, friends: [] }));
        }
      } catch { /* storage blocked */ }
      const apply = () => {
        const root = document.documentElement;
        if (!root) return false;
        root.classList.add('rh-native');
        root.style.setProperty('--rh-safe-left', `${safe.l}px`);
        root.style.setProperty('--rh-safe-right', `${safe.r}px`);
        root.style.setProperty('--rh-safe-bottom', `${safe.b}px`);
        return true;
      };
      if (!apply()) new MutationObserver((_m, obs) => { if (apply()) obs.disconnect(); }).observe(document, { childList: true });
    },
    { safe: size.safe, signedIn: Boolean(opts.signedIn) },
  );
}

/** The element is inside the viewport and is what a tap at its centre would hit (not covered, not clipped). */
async function expectTappable(page: Page, selector: string) {
  const info = await page.locator(selector).first().evaluate((el) => {
    const r = el.getBoundingClientRect();
    const cx = r.left + r.width / 2; const cy = r.top + r.height / 2;
    const hit = document.elementFromPoint(cx, cy);
    return { inside: r.left >= 0 && r.top >= 0 && r.right <= window.innerWidth && r.bottom <= window.innerHeight, hit: Boolean(hit && (hit === el || el.contains(hit))), rect: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)] };
  });
  expect(info, `${selector} must be on screen and the thing a tap reaches`).toMatchObject({ inside: true, hit: true });
}

// Each case loads the dev build cold under parallel workers; the states themselves settle in seconds.
test.setTimeout(120_000); // was 60 s: on a loaded CI shard the cold dev build alone can take most of that (the offline-banner case timed out at its last step in a 10x repeat)

for (const size of SIZES) {
  test.describe(`failure states at ${size.w}x${size.h}`, () => {
    test('Quick Match: a server that never answers is named within about 5 s, with Retry', async ({ page }) => {
      await boot(page, size, { signedIn: true });
      // A sleeping free-tier server accepts nothing and answers nothing: hold every socket request open.
      await page.route(/socket\.io/, () => { /* never respond */ });
      await page.goto('/multiplayer');
      // The screen must name what is happening. "Connecting…" is only the first 5 s; on a loaded CI shard the page itself can take longer than that to
      // appear, so the first thing seen may already be the waking message. Either one satisfies "named", and the waking message must follow.
      await expect(page.getByText(/Connecting…|Waking up game server/).first()).toBeVisible({ timeout: 30_000 }); // the page itself can be slow to appear under load
      await expect(page.getByText(/Waking up game server/)).toBeVisible({ timeout: 9_000 });
      await expect(page.getByRole('button', { name: /Retry now/ })).toBeVisible();
      await expectTappable(page, 'button.mm-connect-retry');
    });

    test('Home with the API failing: Retry is on screen and tappable', async ({ page }) => {
      await boot(page, size, { signedIn: true });
      await page.route(/\/api\/(daily-fritz\/today|home\/daily-summary)/, (r) => r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"boom"}' }));
      await page.goto('/');
      await expect(page.getByText('Status unavailable').first()).toBeVisible({ timeout: 30_000 });
      const retries = page.getByRole('button', { name: 'Retry' });
      await expect(retries.first()).toBeVisible();
      await expectTappable(page, '.home-card-retry');
    });

    test('offline banner does not cover the navigation', async ({ page, context }) => {
      await boot(page, size, { signedIn: true });
      await page.goto('/');
      await expect(page.locator('.home-shell').first()).toBeVisible({ timeout: 30_000 });
      await context.setOffline(true);
      const banner = page.locator('[data-ui="offline-banner"]');
      await expect(banner).toBeVisible();
      // One evaluate for everything: the banner can unmount between two separate calls (a later `banner.boundingBox()` then waited for it until the test timed out, in 2 of 10 repeats).
      const { overlaps, box } = await page.evaluate(() => {
        const el = document.querySelector('[data-ui="offline-banner"]');
        if (!el) return { overlaps: ['offline banner gone before it could be measured'], box: null };
        const b = el.getBoundingClientRect();
        const hit = (r: DOMRect) => r.right > b.left && r.left < b.right && r.bottom > b.top && r.top < b.bottom;
        const overlaps = Array.from(document.querySelectorAll('nav a, nav button, .rh-global-nav a, .rh-global-nav button, [role="tab"]'))
          .map((e) => ({ t: (e.textContent ?? '').trim().slice(0, 20), r: e.getBoundingClientRect() }))
          .filter((x) => x.r.width > 0 && hit(x.r)).map((x) => x.t);
        return { overlaps, box: { x: b.x, y: b.y, width: b.width, height: b.height } };
      });
      expect(overlaps, 'navigation controls under the offline banner').toEqual([]);
      expect(box && box.y >= 0 && box.y + box.height <= size.h && box.x >= 0 && box.x + box.width <= size.w).toBe(true);
    });

    test('Ghost Mode signed out offers Sign in, not a dead button', async ({ page }) => {
      await boot(page, size);
      await page.goto('/solo/ghost');
      const cta = page.getByRole('button', { name: /Sign in to play Ghost/ });
      await expect(cta).toBeVisible({ timeout: 30_000 });
      await expect(cta).toBeEnabled();
    });

    test('Social feed signed out never prints server configuration text', async ({ page }) => {
      await boot(page, size);
      await page.route(/\/api\/social\/feed/, (r) => r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"SUPABASE_URL is required."}' }));
      await page.goto('/social');
      await expect(page.getByText('Feed unavailable')).toBeVisible({ timeout: 30_000 });
      await expect(page.locator('.rh-sb-feed-state').first()).not.toContainText(/SUPABASE_URL|[A-Z][A-Z0-9]+_[A-Z0-9_]+ is required/);
      await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible();
    });

    test('Daily Fritz rate-limited: says to wait a moment', async ({ page }) => {
      await boot(page, size, { signedIn: true });
      await page.route(/\/api\/daily-fritz\//, (r) => r.fulfill({ status: 429, contentType: 'application/json', body: '{"error":"Too many requests. Please slow down."}' }));
      await page.goto('/daily-fritz');
      await expect(page.getByText(/Wait a moment/)).toBeVisible({ timeout: 20_000 });
    });
  });
}
