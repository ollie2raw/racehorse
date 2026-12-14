/**
 * The Play vs Fritz end-of-match card: one card, the score once (in the line under the headline), the review as the main action with an honest status,
 * Rematch second, and quiet exits. Rendered through the e2e-only harness (e2e/harness/fritz-result.html) with fixture review states; no server.
 *
 * The old layout fails this: it had a four-tile stat grid and a standings list repeating the score, a Rating block that read "syncing…", and the
 * review as a text link. Here every action must be reachable and 44px tall at phone, landscape and desktop sizes, with no horizontal overflow.
 */
import { expect, test, type Page } from '@playwright/test';

const VIEWPORTS = [
  { name: 'phone portrait', width: 390, height: 844 },
  { name: 'small phone', width: 320, height: 640 },
  { name: 'phone landscape', width: 844, height: 390 },
  { name: 'short phone landscape', width: 667, height: 375 },
  { name: 'desktop', width: 1280, height: 720 },
] as const;

const HARNESS = '/e2e/harness/fritz-result.html';

async function open(page: Page, query: string) {
  // Only the dev server: nothing reaches Supabase or any other host.
  await page.route((url) => url.hostname !== 'localhost' && url.hostname !== '127.0.0.1', (route) => route.abort());
  await page.goto(`${HARNESS}?${query}`);
  await expect(page.getByRole('dialog', { name: 'Play vs Fritz result' })).toBeVisible();
}

async function expectReachableAndTall(page: Page, names: string[]) {
  const card = page.getByRole('dialog', { name: 'Play vs Fritz result' });
  for (const name of names) {
    const button = card.getByRole('button', { name, exact: true });
    await button.scrollIntoViewIfNeeded();
    await expect(button).toBeVisible();
    const box = await button.boundingBox();
    const viewport = page.viewportSize()!;
    expect(box, `${name} has a box`).not.toBeNull();
    expect(box!.height, `${name} is at least 44px tall`).toBeGreaterThanOrEqual(44 - 0.5);
    expect(box!.x, `${name} is inside the viewport horizontally`).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width, `${name} does not overflow right`).toBeLessThanOrEqual(viewport.width + 0.5);
    expect(box!.y + box!.height, `${name} can be scrolled into view`).toBeLessThanOrEqual(viewport.height + 0.5);
  }
}

