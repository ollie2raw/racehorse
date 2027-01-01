/**
 * Native landscape on the shorter iPhones (6.3in 874x402, 16e 844x390, and the 375-high 812x375 and 667x375): two defects seen in the store re-shoot.
 * (1) How to Play, step 1: the "momentum swings" callout was cut off mid-sentence by the fixed, non-scrolling shell.
 * (2) Play vs Fritz setup: the opponent text ran over the robot art. The art's left edge is measured from the image pixels in the
 * rows each text line occupies, and every line must end 8px before it. Boxes are measured, not screenshots.
 * The Ghost setup card gets the same geometry check. The 6.9in size (956x440) is covered too (owner-requested: the blurb ran over the helmet).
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

/** Measures, for each text line of an opponent card, where the card's art starts (from the image pixels, in that line's rows). */
async function artGeometry(page: Page, card: string, imgSel: string, texts: string[]) {
  return page.evaluate(({ card, imgSel, texts }) => {
    const cardEl = document.querySelector(card)!.getBoundingClientRect();
    const img = document.querySelector(imgSel) as HTMLImageElement;
    const ib = img.getBoundingClientRect(); // includes any transform: a uniform scale keeps object-fit: cover and object-position consistent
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
    const lines = texts.flatMap((sel) => textRects(sel).map((q) => ({ sel, ...q, art: artLeft(q.top, q.bottom) })));
    const desc = document.querySelector('.pvf-card-description') as HTMLElement;
    return { lines, cardBottom: cardEl.bottom, clipped: desc.scrollHeight - desc.clientHeight, lastBottom: Math.max(...lines.map((l) => l.bottom)) };
  }, { card, imgSel, texts });
}

const GAP = 8; // px between the end of a text line and the art
const TEXTS = ['.pvf-card-eyebrow', '.pvf-card-name', '.pvf-card-description'];

// 956x440 (the 6.9in App Store size) is a short landscape too: owner-requested, its blurb used to run ~66px over the helmet.
const OPPONENT_SIZES = [...SHORT, TALL];

for (const size of OPPONENT_SIZES) {
  test(`How to Play step 1 shows the whole momentum note at ${size.width}x${size.height} (native)`, async ({ page }) => {
    await open(page, '/learn/how-to-play', size, '.learn-academy__momentum');
    const m = await momentumVisible(page);
    expect(m.visible, 'momentum note fully visible without scrolling').toBeGreaterThanOrEqual(m.height - 1);
    expect(m.noteBottom, 'note ends above the Takeaway').toBeLessThanOrEqual(m.takeawayTop);
  });

  for (const [name, path, card, imgSel] of [
    ['Fritz', '/solo/fritz', '.pvf-opponent-card:not(.ghost-pvf-opponent-card)', 'img.pvf-card-bg-img:not(.ghost-pvf-card-bg-img)'],
    ['Ghost', '/solo/ghost', '.ghost-pvf-opponent-card', 'img.ghost-pvf-card-bg-img'],
  ] as const) {
    test(`${name} setup text stays clear of the art at ${size.width}x${size.height} (native)`, async ({ page }) => {
      await open(page, path, size, '.pvf-card-description');
      await page.waitForFunction((sel) => {
        const img = document.querySelector(sel) as HTMLImageElement | null;
        return !!img && img.complete && img.naturalWidth > 0;
      }, imgSel);
      const g = await artGeometry(page, card, imgSel, TEXTS);
      const worst = Math.min(...g.lines.map((l) => l.art - l.right));
      test.info().annotations.push({ type: `art-gap-${name}`, description: `${worst.toFixed(1)}px` });
      console.log(`ART GAP ${name} ${size.width}x${size.height} worst line: ${worst.toFixed(1)}px`);
      for (const l of g.lines) {
        expect(l.right + GAP, `${l.sel} line ends at ${l.right.toFixed(1)}, art starts at ${l.art.toFixed(1)}`).toBeLessThanOrEqual(l.art);
      }
      expect(g.lastBottom, 'text inside the card').toBeLessThanOrEqual(g.cardBottom);
      expect(g.clipped, 'blurb not truncated').toBeLessThanOrEqual(1);
    });
  }
}

const TARGET_LETTER_PX = 5.167; // 4.927px is this copy on a Mac
// The How to Play layout variables apply to every step, not just step 1: the visual column is never clipped and the copy fits (see budget).
for (const size of SHORT) {
  test(`How to Play steps 2-5 are not clipped at ${size.width}x${size.height} (native)`, async ({ page }) => {
    await open(page, '/learn/how-to-play', size, '.learn-academy__momentum');
    // The CI runner's text is a few percent wider than a Mac's. Widen to one fixed width (a Mac's plus 0.24px a letter), so both see the same
    // line breaks; a fixed 0.24px on the runner would count its wider text twice.
    const natural = await page.evaluate(() => {
      const probe = document.querySelector('.learn-academy__coach-col .learn-academy__lede')!.cloneNode() as HTMLElement;
      probe.textContent = 'the quick brown fox jumps over the lazy dog '.repeat(4);
      probe.style.cssText = 'position:absolute;width:auto;max-width:none;white-space:nowrap;letter-spacing:0';
      document.querySelector('.learn-academy__coach-col')!.append(probe);
      const perLetter = probe.getBoundingClientRect().width / probe.textContent.length;
      probe.remove();
      return perLetter;
    });
    const spacing = Math.max(0, TARGET_LETTER_PX - natural);
    test.info().annotations.push({ type: 'letter-width', description: `${natural.toFixed(3)}px natural, ${spacing.toFixed(3)}px added` });
    console.log(`LETTER WIDTH ${size.width}x${size.height}: ${natural.toFixed(3)}px natural, ${spacing.toFixed(3)}px added`);
    await page.addStyleTag({ content: `.learn-academy__coach-col * { letter-spacing: ${spacing}px !important; }` });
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
      // The bottom bar takes the same height on every step: a taller Next button (a shared Start-button rule once reached it) cut the copy.
      const dock = (await page.locator('.learn-academy__dock').boundingBox())!;
      expect(dock.height, `step ${i + 1} bottom bar height`).toBeLessThanOrEqual(36);
      expect(c['.learn-academy__coach-col'], `step ${i + 1} coach column clipped`).toBeLessThanOrEqual(1);
      expect(c['.learn-academy__stage-col'], `step ${i + 1} visual column clipped`).toBeLessThanOrEqual(1);
      // All of the copy is visible without scrolling on every step and size.
      expect(c['.learn-academy__coach-main'], `step ${i + 1} copy clipped`).toBeLessThanOrEqual(1);
      // Step 4's third card is a few px wider than its column on origin/main too (its "10" is clipped at the edge), and more so on the
      // CI font, so 375-high sizes get a small tolerance; anything bigger means the column split squeezed a visual.
      expect(c.stageOverflow, `step ${i + 1} visual content outside its column`).toBeLessThanOrEqual(size.height > 380 ? 1 : 8);
    }
  });
}
