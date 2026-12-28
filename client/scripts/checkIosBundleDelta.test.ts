import { describe, expect, it } from 'vitest';
import {
  findIosProblems,
  adjustedBaseline,
  // @ts-expect-error plain .mjs script with no type declarations
} from './checkIosBundleDelta.mjs';
import {
  findGrowth,
  // @ts-expect-error plain .mjs script with no type declarations
} from './checkBundleRatchet.mjs';

const baseline = { total: 1_000_000, chunks: { index: 500_000, BotMatchScreen: 260_000 } };
const allowance = { total: 20_000, chunks: { BotMatchScreen: 14_000 }, newChunks: { module: 275_000 } };

describe('iOS bundle delta', () => {
  it('the web ratchet alone gives a false FAIL on an iOS-shaped build (why this check exists)', () => {
    const ios = { total: 1_290_000, chunks: { index: 500_000, BotMatchScreen: 273_000, module: 270_000 } };
    expect(findGrowth(ios, baseline).length).toBeGreaterThan(0);
  });

  it('passes the documented iOS-only delta', () => {
    const ios = { total: 1_290_000, chunks: { index: 500_000, BotMatchScreen: 273_000, module: 270_000 } };
    expect(findIosProblems(ios, baseline, { ...allowance, total: 300_000 })).toEqual([]);
  });

  it('still fails a real regression in an unrelated chunk', () => {
    const ios = { total: 1_290_000, chunks: { index: 502_000, BotMatchScreen: 273_000, module: 270_000 } };
    expect(findIosProblems(ios, baseline, { ...allowance, total: 300_000 }).map((p: { name: string }) => p.name)).toContain('index');
  });

  it('still fails when an allowed chunk grows past its allowance', () => {
    const ios = { total: 1_290_000, chunks: { index: 500_000, BotMatchScreen: 276_000, module: 270_000 } };
    expect(findIosProblems(ios, baseline, { ...allowance, total: 300_000 }).map((p: { name: string }) => p.name)).toContain('BotMatchScreen');
  });

  it('still fails an unlisted new chunk and an oversized allowed new chunk', () => {
    const ios = { total: 1_290_000, chunks: { index: 500_000, BotMatchScreen: 273_000, module: 290_000, extra: 50_000 } };
    const names = findIosProblems(ios, baseline, { ...allowance, total: 400_000 }).map((p: { name: string }) => p.name);
    expect(names).toContain('module');
    expect(names).toContain('extra');
  });

  it('still fails when total JS grows past the allowance', () => {
    const ios = { total: 1_500_000, chunks: { index: 500_000, BotMatchScreen: 273_000, module: 270_000 } };
    expect(findIosProblems(ios, baseline, { ...allowance, total: 300_000 }).map((p: { name: string }) => p.name)).toContain('total JS');
  });

  it('adjustedBaseline adds allowances to the web baseline without mutating it', () => {
    const adj = adjustedBaseline(baseline, allowance);
    expect(adj.chunks.BotMatchScreen).toBe(274_000);
    expect(adj.chunks.module).toBe(275_000);
    expect(baseline.chunks).not.toHaveProperty('module');
  });
});
