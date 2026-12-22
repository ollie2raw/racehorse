import { expect, test } from '@playwright/test';
import { waitForAnimationsSettled } from './support/settle';

// waitForAnimationsSettled used to fail with only "not quiet within N ms" and a list of animations. On CI the compact-touch-targets cases
// timed out at its 10 s wait and the report could not say why. A timeout now names the predicate's inputs (what reset the quiet clock, rack
// tile counts and rows, hand tile boxes, running animations) in the error and as an attachment. This pins that contract on a page that
// never goes quiet (a tile that keeps moving).
test('a settle timeout reports what kept the page busy', async ({ page }, testInfo) => {
  await page.setContent(`<div class="hand-area"><div class="hand-row"><div class="domino-tile" id="t" style="position:absolute;width:40px;height:20px"></div></div></div>
    <script>let x = 0; setInterval(() => { x += 3; document.getElementById('t').style.left = x + 'px'; }, 16);</script>`);
  const error = await waitForAnimationsSettled(page, { timeout: 600 }).then(() => null, (e: Error) => e);
  expect(error, 'a page that keeps moving must not settle').not.toBeNull();
  expect(error!.message).toContain('resetLog');
  expect(error!.message).toContain('layout moved');
  expect(error!.message).toContain('rackRows');
  const attachment = testInfo.attachments.find((a) => a.name === 'settle-timeout-diagnostics.json');
  expect(attachment, 'the diagnostics are attached to the test output').toBeDefined();
  const body = JSON.parse(attachment!.body!.toString()) as { busy: { tiles: number; rackRows: number[]; resetLog: string[] } };
  expect(body.busy.tiles).toBe(1);
  expect(body.busy.rackRows).toEqual([1]);
  expect(body.busy.resetLog.length).toBeGreaterThan(0);
});
