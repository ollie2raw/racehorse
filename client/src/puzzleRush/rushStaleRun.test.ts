import { describe, expect, it } from 'vitest';
import { isStaleResumedRun } from './rushStaleRun';

const NOW = Date.parse('2026-12-10T12:00:00Z');
const config = { baseSeconds: 120, maxSeconds: 300 };
const iso = (secondsAgo: number) => new Date(NOW - secondsAgo * 1000).toISOString();

describe('isStaleResumedRun', () => {
  it('is false for a brand-new run', () => {
    expect(isStaleResumedRun({ replayed: false, run: { startedAt: iso(0) } }, config, NOW)).toBe(false);
  });

  it('is false for a replay that is still inside the longest clock a run can have', () => {
    expect(isStaleResumedRun({ replayed: true, run: { startedAt: iso(60) } }, config, NOW)).toBe(false);
  });

  it('is true for a replay older than the max clock plus the server grace', () => {
    expect(isStaleResumedRun({ replayed: true, run: { startedAt: iso(311) } }, config, NOW)).toBe(true);
  });

  it('is never true for a fresh (non-replayed) run, whatever the timestamp says', () => {
    expect(isStaleResumedRun({ replayed: false, run: { startedAt: iso(9999) } }, config, NOW)).toBe(false);
  });

  it('is false when the timestamp cannot be read', () => {
    expect(isStaleResumedRun({ replayed: true, run: { startedAt: 'nope' } }, config, NOW)).toBe(false);
  });

  it('flips exactly past max + 10s grace (310s ok, 311s stale)', () => {
    expect(isStaleResumedRun({ replayed: true, run: { startedAt: iso(310) } }, config, NOW)).toBe(false);
    expect(isStaleResumedRun({ replayed: true, run: { startedAt: iso(311) } }, config, NOW)).toBe(true);
  });

  it('follows the config maxSeconds rather than a fixed number', () => {
    const longer = { baseSeconds: 120, maxSeconds: 600 };
    expect(isStaleResumedRun({ replayed: true, run: { startedAt: iso(500) } }, longer, NOW)).toBe(false);
    expect(isStaleResumedRun({ replayed: true, run: { startedAt: iso(611) } }, longer, NOW)).toBe(true);
    expect(isStaleResumedRun({ replayed: true, run: { startedAt: iso(500) } }, { maxSeconds: 200 }, NOW)).toBe(true);
  });
});
