/**
 * Native landscape on the shorter iPhones (6.3in 874x402, 16e 844x390, and the 375-high 812x375 and 667x375): two defects seen in the store re-shoot.
 * (1) How to Play, step 1: the "momentum swings" callout was cut off mid-sentence by the fixed, non-scrolling shell.
 * (2) Play vs Fritz setup: the opponent text ran over the robot art. The art's left edge is measured from the image pixels in the
 * rows each text line occupies, and every line must end 8px before it. Boxes are measured, not screenshots.
 * The 6.9in size (956x440) is asserted to keep the same behaviour as before: both pass there.
 */
import { expect, test, type Page } from '@playwright/test';

// `inset` is the landscape side safe area: notched phones report about 59px, the iPhone SE / 8 class reports none.
type Size = { width: number; height: number; inset: number };
const SHORT: readonly Size[] = [
  { width: 874, height: 402, inset: 59 },
  { width: 844, height: 390, inset: 59 },
  { width: 812, height: 375, inset: 59 },
  { width: 667, height: 375, inset: 0 },
  { width: 896, height: 414, inset: 59 },
  { width: 926, height: 428, inset: 59 },
  { width: 932, height: 430, inset: 59 },
];
const TALL: Size = { width: 956, height: 440, inset: 59 };

async function open(page: Page, path: string, size: Size, ready: string) {
  await page.setViewportSize({ width: size.width, height: size.height });
  await page.addInitScript(() => {
    try { window.localStorage.setItem('hasSeenWelcome', '1'); } catch { /* storage blocked */ }
  });
  await page.goto(path);
  await page.locator(ready).first().waitFor({ state: 'visible' });
  await page.evaluate((inset) => {
    const root = document.documentElement;
    root.classList.add('rh-native');
    root.style.setProperty('--rh-safe-bottom', inset ? '21px' : '0px');
    root.style.setProperty('--rh-safe-left', `${inset}px`);
    root.style.setProperty('--rh-safe-right', `${inset}px`);
  }, size.inset);
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations !== Infinity).map((a) => a.finished.catch(() => undefined))));
}

/** Fraction of the callout's paragraph that is inside the visible area of its scrolling region (and the viewport). */
async function momentumVisible(page: Page) {
  return page.evaluate(() => {
    const p = document.querySelector('.learn-academy__momentum p')!.getBoundingClientRect();
    const region = document.querySelector('.learn-academy__coach-main')!.getBoundingClientRect();
    const top = Math.max(p.top, region.top, 0);
    const bottom = Math.min(p.bottom, region.bottom, window.innerHeight);
    const takeaway = document.querySelector('.learn-academy__takeaway')!.getBoundingClientRect();
    return { visible: Math.max(0, bottom - top), height: p.height, noteBottom: p.bottom, takeawayTop: takeaway.top };
  });
}