for (const viewport of VIEWPORTS) {
  test.describe(viewport.name, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test('is one card with the score once, the review first, and nothing that repeats it', async ({ page }) => {
      await open(page, 'view=ready&rating=1');
      const card = page.getByRole('dialog', { name: 'Play vs Fritz result' });
      await expect(page.getByRole('dialog')).toHaveCount(1);
      await expect(card.locator('.dfd__headline')).toHaveText('Victory');
      await expect(card.locator('.dfd__sub')).toHaveText('You beat Fritz, 67–23.');
      // The old card repeated the score as a stat grid and a standings list, and a margin tile.
      await expect(card.locator('.dfd__stats')).toHaveCount(0);
      await expect(card.locator('[aria-label="Final standings"]')).toHaveCount(0);
      await expect(card.getByText('Margin')).toHaveCount(0);
      // Accuracy and grade only because they exist; a confirmed rating is one quiet line.
      await expect(card.getByText('87.2%')).toBeVisible();
      await expect(card.getByText('Rating +12 · 2256')).toBeVisible();
      // Review is the primary action and comes before Rematch.
      const review = card.getByRole('button', { name: 'Review game', exact: true });
      await expect(review).toHaveClass(/dfd__btn--primary/);
      const rematch = card.getByRole('button', { name: 'Rematch', exact: true });
      await expect(rematch).not.toHaveClass(/dfd__btn--primary/);
      const [reviewBox, rematchBox] = [await review.boundingBox(), await rematch.boundingBox()];
      expect(reviewBox!.y).toBeLessThan(rematchBox!.y);
      await expectReachableAndTall(page, ['Review game', 'Rematch', 'Change setup', 'Home']);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow).toBeLessThanOrEqual(0);
    });

    test('says what the analysis is doing without blocking the review', async ({ page }) => {
      await open(page, 'view=running&lost=1');
      const card = page.getByRole('dialog', { name: 'Play vs Fritz result' });
      await expect(card.locator('.dfd__headline')).toHaveText('Defeat');
      await expect(card.locator('.dfd__sub')).toHaveText('Fritz won, 66–47.');
      await expect(card.getByText('Analyzing 12 of 50 moves')).toBeVisible();
      await expect(card.getByRole('progressbar', { name: 'Analysis progress' })).toHaveAttribute('aria-valuenow', '12');
      // The old card put "Analyzing game…" where the accuracy figure goes and sat on it for minutes.
      await expect(card.getByText('Analyzing game…')).toHaveCount(0);
      await expect(card.getByText('syncing')).toHaveCount(0);
      await expect(card.getByRole('button', { name: 'Review game', exact: true })).toBeEnabled();
      await expectReachableAndTall(page, ['Review game', 'Rematch', 'Change setup', 'Home']);
    });

    test('a review that is not ready cannot be opened, and one that failed can be retried', async ({ page }) => {
      await open(page, 'view=preparing');
      const card = page.getByRole('dialog', { name: 'Play vs Fritz result' });
      await expect(card.getByRole('button', { name: 'Review game', exact: true })).toBeDisabled();
      await expect(card.getByText('Preparing your review…')).toBeVisible();

      await open(page, 'view=unavailable');
      await expect(card.getByRole('button', { name: 'Analyze again', exact: true })).toBeVisible();
      await expect(card.getByRole('button', { name: 'Review game', exact: true })).toBeEnabled();
      await expectReachableAndTall(page, ['Analyze again', 'Review game', 'Rematch', 'Change setup', 'Home']);
    });

    test('says Queued before the analysis starts, and offers Try again once it stalls', async ({ page }) => {
      await open(page, 'view=queued');
      const card = page.getByRole('dialog', { name: 'Play vs Fritz result' });
      await expect(card.getByText(/^Queued/)).toBeVisible();
      await expect(card.getByRole('progressbar')).toHaveCount(0);
      await expect(card.getByRole('button', { name: 'Review game', exact: true })).toBeEnabled();

      await open(page, 'view=stalled');
      await expect(card.getByText(/taking longer than expected/i).first()).toBeVisible();
      await expect(card.getByRole('button', { name: 'Try again', exact: true })).toBeVisible();
      await expect(card.getByRole('button', { name: 'Review game', exact: true })).toHaveClass(/dfd__btn--primary/);
      await expectReachableAndTall(page, ['Try again', 'Review game', 'Rematch', 'Change setup', 'Home']);
    });

    test('a game with no review leaves Rematch as the main action', async ({ page }) => {
      await open(page, 'view=plain');
      const card = page.getByRole('dialog', { name: 'Play vs Fritz result' });
      await expect(card.getByRole('button', { name: 'Review game', exact: true })).toHaveCount(0);
      await expect(card.getByRole('button', { name: 'Rematch', exact: true })).toHaveClass(/dfd__btn--primary/);
      await expectReachableAndTall(page, ['Rematch', 'Change setup', 'Home']);
    });

    test('a running series is shown, frames the rematch, and costs no reachability', async ({ page }) => {
      await open(page, 'view=ready&rating=1&series=2-1');
      const card = page.getByRole('dialog', { name: 'Play vs Fritz result' });
      const strip = card.getByRole('status', { name: 'Series against Fritz: you 2, Fritz 1' });
      await expect(strip).toBeVisible();
      // The sentence is shown wherever there is room; on a phone held sideways only the record is (see series-result-fit.spec.ts).
      const sideways = page.viewportSize()!.height < 500;
      const hint = strip.getByText('You lead 2–1. Rematch to extend it.');
      if (sideways) {
        // Visually hidden, not removed (screen readers still get it): a 1px clipped box that takes no room.
        const hintBox = await hint.boundingBox();
        expect(hintBox!.height, 'the sentence takes no room on a phone held sideways').toBeLessThanOrEqual(1.5);
      } else {
        await expect(hint).toBeVisible();
      }
      const box = await strip.boundingBox();
      expect(box, 'the series strip has a box').not.toBeNull();
      expect(box!.x, 'strip starts inside the viewport').toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width, 'strip does not overflow right').toBeLessThanOrEqual(page.viewportSize()!.width + 0.5);
      await expectReachableAndTall(page, ['Review game', 'Rematch', 'Change setup', 'Home']);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow).toBeLessThanOrEqual(0);
    });

    test('the costliest-decision row is whole, 44px, reachable with the series strip, and See it opens that move', async ({ page }) => {
      await open(page, 'view=ready&rating=1&series=2-1&costliest=1');
      const card = page.getByRole('dialog', { name: 'Play vs Fritz result' });
      const row = card.locator('.pvr-review__costliest');
      await row.scrollIntoViewIfNeeded();
      await expect(row).toBeVisible();
      await expect(row).toContainText('Costliest decision: hand 2, move 5, about 7 points');
      const see = row.getByRole('button', { name: 'See it in the reviewer' });
      await expect(see).toBeVisible();
      const vp = page.viewportSize()!;
      for (const [label, locator] of [['row', row], ['See it', see]] as const) {
        const box = await locator.boundingBox();
        expect(box, `${label} has a box`).not.toBeNull();
        expect(box!.x, `${label} starts inside the viewport`).toBeGreaterThanOrEqual(0);
        expect(box!.x + box!.width, `${label} does not overflow right`).toBeLessThanOrEqual(vp.width + 0.5);
      }
      expect((await see.boundingBox())!.height, 'See it is at least 44px tall').toBeGreaterThanOrEqual(44 - 0.5);
      // The text is not clipped by the card (overflow: hidden would hide it silently): the row's own box holds its content.
      const clipped = await row.evaluate((el) => el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1);
      expect(clipped, 'the row clips nothing').toBe(false);
      // Every other action is still reachable with the extra row present.
      await expectReachableAndTall(page, ['Review game', 'Rematch', 'Change setup', 'Home']);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
      // The native shell fits short landscape cards under .rh-native (set after load, as the app does); the row must survive it.
      if (vp.height < 500) {
        await page.evaluate(() => document.documentElement.classList.add('rh-native'));
        await row.scrollIntoViewIfNeeded();
        await expect(row).toBeVisible();
        expect(await row.evaluate((el) => el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1), 'row clips nothing under .rh-native').toBe(false);
        // native-landscape.css sets .dfd__btn to 38px there (existing rule, unrelated to this row), so check reach, not 44px.
        for (const name of ['See it in the reviewer', 'Review game', 'Rematch', 'Change setup', 'Home']) {
          const button = card.getByRole('button', { name, exact: true });
          await button.scrollIntoViewIfNeeded();
          const box = await button.boundingBox();
          expect(box, `${name} has a box under .rh-native`).not.toBeNull();
          expect(box!.height, `${name} is a usable target under .rh-native`).toBeGreaterThanOrEqual(36);
          expect(box!.x + box!.width, `${name} does not overflow right under .rh-native`).toBeLessThanOrEqual(vp.width + 0.5);
        }
      }
      // See it hands the move to the opener.
      await see.click();
      expect(await page.evaluate(() => (window as unknown as { __costliestOpened?: number }).__costliestOpened)).toBe(17);
    });

    test('no costliest row unless the review is ready and has one', async ({ page }) => {
      await open(page, 'view=ready&rating=1');
      await expect(page.locator('.pvr-review__costliest')).toHaveCount(0);
      await open(page, 'view=running&costliest=1');
      await expect(page.locator('.pvr-review__costliest')).toHaveCount(0);
    });

    test('a defeat that puts Fritz ahead is framed around winning it back, with Rematch still reachable', async ({ page }) => {
      await open(page, 'view=plain&lost=1&series=0-1');
      const card = page.getByRole('dialog', { name: 'Play vs Fritz result' });
      await expect(card.getByRole('status', { name: 'Series against Fritz: you 0, Fritz 1' })).toBeVisible();
      await expectReachableAndTall(page, ['Rematch', 'Change setup', 'Home']);
    });

    for (const variant of [
      { label: 'win', query: 'view=ready&rating=1&series=1-0&first=1', headline: 'Victory', hint: 'You lead 1–0. Rematch to extend it.' },
      { label: 'loss', query: 'view=ready&lost=1&series=0-1&first=1', headline: 'Defeat', hint: 'Fritz leads 1–0. Rematch to level it.' },
    ]) {
      test(`first regular result (${variant.label}): kicker, series above review, Rematch primary and first, all reachable`, async ({ page }) => {
        await open(page, variant.query);
        const card = page.getByRole('dialog', { name: 'Play vs Fritz result' });
        await expect(card.locator('.dfd__eyebrow')).toHaveText('Your first game vs Fritz');
        await expect(card.locator('.dfd__headline')).toHaveText(variant.headline);
        const strip = card.getByRole('status', { name: /Series against Fritz/ });
        await expect(strip).toBeVisible();
        const rematch = card.getByRole('button', { name: 'Rematch', exact: true });
        const review = card.getByRole('button', { name: 'Review game', exact: true });
        await expect(rematch).toHaveClass(/dfd__btn--primary/);
        await expect(review).not.toHaveClass(/dfd__btn--primary/);
        await expect(review).toBeEnabled();
        const [stripBox, reviewPanelBox] = [await strip.boundingBox(), await card.locator('.pvr-review').boundingBox()];
        expect(stripBox!.y, 'series strip is above the review panel').toBeLessThan(reviewPanelBox!.y);
        const sideways = page.viewportSize()!.height < 500;
        if (!sideways) {
          expect((await rematch.boundingBox())!.y, 'Rematch is above Review').toBeLessThan((await review.boundingBox())!.y);
          await expect(strip.getByText(variant.hint)).toBeVisible();
        }
        await expectReachableAndTall(page, ['Rematch', 'Review game', 'Change setup', 'Home']);
        expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
        if (sideways) {
          await page.evaluate(() => document.documentElement.classList.add('rh-native'));
          const vp = page.viewportSize()!;
          for (const name of ['Rematch', 'Review game', 'Change setup', 'Home']) {
            const button = card.getByRole('button', { name, exact: true });
            await button.scrollIntoViewIfNeeded();
            const box = await button.boundingBox();
            expect(box, `${name} has a box under .rh-native`).not.toBeNull();
            expect(box!.height, `${name} is a usable target under .rh-native`).toBeGreaterThanOrEqual(36);
            expect(box!.x + box!.width, `${name} does not overflow right under .rh-native`).toBeLessThanOrEqual(vp.width + 0.5);
            expect(box!.y + box!.height, `${name} reachable under .rh-native`).toBeLessThanOrEqual(vp.height + 0.5);
          }
        }
      });
    }

    test('first regular result without a series shows the one-line fallback, and the default harness is not the variant', async ({ page }) => {
      await open(page, 'view=ready&first=1');
      const card = page.getByRole('dialog', { name: 'Play vs Fritz result' });
      await expect(card.getByText('Nice first win. Play again to see if you can repeat it.')).toBeVisible();
      await expect(card.getByRole('button', { name: 'Rematch', exact: true })).toHaveClass(/dfd__btn--primary/);
      await expectReachableAndTall(page, ['Rematch', 'Review game', 'Change setup', 'Home']);
      await open(page, 'view=ready&lost=1&first=1');
      await expect(card.getByText('That was a tough one to start with. Play again to level it.')).toBeVisible();
      await open(page, 'view=ready&series=1-0');
      await expect(card.locator('.dfd__eyebrow')).toHaveText('Play vs Fritz');
      await expect(card.getByRole('button', { name: 'Review game', exact: true })).toHaveClass(/dfd__btn--primary/);
    });
  });
}
