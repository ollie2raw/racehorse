/**
 * App Review 1.2: a player in a live match against a person has to be able to report them on an iPhone held sideways. The real app in a
 * live match on the e2e-only fake tournament backend (TOURNAMENT_E2E mode, no game server, no database), checked as
 * e2e/support/phoneReach.ts describes. The rival is given an account id (a uuid); the report itself is answered by the test.
 */
import { expect, test, type Locator, type Page } from '@playwright/test';
import { CATEGORIES, NAMES, SIZES, applyPhoneStyling, expectUsable, shot, use, type Size } from './support/phoneReach';
import { admin, signIn } from './tournament-backend/journey';

const RIVAL_ID = '00000000-0000-4000-8000-0000000000b2';

/** Nothing is painted over the panel's edges and none of it is outside the screen's safe area. */
async function expectPanelOnTop(popover: Locator, size: Size) {
  const m = await popover.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const points = [[r.left + r.width / 2, r.top + 2], [r.left + r.width / 2, r.bottom - 2], [r.left + 2, r.top + r.height / 2], [r.right - 2, r.top + r.height / 2]];
    return { box: [r.left, r.top, r.right, r.bottom], covered: points.filter(([x, y]) => !el.contains(document.elementFromPoint(x, y))).length };
  });
  const what = `reactions panel at ${size.width}x${size.height}, box ${m.box.map(Math.round)}`;
  expect.soft(m.covered, `${what}: covered edges`).toBe(0);
  expect.soft(m.box[0], what).toBeGreaterThanOrEqual(size.side);
  expect.soft(m.box[1], what).toBeGreaterThanOrEqual(0);
  expect.soft(m.box[2], what).toBeLessThanOrEqual(size.width - size.side);
  expect.soft(m.box[3], what).toBeLessThanOrEqual(size.height - size.bottom);
}

/** Where the board and the hand are: opening the panel must not move either. */
const tableBoxes = (page: Page) => page.evaluate(() => [document.querySelector('.rh-board-controls')!.parentElement!, document.querySelector('.hand-area')!]
  .map((el) => { const r = el.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round); }));

/** The table is still arriving when the turn label first shows (and the turn clock never stops), so wait for the boxes to hold still. */
async function restingTableBoxes(page: Page) {
  let last: number[][] = [];
  let same = 0;
  await expect.poll(async () => {
    const now = await tableBoxes(page);
    same = JSON.stringify(now) === JSON.stringify(last) ? same + 1 : 0;
    last = now;
    return same;
  }, { intervals: [250] }).toBeGreaterThanOrEqual(3);
  return last;
}

/** Owner rule: the report dialog sits in the middle of the screen and the match controls are away while it is open. */
async function expectCenteredWithoutControls(page: Page, dialog: Locator, size: { width: number; height: number }) {
  const box = (await dialog.boundingBox())!;
  expect(Math.abs(box.x + box.width / 2 - size.width / 2), 'report dialog centred across').toBeLessThanOrEqual(1);
  expect(Math.abs(box.y + box.height / 2 - size.height / 2), 'report dialog centred down').toBeLessThanOrEqual(1);
  expect(box.width, 'report dialog width (owner-approved size)').toBeCloseTo(Math.min(420, size.width - 28), 0);
  await expect(page.locator('.rh-board-controls')).toBeHidden();
}

