import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ supabaseFetch: vi.fn() }));
vi.mock('../supabaseUtils', () => ({
  supabaseFetch: (...args: unknown[]) => mocks.supabaseFetch(...args),
}));

import { getOfficialRushRunStatusForDate } from '../http/stores/puzzleRushStore';

beforeEach(() => mocks.supabaseFetch.mockReset());

describe('getOfficialRushRunStatusForDate', () => {
  it.each([
    ['completed', 'completed'],
    ['invalidated', 'invalidated'],
    ['in_progress', 'in_progress'],
  ])('maps a %s official row to %s, in one scoped select', async (status, expected) => {
    mocks.supabaseFetch.mockResolvedValueOnce([{ status }]);
    expect(await getOfficialRushRunStatusForDate('u1', '2026-09-28')).toBe(expected);
    expect(mocks.supabaseFetch).toHaveBeenCalledTimes(1);
    const url = String(mocks.supabaseFetch.mock.calls[0][0]);
    expect(url).toContain('user_id=eq.u1');
    expect(url).toContain('run_date=eq.2026-09-28');
    expect(url).toContain('is_official=is.true');
  });

  it('returns none when there is no official row', async () => {
    mocks.supabaseFetch.mockResolvedValueOnce([]);
    expect(await getOfficialRushRunStatusForDate('u1', '2026-09-28')).toBe('none');
  });
});
