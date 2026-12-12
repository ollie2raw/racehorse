import { beforeEach, describe, expect, it, vi } from 'vitest';

const apiGetOrThrow = vi.fn().mockResolvedValue({ ok: true });
vi.mock('../../api/client', () => ({ apiGetOrThrow: (...args: unknown[]) => apiGetOrThrow(...args) }));

import { getHomeDailySummary } from './homeDailySummaryApi';

describe('getHomeDailySummary', () => {
  beforeEach(() => apiGetOrThrow.mockClear());

  it('leaves other callers unchanged (no cache option)', async () => {
    await getHomeDailySummary();
    expect(apiGetOrThrow).toHaveBeenCalledWith('/api/home/daily-summary', undefined);
  });

  it('bypasses the browser HTTP cache when asked for a fresh read', async () => {
    await getHomeDailySummary({ fresh: true });
    expect(apiGetOrThrow).toHaveBeenCalledWith('/api/home/daily-summary', { cache: 'no-store' });
  });
});
