import { test } from '@playwright/test';
import { only, prepare, shot, settle } from './lib';

/** Daily Fritz leaderboard with the 2026-12-20 board served from a fixture, ranked by version 2 (TOUR_VERSION=1 for the old order). */
const V = Number(process.env.TOUR_VERSION ?? '2');
const g = (n: number, p: number, f: number, x: object = {}) => ({ gameNumber: n, playerScore: p, fritzScore: f, playerWon: p > f, pointDiff: p - f, ...x });
const base = { movesUsed: 0, completedAt: '2026-12-20T18:00:00.000Z' };
const oliver = { ...base, username: 'oliver', won: true, finalScore: 2, opponentScore: 0, pointDiff: 69, games: [g(1, 75, 32), g(2, 61, 35)] };
const nonniee = { ...base, username: 'nonniee', won: true, finalScore: 1, opponentScore: 1, pointDiff: 17, games: [g(1, 19, 60), g(2, 60, 2, { skunk: true, skunkBy: 'player' })] };
const hafner = { ...base, username: 'hafnerjan', won: true, finalScore: 2, opponentScore: 1, pointDiff: 51, games: [g(1, 60, 40), g(2, 32, 60), g(3, 60, 1, { skunk: true, skunkBy: 'player' })] };
const order = V === 2 ? [oliver, nonniee, hafner] : [nonniee, hafner, oliver];

test('ranking board', async ({ page }) => {
  for (const vp of only()) {
    await prepare(page, vp, { signedIn: true, storage: { rh_first_game_card_done_v1: '1' } });
    await page.route(/\/api\/daily-fritz\/leaderboard\//, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, run_date: '2026-12-20', ranking_version: V, leaderboard: order.map((row, i) => ({ ...row, rank: i + 1, is_current_user: row.username === 'oliver' })) }) }));
    await page.goto('/daily-fritz/leaderboard');
    await page.getByText('hafnerjan').first().waitFor({ state: 'visible', timeout: 30_000 });
    await settle(page, 800);
    await shot(page, vp, `rank-v${V}`);
    await page.unrouteAll();
  }
});
