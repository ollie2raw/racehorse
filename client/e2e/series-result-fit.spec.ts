/**
 * The running series on the two result cards must never cost the player the card.
 *
 * On a phone held sideways (the iOS app shell, `.rh-native`) the result cards are fitted to the screen with overflow hidden, so anything
 * taller is silently clipped. The series strip is therefore a single short row there (its sentence is visually hidden), and these checks hold
 * it to that: the whole card stays inside the viewport, the strip stays inside the card, and Rematch and Home stay on screen. On desktop the
 * sentence that frames the rematch is shown. Rendered through the e2e-only harnesses; no server.
 *
 * The multiplayer result in a phone BROWSER held sideways (no app shell) is held to a stricter standard at the bottom of this file:
 * the overlay is fixed and does not scroll, so a card taller than the screen was cut off at both ends and Rematch and Home sat below the
 * fold. There, every piece of result information, not just the buttons, must be on screen without scrolling.
 */
import { expect, test, type Page } from '@playwright/test';

const SURFACES = [
  { name: 'Play vs Fritz result', url: '/e2e/harness/fritz-result.html?view=ready&rating=1&series=2-1', dialog: 'Play vs Fritz result' },
  { name: 'multiplayer game over', url: '/e2e/harness/mp-result.html?series=2-1', dialog: 'Game over' },
] as const;

async function open(page: Page, url: string, dialog: string, native: boolean) {
  await page.route((u) => u.hostname !== 'localhost' && u.hostname !== '127.0.0.1', (route) => route.abort());
  await page.goto(url);
  await expect(page.getByRole('dialog', { name: dialog })).toBeVisible();
  // Set after load: an init script runs before <html> exists. This is what main.tsx does for the installed app.
  if (native) await page.evaluate(() => document.documentElement.classList.add('rh-native'));
  await page.waitForTimeout(400);
}

for (const surface of SURFACES) {
  test.describe(`${surface.name}: the series on a phone held sideways (app shell)`, () => {
    for (const [w, h] of [[844, 390], [667, 375], [932, 430]] as const) {
      test(`stays inside the card and the screen at ${w}x${h}`, async ({ page }) => {
        await page.setViewportSize({ width: w, height: h });
        await open(page, surface.url, surface.dialog, true);

        const m = await page.evaluate(() => {
          const rect = (el: Element | null | undefined) => {
            if (!el) return null;
            const r = el.getBoundingClientRect();
            return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, display: getComputedStyle(el).display };
          };
          const btn = (name: string) => [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === name);
          return {
            card: rect(document.querySelector('.dfd')),
            strip: rect(document.querySelector('.rh-series')),
            rematch: rect(btn('Rematch')),
            home: rect(btn('Home')),
          };
        });

        expect(m.card && m.strip && m.rematch && m.home, 'card, strip, Rematch and Home all render').toBeTruthy();
        const { card, strip, rematch, home } = m as Record<'card' | 'strip' | 'rematch' | 'home', NonNullable<typeof m.card>>;
        // The card is fully on screen (it is fitted; nothing is cut off at the top or bottom).
        expect(card.top, 'card top is on screen').toBeGreaterThanOrEqual(0);
        expect(card.bottom, 'card bottom is on screen').toBeLessThanOrEqual(h + 0.5);
        // The strip is inside the card, so overflow: hidden cannot clip it.
        expect(strip.top).toBeGreaterThanOrEqual(card.top);
        expect(strip.bottom, 'strip is not clipped by the card').toBeLessThanOrEqual(card.bottom + 0.5);
        expect(strip.right).toBeLessThanOrEqual(card.right + 0.5);
        // The actions are still on screen.
        for (const [label, box] of [['Rematch', rematch], ['Home', home]] as const) {
          expect(box.top, `${label} top is on screen`).toBeGreaterThanOrEqual(0);
          expect(box.bottom, `${label} bottom is on screen`).toBeLessThanOrEqual(h + 0.5);
        }
        // One short row: the record is shown, the sentence is not taking space.
        expect(strip.bottom - strip.top, 'strip is a single short row').toBeLessThanOrEqual(60);
        await expect(page.getByRole('status', { name: /^Series against .+: you 2, .+ 1$/ })).toBeVisible();
      });
    }
  });

  test.describe(`${surface.name}: the series on desktop`, () => {
    test.use({ viewport: { width: 1280, height: 800 } });

    test('shows the record and the sentence that frames the rematch', async ({ page }) => {
      await open(page, surface.url, surface.dialog, false);
      const strip = page.getByRole('status', { name: /^Series against .+: you 2, .+ 1$/ });
      await expect(strip).toBeVisible();
      await expect(strip.getByText('You lead 2–1. Rematch to extend it.')).toBeVisible();
    });
  });
}

