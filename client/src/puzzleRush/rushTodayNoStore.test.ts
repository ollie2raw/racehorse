import { describe, expect, it, vi } from 'vitest';

const apiGet = vi.fn().mockResolvedValue({ data: { ok: true }, error: null });
vi.mock('../api/client', () => ({ apiGet: (...a: unknown[]) => apiGet(...a), apiPost: vi.fn() }));

describe('fetchPuzzleRushToday', () => {
  it('never reads the browser HTTP cache, so the hub cannot show a pre-run value', async () => {
    const { fetchPuzzleRushToday } = await import('./api');
    await fetchPuzzleRushToday();
    expect(apiGet).toHaveBeenCalledWith('/api/puzzle-rush/today', { cache: 'no-store' });
  });
});