for (const size of SIZES) for (const RIVAL_NAME of NAMES) {
  test(`Report is reachable in a live match against a person at ${size.width}x${size.height}, name ${RIVAL_NAME}`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize(size);
    await admin('/__e2e/reset', { live: [{ id: 'live-h', startsInMin: 60, registeredCount: 4, registered: true }] });
    await admin('/__e2e/rival-name', { name: RIVAL_NAME });
    await signIn(page);
    await applyPhoneStyling(page, size);
    const reports: unknown[] = [];
    await page.route((url) => url.pathname === '/api/moderation/reports', async (route) => {
      reports.push(route.request().postDataJSON());
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) });
    });

    await page.goto('/tournament');
    const event = page.getByRole('article', { name: /^Live Event/ });
    await expect(event).toContainText('Registered', { timeout: 45_000 });
    await admin('/__e2e/live/live-h/start', { opponent: 'human', rivalId: RIVAL_ID });
    await event.getByRole('button', { name: 'Join Match' }).click();
    await expect(page.locator('.tmh-turn__text')).toHaveText(/Your turn · \d+s/, { timeout: 15_000 });

    const pill = page.getByRole('button', { name: 'Open reactions' });
    await expectUsable(pill, size, 'reactions button');
    // Its bigger hit area must not take the neighbours' taps.
    await expectUsable(page.getByRole('button', { name: 'Zoom in' }), size, 'Zoom in');
    await expectUsable(page.getByRole('button', { name: /^(Mute|Unmute)$/ }), size, 'Mute');
    const before = await restingTableBoxes(page);
    await use(pill);
    const popover = page.getByRole('dialog', { name: 'Match reactions' });
    const dialog = page.getByRole('dialog', { name: `Report ${RIVAL_NAME}` });
    const controls = page.locator('.rh-board-controls');
    const report = popover.getByRole('button', { name: `Report ${RIVAL_NAME}` });
    await expectUsable(report, size, 'Report opponent');
    await expectPanelOnTop(popover, size);
    await shot(page, 'match-reactions');

    for (const [category, label] of CATEGORIES) {
      await use(report);
      await expectUsable(dialog.getByText(`Why are you reporting ${RIVAL_NAME}?`), size, 'report question');
      for (const [, other] of CATEGORIES) await expectUsable(dialog.getByRole('button', { name: other, exact: true }), size, other);
      await expectUsable(dialog.getByRole('button', { name: 'Cancel' }), size, 'report Cancel');
      await expectPanelOnTop(dialog, size);
      await expectCenteredWithoutControls(page, dialog, size);
      expect.soft(await tableBoxes(page), 'board and hand with the report choices open').toEqual(before);
      if (category === 'other') await shot(page, 'match-report');
      await use(dialog.getByRole('button', { name: label, exact: true }));
      await expect.poll(() => reports.at(-1)).toEqual({ reportedUserId: RIVAL_ID, category, source: 'live_match' });
      const done = dialog.getByRole('button', { name: 'Done' });
      await expectUsable(done, size, 'Done');
      await use(done);
      await expect(controls).toBeVisible();
    }

    // A full list of reactions, then a hand on two rows (the shortest board): the Report link and the choices still fit.
    for (let n = 0; n < 10; n += 1) await popover.getByRole('button', { name: '👍' }).click();
    await expect(popover.locator('.rr-line')).toHaveCount(10);
    for (const hand of ['one row', 'two rows']) {
      if (hand === 'two rows') {
        await use(pill);
        await expect(popover).toHaveCount(0);
        await admin('/__e2e/match/live-h-r1m1/big-hand');
        await expect(page.locator('.hand-area .has-multiple-rows')).toBeVisible();
        await use(pill);
      }
      await expectUsable(report, size, `Report opponent, full list, ${hand}`);
      await expectPanelOnTop(popover, size);
      await use(report);
      await expectUsable(dialog.getByText(`Why are you reporting ${RIVAL_NAME}?`), size, `report question, ${hand}`);
      for (const [, label] of CATEGORIES) await expectUsable(dialog.getByRole('button', { name: label, exact: true }), size, `${label}, ${hand}`);
      await expectUsable(dialog.getByRole('button', { name: 'Cancel' }), size, `report Cancel, ${hand}`);
      await expectPanelOnTop(dialog, size);
      await use(dialog.getByRole('button', { name: 'Cancel' }));
    }

    // Closing it any other way brings the controls back too, Leave included.
    for (const how of ['Escape', 'a tap outside']) {
      await use(report);
      await expect(controls).toBeHidden();
      if (how === 'Escape') await page.keyboard.press('Escape');
      else await page.mouse.click(8, size.height / 2);
      await expect(dialog, how).toHaveCount(0);
      await expect(controls, how).toBeVisible();
      await use(pill);
    }
  });
}
