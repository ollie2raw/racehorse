import { describe, expect, it } from 'vitest';
import {
  chunkStem,
  findGrowth,
  findInitialJsProblems,
  GZIP_TOLERANCE_BYTES,
  findSlack,
  eagerCssStems,
  initialJsChunkFiles,
  summarise,
  TOLERANCE_BYTES,
  TRACKED_MIN_BYTES,
  // @ts-expect-error plain .mjs script with no type declarations
} from './checkBundleRatchet.mjs';

type Summary = { total: number; chunks: Record<string, number> };

describe('chunkStem', () => {
  it('drops the content hash, including hashes that contain a dash or underscore', () => {
    expect(chunkStem('index-BWsEKhTp.js')).toBe('index');
    expect(chunkStem('DailyFritzScreen-D3mcVt-r.js')).toBe('DailyFritzScreen');
    expect(chunkStem('lesson-v2-Cx1ab_cd.js')).toBe('lesson-v2');
  });
});

describe('summarise', () => {
  it('lists only chunks worth tracking, but counts everything in the total', () => {
    const s: Summary = summarise([
      { file: 'index-aaaaaaaa.js', size: 500_000 },
      { file: 'tiny-bbbbbbbb.js', size: TRACKED_MIN_BYTES - 1 },
    ]);
    expect(s.total).toBe(500_000 + TRACKED_MIN_BYTES - 1);
    expect(s.chunks).toEqual({ index: 500_000 });
  });
});

describe('findGrowth', () => {
  const baseline: Summary = { total: 1_000_000, chunks: { index: 600_000 } };

  it('passes an unchanged build and one inside the tolerance', () => {
    expect(findGrowth(baseline, baseline)).toEqual([]);
    expect(findGrowth({ total: 1_000_000 + TOLERANCE_BYTES, chunks: { index: 600_000 + TOLERANCE_BYTES } }, baseline)).toEqual([]);
  });

  it('fails a chunk that grew past the tolerance, and the total', () => {
    const grown: Summary = { total: 1_100_000, chunks: { index: 700_000 } };
    expect(findGrowth(grown, baseline).map((p: { name: string }) => p.name)).toEqual(['total JS', 'index']);
  });

  it('fails a large chunk the baseline has never seen', () => {
    const found = findGrowth({ total: 1_000_000, chunks: { index: 600_000, extra: 50_000 } }, baseline);
    expect(found).toEqual([{ name: 'extra', allowed: null, found: 50_000 }]);
  });

  it('never fails because something got smaller', () => {
    expect(findGrowth({ total: 900_000, chunks: { index: 500_000 } }, baseline)).toEqual([]);
  });
});

describe('findSlack', () => {
  it('reports entries that shrank by more than the tolerance so the PR lowers them', () => {
    const baseline: Summary = { total: 1_000_000, chunks: { index: 600_000, gone: 20_000 } };
    const slack = findSlack({ total: 900_000, chunks: { index: 600_000 } }, baseline);
    expect(slack.map((s: { name: string }) => s.name)).toEqual(['total JS', 'gone']);
  });
});

describe('initialJsChunkFiles (what the signed-out Home loads before it can paint)', () => {
  const html = [
    '<script type="module" crossorigin src="/assets/index-AAAAAAAA.js"></script>',
    '<link rel="modulepreload" crossorigin href="/assets/vendor-supabase-BBBBBBBB.js">',
    '<link rel="stylesheet" crossorigin href="/assets/index-CCCCCCCC.css">',
  ].join('\n');
  const sources: Record<string, string> = {
    'index-AAAAAAAA.js': 'import{a}from"./shared-DDDDDDDD.js";const lazy=()=>import("./Lazy-EEEEEEEE.js");',
    'vendor-supabase-BBBBBBBB.js': 'export{x as y};',
    'shared-DDDDDDDD.js': 'import"./leaf-FFFFFFFF.js";export const a=1;',
    'leaf-FFFFFFFF.js': 'export const l=1;',
    'Lazy-EEEEEEEE.js': 'export const z=1;',
  };
  const read = (file: string) => sources[file] ?? null;

  it('follows the entry script, its modulepreloads and their static imports, and never a dynamic import()', () => {
    expect([...initialJsChunkFiles(html, read)].sort()).toEqual([
      'index-AAAAAAAA.js',
      'leaf-FFFFFFFF.js',
      'shared-DDDDDDDD.js',
      'vendor-supabase-BBBBBBBB.js',
    ]);
  });
});