// ── The multiplayer result in a phone browser held sideways (no `.rh-native`) ─────────────────────────────────────────────────────────

const WEB_PHONES = [
  [932, 430],
  [844, 390],
  [740, 360],
  [667, 375],
  [568, 320],
] as const;

const WEB_STATES = [
  { name: 'a win with a running series', query: 'series=2-1', primary: 'Rematch', series: true },
  { name: 'a defeat that puts the opponent ahead', query: 'lost=1&series=0-1', primary: 'Rematch', series: true },
  { name: 'a rematch you have asked for', query: 'requested=1&series=1-1', primary: 'Rematch Requested', series: true },
  { name: 'an opponent who has left the room', query: 'left=1&series=1-1', primary: 'New Game', series: false },
] as const;

for (const [w, h] of WEB_PHONES) {
  test.describe(`multiplayer result in a phone browser held sideways, ${w}x${h}`, () => {
    test.use({ viewport: { width: w, height: h } });

    for (const state of WEB_STATES) {
      test(`${state.name}: the whole result is on screen, with Rematch and Home reachable without scrolling`, async ({ page }) => {
        await open(page, `/e2e/harness/mp-result.html?${state.query}`, 'Game over', false);

        const m = await page.evaluate(
          ({ primary }) => {
            const box = (el: Element | null | undefined) => {
              if (!el) return null;
              const r = el.getBoundingClientRect();
              return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, height: r.height };
            };
            const btn = (name: string) => [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === name);
            // Reachable = the topmost element at the button's centre is the button itself, i.e. nothing covers it.
            const hitTestable = (el: Element | undefined) => {
              if (!el) return false;
              const r = el.getBoundingClientRect();
              const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
              return Boolean(hit && (hit === el || el.contains(hit)));
            };
            const dfd = document.querySelector('.dfd') as HTMLElement | null;
            const primaryBtn = btn(primary);
            const homeBtn = btn('Home');
            return {
              scrollsInternally: dfd ? dfd.scrollHeight - dfd.clientHeight : null,
              card: box(dfd),
              primary: box(primaryBtn),
              home: box(homeBtn),
              primaryHit: hitTestable(primaryBtn),
              homeHit: hitTestable(homeBtn),
              parts: {
                headline: box(document.querySelector('.dfd__headline')),
                stats: box(document.querySelector('.dfd__stats')),
                standings: box(document.querySelector('.dfd__standings')),
                rating: box(document.querySelector('.rh-go-rating')),
                series: box(document.querySelector('.rh-series')),
                close: box(document.querySelector('.dfd__close')),
              },
            };
          },
          { primary: state.primary },
        );

        expect(m.card && m.primary && m.home, `card, ${state.primary} and Home all render`).toBeTruthy();
        const onScreen = (label: string, b: { top: number; bottom: number; left: number; right: number } | null) => {
          expect(b, `${label} renders`).not.toBeNull();
          expect(b!.top, `${label} top is on screen`).toBeGreaterThanOrEqual(0);
          expect(b!.bottom, `${label} bottom is on screen`).toBeLessThanOrEqual(h + 0.5);
          expect(b!.left, `${label} left is on screen`).toBeGreaterThanOrEqual(0);
          expect(b!.right, `${label} right is on screen`).toBeLessThanOrEqual(w + 0.5);
        };

        // The card is whole on screen and does not need to scroll inside itself.
        onScreen('the card', m.card);
        expect(m.scrollsInternally, 'nothing in the card needs scrolling to be seen').toBeLessThanOrEqual(1);
        // The two actions are on screen, tall enough to tap, and not covered by anything.
        onScreen(state.primary, m.primary);
        onScreen('Home', m.home);
        expect(m.primary!.height, `${state.primary} is tappable`).toBeGreaterThanOrEqual(40);
        expect(m.home!.height, 'Home is tappable').toBeGreaterThanOrEqual(40);
        expect(m.primaryHit, `${state.primary} is not covered`).toBe(true);
        expect(m.homeHit, 'Home is not covered').toBe(true);
        // Nothing was hidden to make it fit: the headline, stats, standings, rating, close and (when it applies) the series are all there.
        for (const part of ['headline', 'stats', 'standings', 'rating', 'close'] as const) onScreen(part, m.parts[part]);
        if (state.series) onScreen('the series strip', m.parts.series);
        else expect(m.parts.series, 'no series is offered once the opponent has left').toBeNull();
      });
    }
  });
}
