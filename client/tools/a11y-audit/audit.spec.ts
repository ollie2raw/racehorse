/**
 * Accessibility audit devtool (docs/audits/accessibility-pass-2026-12-23.md). NOT part of CI. It collects findings; it asserts nothing.
 * Per screen and viewport it records: DOM rule violations (names, targets, headings, landmarks, ids, aria-hidden, contrast), the keyboard
 * tab order with a visible-focus check, the reduced-motion animations that keep running, and an aria snapshot of the screen.
 */
import { test, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { installMobileFixture } from '../../e2e/fixtures/mobile/loader';
import { domAudit, motionAudit, type Finding } from './domAudit';

const OUT = process.env.A11Y_OUT ?? path.resolve(__dirname, '../../../.a11y-audit-out');
mkdirSync(OUT, { recursive: true });

const SIZES = [{ w: 844, h: 390 }, { w: 667, h: 375 }, { w: 390, h: 844 }, { w: 1280, h: 800 }];
const SIZE_FILTER = process.env.A11Y_SIZES?.split(',');
const SCREEN_FILTER = process.env.A11Y_SCREENS?.split(',');
const VERDANA = process.env.A11Y_VERDANA === '1';

type Screen = { id: string; signedIn: boolean; open: (page: Page) => Promise<void> };

const goto = (route: string) => async (page: Page) => { await page.goto(route); await page.evaluate(() => document.fonts.ready); await page.waitForTimeout(800); };

const SCREENS: Screen[] = [
  { id: 'home-signed-out', signedIn: false, open: goto('/') },
  { id: 'auth-dialog', signedIn: false, open: async (p) => { await goto('/')(p); await p.getByRole('button', { name: /sign in/i }).first().click(); await p.waitForTimeout(500); } },
  { id: 'home-signed-in', signedIn: true, open: goto('/') },
  { id: 'daily-fritz-hub', signedIn: true, open: goto('/daily-fritz') },
  { id: 'puzzle-rush-hub', signedIn: true, open: goto('/puzzle-rush') },
  { id: 'solo-hub', signedIn: true, open: goto('/solo') },
  { id: 'learn', signedIn: true, open: goto('/learn') },
  { id: 'settings-signed-in', signedIn: true, open: goto('/settings') },
  { id: 'settings-signed-out', signedIn: false, open: goto('/settings') },
  { id: 'support', signedIn: false, open: goto('/support') },
  { id: 'privacy', signedIn: false, open: goto('/privacy') },
  { id: 'terms', signedIn: false, open: goto('/terms') },
];

const FOCUS_SIG = (el: Element) => { const s = getComputedStyle(el); return [s.outlineStyle, s.outlineWidth, s.outlineColor, s.boxShadow, s.borderColor, s.backgroundColor, s.color, s.textDecorationLine, s.transform, s.filter].join('|'); };

async function walkTabs(page: Page, max = 45) {
  await page.evaluate(() => { (document.activeElement as HTMLElement | null)?.blur(); window.scrollTo(0, 0); });
  const stops: Array<{ name: string; tag: string; box: [number, number, number, number]; indicated: boolean | null; inViewport: boolean }> = [];
  for (let i = 0; i < max; i++) {
    await page.keyboard.press('Tab');
    // The focused-vs-unfocused comparison needs the element blurred: do it explicitly.
    const cmp = await page.evaluate((sigSrc) => {
      const sig = new Function('el', `return (${sigSrc})(el)`) as (el: Element) => string;
      const el = document.activeElement as HTMLElement | null;
      if (!el || el === document.body) return null;
      const focused = sig(el);
      el.blur();
      const unfocused = sig(el);
      el.focus();
      const r = el.getBoundingClientRect();
      const label = el.getAttribute('aria-label') ?? (el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 40);
      const cls = (el.getAttribute('class') ?? '').split(/\s+/)[0];
      return { name: label, tag: `${el.tagName.toLowerCase()}${cls ? '.' + cls : ''}`, box: [r.left, r.top, r.width, r.height] as [number, number, number, number], indicated: focused !== unfocused, inViewport: r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight, key: `${el.tagName}|${label}|${Math.round(r.left)}|${Math.round(r.top)}` };
    }, FOCUS_SIG.toString());
    if (!cmp) { stops.push({ name: '(body)', tag: 'body', box: [0, 0, 0, 0], indicated: null, inViewport: true }); break; }
    if (stops.some((s) => s.name === cmp.name && s.tag === cmp.tag && s.box[0] === cmp.box[0] && s.box[1] === cmp.box[1])) break;
    stops.push(cmp);
  }
  return stops;
}

for (const screen of SCREENS) {
  if (SCREEN_FILTER && !SCREEN_FILTER.includes(screen.id)) continue;
  for (const size of SIZES) {
    const sizeId = `${size.w}x${size.h}`;
    if (SIZE_FILTER && !SIZE_FILTER.includes(sizeId)) continue;
    for (const native of [false, true]) {
      if (native && size.w === 1280) continue;
      test(`${screen.id} ${sizeId}${native ? ' native' : ''}${VERDANA ? ' verdana' : ''}`, async ({ page }) => {
        await page.addInitScript(() => { window.localStorage.setItem('hasSeenWelcome', '1'); window.localStorage.setItem('rh_first_game_card_done_v1', '1'); window.localStorage.setItem('rh_welcome_step_done_v1:e2e-mobile-user', '1'); });
        if (VERDANA) await page.addInitScript(() => { const apply = () => { const st = document.createElement('style'); st.textContent = '*{font-family:Verdana,sans-serif !important}'; document.documentElement.appendChild(st); }; if (document.documentElement) apply(); else document.addEventListener('DOMContentLoaded', apply); });
        await page.setViewportSize({ width: size.w, height: size.h });
        if (screen.signedIn) await installMobileFixture(page, 'home/not-played');
        await screen.open(page);
        if (native) { await page.evaluate(() => document.documentElement.classList.add('rh-native')); await page.waitForTimeout(400); }
        const findings: Finding[] = await page.evaluate(domAudit);
        const tabs = await walkTabs(page);
        const noFocus = tabs.filter((s) => s.indicated === false).map((s) => ({ rule: 'focus-not-visible', sel: s.tag, detail: `"${s.name}"` }));
        const offscreen = tabs.filter((s) => !s.inViewport).map((s) => ({ rule: 'focus-offscreen', sel: s.tag, detail: `"${s.name}"` }));
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.waitForTimeout(500);
        const motion: Finding[] = await page.evaluate(motionAudit);
        const snapshot = await page.locator('body').ariaSnapshot().catch(() => '(ariaSnapshot failed)');
        const key = `${screen.id}__${sizeId}${native ? '__native' : ''}${VERDANA ? '__verdana' : ''}`;
        writeFileSync(path.join(OUT, `${key}.json`), JSON.stringify({ screen: screen.id, size: sizeId, native, verdana: VERDANA, findings: [...findings, ...noFocus, ...offscreen, ...motion], tabOrder: tabs.map((t) => `${t.tag} "${t.name}"`) }, null, 1));
        writeFileSync(path.join(OUT, `${key}.aria.txt`), snapshot);
      });
    }
  }
}
