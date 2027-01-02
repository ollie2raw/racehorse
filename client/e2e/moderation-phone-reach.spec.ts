/**
 * App Review 1.2: Report and Block on another player's profile have to be reachable on an iPhone held sideways, and then work. Checked as
 * e2e/support/phoneReach.ts describes, with fixtures only: every `/api/*` answer is stubbed. Report from inside a live match is in
 * tournament-e2e-moderation-reach.spec.ts.
 */
import { expect, test, type Page } from '@playwright/test';
import { CATEGORIES, NAMES, SIZES, applyPhoneStyling, expectUsable, shot, use } from './support/phoneReach';

const VIEWER_ID = '00000000-0000-4000-8000-0000000000a1';
const OTHER_ID = '00000000-0000-4000-8000-0000000000b2';

type Sent = { method: string; path: string; body: unknown };

async function stubProfileApi(page: Page, sent: Sent[], name: string) {
  let blocked: string[] = [];
  await page.route((url) => url.pathname.startsWith('/api/'), async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    const method = req.method();
    const json = (status: number, body: unknown) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (path === '/api/moderation/blocks' && method === 'GET') return json(200, { ok: true, blockedUserIds: blocked });
    if (path.startsWith('/api/moderation/')) {
      sent.push({ method, path, body: req.postData() ? req.postDataJSON() : null });
      const id = path.startsWith('/api/moderation/blocks/') ? path.split('/').pop()! : null;
      if (id) blocked = method === 'DELETE' ? blocked.filter((x) => x !== id) : [...blocked, id];
      return json(200, { ok: true });
    }
    if (path === `/api/profile/${name}`) {
      return json(200, {
        ok: true, userId: OTHER_ID, username: name, glicko_rating: 1500, peak_rating: 1540, provisional: false,
        ranked_games_played: 12, global_rank: 40, wins: 7, losses: 5, win_rate: 58.3, puzzles_completed: 3, best_puzzle_score: 80,
        fritz_wins: 2, fritz_losses: 1, best_streak: 3, is_self: false, is_friend: false, has_pending_request: false, h2h: null,
        presence: { status: 'offline', current_mode: null }, recent_matches: [],
      });
    }
    return json(404, { ok: false, error: 'not_found' });
  });
}

async function signInAs(page: Page, userId: string) {
  await page.addInitScript((id) => {
    window.localStorage.setItem('hasSeenWelcome', '1');
    window.localStorage.setItem('racehorse_e2e_user_id', id);
    window.localStorage.setItem('racehorse_e2e_bearer', 'e2e-daily-fritz');
  }, userId);
}

test.describe('Report and Block on a sideways iPhone', () => {
  test.describe.configure({ timeout: 120_000 });

  for (const size of SIZES) for (const OTHER_NAME of NAMES) {
    test(`another player's profile at ${size.width}x${size.height}, name ${OTHER_NAME}`, async ({ page }) => {
      const sent: Sent[] = [];
      await page.setViewportSize(size);
      await signInAs(page, VIEWER_ID);
      await stubProfileApi(page, sent, OTHER_NAME);
      await applyPhoneStyling(page, size);
      await page.goto(`/players/${OTHER_NAME}`);
      const safety = page.getByRole('region', { name: 'Player safety' });
      const report = safety.getByRole('button', { name: 'Report', exact: true });
      const block = safety.getByRole('button', { name: 'Block', exact: true });
      await expect(block).toBeVisible({ timeout: 45_000 });

      await expectUsable(report, size, 'Report');
      await expectUsable(block, size, 'Block');
      await shot(page, 'profile');

      for (const [category, label] of CATEGORIES) {
        await use(report);
        await expectUsable(safety.getByText(`Why are you reporting ${OTHER_NAME}?`), size, 'report question');
        const choice = safety.getByRole('button', { name: label, exact: true });
        await expectUsable(choice, size, label);
        await expectUsable(safety.getByRole('button', { name: 'Cancel' }), size, 'report Cancel');
        if (category === 'other') await shot(page, 'profile-report');
        await use(choice);
        await expect.poll(() => sent.at(-1)?.body).toEqual({ reportedUserId: OTHER_ID, category, source: 'profile' });
        await expect(report).toBeVisible();
      }

      await use(block);
      await expectUsable(safety.getByText(`Block ${OTHER_NAME}?`), size, 'block question');
      await expectUsable(block, size, 'confirm Block');
      await expectUsable(safety.getByRole('button', { name: 'Cancel' }), size, 'block Cancel');
      await shot(page, 'profile-confirm-block');
      await use(safety.getByRole('button', { name: 'Cancel' }));
      await use(block);
      await use(block);
      await expect.poll(() => sent.at(-1)?.path).toBe(`/api/moderation/blocks/${OTHER_ID}`);
      const unblock = safety.getByRole('button', { name: 'Unblock' });
      await expectUsable(unblock, size, 'Unblock');
      await use(unblock);
      await expect.poll(() => sent.at(-1)?.method).toBe('DELETE');
      await expect(block).toBeVisible();
    });
  }
});
