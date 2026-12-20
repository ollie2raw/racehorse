import { test, type Page } from '@playwright/test';
import { only, open, shot, visibleText, note, have, type Viewport, type OpenOptions } from './lib';

/** Every v1 hub and static screen, signed out and signed in (fixture data where the fixture has it, the local no-database server otherwise). */
type Screen = { id: string; route: string; wait?: number };

const SCREENS: Screen[] = [
  { id: 'home', route: '/' },
  { id: 'solo-hub', route: '/solo' },
  { id: 'fritz-setup', route: '/solo/fritz' },
  { id: 'ghost-setup', route: '/solo/ghost' },
  { id: 'learn', route: '/learn' },
  { id: 'how-to-play', route: '/learn/how-to-play' },
  { id: 'multiplayer-quick', route: '/multiplayer' },
  { id: 'multiplayer-private', route: '/multiplayer/private' },
  { id: 'social-feed', route: '/social' },
  { id: 'friends', route: '/friends' },
  { id: 'stats', route: '/stats' },
  { id: 'rating-history', route: '/rating-history' },
  { id: 'games', route: '/games' },
  { id: 'settings', route: '/settings' },
  { id: 'daily-fritz', route: '/daily-fritz' },
  { id: 'daily-fritz-leaderboard', route: '/daily-fritz/leaderboard' },
  { id: 'puzzle-rush', route: '/puzzle-rush' },
  { id: 'privacy', route: '/privacy' },
  { id: 'terms', route: '/terms' },
  { id: 'support', route: '/support' },
  { id: 'tournament-direct', route: '/tournament' },
];

async function capture(page: Page, vp: Viewport, tag: string, s: Screen, opts: OpenOptions) {
  if (have(vp, `${tag}-${s.id}`)) return;
  try {
    await captureOnce(page, vp, tag, s, opts);
  } catch (e) {
    await note('failures', { vp: vp.id, state: tag, screen: s.id, error: String(e).slice(0, 200) });
    console.log(`FAILED ${vp.id} ${tag}-${s.id}: ${String(e).slice(0, 100)}`);
  }
}

async function captureOnce(page: Page, vp: Viewport, tag: string, s: Screen, opts: OpenOptions) {
  const errors: string[] = [];
  const onErr = (e: Error) => errors.push(`pageerror: ${e.message.slice(0, 120)}`);
  const onMsg = (m: { type(): string; text(): string }) => { if (m.type() === 'error') errors.push(`console: ${m.text().slice(0, 120)}`); };
  page.on('pageerror', onErr);
  page.on('console', onMsg);
  await open(page, vp, s.route, opts);
  await page.waitForTimeout(s.wait ?? 900);
  await shot(page, vp, `${tag}-${s.id}`);
  const overflow = await page.evaluate(() => ({
    sx: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    sy: document.documentElement.scrollHeight - document.documentElement.clientHeight,
    small: [...document.querySelectorAll('button, a, [role="button"], [role="tab"]')].filter((el) => {
      const r = (el as HTMLElement).getBoundingClientRect();
      return r.width > 0 && r.height > 0 && (r.width < 44 || r.height < 44);
    }).length,
    tinyText: [...document.querySelectorAll('body *')].filter((el) => el.children.length === 0 && (el.textContent ?? '').trim() && parseFloat(getComputedStyle(el).fontSize) < 11).length,
  }));
  await note('screens', { vp: vp.id, state: tag, screen: s.id, route: s.route, ...overflow, errors: errors.slice(0, 4), text: (await visibleText(page)).slice(0, 700) });
  page.off('pageerror', onErr);
  page.off('console', onMsg);
}

for (const vp of only()) {
  test(`A2 screens signed out ${vp.id}`, async ({ page }) => {
    for (const s of SCREENS) await capture(page, vp, 'so', s, { storage: { rh_first_game_card_done_v1: '1' } });
  });
  test(`A2 screens signed in ${vp.id}`, async ({ page }) => {
    for (const s of SCREENS) {
      const fixture = s.id === 'home' ? ('home/not-played' as const) : s.id === 'solo-hub' ? ('solo/populated' as const) : s.id === 'learn' ? ('learn/default' as const) : undefined;
      await capture(page, vp, 'si', s, fixture ? { fixture } : { signedIn: true, storage: { rh_first_game_card_done_v1: '1' } });
    }
  });
  test(`A2 home states ${vp.id}`, async ({ page }) => {
    await capture(page, vp, 'hs', { id: 'home-completed', route: '/' }, { fixture: 'home/completed' });
    await capture(page, vp, 'hs', { id: 'home-not-played', route: '/' }, { fixture: 'home/not-played' });
    await capture(page, vp, 'hs', { id: 'solo-empty', route: '/solo' }, { fixture: 'solo/empty' });
    await capture(page, vp, 'hs', { id: 'solo-journey-locked', route: '/solo' }, { fixture: 'solo/journey-locked' });
  });
}
