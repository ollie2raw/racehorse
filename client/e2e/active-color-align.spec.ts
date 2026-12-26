/**
 * The brand ring and rating star of the top nav take the same per-mode accent as the active tab
 * (AREA_ACCENT / MODE_NAV_ACCENT in appPrimaryTabs.ts), whatever colour the screen itself used to pass.
 * Expected colours are resolved from tokens.css in the page, never hardcoded here.
 * Home has no primary area, so it keeps its default (gold star, brass ring).
 */
import { expect, test, type Page } from '@playwright/test';

type Case = { name: string; route: string; token: string | null; needsTournaments?: boolean };

const CASES: Case[] = [
  { name: 'Home', route: '/', token: null },
  { name: 'Multiplayer', route: '/multiplayer', token: '--tier-standard' },
  { name: 'Single Player hub', route: '/solo', token: '--tier-master' },
  { name: 'Daily Fritz hub', route: '/daily-fritz', token: '--tier-elite' },
  { name: 'Puzzle Rush hub', route: '/puzzle-rush', token: '--tier-standard' },
  { name: 'Social', route: '/social', token: '--accent-teal' },
  { name: 'Tournament hub', route: '/tournament', token: '--tier-elite', needsTournaments: true },
  { name: 'Learn', route: '/learn', token: '--tier-rookie' },
];

const VIEWPORTS = [
  { w: 1280, h: 800, native: false },
  { w: 390, h: 844, native: false },
  { w: 844, h: 390, native: true },
] as const;

async function resolve(page: Page, token: string) {
  return page.evaluate((t) => {
    const probe = document.createElement('i');
    probe.style.color = `var(${t})`;
    probe.style.borderStyle = 'solid';
    probe.style.borderColor = `color-mix(in srgb, var(${t}) 60%, transparent)`;
    document.body.appendChild(probe);
    const shadow = (pct: number, px: number) => {
      probe.style.boxShadow = `0 0 ${px}px color-mix(in srgb, var(${t}) ${pct}%, transparent)`;
      return getComputedStyle(probe).boxShadow;
    };
    const cs = getComputedStyle(probe);
    const out = { color: cs.color, ring: cs.borderTopColor, glow: shadow(40, 10), glowCompact: shadow(25, 6) };
    probe.remove();
    return out;
  }, token);
}

/** Computed colours of the nav parts; null when the part is not rendered at this viewport. */
async function readNav(page: Page) {
  return page.evaluate(() => {
    const shown = (el: Element | null | undefined) => (el && getComputedStyle(el).display !== 'none' && el.getClientRects().length > 0 ? el : null);
    const star = shown(document.querySelector('.rh-global-nav .rh-nav-stat-icon'));
    const ring = shown(document.querySelector('.rh-global-nav .rh-nav-brand img')?.parentElement);
    const tab = shown(document.querySelector('.rh-global-nav button.rh-nav-tab[aria-current="page"]'));
    const under = shown(tab?.querySelector('.rh-glow-underline--global-nav'));
    const idle = Array.from(document.querySelectorAll('.rh-global-nav button.rh-nav-tab:not([aria-current])')).filter((e) => shown(e));
    return {
      star: star ? getComputedStyle(star).fill : null,
      ring: ring ? getComputedStyle(ring).borderTopColor : null,
      tab: tab ? getComputedStyle(tab).color : null,
      underline: under ? getComputedStyle(under).backgroundColor : null,
      glow: under ? getComputedStyle(under).boxShadow : null,
      compact: under ? under.classList.contains('is-compact') : false,
      idle: idle.map((e) => getComputedStyle(e).color),
    };
  });
}

for (const vp of VIEWPORTS) {
  for (const c of CASES) {
    test(`${c.name} ${vp.w}x${vp.h}${vp.native ? ' native' : ''}: tab, underline, brand ring and rating star use the mode accent`, async ({ page }) => {
      test.skip(!!c.needsTournaments && process.env.VITE_ENABLE_TOURNAMENTS !== 'true', 'live tournaments are switched off in this build');
      await page.setViewportSize({ width: vp.w, height: vp.h });
      await page.addInitScript(() => {
        try {
          window.localStorage.setItem('hasSeenWelcome', '1');
          window.localStorage.setItem('rh_first_game_card_done_v1', '1');
          window.localStorage.setItem('racehorse_e2e_user_id', 'accent-user');
          window.localStorage.setItem('racehorse_e2e_bearer', 'e2e-daily-fritz');
          window.localStorage.setItem('racehorse_mobile_visual_identity_v1', JSON.stringify({ userId: 'accent-user', username: 'racehorse_qa', rating: 1428, friends: [] }));
        } catch { /* storage blocked */ }
      });
      await page.goto(c.route);
      if (vp.native) await page.evaluate(() => document.documentElement.classList.add('rh-native'));
      await expect(page.locator('.rh-global-nav .rh-nav-brand').first()).toBeAttached({ timeout: 20_000 });
      if (!vp.native) await expect(page.locator('.rh-global-nav .rh-nav-stat-icon').first()).toBeAttached({ timeout: 20_000 });
      await page.evaluate(() => document.fonts.ready);

      const want = await resolve(page, c.token ?? '--tier-elite');
      const idleColor = (await resolve(page, '--text-secondary')).color;
      if (c.token) {
        // Colours settle after the lazy screen mounts: poll until stable. A part that is not rendered at this viewport reads null.
        await expect.poll(async () => {
          const n = await readNav(page);
          return {
            ring: n.ring === null ? null : n.ring === want.ring,
            star: n.star === null ? null : n.star === want.color,
            tab: n.tab === null ? null : n.tab === want.color,
            underline: n.underline === null ? null : n.underline === want.color && n.glow === (n.compact ? want.glowCompact : want.glow),
            idle: n.idle.every((col) => col === idleColor),
          };
        }, { timeout: 10_000 }).toEqual({
          ring: true,
          star: await readNav(page).then((n) => (n.star === null ? null : true)),
          tab: await readNav(page).then((n) => (n.tab === null ? null : true)),
          underline: await readNav(page).then((n) => (n.underline === null ? null : true)),
          idle: true,
        });
        // The desktop row always shows tab, underline, ring (and star): nothing may silently vanish there.
        if (vp.w === 1280) {
          const n = await readNav(page);
          expect([n.tab, n.underline, n.ring, n.star].every((v) => v !== null)).toBe(true);
        }
      } else {
        const n = await readNav(page);
        for (const t of ['--tier-standard', '--tier-master', '--accent-teal', '--tier-rookie', '--accent-amber']) {
          expect(n.ring, `Home ring must not take ${t}`).not.toBe((await resolve(page, t)).ring);
        }
        if (n.star !== null) await expect.poll(async () => (await readNav(page)).star).toBe(want.color);
      }
    });
  }
}