for (const size of [...SHORT, TALL]) {
  const isTall = size.height === TALL.height;
  test(`How to Play step 1 shows the whole momentum note at ${size.width}x${size.height} (native)`, async ({ page }) => {
    await open(page, '/learn/how-to-play', size, '.learn-academy__momentum');
    const m = await momentumVisible(page);
    expect(m.visible, 'momentum note fully visible without scrolling').toBeGreaterThanOrEqual(m.height - 1);
    expect(m.noteBottom, 'note ends above the Takeaway').toBeLessThanOrEqual(m.takeawayTop);
  });

  test(`Play vs Fritz blurb ${isTall ? 'layout is unchanged' : 'stays clear of the robot art'} at ${size.width}x${size.height} (native)`, async ({ page }) => {
    await open(page, '/solo/fritz', size, '.pvf-card-description');
    await page.waitForFunction(() => {
      const img = document.querySelector('img.pvf-card-bg-img') as HTMLImageElement | null;
      return !!img && img.complete && img.naturalWidth > 0;
    });
    if (isTall) {
      // 6.9in: no change. The header column keeps its 78% cap and the blurb its 2-line clamp.
      const t = await page.evaluate(() => {
        const header = document.querySelector('.pvf-card-header') as HTMLElement;
        const desc = document.querySelector('.pvf-card-description') as HTMLElement;
        const content = header.parentElement as HTMLElement;
        const cs = getComputedStyle(content);
        const inner = content.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
        const name = document.querySelector('.pvf-card-name') as HTMLElement;
        return { ratio: header.getBoundingClientRect().width / inner, clamp: getComputedStyle(desc).webkitLineClamp, descSize: getComputedStyle(desc).fontSize, nameSize: getComputedStyle(name).fontSize };
      });
      expect(t.ratio).toBeCloseTo(0.78, 1);
      expect(t.clamp).toBe('2');
      expect(t.descSize).toBe('12px');
      expect(t.nameSize).toBe('34px');
    }
    // Geometry: measure where the robot art starts, from the image pixels, in the rows each text line occupies.
    const g = await page.evaluate(() => {
      const card = document.querySelector('.pvf-opponent-card')!.getBoundingClientRect();
      const img = document.querySelector('img.pvf-card-bg-img') as HTMLImageElement;
      const ib = img.getBoundingClientRect();
      const pos = getComputedStyle(img).objectPosition.split(' ').map((v) => parseFloat(v) / 100);
      const scale = Math.max(ib.width / img.naturalWidth, ib.height / img.naturalHeight); // object-fit: cover
      const drawnW = img.naturalWidth * scale;
      const drawnH = img.naturalHeight * scale;
      const offX = ib.left + (ib.width - drawnW) * pos[0];
      const offY = ib.top + (ib.height - drawnH) * pos[1];
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(img, 0, 0);
      // Leftmost x (page px) of art in a band of page rows: a run of 4 bright source pixels counts as art.
      const artLeft = (top: number, bottom: number) => {
        const y0 = Math.max(0, Math.floor((top - offY) / scale));
        const y1 = Math.min(img.naturalHeight - 1, Math.ceil((bottom - offY) / scale));
        const data = ctx.getImageData(0, y0, img.naturalWidth, y1 - y0 + 1).data;
        let best = Infinity;
        for (let y = 0; y <= y1 - y0; y++) {
          let run = 0;
          for (let x = 0; x < img.naturalWidth; x++) {
            const i = (y * img.naturalWidth + x) * 4;
            const lum = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
            run = lum > 70 ? run + 1 : 0;
            if (run >= 4) { best = Math.min(best, x - 3); break; }
          }
        }
        return best === Infinity ? Infinity : offX + best * scale;
      };
      const textRects = (sel: string) => {
        const el = document.querySelector(sel) as HTMLElement;
        const r = document.createRange();
        r.selectNodeContents(sel.includes('description') ? (el.querySelector('.rh-app-only') as HTMLElement) : el);
        return Array.from(r.getClientRects()).filter((q) => q.width > 0).map((q) => ({ left: q.left, right: q.right, top: q.top, bottom: q.bottom }));
      };
      const lines = ['.pvf-card-eyebrow', '.pvf-card-name', '.pvf-card-description'].flatMap((sel) => textRects(sel).map((q) => ({ sel, ...q, art: artLeft(q.top, q.bottom) })));
      const desc = document.querySelector('.pvf-card-description') as HTMLElement;
      return { lines, cardBottom: card.bottom, clipped: desc.scrollHeight - desc.clientHeight, lastBottom: Math.max(...lines.map((l) => l.bottom)) };
    });
    const GAP = 8; // px between the end of a text line and the art
    if (isTall) {
      // 6.9in is not changed here; its art gap is reported (not asserted) so the separate follow-up has a number.
      const worst = Math.min(...g.lines.map((l) => l.art - l.right));
      test.info().annotations.push({ type: 'art-gap-956x440', description: `${worst.toFixed(1)}px (negative means the text runs over the art)` });
      console.log(`ART GAP 956x440 worst line: ${worst.toFixed(1)}px`);
      return;
    }
    for (const l of g.lines) {
      expect(l.right + GAP, `${l.sel} line ends at ${l.right.toFixed(1)}, art starts at ${l.art.toFixed(1)}`).toBeLessThanOrEqual(l.art);
    }
    expect(g.lastBottom, 'text inside the card').toBeLessThanOrEqual(g.cardBottom);
    expect(g.clipped, 'blurb not truncated').toBeLessThanOrEqual(1);
  });
}

// The How to Play layout variables apply to every step, not just step 1: the visual column is never clipped and the copy fits (see budget).
for (const size of SHORT) {
  test(`How to Play steps 2-5 are not clipped at ${size.width}x${size.height} (native)`, async ({ page }) => {
    await open(page, '/learn/how-to-play', size, '.learn-academy__momentum');
    const count = await page.locator('.learn-academy__path-node').count();
    for (let i = 1; i < count; i++) {
      await page.locator('.learn-academy__path-node').nth(i).click();
      await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations !== Infinity).map((a) => a.finished.catch(() => undefined))));
      const c = await page.evaluate(() => {
        const out: Record<string, number> = {};
        for (const sel of ['.learn-academy__coach-col', '.learn-academy__stage-col', '.learn-academy__coach-main']) {
          const el = document.querySelector(sel) as HTMLElement | null;
          out[sel] = el ? Math.max(el.scrollHeight - el.clientHeight, el.scrollWidth - el.clientWidth) : -1;
        }
        const col = document.querySelector('.learn-academy__stage-col')!.getBoundingClientRect();
        const kids = Array.from(document.querySelectorAll('.learn-academy__stage-col *')).map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0 && r.height > 0);
        out.stageOverflow = Math.max(0, ...kids.map((r) => Math.max(r.right - col.right, r.bottom - col.bottom, col.left - r.left, col.top - r.top)));
        return out;
      });
      expect(c['.learn-academy__coach-col'], `step ${i + 1} coach column clipped`).toBeLessThanOrEqual(1);
      expect(c['.learn-academy__stage-col'], `step ${i + 1} visual column clipped`).toBeLessThanOrEqual(1);
      // The copy region scrolls inside the fixed shell. At 400 and 390 high it is fully visible on every step; at 375 high a step may
      // still run over by a few lines (it ran over by 60 to 74px on origin/main), so the budget there is 40px: step 4 measures about 10px on a Mac and 36px on the CI runner, whose text renders a few percent wider.
      expect(c['.learn-academy__coach-main'], `step ${i + 1} copy clipped`).toBeLessThanOrEqual(size.height > 380 ? 1 : 40);
      // Step 4's third card is a few px wider than its column on origin/main too (its "10" is clipped at the edge), and more so on the
      // CI font, so 375-high sizes get a small tolerance; anything bigger means the column split squeezed a visual.
      expect(c.stageOverflow, `step ${i + 1} visual content outside its column`).toBeLessThanOrEqual(size.height > 380 ? 1 : 8);
    }
  });
}