describe('findInitialJsProblems', () => {
  const baseline = { gzip: 400_000, forbidden: ['analyzer'] };

  it('passes an unchanged or smaller initial load', () => {
    expect(findInitialJsProblems({ gzip: 400_000, files: ['index-aaaaaaaa.js'] }, baseline)).toEqual([]);
    expect(findInitialJsProblems({ gzip: 300_000, files: ['index-aaaaaaaa.js'] }, baseline)).toEqual([]);
  });

  it('fails growth past the tolerance', () => {
    expect(findInitialJsProblems({ gzip: 400_000 + GZIP_TOLERANCE_BYTES, files: ['index-aaaaaaaa.js'] }, baseline)).toEqual([]);
    const found = findInitialJsProblems({ gzip: 400_000 + GZIP_TOLERANCE_BYTES + 1, files: ['index-aaaaaaaa.js'] }, baseline);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ name: 'initial JS (gzip)', allowed: 400_000 });
  });

  it('holds raw bytes to the tight tolerance, which does not depend on the compressor', () => {
    const section = { gzip: 400_000, raw: 1_200_000, forbidden: [] };
    expect(findInitialJsProblems({ gzip: 400_000, raw: 1_200_000 + TOLERANCE_BYTES, files: ['a.js'] }, section)).toEqual([]);
    const found = findInitialJsProblems({ gzip: 400_000, raw: 1_200_000 + TOLERANCE_BYTES + 1, files: ['a.js'] }, section);
    expect(found.map((p: { name: string }) => p.name)).toEqual(['initial JS (raw)']);
  });

  it('fails when a chunk that must stay lazy is loaded up front', () => {
    const found = findInitialJsProblems({ gzip: 1, files: ['index-aaaaaaaa.js', 'analyzer-bbbbbbbb.js'] }, baseline);
    expect(found.map((p: { name: string }) => p.name)).toEqual(['analyzer loaded up front']);
  });

  it('fails when the parse finds no files at all (a changed index.html must not read as a tiny cold load)', () => {
    const found = findInitialJsProblems({ gzip: 0, files: [] }, baseline);
    expect(found.map((p: { name: string }) => p.name)).toEqual(['initial JS parse found no files']);
  });

  it('is silent for an old baseline that has no initial-JS section yet', () => {
    expect(findInitialJsProblems({ gzip: 9_999_999, files: ['analyzer-bbbbbbbb.js'] }, undefined)).toEqual([]);
  });
});

describe('eager stylesheet order (the cascade)', () => {
  it('reads the stylesheet stems in link order', () => {
    const html = '<link rel="stylesheet" crossorigin href="/assets/pivotal-review-CrXaH4sF.css"><link rel="stylesheet" crossorigin href="/assets/index-DOx2pTjv.css">';
    expect(eagerCssStems(html)).toEqual(['pivotal-review', 'index']);
  });

  it('fails when the eager stylesheets or their order change, and passes when they match', () => {
    const base = { gzip: 1, forbidden: [], eagerCss: ['app-core'] };
    expect(findInitialJsProblems({ gzip: 1, files: ['a.js'], css: ['app-core'] }, base)).toEqual([]);
    expect(findInitialJsProblems({ gzip: 1, files: ['a.js'], css: ['app-core', 'index'] }, base)).toHaveLength(1);
    expect(findInitialJsProblems({ gzip: 1, files: ['a.js'], css: ['index', 'app-core'] }, { ...base, eagerCss: ['app-core', 'index'] })).toHaveLength(1);
  });
});
