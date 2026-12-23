import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The committed App Store screenshots (docs/ops/app-store-screenshots) must be exactly the pixel sizes Apple lists for the landscape,
 * iPhone-only app, and must carry no alpha channel (App Store Connect rejects PNGs with one). Regenerate with
 * client/tooling/store-screenshots (see the README there).
 */
const DIR = path.resolve(__dirname, '../../docs/ops/app-store-screenshots');
const SIZES: Record<string, { w: number; h: number }> = {
  '6.9in': { w: 2868, h: 1320 },
  '6.5in': { w: 2778, h: 1284 },
};

function readPng(file: string) {
  const b = fs.readFileSync(file);
  expect(b.subarray(0, 8).toString('hex'), `${file} is a PNG`).toBe('89504e470d0a1a0a');
  const colorType = b[25];
  let hasTrns = false;
  const chunks: string[] = [];
  for (let o = 8; o < b.length; ) {
    const len = b.readUInt32BE(o);
    const name = b.subarray(o + 4, o + 8).toString('ascii');
    chunks.push(name);
    if (name === 'tRNS') hasTrns = true;
    o += 12 + len;
  }
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20), colorType, hasTrns, chunks };
}

describe('App Store screenshots', () => {
  const files = fs.existsSync(DIR) ? fs.readdirSync(DIR).filter((f) => f.endsWith('.png')).sort() : [];

  // The 6.9-inch set is the committed one (Apple scales it down); the 6.5-inch set is regenerated on demand and not committed (size budget).
  it('has the 6.9-inch set, 1 to 10 shots', () => {
    const n = files.filter((f) => f.startsWith('6.9in-')).length;
    expect(n, '6.9in shots').toBeGreaterThanOrEqual(1);
    expect(n, '6.9in shots').toBeLessThanOrEqual(10);
  });

  it('commits no 6.5-inch file (regenerate-only, size budget)', () => {
    expect(files.filter((f) => f.startsWith('6.5in-')), '6.5in files in the committed folder').toEqual([]);
  });

  it('names every file <size>-NN-name.png for a known size class', () => {
    for (const f of files) expect(f, f).toMatch(/^(6\.9in|6\.5in)-\d\d-[a-z0-9-]+\.png$/);
  });

  it.each(files)('%s has the exact pixel size and no alpha channel', (f) => {
    const png = readPng(path.join(DIR, f));
    const want = SIZES[f.split('-')[0]];
    expect({ w: png.w, h: png.h }).toEqual(want);
    expect([0, 2, 3], 'PNG colour type must not include alpha (4 and 6 do)').toContain(png.colorType);
    expect(png.hasTrns, 'no tRNS transparency chunk').toBe(false);
    const forbidden = png.chunks.filter((c) => ['tEXt', 'iTXt', 'zTXt', 'eXIf'].includes(c));
    expect(forbidden, 'no text or EXIF metadata chunks').toEqual([]);
  });
});
